/* ==========================================================================
   澳門新華學校 29 週年校慶暨長征 90 週年 · 挑戰者實名登記與雲端英雄榜（光榮榜）
   - 雙格名單選擇（2026-2027 學年正課名單 Excel）或隨機紅軍長征將領
   - 嚴格白名單過濾：僅顯示正課名單（班別+姓名）與長征將領，禁止顯示任何額外自定義/惡意名稱
   - 三大榜單達標閾值 + 每榜僅取前 5 名
   ========================================================================== */

import {
  SCHOOL_ROSTER,
  CLASS_LIST,
  RED_ARMY_GENERALS,
  resolveWhitelistedHero,
} from './roster.js';

export const CHALLENGER_STORAGE_KEY = 'SUNWAH29_CHALLENGER_V1';

export const HERO_BOARDS_CFG = [
  {
    id: 'trig-ratio',
    title: '📐 幾何測繪師 (328)',
    thresholdLabel: '達標門檻：≥ 600 分',
    passFn: (item) => Number(item.score || 0) >= 600,
    unit: '分',
  },
  {
    id: 'bash-nim',
    title: '🌟 祈福金星爭奪戰',
    thresholdLabel: '達標門檻：勝局 ≥ 100 分',
    passFn: (item) => !!item.win && Number(item.score || 0) >= 100,
    unit: '分',
  },
  {
    id: 'ring-nim',
    title: '🏛️ 數韻禮柱疊環',
    thresholdLabel: '達標門檻：勝局 ≥ 100 分',
    passFn: (item) => !!item.win && Number(item.score || 0) >= 100,
    unit: '分',
  },
  {
    id: 'drill3-4cd',
    title: '🧪 指對秘境過三關 (4CD)',
    thresholdLabel: '達標門檻：≥ 1600 分',
    passFn: (item) => Number(item.score || 0) >= 1600,
    unit: '分',
  },
  {
    id: 'drill3-5bc',
    title: '🧮 數列排陣過三關 (5BC)',
    thresholdLabel: '達標門檻：≥ 1600 分',
    passFn: (item) => Number(item.score || 0) >= 1600,
    unit: '分',
  },
];

export function getSavedChallenger() {
  try {
    const raw = JSON.parse(localStorage.getItem(CHALLENGER_STORAGE_KEY) || 'null');
    if (!raw) return null;
    const verified = resolveWhitelistedHero(raw.classID, raw.name || raw.displayName, raw.studentID);
    return verified.valid ? verified : null;
  } catch (_) {
    return null;
  }
}

export function saveChallenger(hero) {
  if (!hero || !hero.valid) return null;
  const clean = {
    type: hero.type,
    classID: hero.classID,
    studentID: String(hero.studentID),
    name: hero.name,
    displayName: hero.displayName,
  };
  try {
    localStorage.setItem(CHALLENGER_STORAGE_KEY, JSON.stringify(clean));
  } catch (_) {}
  return clean;
}

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function getLocalBoardRows(gameId) {
  try {
    const raw = JSON.parse(localStorage.getItem('MP_V2_GAMEBOARD_' + gameId) || '[]');
    const rem = JSON.parse(localStorage.getItem('MP_V2_GAMEBOARD_REMOTE_' + gameId) || '[]');
    return (Array.isArray(raw) ? raw : []).concat(Array.isArray(rem) ? rem : []);
  } catch (_) {
    return [];
  }
}

async function fetchCloudSheetRows() {
  const cfg = window.MathCoreConfig;
  const gasUrl = cfg && cfg.endpoints && cfg.endpoints.gasSheetReaderUrl;
  if (!gasUrl || typeof fetch !== 'function') return { rows: [], online: false };
  try {
    const resp = await fetch(gasUrl, { method: 'GET', mode: 'cors', redirect: 'follow', cache: 'no-store' });
    if (!resp.ok) return { rows: [], online: false };
    const json = await resp.json();
    const list = Array.isArray(json) ? json : (json && (json.data || json.rows)) || [];
    return { rows: Array.isArray(list) ? list : [], online: true };
  } catch (_) {
    return { rows: [], online: false };
  }
}

function parseCloudGameRow(r) {
  const did = String((r && r.dateID) || '');
  if (!did.startsWith('GAME|')) return null;
  const parts = did.split('|');
  const gid = parts[1];
  const kv = {};
  parts.slice(2).forEach((p) => {
    const i = p.indexOf(':');
    if (i > 0) kv[p.slice(0, i)] = p.slice(i + 1);
  });
  return {
    gameId: gid,
    classID: String(r.classID || '').trim(),
    studentID: String(r.studentID || '').trim(),
    name: kv.N || '',
    score: Number(kv.S || 0),
    win: kv.W === '1',
    durationMs: Number(kv.D || 0),
    ts: Number(kv.T || 0),
    remote: true,
  };
}

export function buildWhitelistedLeaderboards(cloudRawRows) {
  const byGame = { 'trig-ratio': [], 'bash-nim': [], 'ring-nim': [], 'drill3-4cd': [], 'drill3-5bc': [] };
  const recentCloudHeroes = [];
  const seenRecent = new Set();

  const parsedRemote = [];
  (cloudRawRows || []).forEach((r) => {
    const parsed = parseCloudGameRow(r);
    if (parsed && byGame[parsed.gameId]) parsedRemote.push(parsed);
  });

  // Track most recent whitelisted cloud challengers (sorted newest first)
  parsedRemote
    .slice()
    .sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0))
    .forEach((item) => {
      const hero = resolveWhitelistedHero(item.classID, item.name, item.studentID);
      if (hero.valid && !seenRecent.has(hero.displayName)) {
        seenRecent.add(hero.displayName);
        recentCloudHeroes.push(hero);
      }
    });

  for (const cfg of HERO_BOARDS_CFG) {
    const combined = parsedRemote
      .filter((r) => r.gameId === cfg.id)
      .concat(getLocalBoardRows(cfg.id).map((r) => Object.assign({}, r, { gameId: cfg.id })));

    // Strict deduplication by whitelisted displayName (best score, then faster time) + strict threshold filter
    const bestByHero = new Map();
    for (const item of combined) {
      if (!item || !cfg.passFn(item)) continue;
      const hero = resolveWhitelistedHero(item.classID, item.name, item.studentID);
      if (!hero.valid) continue; // Strict: drop anything outside Excel + Red Army generals!

      const score = Number(item.score || 0);
      const dur = Number(item.durationMs || 999999);
      const prev = bestByHero.get(hero.displayName);
      if (!prev || score > prev.score || (score === prev.score && dur < prev.durationMs)) {
        bestByHero.set(hero.displayName, {
          displayName: hero.displayName,
          type: hero.type,
          classID: hero.classID,
          studentID: hero.studentID,
          score,
          durationMs: dur,
          remote: !!item.remote,
        });
      }
    }

    const sorted = Array.from(bestByHero.values())
      .sort((a, b) => (b.score - a.score) || (a.durationMs - b.durationMs))
      .slice(0, 5); // Strictly Top 5 only
    byGame[cfg.id] = sorted;
  }

  return { boards: byGame, recentCloudHeroes: recentCloudHeroes.slice(0, 10) };
}

export function initHeroBoard(opts = {}) {
  const modal = document.getElementById('hero-modal');
  if (!modal) return null;

  const selClass = document.getElementById('hero-class-select');
  const selName = document.getElementById('hero-name-select');
  const btnRandomGeneral = document.getElementById('hero-random-general');
  const btnConfirm = document.getElementById('hero-confirm-btn');
  const btnRefresh = document.getElementById('hero-refresh-btn');
  const btnClose = document.getElementById('hero-close');
  const btnHudOpen = document.getElementById('btn-hero-board');
  const hudIdentityChip = document.getElementById('hud-challenger-name');
  const previewEl = document.getElementById('hero-selected-preview');
  const cloudRecentWrap = document.getElementById('hero-cloud-recent');
  const boardsGridEl = document.getElementById('hero-boards-grid');
  const statusEl = document.getElementById('hero-cloud-status');

  let draftHero = getSavedChallenger() || resolveWhitelistedHero(CLASS_LIST[0], SCHOOL_ROSTER[CLASS_LIST[0]][0].name, SCHOOL_ROSTER[CLASS_LIST[0]][0].id);
  let latestBoards = { 'trig-ratio': [], 'bash-nim': [], 'ring-nim': [], 'drill3-4cd': [], 'drill3-5bc': [] };
  let latestOnline = false;
  const boardListeners = [];

  // Populate Class dropdown (23 classes from Excel)
  selClass.innerHTML = CLASS_LIST.map((c) => `<option value="${escHtml(c)}">${escHtml(c)} (${SCHOOL_ROSTER[c].length}人)</option>`).join('');

  function populateStudentsForClass(clsName, preferredName = '') {
    const list = SCHOOL_ROSTER[clsName] || [];
    selName.innerHTML = list.map((s) => `<option value="${escHtml(s.name)}" data-sid="${s.id}">${s.id}. ${escHtml(s.name)}</option>`).join('');
    if (preferredName && list.some((s) => s.name === preferredName)) {
      selName.value = preferredName;
    }
  }

  function updatePreview() {
    if (!draftHero || !draftHero.valid) return;
    const badge = draftHero.type === 'general' ? '🎖️ 長征將領化身' : '🏫 新華正課學生';
    previewEl.innerHTML = `<span class="hb-tag">${badge}</span><strong>${escHtml(draftHero.displayName)}</strong>`;
  }

  function syncDraftToDropdowns() {
    if (draftHero && draftHero.type === 'student' && SCHOOL_ROSTER[draftHero.classID]) {
      selClass.value = draftHero.classID;
      populateStudentsForClass(draftHero.classID, draftHero.name);
    } else {
      const cls = selClass.value || CLASS_LIST[0];
      populateStudentsForClass(cls);
    }
    updatePreview();
  }

  function updateHudChip() {
    const saved = getSavedChallenger();
    if (hudIdentityChip) {
      hudIdentityChip.textContent = saved ? `👤 ${saved.displayName}` : '👤 登記挑戰者';
    }
  }

  selClass.addEventListener('change', () => {
    const cls = selClass.value;
    populateStudentsForClass(cls);
    const stu = (SCHOOL_ROSTER[cls] || [])[0];
    if (stu) {
      draftHero = resolveWhitelistedHero(cls, stu.name, stu.id);
      updatePreview();
    }
  });

  selName.addEventListener('change', () => {
    const cls = selClass.value;
    const nm = selName.value;
    const stu = (SCHOOL_ROSTER[cls] || []).find((s) => s.name === nm);
    draftHero = resolveWhitelistedHero(cls, nm, stu ? stu.id : '');
    updatePreview();
  });

  btnRandomGeneral.addEventListener('click', () => {
    const cur = draftHero && draftHero.type === 'general' ? draftHero.name : '';
    const pool = RED_ARMY_GENERALS.filter((g) => g !== cur);
    const chosen = pool[Math.floor(Math.random() * pool.length)] || RED_ARMY_GENERALS[0];
    draftHero = resolveWhitelistedHero('長征將領', chosen);
    updatePreview();
  });

  btnConfirm.addEventListener('click', () => {
    const saved = saveChallenger(draftHero);
    updateHudChip();
    modal.classList.remove('open');
    if (typeof opts.onConfirm === 'function') opts.onConfirm(saved);
  });

  btnClose.addEventListener('click', () => {
    // Even if user closes with X before clicking confirm, persist valid draft so game uploads stay whitelisted
    if (!getSavedChallenger() && draftHero && draftHero.valid) {
      saveChallenger(draftHero);
      updateHudChip();
    }
    modal.classList.remove('open');
    if (typeof opts.onClose === 'function') opts.onClose(getSavedChallenger());
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) btnClose.click();
  });

  if (btnHudOpen) {
    btnHudOpen.addEventListener('click', () => open());
  }

  async function refreshCloudAndRender() {
    statusEl.textContent = '⏳ 正在連線雲端 Google 表單紀錄並以正課白名單核驗...';
    const { rows, online } = await fetchCloudSheetRows();
    const { boards, recentCloudHeroes } = buildWhitelistedLeaderboards(rows);
    latestBoards = boards;
    latestOnline = online;
    boardListeners.forEach((fn) => {
      try { fn({ boards: latestBoards, online: latestOnline, cfg: HERO_BOARDS_CFG }); } catch (_) {}
    });

    statusEl.textContent = online
      ? '✅ 已同步雲端成績（僅顯示達標且符合正課名單／長征將領前 5 名）'
      : '📡 離線／本機暫存模式（仍嚴格套用正課名單與長征將領白名單）';

    // Render recent whitelisted cloud challengers + quick General pick
    const prior = getSavedChallenger();
    const chips = [];
    if (prior) chips.push(prior);
    recentCloudHeroes.forEach((h) => {
      if (!chips.some((x) => x.displayName === h.displayName)) chips.push(h);
    });

    if (chips.length > 0) {
      cloudRecentWrap.innerHTML = chips.slice(0, 6).map((h, idx) =>
        `<button type="button" class="hb-quick-chip" data-idx="${idx}" title="點擊選用此已核實身份">${h.type === 'general' ? '🎖️' : '🎓'} ${escHtml(h.displayName)}</button>`
      ).join('');
      cloudRecentWrap.querySelectorAll('.hb-quick-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const picked = chips[Number(btn.dataset.idx)];
          if (picked && picked.valid) {
            draftHero = picked;
            syncDraftToDropdowns();
          }
        });
      });
    } else {
      cloudRecentWrap.innerHTML = '<span style="font-size:0.78rem;color:#94a3b8;">暫無雲端達標紀錄，歡迎成為首位登榜先鋒！</span>';
    }

    // Render the 3 Top-5 Hero Boards
    boardsGridEl.innerHTML = HERO_BOARDS_CFG.map((cfg) => {
      const list = boards[cfg.id] || [];
      const rowsHtml = list.length > 0
        ? list.map((row, idx) => {
            const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
            const durSec = Math.round(Number(row.durationMs || 0) / 1000);
            const scoreBadge = `<b>${escHtml(row.score)} ${escHtml(cfg.unit)}</b>` + (cfg.id !== 'trig-ratio' ? `<small>${durSec}s</small>` : '');
            return `<li><span class="hb-rank">${medal}</span><span class="hb-who">${escHtml(row.displayName)}</span><span class="hb-val">${scoreBadge}</span></li>`;
          }).join('')
        : `<li class="hb-empty">暫無達標英雄（${escHtml(cfg.thresholdLabel)}）</li>`;

      return `
        <div class="hb-card">
          <div class="hb-card-head">
            <h3>${escHtml(cfg.title)}</h3>
            <small>${escHtml(cfg.thresholdLabel)}</small>
          </div>
          <ol class="hb-list">${rowsHtml}</ol>
        </div>
      `;
    }).join('');
  }

  btnRefresh.addEventListener('click', () => refreshCloudAndRender());

  function open() {
    draftHero = getSavedChallenger() || draftHero;
    syncDraftToDropdowns();
    modal.classList.add('open');
    refreshCloudAndRender();
  }

  syncDraftToDropdowns();
  updateHudChip();
  refreshCloudAndRender().catch(() => {});

  return {
    open,
    refresh: refreshCloudAndRender,
    getChallenger: getSavedChallenger,
    getLatestBoards: () => ({ boards: latestBoards, online: latestOnline, cfg: HERO_BOARDS_CFG }),
    onBoardsUpdate: (fn) => { if (typeof fn === 'function') boardListeners.push(fn); },
  };
}
