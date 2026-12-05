/**
 * games/net-pvp.js — window.MathNetPVP
 * Anonymous P2P / Local-Channel / Optional WebSocket-Relay Multiplayer Layer
 * for A11's 5 math games.
 *
 * Key guarantees:
 * - Strict anonymity: only random session codenames are ever generated or sent.
 * - Open hours: Macau UTC+8 08:00–20:00 (08:00 <= time < 20:00).
 * - Non-blocking single-player matchmaking: opt-in Y/N modal -> background seeking ->
 *   match found pauses single-player -> 5s countdown defaulting to Y -> enter match.
 */
(function (root) {
  'use strict';

  const doc = root.document;
  const CODENAME_ADJECTIVES = [
    '星河', '數韻', '幾何', '長征', '金星', '新華', '飛躍', '靈動',
    '極光', '矩陣', '向量', '斐波', '歐拉', '高斯', '微光', '破曉'
  ];
  const CODENAME_NOUNS = [
    '旅者', '先鋒', '騎士', '勇士', '算師', '領航', '智者', '星火',
    '行者', '測繪', '探索', '使者', '破譯', '弈手', '學者', '追風'
  ];

  const CODENAME_STORAGE_KEY = 'MP_PVP_CODENAME_V1';
  const PEERJS_CDNS = [
    'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
    'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
  ];
  const MQTT_CDNS = [
    'https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.min.js',
    'https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js',
  ];
  const MQTT_BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
  ];
  const PEER_CONFIG = {
    debug: 0,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ],
    },
  };

  function getCfg() {
    const mp = (root.MathCoreConfig && root.MathCoreConfig.multiplayer) || {};
    return {
      openStartHour: Number.isFinite(mp.openStartHour) ? mp.openStartHour : 8,
      openEndHour: Number.isFinite(mp.openEndHour) ? mp.openEndHour : 20,
      acceptCountdownSec: Number.isFinite(mp.acceptCountdownSec) ? mp.acceptCountdownSec : 5,
      peerSlotCount: Number.isFinite(mp.peerSlotCount) ? mp.peerSlotCount : 20,
      p2pFallbackMs: Number.isFinite(mp.p2pFallbackMs) ? mp.p2pFallbackMs : 10000,
      wsRelayUrl: String(mp.wsRelayUrl || '').trim(),
    };
  }

  function getUrlParam(name) {
    try {
      return new URLSearchParams(root.location.search).get(name);
    } catch (_) {
      return null;
    }
  }

  function isDemoMode() {
    return getUrlParam('demo') === '1';
  }

  function isOpenNow(dateOverride) {
    const cfg = getCfg();
    let sessForced = false;
    try { sessForced = root.sessionStorage && root.sessionStorage.getItem('MP_PVP_FORCE_OPEN') === '1'; } catch (_) {}
    if (!dateOverride && (sessForced || getUrlParam('netTestOpen') === '1' || root.__NET_FORCE_OPEN__ === true)) {
      return { open: true, forced: true, hour: 12, minute: 0, timeStr: '12:00', windowStr: '08:00–20:00' };
    }
    const baseMs = dateOverride instanceof Date ? dateOverride.getTime() : (typeof dateOverride === 'number' ? dateOverride : Date.now());
    const macau = new Date(baseMs + 8 * 3600000);
    const hour = macau.getUTCHours();
    const minute = macau.getUTCMinutes();
    const timeStr = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
    const open = hour >= cfg.openStartHour && hour < cfg.openEndHour;
    return {
      open: open,
      forced: false,
      hour: hour,
      minute: minute,
      timeStr: timeStr,
      windowStr: String(cfg.openStartHour).padStart(2, '0') + ':00–' + String(cfg.openEndHour).padStart(2, '0') + ':00',
    };
  }

  function getOrCreateCodename() {
    try {
      if (root.sessionStorage) {
        const existing = root.sessionStorage.getItem(CODENAME_STORAGE_KEY);
        if (existing && existing.length >= 4 && existing.length <= 24) return existing;
      }
    } catch (_) {}
    const adj = CODENAME_ADJECTIVES[Math.floor(Math.random() * CODENAME_ADJECTIVES.length)];
    const noun = CODENAME_NOUNS[Math.floor(Math.random() * CODENAME_NOUNS.length)];
    const tag = String(1000 + Math.floor(Math.random() * 9000));
    const code = `${adj}${noun}#${tag}`;
    try {
      if (root.sessionStorage) root.sessionStorage.setItem(CODENAME_STORAGE_KEY, code);
    } catch (_) {}
    return code;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // State
  let initialized = false;
  let opts = {};
  let clientId = 'c_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
  let myCodename = getOrCreateCodename();
  let state = 'IDLE'; // IDLE | SEEKING | MATCH_FOUND | IN_MATCH
  let userDismissedPrompt = false;

  let matchInfo = null; // { matchId, role: 'host'|'guest', oppCodename, oppId, transport }
  let localAccepted = false;
  let remoteAccepted = false;
  let foundCountdownId = null;
  let foundAcceptWaitId = null;
  let heartbeatId = null;
  let peerAliveTs = 0;
  let pendingGameMessages = [];
  const seenMsgIds = new Set();
  let msgSeq = 0;

  // Transport handles
  let bc = null;
  let lsFallbackListener = null;
  let seekBroadcastTimer = null;
  let offerTimeoutTimer = null;
  let pendingOfferMatchId = null;

  let peerInstance = null;
  let peerConn = null;
  let peerLoadPromise = null;
  let peerFallbackTimer = null;
  let peerBrokerReady = false;
  let peerRescanTimer = null;
  let peerProbeTimers = [];

  let wsConn = null;

  let mqttClient = null;
  let mqttLoadPromise = null;
  let mqttReady = false;
  let mqttSeekTimer = null;
  let mqttOfferTimer = null;
  let pendingMqttOfferId = null;

  // UI elements
  let uiRoot = null;

  function ensureUI() {
    if (uiRoot) return;
    uiRoot = doc.createElement('div');
    uiRoot.id = 'mp-pvp-ui-root';
    uiRoot.innerHTML = `
      <div id="mp-status-pill" class="mp-status-pill mp-hidden"></div>

      <div id="mp-optin-modal" class="mp-modal-backdrop mp-hidden" role="dialog" aria-modal="true">
        <div class="mp-modal-card">
          <div class="mp-badge">⚔️ A11 匿名網絡對戰 · 08:00–20:00</div>
          <h3 class="mp-modal-title">是否接受網絡對戰配對？</h3>
          <p id="mp-optin-desc" class="mp-modal-desc"></p>
          <div class="mp-codename-box">
            <div class="mp-codename-row">
              <span>🎭 你的匿名代號</span>
              <span id="mp-optin-codename" class="mp-codename-val"></span>
            </div>
            <div style="font-size:0.78rem;color:#94a3b8;text-align:left;">🔒 雙向嚴格匿名：對戰雙方僅顯示代號，不會透露真實姓名、班別或座號。</div>
          </div>
          <div class="mp-btn-row">
            <button id="mp-optin-yes" type="button" class="mp-btn mp-btn-yes" data-choice="Y">✅ Y · 接受並背景配對</button>
            <button id="mp-optin-no" type="button" class="mp-btn mp-btn-no" data-choice="N">❌ N · 暫不聯機</button>
          </div>
        </div>
      </div>

      <div id="mp-found-modal" class="mp-modal-backdrop mp-hidden" role="dialog" aria-modal="true">
        <div class="mp-modal-card">
          <div class="mp-badge">⚡ 配對成功 · 單機已暫停</div>
          <h3 class="mp-modal-title">發現線上對手！是否進入對戰？</h3>
          <div class="mp-codename-box">
            <div class="mp-codename-row">
              <span>🟢 你的代號</span>
              <span id="mp-found-my-code" class="mp-codename-val"></span>
            </div>
            <div class="mp-codename-row">
              <span>🟣 對手代號</span>
              <span id="mp-found-opp-code" class="mp-codename-opp"></span>
            </div>
          </div>
          <div id="mp-found-countdown" class="mp-countdown-ring">5</div>
          <p id="mp-found-status" class="mp-modal-desc">倒數 <strong id="mp-found-sec">5</strong> 秒後將自動預設接受並進入對戰模式…</p>
          <div class="mp-btn-row">
            <button id="mp-found-yes" type="button" class="mp-btn mp-btn-yes" data-choice="Y">✅ Y · 立即進入對戰</button>
            <button id="mp-found-no" type="button" class="mp-btn mp-btn-no" data-choice="N">❌ N · 拒絕返回單機</button>
          </div>
        </div>
      </div>

      <div id="mp-draw-overlay" class="mp-modal-backdrop mp-hidden">
        <div class="mp-modal-card">
          <div class="mp-badge">🎲 回合制先手抽籤</div>
          <div class="mp-draw-spinner">🪙</div>
          <h3 id="mp-draw-title" class="mp-modal-title">正在公平抽籤決定先手…</h3>
          <p id="mp-draw-desc" class="mp-modal-desc"></p>
        </div>
      </div>

      <div id="mp-vs-hud" class="mp-vs-hud mp-hidden">
        <div class="mp-hud-side">
          <span class="mp-hud-name mp-hud-me" id="mp-hud-me-name">你</span>
          <span class="mp-hud-score" id="mp-hud-me-score">0</span>
        </div>
        <div class="mp-hud-center">
          <span id="mp-hud-status">⚔️ 對戰中</span>
          <span id="mp-hud-timer" class="mp-hidden"></span>
        </div>
        <div class="mp-hud-side">
          <span class="mp-hud-score" id="mp-hud-opp-score">0</span>
          <span class="mp-hud-name mp-hud-opp" id="mp-hud-opp-name">對手</span>
        </div>
        <button id="mp-hud-exit" type="button" class="mp-hud-exit">退出對戰</button>
      </div>

      <div id="mp-result-overlay" class="mp-modal-backdrop mp-hidden" role="dialog" aria-modal="true">
        <div class="mp-modal-card">
          <div class="mp-badge">🏁 網絡對戰結算</div>
          <h3 id="mp-res-title" class="mp-modal-title"></h3>
          <p id="mp-res-subtitle" class="mp-modal-desc"></p>
          <div class="mp-codename-box">
            <div class="mp-codename-row">
              <span id="mp-res-my-label" class="mp-codename-val"></span>
              <span id="mp-res-my-score" class="mp-hud-score"></span>
            </div>
            <div class="mp-codename-row">
              <span id="mp-res-opp-label" class="mp-codename-opp"></span>
              <span id="mp-res-opp-score" class="mp-hud-score"></span>
            </div>
          </div>
          <div class="mp-btn-row">
            <button id="mp-res-rematch" type="button" class="mp-btn mp-btn-primary">🔄 重新配對</button>
            <button id="mp-res-single" type="button" class="mp-btn mp-btn-no">🎮 返回單機</button>
          </div>
        </div>
      </div>
    `;
    doc.body.appendChild(uiRoot);

    doc.getElementById('mp-optin-yes').addEventListener('click', function () { acceptOptIn(); });
    doc.getElementById('mp-optin-no').addEventListener('click', function () { declineOptIn(); });
    doc.getElementById('mp-found-yes').addEventListener('click', function () { confirmMatchChoice(true); });
    doc.getElementById('mp-found-no').addEventListener('click', function () { confirmMatchChoice(false); });
    doc.getElementById('mp-hud-exit').addEventListener('click', function () {
      leaveMatch(true);
    });

    root.addEventListener('keydown', function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      const k = String(e.key || '').toUpperCase();
      if (k !== 'Y' && k !== 'N') return;
      const optModal = doc.getElementById('mp-optin-modal');
      if (optModal && !optModal.classList.contains('mp-hidden')) {
        e.preventDefault();
        if (k === 'Y') acceptOptIn(); else declineOptIn();
        return;
      }
      const foundModal = doc.getElementById('mp-found-modal');
      if (foundModal && !foundModal.classList.contains('mp-hidden')) {
        e.preventDefault();
        if (k === 'Y') confirmMatchChoice(true); else confirmMatchChoice(false);
      }
    });
  }

  function renderPill() {
    if (!uiRoot || isDemoMode()) return;
    const pill = doc.getElementById('mp-status-pill');
    if (!pill) return;
    pill.onclick = null;
    pill.style.cursor = '';
    const openSt = isOpenNow();

    if (state === 'IN_MATCH' || state === 'MATCH_FOUND') {
      pill.classList.add('mp-hidden');
      return;
    }

    pill.classList.remove('mp-hidden', 'seeking', 'closed');
    if (!openSt.open) {
      pill.classList.add('closed');
      pill.innerHTML = `<span class="mp-moon" style="cursor:pointer">🌙 對戰開放 ${openSt.windowStr}</span>`;
      pill.style.pointerEvents = 'auto';
      pill.style.cursor = 'pointer';
      pill.onclick = function () { promptForceCode(); };
      return;
    }

    if (state === 'SEEKING') {
      pill.classList.add('seeking');
      const statusLabel = (mqttReady || peerBrokerReady) ? '🔍 配對中 (已連線)…' : '🔍 配對中…';
      pill.innerHTML = `<span>${statusLabel} | ${esc(myCodename)}</span><button id="mp-pill-cancel" type="button" class="mp-pill-btn cancel">取消</button>`;
      const cancelBtn = doc.getElementById('mp-pill-cancel');
      if (cancelBtn) cancelBtn.addEventListener('click', function () { stopSeeking(); });
    } else {
      pill.innerHTML = `<span>⚔️ ${esc(myCodename)}</span><button id="mp-pill-seek" type="button" class="mp-pill-btn">開啟對戰</button>`;
      const seekBtn = doc.getElementById('mp-pill-seek');
      if (seekBtn) seekBtn.addEventListener('click', function () { promptOptIn(true); });
    }
  }

  function promptForceCode() {
    const code = root.prompt('現為非對戰時段。請輸入對戰密碼以強制配對：');
    if (code == null) return;
    if (String(code).trim().toUpperCase() === 'G0') {
      try { root.sessionStorage.setItem('MP_PVP_FORCE_OPEN', '1'); } catch (_) {}
      root.__NET_FORCE_OPEN__ = true;
      renderPill();
      promptOptIn(true);
    } else {
      root.alert('密碼錯誤');
    }
  }

  function promptOptIn(manualReopen) {
    if (isDemoMode()) return false;
    const openSt = isOpenNow();
    if (!openSt.open) {
      renderPill();
      return false;
    }
    if (state === 'SEEKING' || state === 'MATCH_FOUND' || state === 'IN_MATCH') return false;
    if (!manualReopen && userDismissedPrompt) return false;

    ensureUI();
    const isAnnivImmediate = getUrlParam('promptNet') === '1';
    const descEl = doc.getElementById('mp-optin-desc');
    if (descEl) {
      descEl.textContent = isAnnivImmediate
        ? '歡迎來到 29 週年校慶對戰！選擇「Y 接受」後可先進行單機遊戲，系統會在背景自動配對；找到對手後將立即暫停單機並倒數 5 秒進入對戰。'
        : '單機遊玩期間系統可在背景為你尋找線上對手。配對成功後會立即暫停單機，並於 5 秒倒數後進入匿名對戰。';
    }
    doc.getElementById('mp-optin-codename').textContent = myCodename;
    doc.getElementById('mp-optin-modal').classList.remove('mp-hidden');
    return true;
  }

  function acceptOptIn() {
    const modal = doc.getElementById('mp-optin-modal');
    if (modal) modal.classList.add('mp-hidden');
    startSeeking();
  }

  function declineOptIn() {
    userDismissedPrompt = true;
    const modal = doc.getElementById('mp-optin-modal');
    if (modal) modal.classList.add('mp-hidden');
    renderPill();
  }

  // =========================================================================
  // Transports: Tier 1 (BroadcastChannel/localStorage), Tier 2 (PeerJS), Tier 3 (WS)
  // =========================================================================
  function getTransportMode() {
    const t = String(getUrlParam('netTransport') || '').toLowerCase();
    if (t === 'local') return 'local';
    if (t === 'peerjs-only') return 'peerjs-only';
    if (t === 'mqtt-only') return 'mqtt-only';
    return 'auto';
  }

  function sendLocalSignal(payload) {
    const mid = payload._mid || (clientId + '_' + (++msgSeq));
    const msg = Object.assign({}, payload, { _cid: clientId, _gid: opts.gameId, _ts: Date.now(), _mid: mid });
    if (bc) {
      try { bc.postMessage(msg); } catch (_) {}
    } else {
      try {
        if (root.localStorage) {
          const lsKey = 'MP_PVP_SIG_' + opts.gameId;
          root.localStorage.setItem(lsKey, JSON.stringify(msg));
        }
      } catch (_) {}
    }
  }

  function handleLocalSignal(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg._cid === clientId || msg._gid !== opts.gameId) return;
    if (msg._mid) {
      if (seenMsgIds.has(msg._mid)) return;
      seenMsgIds.add(msg._mid);
      if (seenMsgIds.size > 400) {
        const first = seenMsgIds.values().next().value;
        seenMsgIds.delete(first);
      }
    }

    if (msg.kind === 'SEEK' && state === 'SEEKING') {
      if (pendingOfferMatchId) return;
      // Deterministic tie-breaker: smaller clientId acts as Host
      if (clientId < msg._cid) {
        const mId = 'BC_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        pendingOfferMatchId = mId;
        if (offerTimeoutTimer) clearTimeout(offerTimeoutTimer);
        offerTimeoutTimer = setTimeout(function () {
          pendingOfferMatchId = null;
        }, 2500);
        sendLocalSignal({
          kind: 'PAIR_OFFER',
          matchId: mId,
          hostId: clientId,
          hostCodename: myCodename,
          guestId: msg._cid,
          guestCodename: msg.codename,
        });
      }
      return;
    }

    if (msg.kind === 'PAIR_OFFER' && msg.guestId === clientId && state === 'SEEKING') {
      sendLocalSignal({
        kind: 'PAIR_ACK',
        matchId: msg.matchId,
        hostId: msg.hostId,
        guestId: clientId,
        guestCodename: myCodename,
      });
      onPaired({
        matchId: msg.matchId,
        role: 'guest',
        oppId: msg.hostId,
        oppCodename: msg.hostCodename,
        transport: 'local',
      });
      return;
    }

    if (msg.kind === 'PAIR_ACK' && msg.hostId === clientId && msg.matchId === pendingOfferMatchId && state === 'SEEKING') {
      pendingOfferMatchId = null;
      if (offerTimeoutTimer) { clearTimeout(offerTimeoutTimer); offerTimeoutTimer = null; }
      onPaired({
        matchId: msg.matchId,
        role: 'host',
        oppId: msg.guestId,
        oppCodename: msg.guestCodename,
        transport: 'local',
      });
      return;
    }

    if (!matchInfo || matchInfo.transport !== 'local' || msg.matchId !== matchInfo.matchId) return;
    handleTransportPacket(msg);
  }

  function setupLocalTransport() {
    teardownLocalTransport();
    const channelName = 'mp29_pvp_' + opts.gameId;
    if (typeof root.BroadcastChannel === 'function') {
      bc = new root.BroadcastChannel(channelName);
      bc.onmessage = function (e) {
        handleLocalSignal(e && e.data);
      };
    }
    const lsKey = 'MP_PVP_SIG_' + opts.gameId;
    lsFallbackListener = function (e) {
      if (e.key !== lsKey || !e.newValue) return;
      try { handleLocalSignal(JSON.parse(e.newValue)); } catch (_) {}
    };
    root.addEventListener('storage', lsFallbackListener);

    sendLocalSignal({ kind: 'SEEK', codename: myCodename });
    seekBroadcastTimer = setInterval(function () {
      if (state === 'SEEKING') {
        sendLocalSignal({ kind: 'SEEK', codename: myCodename });
      }
    }, 700);
  }

  function teardownLocalTransport() {
    if (seekBroadcastTimer) { clearInterval(seekBroadcastTimer); seekBroadcastTimer = null; }
    if (offerTimeoutTimer) { clearTimeout(offerTimeoutTimer); offerTimeoutTimer = null; }
    pendingOfferMatchId = null;
    if (bc) { try { bc.close(); } catch (_) {} bc = null; }
    if (lsFallbackListener) {
      root.removeEventListener('storage', lsFallbackListener);
      lsFallbackListener = null;
    }
  }

  // Tier 2: PeerJS Cloud P2P
  function loadPeerJS() {
    if (root.Peer) return Promise.resolve(root.Peer);
    if (peerLoadPromise) return peerLoadPromise;
    peerLoadPromise = new Promise(function (resolve, reject) {
      let idx = 0;
      function tryNext() {
        if (root.Peer) { resolve(root.Peer); return; }
        if (idx >= PEERJS_CDNS.length) {
          peerLoadPromise = null;
          reject(new Error('PeerJS load failed from all CDNs'));
          return;
        }
        const s = doc.createElement('script');
        s.src = PEERJS_CDNS[idx++];
        s.async = true;
        s.onload = function () {
          if (root.Peer) resolve(root.Peer);
          else tryNext();
        };
        s.onerror = function () { tryNext(); };
        doc.head.appendChild(s);
      }
      tryNext();
    });
    return peerLoadPromise;
  }

  function addPeerTimer(id) {
    peerProbeTimers.push(id);
    return id;
  }

  function clearPeerTimers() {
    if (peerFallbackTimer) { clearTimeout(peerFallbackTimer); peerFallbackTimer = null; }
    if (peerRescanTimer) { clearInterval(peerRescanTimer); peerRescanTimer = null; }
    peerProbeTimers.forEach(function (id) { clearTimeout(id); });
    peerProbeTimers = [];
  }

  function teardownPeerJS() {
    clearPeerTimers();
    peerBrokerReady = false;
    if (peerConn) { try { peerConn.close(); } catch (_) {} peerConn = null; }
    if (peerInstance) { try { peerInstance.destroy(); } catch (_) {} peerInstance = null; }
  }

  function startPeerJSLobby() {
    const cfg = getCfg();
    peerBrokerReady = false;
    loadPeerJS().then(function (PeerCtor) {
      if (state !== 'SEEKING') return;
      trySlot(PeerCtor, 0, cfg.peerSlotCount);
    }).catch(function () {
      // PeerJS unreachable (e.g. offline/sandbox); local & WS fallback still operate
    });
  }

  function getSlotId(slotIdx) {
    return `mp29-v1-${String(opts.gameId).replace(/[^a-zA-Z0-9_-]/g, '')}-slot-${slotIdx}`;
  }

  function trySlot(PeerCtor, slotIdx, maxSlots) {
    if (state !== 'SEEKING') return;
    if (slotIdx >= maxSlots) {
      addPeerTimer(setTimeout(function () {
        if (state === 'SEEKING') trySlot(PeerCtor, 0, maxSlots);
      }, 2000));
      return;
    }
    const slotId = getSlotId(slotIdx);
    let p;
    try {
      p = new PeerCtor(slotId, PEER_CONFIG);
    } catch (_) {
      return;
    }
    peerInstance = p;
    let handedOff = false;

    const hostOpenTimer = addPeerTimer(setTimeout(function () {
      if (state === 'SEEKING' && !handedOff && !p.open) {
        try { p.destroy(); } catch (_) {}
        trySlot(PeerCtor, slotIdx + 1, maxSlots);
      }
    }, 6000));

    p.on('open', function () {
      clearTimeout(hostOpenTimer);
      if (state !== 'SEEKING') { try { p.destroy(); } catch (_) {} return; }
      peerBrokerReady = true;
      renderPill();

      if (slotIdx > 0 && !peerRescanTimer) {
        peerRescanTimer = setInterval(function () {
          if (state !== 'SEEKING' || handedOff) {
            clearInterval(peerRescanTimer);
            peerRescanTimer = null;
            return;
          }
          probeLowerSlots(PeerCtor, slotIdx, function () {
            handedOff = true;
            try { p.destroy(); } catch (_) {}
          });
        }, 5000);
      }

      p.on('connection', function (conn) {
        conn.on('data', function (data) {
          if (!data || typeof data !== 'object') return;
          if (data.kind === 'PAIR_PROBE') {
            if (state === 'SEEKING' && !handedOff) {
              handedOff = true;
              clearPeerTimers();
              const mId = 'P2P_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
              peerConn = conn;
              bindPeerConn(conn, mId);
              const sendAccepted = function () {
                try {
                  conn.send({
                    kind: 'PAIR_ACCEPTED',
                    matchId: mId,
                    hostCodename: myCodename,
                    hostId: clientId,
                  });
                } catch (_) {}
              };
              if (conn.open) sendAccepted();
              else conn.on('open', sendAccepted);
              onPaired({
                matchId: mId,
                role: 'host',
                oppId: data.clientId || 'peer',
                oppCodename: data.codename || '匿名對手',
                transport: 'peerjs',
              });
            } else {
              try { conn.send({ kind: 'PAIR_BUSY' }); } catch (_) {}
              setTimeout(function () { try { conn.close(); } catch (_) {} }, 200);
            }
          }
        });
      });
    });

    p.on('error', function (err) {
      clearTimeout(hostOpenTimer);
      if (state !== 'SEEKING' || handedOff) return;
      if (err && err.type === 'unavailable-id') {
        try { p.destroy(); } catch (_) {}
        connectAsGuestToSlot(PeerCtor, slotId, slotIdx, maxSlots);
      } else {
        try { p.destroy(); } catch (_) {}
        addPeerTimer(setTimeout(function () {
          if (state === 'SEEKING') trySlot(PeerCtor, slotIdx + 1, maxSlots);
        }, 600));
      }
    });
  }

  function probeLowerSlots(PeerCtor, mySlotIdx, onClaimed) {
    if (state !== 'SEEKING') return;
    let probePeer;
    try {
      probePeer = new PeerCtor(PEER_CONFIG);
    } catch (_) {
      return;
    }
    let finished = false;
    const overallTimer = addPeerTimer(setTimeout(function () {
      if (!finished) {
        finished = true;
        try { probePeer.destroy(); } catch (_) {}
      }
    }, 4200));

    probePeer.on('open', function () {
      if (state !== 'SEEKING' || finished) {
        clearTimeout(overallTimer);
        try { probePeer.destroy(); } catch (_) {}
        return;
      }
      let checkIdx = 0;
      function tryNextLower() {
        if (finished || state !== 'SEEKING' || checkIdx >= mySlotIdx) {
          finished = true;
          clearTimeout(overallTimer);
          try { probePeer.destroy(); } catch (_) {}
          return;
        }
        const targetId = getSlotId(checkIdx++);
        const conn = probePeer.connect(targetId, { reliable: true, serialization: 'json' });
        const stepTimer = addPeerTimer(setTimeout(function () {
          try { conn.close(); } catch (_) {}
          tryNextLower();
        }, 2500));
        conn.on('open', function () {
          try {
            conn.send({ kind: 'PAIR_PROBE', gameId: opts.gameId, clientId: clientId, codename: myCodename });
          } catch (_) {}
        });
        conn.on('data', function (data) {
          if (!data || typeof data !== 'object') return;
          if (data.kind === 'PAIR_ACCEPTED' && !finished && state === 'SEEKING') {
            finished = true;
            clearTimeout(stepTimer);
            clearTimeout(overallTimer);
            clearPeerTimers();
            if (typeof onClaimed === 'function') onClaimed();
            peerInstance = probePeer;
            peerConn = conn;
            bindPeerConn(conn, data.matchId);
            onPaired({
              matchId: data.matchId,
              role: 'guest',
              oppId: data.hostId || 'host',
              oppCodename: data.hostCodename || '匿名對手',
              transport: 'peerjs',
            });
          } else if (data.kind === 'PAIR_BUSY') {
            clearTimeout(stepTimer);
            try { conn.close(); } catch (_) {}
            tryNextLower();
          }
        });
        conn.on('error', function () {
          clearTimeout(stepTimer);
          tryNextLower();
        });
      }
      tryNextLower();
    });
    probePeer.on('error', function () {
      if (!finished) {
        finished = true;
        clearTimeout(overallTimer);
        try { probePeer.destroy(); } catch (_) {}
      }
    });
  }

  function connectAsGuestToSlot(PeerCtor, slotId, slotIdx, maxSlots) {
    if (state !== 'SEEKING') return;
    let guestPeer;
    try {
      guestPeer = new PeerCtor(PEER_CONFIG);
    } catch (_) {
      return;
    }
    peerInstance = guestPeer;
    let settled = false;
    let dcTimeout = null;

    const openTimeout = addPeerTimer(setTimeout(function () {
      if (settled) return;
      settled = true;
      try { guestPeer.destroy(); } catch (_) {}
      if (state === 'SEEKING') trySlot(PeerCtor, slotIdx + 1, maxSlots);
    }, 6000));

    function failAndAdvance(nextIdx) {
      if (settled) return;
      settled = true;
      clearTimeout(openTimeout);
      if (dcTimeout) clearTimeout(dcTimeout);
      try { guestPeer.destroy(); } catch (_) {}
      if (state === 'SEEKING') trySlot(PeerCtor, nextIdx, maxSlots);
    }

    guestPeer.on('open', function () {
      clearTimeout(openTimeout);
      if (state !== 'SEEKING' || settled) {
        try { guestPeer.destroy(); } catch (_) {}
        return;
      }
      peerBrokerReady = true;
      renderPill();

      dcTimeout = addPeerTimer(setTimeout(function () {
        failAndAdvance(slotIdx + 1);
      }, 8000));

      const conn = guestPeer.connect(slotId, { reliable: true, serialization: 'json' });
      conn.on('open', function () {
        try {
          conn.send({ kind: 'PAIR_PROBE', gameId: opts.gameId, clientId: clientId, codename: myCodename });
        } catch (_) {}
      });
      conn.on('data', function (data) {
        if (!data || typeof data !== 'object') return;
        if (data.kind === 'PAIR_ACCEPTED' && !settled && state === 'SEEKING') {
          settled = true;
          clearTimeout(openTimeout);
          clearTimeout(dcTimeout);
          clearPeerTimers();
          peerConn = conn;
          bindPeerConn(conn, data.matchId);
          onPaired({
            matchId: data.matchId,
            role: 'guest',
            oppId: data.hostId || 'host',
            oppCodename: data.hostCodename || '匿名對手',
            transport: 'peerjs',
          });
        } else if (data.kind === 'PAIR_BUSY' && !settled) {
          try { conn.close(); } catch (_) {}
          failAndAdvance(slotIdx + 1);
        }
      });
      conn.on('error', function () {
        failAndAdvance(slotIdx + 1);
      });
    });

    guestPeer.on('error', function (err) {
      if (err && err.type === 'peer-unavailable') {
        failAndAdvance(slotIdx + 1);
      } else {
        failAndAdvance(slotIdx + 1);
      }
    });
  }

  function bindPeerConn(conn, mId) {
    conn.on('data', function (data) {
      if (!data || typeof data !== 'object') return;
      if (!matchInfo || matchInfo.matchId !== mId) return;
      handleTransportPacket(data);
    });
    conn.on('close', function () {
      if (matchInfo && matchInfo.matchId === mId && (state === 'MATCH_FOUND' || state === 'IN_MATCH')) {
        handlePeerDisconnected();
      }
    });
  }

  // Tier 2B: Built-in Zero-Config WSS MQTT Relay (solves iOS WebKit LAN masking & 4G/5G CGNAT)
  function getMqttLobbyTopic() {
    return 'sunwah29/mp/v2/lobby/' + String(opts.gameId || 'game').replace(/[^a-zA-Z0-9_-]/g, '');
  }

  function getMqttMatchTopic(mId) {
    return 'sunwah29/mp/v2/match/' + String(mId || '');
  }

  function loadMQTT() {
    if (root.mqtt && typeof root.mqtt.connect === 'function') return Promise.resolve(root.mqtt);
    if (mqttLoadPromise) return mqttLoadPromise;
    mqttLoadPromise = new Promise(function (resolve, reject) {
      let idx = 0;
      function tryNext() {
        if (root.mqtt && typeof root.mqtt.connect === 'function') { resolve(root.mqtt); return; }
        if (idx >= MQTT_CDNS.length) {
          mqttLoadPromise = null;
          reject(new Error('MQTT load failed from all CDNs'));
          return;
        }
        const s = doc.createElement('script');
        s.src = MQTT_CDNS[idx++];
        s.async = true;
        s.onload = function () {
          if (root.mqtt && typeof root.mqtt.connect === 'function') resolve(root.mqtt);
          else tryNext();
        };
        s.onerror = function () { tryNext(); };
        doc.head.appendChild(s);
      }
      tryNext();
    });
    return mqttLoadPromise;
  }

  function teardownMQTT() {
    if (mqttSeekTimer) { clearInterval(mqttSeekTimer); mqttSeekTimer = null; }
    if (mqttOfferTimer) { clearTimeout(mqttOfferTimer); mqttOfferTimer = null; }
    pendingMqttOfferId = null;
    mqttReady = false;
    if (mqttClient) {
      try { mqttClient.end(true); } catch (_) {}
      mqttClient = null;
    }
  }

  function publishMqtt(topic, payload, qos) {
    if (!mqttClient || !mqttClient.connected) return;
    const mid = payload._mid || (clientId + '_mq_' + (++msgSeq));
    const msg = Object.assign({}, payload, { _cid: clientId, _gid: opts.gameId, _ts: Date.now(), _mid: mid });
    try {
      mqttClient.publish(topic, JSON.stringify(msg), { qos: qos || 0 });
    } catch (_) {}
  }

  function startMQTTLobby() {
    teardownMQTT();
    loadMQTT().then(function (mqttLib) {
      if (state !== 'SEEKING') return;
      connectMqttBroker(mqttLib, 0);
    }).catch(function () {});
  }

  function connectMqttBroker(mqttLib, brokerIdx) {
    if (state !== 'SEEKING' || brokerIdx >= MQTT_BROKERS.length) return;
    const brokerUrl = MQTT_BROKERS[brokerIdx];
    let client;
    try {
      client = mqttLib.connect(brokerUrl, {
        connectTimeout: 5500,
        reconnectPeriod: 2000,
        clean: true,
        clientId: 'mp29_' + clientId.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 18),
      });
    } catch (_) {
      connectMqttBroker(mqttLib, brokerIdx + 1);
      return;
    }
    mqttClient = client;
    let openedOnce = false;
    const fallbackBrokerTimer = setTimeout(function () {
      if (!openedOnce && mqttClient === client && state === 'SEEKING') {
        try { client.end(true); } catch (_) {}
        mqttClient = null;
        connectMqttBroker(mqttLib, brokerIdx + 1);
      }
    }, 5800);

    const lobbyTopic = getMqttLobbyTopic();

    client.on('connect', function () {
      openedOnce = true;
      clearTimeout(fallbackBrokerTimer);
      if (mqttClient !== client || (state !== 'SEEKING' && !(matchInfo && matchInfo.transport === 'mqtt'))) {
        try { client.end(true); } catch (_) {}
        return;
      }
      mqttReady = true;
      renderPill();
      if (state === 'SEEKING') {
        client.subscribe(lobbyTopic, { qos: 0 }, function (err) {
          if (err || state !== 'SEEKING' || mqttClient !== client) return;
          publishMqtt(lobbyTopic, { kind: 'MQTT_SEEK', codename: myCodename }, 0);
          if (mqttSeekTimer) clearInterval(mqttSeekTimer);
          mqttSeekTimer = setInterval(function () {
            if (state === 'SEEKING' && mqttClient === client) {
              publishMqtt(lobbyTopic, { kind: 'MQTT_SEEK', codename: myCodename }, 0);
            }
          }, 900);
        });
      } else if (matchInfo && matchInfo.transport === 'mqtt') {
        client.subscribe(getMqttMatchTopic(matchInfo.matchId), { qos: 1 });
      }
    });

    client.on('message', function (topic, rawBuf) {
      if (mqttClient !== client) return;
      let msg = null;
      try { msg = JSON.parse(rawBuf.toString()); } catch (_) { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg._cid === clientId || msg._gid !== opts.gameId) return;
      if (msg._mid) {
        if (seenMsgIds.has(msg._mid)) return;
        seenMsgIds.add(msg._mid);
        if (seenMsgIds.size > 400) {
          const first = seenMsgIds.values().next().value;
          seenMsgIds.delete(first);
        }
      }

      if (topic === lobbyTopic && state === 'SEEKING') {
        if (msg.kind === 'MQTT_SEEK') {
          if (pendingMqttOfferId) return;
          if (clientId < msg._cid) {
            const mId = 'MQ_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
            pendingMqttOfferId = mId;
            if (mqttOfferTimer) clearTimeout(mqttOfferTimer);
            mqttOfferTimer = setTimeout(function () {
              pendingMqttOfferId = null;
            }, 3500);
            client.subscribe(getMqttMatchTopic(mId), { qos: 1 }, function (err) {
              if (err || state !== 'SEEKING' || pendingMqttOfferId !== mId) return;
              publishMqtt(lobbyTopic, {
                kind: 'MQTT_OFFER',
                matchId: mId,
                hostId: clientId,
                hostCodename: myCodename,
                guestId: msg._cid,
                guestCodename: msg.codename,
              }, 1);
            });
          }
          return;
        }

        if (msg.kind === 'MQTT_OFFER' && msg.guestId === clientId) {
          const mTopic = getMqttMatchTopic(msg.matchId);
          client.subscribe(mTopic, { qos: 1 }, function (err) {
            if (err || state !== 'SEEKING') return;
            const ack = {
              kind: 'MQTT_ACK',
              matchId: msg.matchId,
              hostId: msg.hostId,
              guestId: clientId,
              guestCodename: myCodename,
            };
            publishMqtt(lobbyTopic, ack, 1);
            publishMqtt(mTopic, ack, 1);
            onPaired({
              matchId: msg.matchId,
              role: 'guest',
              oppId: msg.hostId,
              oppCodename: msg.hostCodename || '匿名對手',
              transport: 'mqtt',
            });
          });
          return;
        }

        if (msg.kind === 'MQTT_ACK' && msg.hostId === clientId && msg.matchId === pendingMqttOfferId) {
          pendingMqttOfferId = null;
          if (mqttOfferTimer) { clearTimeout(mqttOfferTimer); mqttOfferTimer = null; }
          onPaired({
            matchId: msg.matchId,
            role: 'host',
            oppId: msg.guestId,
            oppCodename: msg.guestCodename || '匿名對手',
            transport: 'mqtt',
          });
          return;
        }
      }

      if (matchInfo && matchInfo.transport === 'mqtt' && msg.matchId === matchInfo.matchId) {
        if (msg.kind === 'MQTT_ACK') return;
        handleTransportPacket(msg);
      }
    });
  }

  // Tier 3: Optional Cloudflare Worker WebSocket Relay
  function teardownWS() {
    if (wsConn) { try { wsConn.close(); } catch (_) {} wsConn = null; }
  }

  function startWSRelay() {
    const cfg = getCfg();
    if (!cfg.wsRelayUrl || state !== 'SEEKING') return;
    try {
      const sep = cfg.wsRelayUrl.includes('?') ? '&' : '?';
      const url = `${cfg.wsRelayUrl}${sep}gameId=${encodeURIComponent(opts.gameId)}&codename=${encodeURIComponent(myCodename)}&clientId=${encodeURIComponent(clientId)}`;
      const ws = new WebSocket(url);
      wsConn = ws;
      ws.onopen = function () {
        if (state === 'SEEKING') {
          ws.send(JSON.stringify({ type: 'SEEK' }));
        }
      };
      ws.onmessage = function (evt) {
        let msg = null;
        try { msg = JSON.parse(evt.data); } catch (_) { return; }
        if (!msg) return;
        if (msg.type === 'MATCHED' && state === 'SEEKING') {
          onPaired({
            matchId: msg.matchId,
            role: msg.role,
            oppId: 'ws-peer',
            oppCodename: msg.oppCodename || '匿名對手',
            transport: 'ws',
          });
          return;
        }
        if (msg.type === 'PEER_LEFT') {
          handlePeerDisconnected();
          return;
        }
        if (matchInfo && matchInfo.transport === 'ws') {
          handleTransportPacket(msg);
        }
      };
      ws.onclose = function () {
        if (matchInfo && matchInfo.transport === 'ws' && (state === 'MATCH_FOUND' || state === 'IN_MATCH')) {
          handlePeerDisconnected();
        }
      };
    } catch (_) {}
  }

  function sendRawPacket(packet) {
    if (!matchInfo) return;
    const msg = Object.assign({}, packet, { matchId: matchInfo.matchId, _cid: clientId, _gid: opts.gameId });
    if (matchInfo.transport === 'local') {
      sendLocalSignal(msg);
    } else if (matchInfo.transport === 'mqtt') {
      publishMqtt(getMqttMatchTopic(matchInfo.matchId), msg, 1);
    } else if (matchInfo.transport === 'peerjs' && peerConn) {
      try { peerConn.send(msg); } catch (_) {}
    } else if (matchInfo.transport === 'ws' && wsConn && wsConn.readyState === 1) {
      try { wsConn.send(JSON.stringify(msg)); } catch (_) {}
    }
  }

  function handleTransportPacket(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'HEARTBEAT') {
      peerAliveTs = Date.now();
      return;
    }
    if (msg.kind === 'MATCH_ACCEPT') {
      if (state !== 'MATCH_FOUND') return;
      remoteAccepted = true;
      tryEnterMatchIfReady();
      return;
    }
    if (msg.kind === 'MATCH_DECLINE' || msg.kind === 'MATCH_LEAVE') {
      handlePeerDisconnected();
      return;
    }
    if (msg.kind === 'GAME_MSG') {
      peerAliveTs = Date.now();
      if (state === 'MATCH_FOUND') {
        pendingGameMessages.push(msg);
        return;
      }
      if (state === 'IN_MATCH' && typeof opts.onMessage === 'function') {
        opts.onMessage(msg.type, msg.payload || {}, {
          fromRole: matchInfo && matchInfo.role === 'host' ? 'guest' : 'host',
          oppCodename: matchInfo && matchInfo.oppCodename,
        });
      }
    }
  }

  // =========================================================================
  // Matchmaking State Transitions
  // =========================================================================
  function startSeeking() {
    if (isDemoMode()) return;
    const openSt = isOpenNow();
    if (!openSt.open) { renderPill(); return; }

    cleanupMatchState();
    state = 'SEEKING';
    renderPill();

    const tMode = getTransportMode();
    if (tMode === 'local' || tMode === 'auto') {
      setupLocalTransport();
    }
    if (tMode === 'mqtt-only' || tMode === 'auto') {
      startMQTTLobby();
    }
    if (tMode === 'peerjs-only') {
      startPeerJSLobby();
    } else if (tMode === 'auto') {
      peerFallbackTimer = setTimeout(function () {
        if (state === 'SEEKING' && !mqttReady) {
          startPeerJSLobby();
          const cfg = getCfg();
          if (cfg.wsRelayUrl) {
            addPeerTimer(setTimeout(function () {
              if (state === 'SEEKING') startWSRelay();
            }, cfg.p2pFallbackMs));
          }
        }
      }, 5500);
    }
  }

  function stopSeeking() {
    cleanupAllTransports();
    state = 'IDLE';
    renderPill();
  }

  function cleanupAllTransports() {
    teardownLocalTransport();
    teardownMQTT();
    teardownPeerJS();
    teardownWS();
  }

  function cleanupMatchState() {
    if (foundCountdownId) { clearInterval(foundCountdownId); foundCountdownId = null; }
    if (foundAcceptWaitId) { clearTimeout(foundAcceptWaitId); foundAcceptWaitId = null; }
    if (heartbeatId) { clearInterval(heartbeatId); heartbeatId = null; }
    matchInfo = null;
    localAccepted = false;
    remoteAccepted = false;
    pendingGameMessages = [];
  }

  function onPaired(info) {
    if (state !== 'SEEKING') return;
    state = 'MATCH_FOUND';
    matchInfo = info;
    localAccepted = false;
    remoteAccepted = false;
    peerAliveTs = Date.now();

    // Cancel unused transports so we don't double-pair
    if (info.transport !== 'local') teardownLocalTransport();
    else {
      if (seekBroadcastTimer) { clearInterval(seekBroadcastTimer); seekBroadcastTimer = null; }
    }
    if (info.transport !== 'mqtt') teardownMQTT();
    else {
      if (mqttSeekTimer) { clearInterval(mqttSeekTimer); mqttSeekTimer = null; }
      if (mqttOfferTimer) { clearTimeout(mqttOfferTimer); mqttOfferTimer = null; }
      pendingMqttOfferId = null;
      if (mqttClient && mqttClient.connected) {
        try { mqttClient.unsubscribe(getMqttLobbyTopic()); } catch (_) {}
      }
    }
    if (info.transport !== 'peerjs') teardownPeerJS();
    if (info.transport !== 'ws') teardownWS();

    renderPill();

    // Immediately pause single-player game!
    if (typeof opts.onPauseSinglePlayer === 'function') {
      try { opts.onPauseSinglePlayer(); } catch (_) {}
    }

    ensureUI();
    doc.getElementById('mp-found-my-code').textContent = myCodename;
    doc.getElementById('mp-found-opp-code').textContent = info.oppCodename;

    const yesBtn = doc.getElementById('mp-found-yes');
    const noBtn = doc.getElementById('mp-found-no');
    if (yesBtn) yesBtn.disabled = false;
    if (noBtn) noBtn.disabled = false;

    const cfg = getCfg();
    let remain = Math.max(1, Math.round(cfg.acceptCountdownSec));
    const ringEl = doc.getElementById('mp-found-countdown');
    const statusEl = doc.getElementById('mp-found-status');
    if (ringEl) ringEl.textContent = String(remain);
    if (statusEl) statusEl.innerHTML = `倒數 <strong id="mp-found-sec">${remain}</strong> 秒後將自動預設接受並進入對戰模式…`;

    doc.getElementById('mp-found-modal').classList.remove('mp-hidden');

    if (foundCountdownId) clearInterval(foundCountdownId);
    foundCountdownId = setInterval(function () {
      if (state !== 'MATCH_FOUND') {
        clearInterval(foundCountdownId);
        foundCountdownId = null;
        return;
      }
      remain -= 1;
      if (remain <= 0) {
        clearInterval(foundCountdownId);
        foundCountdownId = null;
        if (ringEl) ringEl.textContent = '0';
        confirmMatchChoice(true);
      } else {
        if (ringEl) ringEl.textContent = String(remain);
        const secEl = doc.getElementById('mp-found-sec');
        if (secEl) secEl.textContent = String(remain);
      }
    }, 1000);
  }

  function confirmMatchChoice(accept) {
    if (state !== 'MATCH_FOUND') return;
    if (foundCountdownId) { clearInterval(foundCountdownId); foundCountdownId = null; }

    if (!accept) {
      sendRawPacket({ kind: 'MATCH_DECLINE' });
      doc.getElementById('mp-found-modal').classList.add('mp-hidden');
      cleanupAllTransports();
      cleanupMatchState();
      state = 'IDLE';
      userDismissedPrompt = true;
      renderPill();
      if (typeof opts.onResumeSinglePlayer === 'function') {
        try { opts.onResumeSinglePlayer(); } catch (_) {}
      }
      return;
    }

    localAccepted = true;
    const yesBtn = doc.getElementById('mp-found-yes');
    if (yesBtn) yesBtn.disabled = true;
    const statusEl = doc.getElementById('mp-found-status');
    if (statusEl && !remoteAccepted) {
      statusEl.textContent = '✅ 已接受！正在等待對手確認（最多 6 秒）…';
    }
    sendRawPacket({ kind: 'MATCH_ACCEPT' });
    if (!remoteAccepted) {
      if (foundAcceptWaitId) clearTimeout(foundAcceptWaitId);
      foundAcceptWaitId = setTimeout(function () {
        if (state === 'MATCH_FOUND' && !remoteAccepted) {
          handlePeerDisconnected();
        }
      }, 6500);
    }
    tryEnterMatchIfReady();
  }

  function tryEnterMatchIfReady() {
    if (state !== 'MATCH_FOUND' || !localAccepted || !remoteAccepted) return;
    if (foundAcceptWaitId) { clearTimeout(foundAcceptWaitId); foundAcceptWaitId = null; }
    doc.getElementById('mp-found-modal').classList.add('mp-hidden');
    state = 'IN_MATCH';
    peerAliveTs = Date.now();

    if (heartbeatId) clearInterval(heartbeatId);
    heartbeatId = setInterval(function () {
      if (state !== 'IN_MATCH') return;
      sendRawPacket({ kind: 'HEARTBEAT' });
      if (Date.now() - peerAliveTs > 15000) {
        handlePeerDisconnected();
      }
    }, 3000);

    showVsHud();
    if (typeof opts.onStartMatch === 'function') {
      opts.onStartMatch({
        matchId: matchInfo.matchId,
        role: matchInfo.role,
        myCodename: myCodename,
        oppCodename: matchInfo.oppCodename,
        transport: matchInfo.transport,
      });
    }
    if (pendingGameMessages.length > 0 && state === 'IN_MATCH' && typeof opts.onMessage === 'function') {
      const queued = pendingGameMessages.slice();
      pendingGameMessages = [];
      queued.forEach(function (m) {
        opts.onMessage(m.type, m.payload || {}, {
          fromRole: matchInfo && matchInfo.role === 'host' ? 'guest' : 'host',
          oppCodename: matchInfo && matchInfo.oppCodename,
        });
      });
    }
  }

  function handlePeerDisconnected() {
    const prevState = state;
    doc.getElementById('mp-found-modal').classList.add('mp-hidden');
    doc.getElementById('mp-draw-overlay').classList.add('mp-hidden');
    hideVsHud();
    cleanupAllTransports();
    cleanupMatchState();
    state = 'IDLE';
    renderPill();

    if (prevState === 'MATCH_FOUND') {
      if (typeof opts.onResumeSinglePlayer === 'function') {
        try { opts.onResumeSinglePlayer('對手已取消配對，已恢復單機模式'); } catch (_) {}
      }
    } else if (prevState === 'IN_MATCH') {
      if (typeof opts.onOpponentLeft === 'function') {
        try { opts.onOpponentLeft(); } catch (_) {}
      } else if (typeof opts.onExitToSinglePlayer === 'function') {
        try { opts.onExitToSinglePlayer(); } catch (_) {}
      }
    }
  }

  function showVsHud() {
    ensureUI();
    doc.getElementById('mp-hud-me-name').textContent = `你 (${myCodename})`;
    doc.getElementById('mp-hud-opp-name').textContent = `${matchInfo ? matchInfo.oppCodename : '對手'}`;
    doc.getElementById('mp-hud-me-score').textContent = '0';
    doc.getElementById('mp-hud-opp-score').textContent = '0';
    doc.getElementById('mp-hud-status').textContent = '⚔️ 對戰中';
    doc.getElementById('mp-hud-timer').classList.add('mp-hidden');
    doc.getElementById('mp-vs-hud').classList.remove('mp-hidden');
  }

  function hideVsHud() {
    const hud = doc.getElementById('mp-vs-hud');
    if (hud) hud.classList.add('mp-hidden');
  }

  function updateHud(info) {
    if (!uiRoot || state !== 'IN_MATCH') return;
    if (info.myScore !== undefined) doc.getElementById('mp-hud-me-score').textContent = String(info.myScore);
    if (info.oppScore !== undefined) doc.getElementById('mp-hud-opp-score').textContent = String(info.oppScore);
    if (info.statusText !== undefined) doc.getElementById('mp-hud-status').textContent = String(info.statusText);
    const timerEl = doc.getElementById('mp-hud-timer');
    if (info.timerText !== undefined && info.timerText !== null && info.timerText !== '') {
      timerEl.textContent = String(info.timerText);
      timerEl.classList.remove('mp-hidden');
    } else if (info.timerText === null) {
      timerEl.classList.add('mp-hidden');
    }
  }

  function showDrawOverlay(firstIsMe, myCode, oppCode, onDone) {
    ensureUI();
    const ov = doc.getElementById('mp-draw-overlay');
    const titleEl = doc.getElementById('mp-draw-title');
    const descEl = doc.getElementById('mp-draw-desc');
    titleEl.textContent = '正在公平抽籤決定先手…';
    descEl.textContent = `${myCode}  VS  ${oppCode}`;
    ov.classList.remove('mp-hidden');

    setTimeout(function () {
      titleEl.textContent = firstIsMe ? '🟢 抽籤結果：你先手！' : '🟣 抽籤結果：對手先手！';
      descEl.textContent = firstIsMe
        ? `本局由你（${myCode}）率先行動！`
        : `本局由對手（${oppCode}）率先行動！`;
    }, 650);

    setTimeout(function () {
      ov.classList.add('mp-hidden');
      if (typeof onDone === 'function') onDone();
    }, 1550);
  }

  // ---- Named PvP winner board: 5 slots per game, winner posts real name + game score ----
  const WINBOARD_KEY = 'MP_PVP_WINBOARD_V1';
  const WINBOARD_SIZE = 5;

  function getRealIdentity() {
    try {
      const c = JSON.parse(root.localStorage.getItem('SUNWAH29_CHALLENGER_V1') || 'null');
      if (c && c.displayName) return { name: String(c.displayName), classID: String(c.classID || '') };
    } catch (_) {}
    try {
      const s = root.GameBridge && root.GameBridge.getCurrentStudent && root.GameBridge.getCurrentStudent();
      if (s && s.name) return { name: String(s.name), classID: String(s.classID || '') };
    } catch (_) {}
    return null;
  }

  function readWinBoard(gameId) {
    try {
      const all = JSON.parse(root.localStorage.getItem(WINBOARD_KEY) || '{}');
      return Array.isArray(all[gameId]) ? all[gameId] : [];
    } catch (_) { return []; }
  }

  function recordPvpWin(gameId, score, timed) {
    const id = getRealIdentity();
    if (!id) return { board: readWinBoard(gameId), rank: -1, named: false };
    const entry = { name: id.name, classID: id.classID, score: Number.isFinite(score) ? score : 0, timed: !!timed, ts: Date.now() };
    const board = readWinBoard(gameId).concat([entry]);
    board.sort(function (a, b) { return (a.timed && b.timed ? a.score - b.score : b.score - a.score) || (a.ts - b.ts); });
    const top = board.slice(0, WINBOARD_SIZE);
    try {
      const all = JSON.parse(root.localStorage.getItem(WINBOARD_KEY) || '{}');
      all[gameId] = top;
      root.localStorage.setItem(WINBOARD_KEY, JSON.stringify(all));
    } catch (_) {}
    return { board: top, rank: top.indexOf(entry), named: true };
  }

  function renderWinBoard(gameId, rank) {
    const card = doc.querySelector('#mp-result-overlay .mp-modal-card');
    if (!card) return;
    let box = doc.getElementById('mp-winboard');
    if (!box) {
      box = doc.createElement('div');
      box.id = 'mp-winboard';
      box.style.cssText = 'margin:10px 0;padding:8px 10px;border:1px solid #FACC15;border-radius:10px;font-size:0.85rem;text-align:left;';
      const row = card.querySelector('.mp-btn-row');
      card.insertBefore(box, row);
    }
    const board = readWinBoard(gameId);
    let html = '<div style="color:#FACC15;font-weight:700;margin-bottom:4px;">🏆 聯機對戰實名榜 Top ' + WINBOARD_SIZE + '</div>';
    for (let i = 0; i < WINBOARD_SIZE; i++) {
      const e = board[i];
      const me = i === rank ? 'background:rgba(250,204,21,.2);' : '';
      html += '<div style="display:flex;justify-content:space-between;padding:2px 4px;' + me + '"><span>' + (i + 1) + '. ' +
        (e ? esc(e.name) + (e.classID ? ' (' + esc(e.classID) + ')' : '') : '— 虛位以待 —') + '</span><span>' + (e ? (e.timed ? 'WIN ' + esc(e.score) + 's' : esc(e.score)) : '') + '</span></div>';
    }
    box.innerHTML = html;
  }

  function showResult(res) {
    ensureUI();
    hideVsHud();
    let wbRank = -1;
    if (res.won) {
      const timed = res.winSeconds != null;
      const sc = Number(timed ? res.winSeconds : (res.score != null ? res.score : res.myScore));
      wbRank = recordPvpWin(opts.gameId, sc, timed).rank;
    }
    renderWinBoard(opts.gameId, wbRank);    const ov = doc.getElementById('mp-result-overlay');
    doc.getElementById('mp-res-title').textContent = res.title || (res.won ? '🏆 對戰勝利！' : (res.draw ? '🤝 旗鼓相當！' : '⚔️ 惜敗一局'));
    doc.getElementById('mp-res-subtitle').textContent = res.subtitle || '';
    doc.getElementById('mp-res-my-label').textContent = `🟢 你 (${myCodename})`;
    doc.getElementById('mp-res-my-score').textContent = String(res.myScore != null ? res.myScore : (res.won ? '勝' : '負'));
    doc.getElementById('mp-res-opp-label').textContent = `🟣 對手 (${(matchInfo && matchInfo.oppCodename) || res.oppCodename || '匿名對手'})`;
    doc.getElementById('mp-res-opp-score').textContent = String(res.oppScore != null ? res.oppScore : (res.won ? '負' : '勝'));

    const rematchBtn = doc.getElementById('mp-res-rematch');
    const singleBtn = doc.getElementById('mp-res-single');
    rematchBtn.onclick = function () {
      ov.classList.add('mp-hidden');
      leaveMatch(false);
      if (typeof res.onRematch === 'function') res.onRematch();
      startSeeking();
    };
    singleBtn.onclick = function () {
      ov.classList.add('mp-hidden');
      leaveMatch(true);
      if (typeof res.onReturnSingle === 'function') res.onReturnSingle();
    };
    ov.classList.remove('mp-hidden');
  }

  function send(type, payload) {
    if (state !== 'IN_MATCH') return false;
    sendRawPacket({ kind: 'GAME_MSG', type: type, payload: payload || {} });
    return true;
  }

  function leaveMatch(notifyExitCallback) {
    const wasActive = state === 'IN_MATCH' || state === 'MATCH_FOUND';
    if (wasActive && matchInfo) {
      sendRawPacket({ kind: 'MATCH_LEAVE' });
    }
    const resOv = doc.getElementById('mp-result-overlay');
    if (resOv) resOv.classList.add('mp-hidden');
    const drawOv = doc.getElementById('mp-draw-overlay');
    if (drawOv) drawOv.classList.add('mp-hidden');
    hideVsHud();
    cleanupAllTransports();
    cleanupMatchState();
    state = 'IDLE';
    renderPill();
    if (notifyExitCallback && typeof opts.onExitToSinglePlayer === 'function') {
      try { opts.onExitToSinglePlayer(); } catch (_) {}
    }
  }

  function init(options) {
    opts = options || {};
    if (isDemoMode()) return { disabled: true };
    initialized = true;
    ensureUI();
    renderPill();

    if (getUrlParam('promptNet') === '1') {
      setTimeout(function () {
        promptOptIn(false);
      }, 180);
    }

    root.addEventListener('beforeunload', function () {
      if (state === 'IN_MATCH' || state === 'MATCH_FOUND') {
        sendRawPacket({ kind: 'MATCH_LEAVE' });
      }
    });

    return api;
  }

  function onSinglePlayerStart() {
    if (!initialized || isDemoMode()) return;
    renderPill();
    if (state === 'IDLE' && !userDismissedPrompt && getUrlParam('promptNet') !== '1') {
      promptOptIn(false);
    }
  }

  const api = {
    init: init,
    onSinglePlayerStart: onSinglePlayerStart,
    promptOptIn: promptOptIn,
    startSeeking: startSeeking,
    stopSeeking: stopSeeking,
    send: send,
    updateHud: updateHud,
    showDrawOverlay: showDrawOverlay,
    showResult: showResult,
    getWinBoard: readWinBoard,
    leaveMatch: leaveMatch,
    isOpenNow: isOpenNow,
    getCodename: function () { return myCodename; },
    getState: function () { return state; },
    getMatchInfo: function () { return matchInfo ? Object.assign({}, matchInfo, { myCodename: myCodename }) : null; },
  };

  root.MathNetPVP = api;
})(typeof window !== 'undefined' ? window : globalThis);
