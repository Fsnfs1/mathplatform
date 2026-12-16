/**
 * core/telemetry.js
 * Phase 2: 3-Tier Silent Device Fingerprinting & Behavioral Telemetry Module.
 *
 * Tier 1 (Zero-Permission Persistent Device Profile — sent once per login as `device_profile`):
 *   - Dual-anchored persistent `deviceId` (localStorage + IndexedDB) + boot counter
 *   - Stable hardware/rendering `fpHash` (WebGL renderer/vendor + Canvas 2D hash + screen/DPR + cores/mem + TZ)
 *   - Split-screen / floating-window geometry (`isSplitScreen`, `availRatio`)
 *   - Multi-account same-device detection (`knownSids`, `multiAccountFlag`)
 *   - Network hints (`navigator.connection`), battery (if available), storage quota, automation flags (`webdriver`)
 *
 * Tier 2 (Behavioral & Anomaly Telemetry — throttled, batched via `MathCoreSync.recordAction`):
 *   - Global screen dwell time (`screen_dwell`) across all screens
 *   - Visibility / window blur / split-screen resize with exact `awayMs` (`focus_anomaly`)
 *   - Clipboard, contextmenu, print & screenshot hotkey detection during active quiz (`input_anomaly`)
 *   - Pointer/touch/keystroke biomechanics summary (`bio_summary`)
 *   - Monotonic clock vs wall-clock tampering detector (`clock_jump`)
 *
 * Tier 3 (Optional Non-Blocking Network Beacon — Macau/GREEN only, silent fail-open):
 *   - Lightweight public IP check (`network_beacon`) with 2.5s AbortController timeout
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./config.js'),
      require('./crypto.js'),
      require('./storage.js'),
      require('./sync.js'),
      require('./netwatch.js')
    );
  } else {
    root.MathCoreTelemetry = factory(
      root.MathCoreConfig,
      root.MathCoreCrypto,
      root.MathCoreStorage,
      root.MathCoreSync,
      root.MathCoreNetwatch
    );
  }
})(
  typeof globalThis !== 'undefined' ? globalThis : window,
  function (CONFIG, CRYPTO, STORAGE, SYNC, NETWATCH) {
    'use strict';

    const DEVICE_ID_KEY = 'MP_V2_DEVICE_ID';
    const DEVICE_META_KEY = 'MP_V2_DEVICE_META';
    const DEVICE_ACCOUNTS_KEY = 'MP_V2_DEVICE_ACCOUNTS';
    const IDB_NAME = 'MP_V2_TELEMETRY_DB';
    const IDB_STORE = 'kv';

    let _initialized = false;
    let _deviceId = '';
    let _fpHash = '';
    let _lastProfile = null;
    let _profileSentForSid = '';
    let _sessionTelemetryId = 'ts_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);

    // Tier 2 state
    let _currentScreen = 'screen-gate';
    let _screenEnteredAt = Date.now();
    let _blurStartedAt = 0;
    let _hiddenStartedAt = 0;
    let _clockBaseWall = Date.now();
    let _clockBasePerf = typeof performance !== 'undefined' && performance.now ? performance.now() : 0;
    let _clockTimer = null;
    let _bioTimer = null;
    let _bioStats = createEmptyBioStats();

    function createEmptyBioStats() {
      return {
        windowStartTs: Date.now(),
        clicks: 0,
        touches: 0,
        mouseClicks: 0,
        penClicks: 0,
        keys: 0,
        scrolls: 0,
        lastKeyTs: 0,
        keyIntervals: [],
        pointerTypes: {},
      };
    }

    function safeLSGet(key) {
      try {
        if (typeof localStorage !== 'undefined') return localStorage.getItem(key);
      } catch (_) {}
      return null;
    }

    function safeLSSet(key, val) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(key, val);
      } catch (_) {}
    }

    function generateUuidV4() {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return 'dev_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
      }
      let out = 'dev_';
      for (let i = 0; i < 20; i++) {
        out += Math.floor(Math.random() * 16).toString(16);
      }
      return out;
    }

    function idbRead(key) {
      return new Promise(function (resolve) {
        try {
          if (typeof indexedDB === 'undefined') return resolve(null);
          const req = indexedDB.open(IDB_NAME, 1);
          req.onupgradeneeded = function (ev) {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
              db.createObjectStore(IDB_STORE);
            }
          };
          req.onsuccess = function (ev) {
            try {
              const db = ev.target.result;
              const tx = db.transaction(IDB_STORE, 'readonly');
              const getReq = tx.objectStore(IDB_STORE).get(key);
              getReq.onsuccess = function () { resolve(getReq.result || null); };
              getReq.onerror = function () { resolve(null); };
            } catch (_) {
              resolve(null);
            }
          };
          req.onerror = function () { resolve(null); };
        } catch (_) {
          resolve(null);
        }
      });
    }

    function idbWrite(key, val) {
      return new Promise(function (resolve) {
        try {
          if (typeof indexedDB === 'undefined') return resolve(false);
          const req = indexedDB.open(IDB_NAME, 1);
          req.onupgradeneeded = function (ev) {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
              db.createObjectStore(IDB_STORE);
            }
          };
          req.onsuccess = function (ev) {
            try {
              const db = ev.target.result;
              const tx = db.transaction(IDB_STORE, 'readwrite');
              tx.objectStore(IDB_STORE).put(val, key);
              tx.oncomplete = function () { resolve(true); };
              tx.onerror = function () { resolve(false); };
            } catch (_) {
              resolve(false);
            }
          };
          req.onerror = function () { resolve(false); };
        } catch (_) {
          resolve(false);
        }
      });
    }

    function getOrCreateDeviceIdSync() {
      if (_deviceId) return _deviceId;
      let id = safeLSGet(DEVICE_ID_KEY);
      if (!id) {
        id = generateUuidV4();
        safeLSSet(DEVICE_ID_KEY, id);
      }
      _deviceId = id;
      return _deviceId;
    }

    async function resolvePersistentDeviceId() {
      const lsId = safeLSGet(DEVICE_ID_KEY);
      const idbId = await idbRead(DEVICE_ID_KEY);
      let finalId = lsId || idbId || generateUuidV4();
      let recoveredFromIdb = Boolean(!lsId && idbId);
      _deviceId = finalId;
      safeLSSet(DEVICE_ID_KEY, finalId);
      if (idbId !== finalId) {
        idbWrite(DEVICE_ID_KEY, finalId);
      }

      let meta = { firstSeenTs: Date.now(), bootCount: 0 };
      try {
        const rawMeta = safeLSGet(DEVICE_META_KEY);
        if (rawMeta) meta = Object.assign(meta, JSON.parse(rawMeta));
      } catch (_) {}
      meta.bootCount = (Number(meta.bootCount) || 0) + 1;
      meta.lastSeenTs = Date.now();
      safeLSSet(DEVICE_META_KEY, JSON.stringify(meta));

      return {
        deviceId: finalId,
        recoveredFromIdb: recoveredFromIdb,
        firstSeenTs: meta.firstSeenTs,
        bootCount: meta.bootCount,
      };
    }

    function recordDeviceAccount(sid) {
      const norm = String(sid || '').trim().toUpperCase();
      let list = [];
      try {
        const raw = safeLSGet(DEVICE_ACCOUNTS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) list = parsed;
        }
      } catch (_) {}
      if (norm && norm !== 'UNKNOWN_0' && list.indexOf(norm) === -1) {
        list.push(norm);
        if (list.length > 20) list = list.slice(-20);
        safeLSSet(DEVICE_ACCOUNTS_KEY, JSON.stringify(list));
      }
      return {
        knownSids: list,
        knownCount: list.length,
        multiAccountFlag: list.length > 1,
      };
    }

    function fastFnv1a(str) {
      let h = 0x811c9dc5;
      const s = String(str || '');
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
      }
      return (h >>> 0).toString(16).padStart(8, '0');
    }

    async function computeStableHash(str) {
      try {
        if (CRYPTO && typeof CRYPTO.sha256Hex === 'function') {
          const full = await CRYPTO.sha256Hex(str);
          return String(full).slice(0, 16);
        }
      } catch (_) {}
      return fastFnv1a(str) + fastFnv1a(str.split('').reverse().join(''));
    }

    function getWebGLInfo() {
      if (typeof document === 'undefined') return { vendor: '', renderer: '' };
      try {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
        if (!gl) return { vendor: '', renderer: '' };
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '') : String(gl.getParameter(gl.VENDOR) || '');
        const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
        return {
          vendor: vendor.slice(0, 64),
          renderer: renderer.slice(0, 96),
        };
      } catch (_) {
        return { vendor: '', renderer: '' };
      }
    }

    function getCanvasHash() {
      if (typeof document === 'undefined') return '';
      try {
        const c = document.createElement('canvas');
        c.width = 220;
        c.height = 40;
        const ctx = c.getContext('2d');
        if (!ctx) return '';
        ctx.textBaseline = 'top';
        ctx.font = '14px Arial, sans-serif';
        ctx.fillStyle = '#f60';
        ctx.fillRect(10, 4, 80, 20);
        ctx.fillStyle = '#069';
        ctx.fillText('MathPlatform-FP-2026', 12, 8);
        ctx.strokeStyle = 'rgba(102,204,0,0.7)';
        ctx.arc(160, 20, 14, 0, Math.PI * 2);
        ctx.stroke();
        return fastFnv1a(c.toDataURL());
      } catch (_) {
        return '';
      }
    }

    function detectSplitScreen() {
      if (typeof window === 'undefined' || typeof screen === 'undefined') {
        return { isSplitScreen: false, widthRatio: 1 };
      }
      const sw = Number(screen.availWidth || screen.width || 0);
      const iw = Number(window.innerWidth || 0);
      if (!sw || !iw) return { isSplitScreen: false, widthRatio: 1 };
      const ratio = Number((iw / sw).toFixed(2));
      // On tablets/desktops (availWidth >= 700), viewport narrower than 72% of screen width strongly signals split-screen
      const isSplit = sw >= 700 && ratio < 0.72;
      return { isSplitScreen: isSplit, widthRatio: ratio };
    }

    async function collectDeviceFingerprint(sid) {
      const idInfo = await resolvePersistentDeviceId();
      const acctInfo = recordDeviceAccount(sid);
      const nav = typeof navigator !== 'undefined' ? navigator : {};
      const scr = typeof screen !== 'undefined' ? screen : {};
      const win = typeof window !== 'undefined' ? window : {};

      const webgl = getWebGLInfo();
      const canvasHash = getCanvasHash();
      const splitInfo = detectSplitScreen();

      let tz = '';
      try {
        tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      } catch (_) {}

      let coarsePointer = false;
      let anyHover = false;
      try {
        coarsePointer = Boolean(win.matchMedia && win.matchMedia('(pointer: coarse)').matches);
        anyHover = Boolean(win.matchMedia && win.matchMedia('(any-hover: hover)').matches);
      } catch (_) {}

      const conn = nav.connection || nav.mozConnection || nav.webkitConnection || null;
      const netInfo = conn
        ? {
            eff: String(conn.effectiveType || ''),
            down: Number(conn.downlink || 0),
            rtt: Number(conn.rtt || 0),
            saveData: Boolean(conn.saveData),
          }
        : null;

      let uaData = null;
      try {
        if (nav.userAgentData) {
          uaData = {
            platform: String(nav.userAgentData.platform || ''),
            mobile: Boolean(nav.userAgentData.mobile),
            brands: Array.isArray(nav.userAgentData.brands)
              ? nav.userAgentData.brands.map(function (b) { return b.brand + '/' + b.version; }).slice(0, 4)
              : [],
          };
        }
      } catch (_) {}

      let battery = null;
      try {
        if (typeof nav.getBattery === 'function') {
          const b = await Promise.race([
            nav.getBattery(),
            new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 400); }),
          ]);
          if (b) {
            battery = {
              lvl: Math.round(Number(b.level || 0) * 100),
              chg: Boolean(b.charging),
            };
          }
        }
      } catch (_) {}

      let storageQuotaMB = null;
      try {
        if (nav.storage && typeof nav.storage.estimate === 'function') {
          const est = await Promise.race([
            nav.storage.estimate(),
            new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 400); }),
          ]);
          if (est && est.quota) {
            storageQuotaMB = Math.round(est.quota / (1024 * 1024));
          }
        }
      } catch (_) {}

      const stableSeed = [
        String(nav.platform || ''),
        String(nav.hardwareConcurrency || ''),
        String(nav.deviceMemory || ''),
        String(scr.width || '') + 'x' + String(scr.height || ''),
        String(win.devicePixelRatio || 1),
        String(nav.maxTouchPoints || 0),
        tz,
        webgl.vendor,
        webgl.renderer,
        canvasHash,
      ].join('|');

      _fpHash = await computeStableHash(stableSeed);

      const profile = {
        deviceId: idInfo.deviceId,
        recoveredFromIdb: idInfo.recoveredFromIdb,
        firstSeenTs: idInfo.firstSeenTs,
        bootCount: idInfo.bootCount,
        fpHash: _fpHash,
        sessTelId: _sessionTelemetryId,
        ua: String(nav.userAgent || '').slice(0, 200),
        platform: String(nav.platform || ''),
        uaData: uaData,
        cores: Number(nav.hardwareConcurrency || 0),
        memGB: Number(nav.deviceMemory || 0),
        maxTouch: Number(nav.maxTouchPoints || 0),
        coarsePointer: coarsePointer,
        anyHover: anyHover,
        scr: `${scr.width || 0}x${scr.height || 0}`,
        avail: `${scr.availWidth || 0}x${scr.availHeight || 0}`,
        vp: `${win.innerWidth || 0}x${win.innerHeight || 0}`,
        dpr: Number(win.devicePixelRatio || 1),
        isSplitScreen: splitInfo.isSplitScreen,
        widthRatio: splitInfo.widthRatio,
        tz: tz,
        tzOffsetMin: new Date().getTimezoneOffset(),
        lang: String(nav.language || ''),
        webglVendor: webgl.vendor,
        webglRenderer: webgl.renderer,
        canvasHash: canvasHash,
        net: netInfo,
        onLine: nav.onLine !== false,
        battery: battery,
        storageQuotaMB: storageQuotaMB,
        webdriver: Boolean(nav.webdriver),
        knownSidsCount: acctInfo.knownCount,
        knownSids: acctInfo.knownSids,
        multiAccountFlag: acctInfo.multiAccountFlag,
      };

      _lastProfile = profile;
      return profile;
    }

    function getCompactMeta() {
      return {
        devId: getOrCreateDeviceIdSync(),
        fpHash: _fpHash || '',
        telSid: _sessionTelemetryId,
      };
    }

    function getActiveStudentSession() {
      try {
        if (typeof window !== 'undefined' && window.MathCoreAuth && typeof window.MathCoreAuth.getSession === 'function') {
          const s = window.MathCoreAuth.getSession();
          if (s && s.classID && s.studentID !== undefined) return s;
        }
      } catch (_) {}
      try {
        const raw = safeLSGet('MP_V2_SESSION');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.classID && parsed.studentID !== undefined) return parsed;
        }
      } catch (_) {}
      return null;
    }

    function getActiveQuizContext() {
      try {
        if (typeof window !== 'undefined' && window.MathCoreEngine && typeof window.MathCoreEngine.getActiveSession === 'function') {
          const eng = window.MathCoreEngine.getActiveSession();
          if (eng && eng.state && !eng.state.completed) {
            const q = Array.isArray(eng.state.questions) ? eng.state.questions[eng.state.currentIndex] : null;
            return {
              active: true,
              examId: eng.state.examId || 'quiz',
              mode: eng.state.mode || 'online',
              qid: (q && (q.id || q.qid)) || `q_${eng.state.currentIndex || 0}`,
            };
          }
        }
      } catch (_) {}
      return { active: false, examId: 'general', mode: 'online', qid: '' };
    }

    function emitTelemetryEvent(action, payload) {
      const stu = getActiveStudentSession();
      if (!stu) return Promise.resolve(null);
      const syncMod = SYNC || (typeof window !== 'undefined' && window.MathCoreSync);
      if (!syncMod || typeof syncMod.recordAction !== 'function') return Promise.resolve(null);
      const qCtx = getActiveQuizContext();
      return syncMod.recordAction(action, payload, {
        sid: `${stu.classID}_${stu.studentID}`,
        classID: stu.classID,
        studentID: stu.studentID,
        examId: qCtx.examId,
        qid: qCtx.qid,
        mode: qCtx.mode,
      }).catch(function () { return null; });
    }

    async function fetchNetworkBeacon() {
      const nw = NETWATCH || (typeof window !== 'undefined' && window.MathCoreNetwatch);
      if (nw && typeof nw.getState === 'function' && nw.getState().status !== 'GREEN') {
        return null;
      }
      if (typeof fetch !== 'function') return null;
      const hasAbort = typeof AbortController === 'function';
      const controller = hasAbort ? new AbortController() : null;
      const timer = controller ? setTimeout(function () { try { controller.abort(); } catch (_) {} }, 2500) : null;
      try {
        const opts = { method: 'GET', cache: 'no-store' };
        if (controller) opts.signal = controller.signal;
        const resp = await fetch('https://api.ipify.org?format=json', opts);
        if (!resp || !resp.ok) return null;
        const data = await resp.json();
        if (data && data.ip) {
          return { ip: String(data.ip).slice(0, 48), src: 'ipify', ts: Date.now() };
        }
      } catch (_) {
        return null;
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
      return null;
    }

    async function sendDeviceProfileOnce(force) {
      const stu = getActiveStudentSession();
      if (!stu) return null;
      const sid = `${stu.classID}_${stu.studentID}`;
      if (!force && _profileSentForSid === sid) return _lastProfile;
      _profileSentForSid = sid;

      const profile = await collectDeviceFingerprint(sid);
      profile.authMethod = stu.authMethod || (stu.isOfflinePass ? 'offline_teacher_signed_pass' : 'password_or_key');
      profile.isOfflinePass = Boolean(stu.isOfflinePass);
      if (stu.offlinePassNonce) profile.offlinePassNonce = stu.offlinePassNonce;

      await emitTelemetryEvent('device_profile', profile);

      // Tier 3: Optional non-blocking IP beacon in GREEN network
      fetchNetworkBeacon().then(function (beacon) {
        if (beacon) {
          emitTelemetryEvent('network_beacon', Object.assign({ devId: profile.deviceId, fpHash: profile.fpHash }, beacon));
        }
      }).catch(function () {});

      return profile;
    }

    function recordScreenTransition(nextScreenId) {
      const now = Date.now();
      const dwellMs = Math.max(0, now - _screenEnteredAt);
      const prev = _currentScreen;
      _currentScreen = String(nextScreenId || 'unknown');
      _screenEnteredAt = now;
      if (prev && dwellMs >= 1500) {
        emitTelemetryEvent('screen_dwell', {
          screen: prev,
          nextScreen: _currentScreen,
          dwellMs: dwellMs,
        });
      }
    }

    function flushBioSummary() {
      const s = _bioStats;
      const totalActivity = s.clicks + s.keys + s.scrolls;
      if (totalActivity === 0) return;
      const now = Date.now();
      let meanKeyMs = 0;
      if (s.keyIntervals.length > 0) {
        let sum = 0;
        for (let i = 0; i < s.keyIntervals.length; i++) sum += s.keyIntervals[i];
        meanKeyMs = Math.round(sum / s.keyIntervals.length);
      }
      const summary = {
        windowMs: Math.max(0, now - s.windowStartTs),
        clicks: s.clicks,
        touches: s.touches,
        mouseClicks: s.mouseClicks,
        penClicks: s.penClicks,
        keys: s.keys,
        scrolls: s.scrolls,
        meanKeyMs: meanKeyMs,
        pointerTypes: Object.keys(s.pointerTypes),
      };
      _bioStats = createEmptyBioStats();
      emitTelemetryEvent('bio_summary', summary);
    }

    function checkClockDrift() {
      if (typeof performance === 'undefined' || !performance.now) return;
      const nowWall = Date.now();
      const nowPerf = performance.now();
      const wallDelta = nowWall - _clockBaseWall;
      const perfDelta = nowPerf - _clockBasePerf;
      const driftMs = Math.round(wallDelta - perfDelta);
      // Ignore normal sleep/suspend positive jumps unless huge backward jump or > 8s drift during active quiz
      const qCtx = getActiveQuizContext();
      if (driftMs < -8000 || (qCtx.active && Math.abs(driftMs) > 15000)) {
        emitTelemetryEvent('clock_jump', {
          driftMs: driftMs,
          wallDeltaMs: Math.round(wallDelta),
          perfDeltaMs: Math.round(perfDelta),
          inQuiz: qCtx.active,
        });
      }
      _clockBaseWall = nowWall;
      _clockBasePerf = nowPerf;
    }

    function bindBehavioralListeners() {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;

      // 1. Visibility & Window Blur / Focus (distinguishes tab-switch vs split-screen/floating overlay)
      document.addEventListener('visibilitychange', function () {
        const now = Date.now();
        if (document.hidden) {
          _hiddenStartedAt = now;
        } else if (_hiddenStartedAt > 0) {
          const awayMs = now - _hiddenStartedAt;
          _hiddenStartedAt = 0;
          if (awayMs >= 500) {
            emitTelemetryEvent('focus_anomaly', {
              kind: 'visibility_hidden',
              awayMs: awayMs,
              screen: _currentScreen,
            });
          }
        }
      });

      window.addEventListener('blur', function () {
        if (!document.hidden) {
          _blurStartedAt = Date.now();
        }
      });

      window.addEventListener('focus', function () {
        if (_blurStartedAt > 0) {
          const awayMs = Date.now() - _blurStartedAt;
          _blurStartedAt = 0;
          if (awayMs >= 800) {
            emitTelemetryEvent('focus_anomaly', {
              kind: 'window_blur_visible',
              awayMs: awayMs,
              screen: _currentScreen,
            });
          }
        }
      });

      // 2. Resize / Split-screen transition detector (debounced)
      let resizeTimer = null;
      let lastSplitState = detectSplitScreen().isSplitScreen;
      window.addEventListener('resize', function () {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          const sp = detectSplitScreen();
          if (sp.isSplitScreen !== lastSplitState) {
            lastSplitState = sp.isSplitScreen;
            emitTelemetryEvent('focus_anomaly', {
              kind: sp.isSplitScreen ? 'split_screen_enter' : 'split_screen_exit',
              widthRatio: sp.widthRatio,
              vp: `${window.innerWidth}x${window.innerHeight}`,
              screen: _currentScreen,
            });
          }
        }, 400);
      });

      // 3. Clipboard / ContextMenu / Print / Screenshot hotkey detection during active quiz
      ['copy', 'cut', 'paste', 'contextmenu'].forEach(function (evName) {
        document.addEventListener(evName, function () {
          const qCtx = getActiveQuizContext();
          if (!qCtx.active) return;
          emitTelemetryEvent('input_anomaly', {
            kind: evName,
            screen: _currentScreen,
          });
        }, { passive: true });
      });

      window.addEventListener('beforeprint', function () {
        emitTelemetryEvent('input_anomaly', { kind: 'beforeprint', screen: _currentScreen });
      });

      document.addEventListener('keydown', function (ev) {
        const now = Date.now();
        const qCtx = getActiveQuizContext();
        if (qCtx.active) {
          _bioStats.keys++;
          if (_bioStats.lastKeyTs > 0) {
            const dt = now - _bioStats.lastKeyTs;
            if (dt > 0 && dt < 10000 && _bioStats.keyIntervals.length < 60) {
              _bioStats.keyIntervals.push(dt);
            }
          }
          _bioStats.lastKeyTs = now;

          const k = String(ev.key || '');
          const isShot = k === 'PrintScreen' || ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && (k === '3' || k === '4' || k.toLowerCase() === 's'));
          if (isShot) {
            emitTelemetryEvent('input_anomaly', { kind: 'screenshot_hotkey', key: k });
          }
        }
      }, { passive: true });

      // 4. Pointer & Scroll biomechanics during active quiz
      document.addEventListener('pointerdown', function (ev) {
        const qCtx = getActiveQuizContext();
        if (!qCtx.active) return;
        _bioStats.clicks++;
        const pt = String(ev.pointerType || 'unknown');
        _bioStats.pointerTypes[pt] = true;
        if (pt === 'touch') _bioStats.touches++;
        else if (pt === 'mouse') _bioStats.mouseClicks++;
        else if (pt === 'pen') _bioStats.penClicks++;
      }, { passive: true });

      let lastScrollAt = 0;
      window.addEventListener('scroll', function () {
        const now = Date.now();
        if (now - lastScrollAt < 500) return;
        lastScrollAt = now;
        const qCtx = getActiveQuizContext();
        if (qCtx.active) _bioStats.scrolls++;
      }, { passive: true });

      // 5. Periodic timers (bio summary every 45s, clock drift every 30s) & pagehide flush
      _bioTimer = setInterval(flushBioSummary, 45000);
      if (_bioTimer && typeof _bioTimer.unref === 'function') _bioTimer.unref();

      _clockTimer = setInterval(checkClockDrift, 30000);
      if (_clockTimer && typeof _clockTimer.unref === 'function') _clockTimer.unref();

      window.addEventListener('pagehide', function () {
        flushBioSummary();
        recordScreenTransition('pagehide');
      });
    }

    function hookAppUIScreens() {
      if (typeof window === 'undefined' || !window.AppUI || window.AppUI.__MP_TELEMETRY_HOOKED__) return;
      window.AppUI.__MP_TELEMETRY_HOOKED__ = true;

      if (typeof window.AppUI.showScreen === 'function') {
        const prevShow = window.AppUI.showScreen;
        window.AppUI.showScreen = function (screenId) {
          recordScreenTransition(screenId);
          const res = prevShow.apply(this, arguments);
          if (screenId === 'screen-hub') {
            sendDeviceProfileOnce(false);
          }
          return res;
        };
      }

      if (typeof window.AppUI.handleGateLogin === 'function') {
        const prevLogin = window.AppUI.handleGateLogin;
        window.AppUI.handleGateLogin = async function () {
          const res = await prevLogin.apply(this, arguments);
          setTimeout(function () { sendDeviceProfileOnce(false); }, 300);
          return res;
        };
      }
    }

    function init() {
      if (_initialized) return;
      _initialized = true;
      getOrCreateDeviceIdSync();
      bindBehavioralListeners();
      hookAppUIScreens();
      // If session already restored, emit device_profile shortly after startup
      setTimeout(function () {
        hookAppUIScreens();
        sendDeviceProfileOnce(false);
      }, 600);
    }

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
      } else {
        init();
      }
    }

    return {
      init: init,
      collectDeviceFingerprint: collectDeviceFingerprint,
      sendDeviceProfileOnce: sendDeviceProfileOnce,
      getCompactMeta: getCompactMeta,
      getLastProfile: function () { return _lastProfile; },
      detectSplitScreen: detectSplitScreen,
      recordScreenTransition: recordScreenTransition,
      flushBioSummary: flushBioSummary,
      checkClockDrift: checkClockDrift,
    };
  }
);
