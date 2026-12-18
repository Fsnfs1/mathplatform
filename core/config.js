/**
 * core/config.js
 * Single source of truth for endpoints, sync intervals, security parameters,
 * arena schedules, game anti-addiction, and default bonus rules.
 * Works as both ES Module and UMD/window global (`window.MathCoreConfig`).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MathCoreConfig = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const CONFIG = {
    version: '2.0.0-20261106',

    // === Single Backend Endpoints (replaces 32 hardcoded occurrences) ===
    endpoints: {
      googleFormUrl:
        'https://docs.google.com/forms/u/0/d/e/1FAIpQLSdx3FtrgG-797z1E1CV_QwjNHt6cg2In1XEAg_uExSvWnnktA/formResponse',
      formFields: {
        classID: 'entry.36224366',
        studentID: 'entry.600557645',
        dateID: 'entry.1143025062',
        score: 'entry.330929545',
      },
      gasDriveUploaderUrl:
        'https://script.google.com/macros/s/AKfycbxHiDywZdukQyqlvKbNzs-1eFSR7I8cXLSJwbai184WUPhJhL0fUWNM_dIXLNKXQSTL/exec',
      gasSheetReaderUrl:
        'https://script.google.com/macros/s/AKfycbyYkHKdrDMimF5G9V_ofGdNKBr4qH2hSV5D3405tvygBdiC_JFQo-3x-tSsW7Tzxfxm/exec',
      gasAuthUrl:
        'https://script.google.com/macros/s/AKfycbwOkGToRdgWnh6Rx6-1DyHmrY_pkifdWhiOQ0bAqY19dyxzyJtEiZQf0g4T2OPVCPVF/exec',
      driveFolderId: '1rfQ5Wib8lciLYFTGUkSRDWqKpOuPiY6J',
    },

    // === Sync Policy (D1) ===
    sync: {
      practiceIntervalMs: 24 * 60 * 60 * 1000, // >= 24 hours for offline practice
      onlineBatchIntervalMs: 60 * 1000,        // 1 minute micro-batch for online/exam/game
      maxEventsPerFormPost: 40,                // split large 1-min batches safely under Form URL limits
      networkProbeTimeoutMs: 3500,
      netwatchIntervalMs: 30 * 1000,           // probe every 30s
    },

    // === Crypto Parameters (S1, S2, S4, D6) ===
    crypto: {
      pbkdf2Iterations: 100000,
      saltPrefix: 'MATHPLATFORM_V2_SALT',
      consentVersion: '2026-11-v1',
    },

    // === Adaptive Engine Defaults (D4, D8 — shared across all question banks) ===
    adaptiveDefaults: {
      baseQuota: 25,
      maxQuota: 60,
      hastyThresholdMs: 3000,
      hastyAddCount: 5,
      wrongStreakTrigger: 3,
      wrongStreakAddCount: 3,
      maliciousAllSelectedStreak: 3,
      maliciousHastyCount: 5,
      maliciousSamePatternStreak: 4,
      maliciousTargetQuota: 60,
      prioritizePrevRoundWrong: true,
      tierOrder: [
        [4, 0.5],
        [6, 0.2],
        [8, 0.3],
      ],
    },

    // === Bonus Cap Defaults (D5) ===
    bonusDefaults: {
      drillThresholdScore: 80, // >80 gets +1 quiz score per 1 pt above 80
      pointsPerExtraScore: 1,
      defaultCapScore: 60,     // teacher-configurable per quiz
    },

    // === 1204 大測三強化訓練動態閾值加分 & 30 分鐘限時 ===
    bonus1204: {
      capScore: 60,
      drillStepBase: 60,
      drillStepInc: 20,
      gameStepBase: 1500,
      gameStepInc: 500,
      gameMinQualifyingScore: 999999999, // Disabled: 1204 game quiz bonus removed
      gameBonusDisabled: true,
    },
    drill1204: {
      dailyFreeLimitMs: 30 * 60 * 1000,
      warnRemainingMs: 5 * 60 * 1000,
      pointsPer10MinExtra: 20,
      maxExtraMinutesPerDay: 60,
    },

    // === Math Games & Anti-Addiction (A11, D10) ===
    games: {
      dailyFreeLimitMs: 30 * 60 * 1000, // 30 minutes per day
      warnRemainingMs: 5 * 60 * 1000,   // warn when 5 minutes left
      pointsPer10MinExtra: 20,          // 20 points -> +10 minutes
      maxExtraMinutesPerDay: 60,
      catalog: [
        {
          id: 'trig-ratio',
          title: '三角比極速挑戰',
          path: 'games/328.HTML',
          mobilePath: 'games/328-mobile.html',
          scoringMode: 'native',
        },
        {
          id: 'bash-nim',
          title: '高級巴什博弈挑戰',
          path: 'games/2.HTML',
          mobilePath: 'games/2-mobile.html',
          scoringMode: 'win_speed', // Win = 100 + max(0, 60 - durationSec)
        },
        {
          id: 'ring-nim',
          title: '高級套圈博弈挑戰',
          path: 'games/4.html',
          mobilePath: 'games/4-mobile.html',
          scoringMode: 'win_speed', // Win = 100 + max(0, 60 - durationSec)
        },
        {
          id: 'drill3-4cd',
          title: '指對秘境：高一大測三過三關',
          path: 'games/1204-4cd.html',
          scoringMode: 'native',
          classes: ['4C', '4D', '高階數學建模'],
          is1204Game: true,
        },
        {
          id: 'drill3-5bc',
          title: '數列排陣：高二文大測三過三關',
          path: 'games/1204-5bc.html',
          scoringMode: 'native',
          classes: ['5B', '5C', '高階數學建模'],
          is1204Game: true,
        },
        {
          id: 'formula-4cd-3stage',
          title: '公式過三關：高一文組公式闖關',
          path: 'games/formula-4cd-3stage.html',
          scoringMode: 'native',
          classes: ['4C', '4D', '高階數學建模'],
          isFormula4CDGame: true,
        },
      ],
    },

    // === Online Arena Schedule (A12, D7 — Macau UTC+8) ===
    arena: {
      timezoneOffsetMinutes: 480, // UTC+8 (Macau)
      weekdayWindow: { start: '17:00', end: '19:30' },
      weekendHolidayWindow: { start: '08:00', end: '19:30' },
      pairConfirmWindowMs: 60 * 1000, // 1 minute mutual accept window
      pollIntervalMs: 5000,
      maxLobbyWaitMs: 120 * 1000,
      // Teacher can update Macau public holidays in Teacher Console (YYYY-MM-DD)
      macauHolidays: [
        '2026-11-02',
        '2026-12-08',
        '2026-12-20',
        '2026-12-21',
        '2026-12-22',
        '2026-12-24',
        '2026-12-25',
        '2027-01-01',
      ],
    },

    // === A11 5-Game Anonymous Online PVP (08:00–20:00 Macau UTC+8) ===
    multiplayer: {
      timezoneOffsetMinutes: 480, // UTC+8 (Macau)
      openStartHour: 8,           // 08:00 inclusive
      openEndHour: 20,            // 20:00 exclusive (08:00–20:00)
      acceptCountdownSec: 5,      // 5s match confirmation countdown (default accept)
      turnTimeoutSec: 10,         // 10s max wait per turn in turn-based games (auto random move)
      peerSlotCount: 20,          // PeerJS deterministic matchmaking lobby slots
      p2pFallbackMs: 10000,       // Fallback to WebSocket relay after 10s
      wsRelayUrl: '',             // Optional Cloudflare Worker WebSocket relay URL
    },

    // === Points Economy Rules (A13) ===
    pointsRules: {
      practiceCorrect: 1,
      drillCorrect: 2,
      adaptiveExtraCorrect: 3,
      reviewRetestCorrect: 1,
      arenaWin: 10,
      arenaLoss: 2,
      gameTop10Daily: 5,
      game1204Play: 5,
      streak7Days: 10,
      dailyEarnCap: 150,
    },

    // === Storage Keys ===
    storageKeys: {
      dbName: 'MathPlatformV2DB',
      eventLogStore: 'interaction_events',
      outboxKey: 'MP_V2_OUTBOX',
      lastPracticeSyncKey: 'MP_V2_LAST_PRACTICE_SYNC_TS',
      lastOnlineSyncKey: 'MP_V2_LAST_ONLINE_SYNC_TS',
      sessionKey: 'MP_V2_SESSION',
      consentKeyPrefix: 'MP_V2_CONSENT_',
      gamePlaytimePrefix: 'MP_V2_GAME_TIME_',
      drill1204TimePrefix: 'MP_V2_DRILL1204_TIME_',
      pointsCachePrefix: 'MP_V2_POINTS_',
      seqCounterKey: 'MP_V2_SEQ_COUNTER',
    },
  };


  // Synchronous iOS Safari / WebKit fetch pre-sanitizer (runs immediately before core/bonus.js loads;
  // gas_router.js replaces this with full routing, caching, and XHR fallback once loaded).
  if (typeof window !== 'undefined' && typeof window.fetch === 'function' && !window.fetch.__mpGasPreSanitized && !window.fetch.__mpGasRouterWrapped) {
    try {
      const _rawFetch = window.fetch.bind(window);
      const _preFetch = function (input, init) {
        const urlStr = typeof input === 'string' ? input : (input && input.url ? String(input.url) : '');
        const method = (init && init.method) ? String(init.method).toUpperCase() : (input && input.method ? String(input.method).toUpperCase() : 'GET');
        if (urlStr.indexOf('https://script.google.com/macros/') === 0 && method === 'GET') {
          const safeUrl = urlStr.indexOf('_t=') === -1 ? (urlStr + (urlStr.indexOf('?') >= 0 ? '&' : '?') + '_t=' + Date.now()) : urlStr;
          return _rawFetch(safeUrl, { method: 'GET', mode: 'cors', redirect: 'follow', credentials: 'omit' });
        }
        return _rawFetch(input, init);
      };
      _preFetch.__mpGasPreSanitized = true;
      _preFetch.__mpOrigFetch = _rawFetch;
      window.fetch = _preFetch;
    } catch (e) {}
  }

  // Purge confirmed local-only test voucher(s) before vouchers_a13.js renders teacher/student lists
  (function purgeStaleTestVouchers() {
    if (typeof localStorage === 'undefined') return;
    const PURGED_CODES = { 'VCH-4D02-F1-RFA7MVKJ': true };
    const isPurged = function (code) {
      return !!PURGED_CODES[String(code || '').trim().toUpperCase()];
    };
    try {
      const raw = localStorage.getItem('MP_V2_MALL_VOUCHERS');
      if (raw) {
        const map = JSON.parse(raw);
        if (map && typeof map === 'object' && !Array.isArray(map)) {
          let changed = false;
          Object.keys(map).forEach(function (k) {
            const v = map[k];
            if (isPurged(k) || (v && isPurged(v.voucherCode))) {
              delete map[k];
              changed = true;
            }
          });
          if (changed) localStorage.setItem('MP_V2_MALL_VOUCHERS', JSON.stringify(map));
        }
      }
    } catch (e) {}
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k.indexOf('MP_V2_POINTS_') !== 0) continue;
        try {
          const ledger = JSON.parse(localStorage.getItem(k) || 'null');
          if (!ledger || !Array.isArray(ledger.mallOrders)) continue;
          const next = ledger.mallOrders.filter(function (o) {
            return !(o && isPurged(o.voucherCode));
          });
          if (next.length !== ledger.mallOrders.length) {
            ledger.mallOrders = next;
            localStorage.setItem(k, JSON.stringify(ledger));
          }
        } catch (e2) {}
      }
    } catch (e) {}
  })();

  // Synchronously purge expired/disabled notices from localStorage before app.html reads MP_V2_NOTICES
  (function purgeStaleLocalNotices() {
    if (typeof localStorage === 'undefined') return;
    const STALE_IDS = { Nmwhy6ise: true, Nmwvve35c: true, Nexam1210t3: true, Npvp20261205: true };
    try {
      const raw = localStorage.getItem('MP_V2_NOTICES');
      if (!raw) return;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return;
      const next = arr.filter(function (n) { return n && n.id && !STALE_IDS[n.id]; });
      if (next.length !== arr.length) localStorage.setItem('MP_V2_NOTICES', JSON.stringify(next));
    } catch (e) {}
  })();

  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-voucher-a13="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const vUrl = curSrc ? new URL('vouchers_a13.js?v=20261217h', curSrc).href : 'core/vouchers_a13.js?v=20261217h';
      const s = document.createElement('script');
      s.src = vUrl;
      s.defer = true;
      s.dataset.voucherA13 = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-gas-router="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const rUrl = curSrc ? new URL('gas_router.js?v=20261218a', curSrc).href : 'core/gas_router.js?v=20261218a';
      const s = document.createElement('script');
      s.src = rUrl;
      s.async = false;
      s.defer = true;
      s.dataset.gasRouter = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  // Phase 4: Auto-load Teacher Anti-Cheat Audit Panel strictly on teacher.html
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-audit-panel="1"]')) {
    try {
      const isTeacherPage =
        (typeof location !== 'undefined' && /teacher\.html/i.test(String(location.pathname || ''))) ||
        Boolean(document.getElementById('secNotices') || document.getElementById('teacherMainContainer'));
      if (isTeacherPage) {
        const curSrc = (document.currentScript && document.currentScript.src) || '';
        const aUrl = curSrc ? new URL('audit_panel.js?v=20261216p4', curSrc).href : 'core/audit_panel.js?v=20261216p4';
        const s = document.createElement('script');
        s.src = aUrl;
        s.defer = true;
        s.dataset.auditPanel = '1';
        document.head.appendChild(s);
      }
    } catch (e) {}
  }

  // Mobile Responsive Fix strictly for teacher.html (prevents sticky topbar from squishing & blocking mobile viewport)
  if (typeof document !== 'undefined' && document.head && !document.getElementById('teacherMobileFixStyle')) {
    try {
      const isTeacherPage =
        (typeof location !== 'undefined' && /teacher\.html/i.test(String(location.pathname || ''))) ||
        Boolean(document.getElementById('secNotices') || document.getElementById('teacherMainContainer'));
      if (isTeacherPage) {
        const st = document.createElement('style');
        st.id = 'teacherMobileFixStyle';
        st.textContent = [
          'html, body { overflow-x: clip; }',
          '.topbar { flex-wrap: wrap; gap: 10px 14px; }',
          '.topbar > div:first-child { flex-wrap: wrap; min-width: 0; }',
          '#teacherTopbarActions { flex-wrap: wrap; align-items: center; }',
          '#backendRoleBadge { white-space: normal; text-align: left; line-height: 1.3; }',
          '.section-card, [id^="sec"] { scroll-margin-top: 76px; }',
          '.section-card > .d-flex.justify-content-between,',
          '#repListContainer .d-flex.justify-content-between,',
          '#teacherMallList .d-flex.justify-content-between,',
          '#pwdResetResultBox .d-flex { flex-wrap: wrap; gap: 8px; }',
          '@media (max-width: 768px) {',
          '  .topbar { position: static !important; flex-direction: column; align-items: stretch !important; padding: 10px 14px !important; gap: 8px !important; }',
          '  .topbar > div:first-child { width: 100%; gap: 6px !important; }',
          '  .topbar > div:first-child > strong { font-size: 15px; line-height: 1.35; }',
          '  #teacherTopbarActions { width: 100%; gap: 6px !important; }',
          '  #teacherTopbarActions .btn { flex: 1 1 auto; font-size: 12px; padding: 5px 8px; white-space: normal; line-height: 1.25; }',
          '  #teacherAuthOverlay { margin-top: 16px !important; margin-bottom: 24px !important; }',
          '  #teacherMainContainer { margin-top: 12px !important; margin-bottom: 24px !important; padding-left: 10px; padding-right: 10px; }',
          '  #teacherQuickNav { padding: 10px !important; gap: 6px !important; }',
          '  #teacherQuickNav .btn { font-size: 12px; padding: 4px 8px; }',
          '  .section-card { padding: 14px !important; border-radius: 12px; margin-bottom: 14px; scroll-margin-top: 12px; }',
          '  [id^="sec"] { scroll-margin-top: 12px; }',
          '  .section-card h5 { font-size: 1.05rem; line-height: 1.35; }',
          '}',
        ].join('\n');
        document.head.appendChild(st);
      }
    } catch (e) {}
  }

  // Security Guard: enforce teacher session expiration and prevent real student login from inheriting a leftover teacher session
  (function installSessionBoundaryGuard() {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    const T_KEY = 'MP_V2_TEACHER_SESSION';
    const S_KEY = 'MP_V2_SESSION';

    function safeParse(raw) {
      try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
    }

    function clearTeacherSession() {
      try { localStorage.removeItem(T_KEY); } catch (e) {}
      try {
        if (window.MathCoreStorage && typeof window.MathCoreStorage.removeItem === 'function') {
          window.MathCoreStorage.removeItem(T_KEY);
        }
      } catch (e) {}
    }

    function sweepStaleTeacherSession() {
      try {
        const tSess = safeParse(localStorage.getItem(T_KEY));
        if (!tSess) return;
        if (tSess.expiresAt && Date.now() > Number(tSess.expiresAt)) {
          clearTeacherSession();
          return;
        }
        const sSess = safeParse(localStorage.getItem(S_KEY));
        if (sSess && sSess.role === 'student' && !sSess.isTeacherTest) {
          const sTs = Number(sSess.loginTs || 0);
          const tTs = Number(tSess.loginTs || 0);
          if (sTs >= tTs) {
            clearTeacherSession();
          }
        }
      } catch (e) {}
    }

    sweepStaleTeacherSession();

    function wrapAuthMethods() {
      const auth = window.MathCoreAuth;
      if (!auth || auth.__sessionBoundaryWrapped) return;
      auth.__sessionBoundaryWrapped = true;

      ['loginStudent', 'loginWithOfflinePass'].forEach(function (fnName) {
        if (typeof auth[fnName] !== 'function') return;
        const orig = auth[fnName];
        auth[fnName] = async function () {
          const res = await orig.apply(this, arguments);
          if (res && res.role === 'student' && !res.isTeacherTest) {
            clearTeacherSession();
          }
          return res;
        };
      });

      ['getTeacherSession', 'getBackendSession'].forEach(function (fnName) {
        if (typeof auth[fnName] !== 'function') return;
        const orig = auth[fnName];
        auth[fnName] = function () {
          sweepStaleTeacherSession();
          return orig.apply(this, arguments);
        };
      });
    }

    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', wrapAuthMethods);
      } else {
        wrapAuthMethods();
      }
      setTimeout(wrapAuthMethods, 0);
    }
  })();

  // Force-refresh cloud-verified core/auth.js so browsers holding cached auth.js?v=20261126b never collide with auth_session_guard.js
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-auth-fresh="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const authUrl = curSrc ? new URL('auth.js?v=20261218b', curSrc).href : 'core/auth.js?v=20261218b';
      const s = document.createElement('script');
      s.src = authUrl;
      s.async = false;
      s.defer = true;
      s.dataset.authFresh = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  // Biometric Privacy & Credential Hardening Add-on
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-privacy-hardening="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const pUrl = curSrc ? new URL('privacy_hardening.js?v=20261217a', curSrc).href : 'core/privacy_hardening.js?v=20261217a';
      const s = document.createElement('script');
      s.src = pUrl;
      s.async = false;
      s.defer = true;
      s.dataset.privacyHardening = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  // A13 Recent 20 Redemptions Verification Badge Add-on (app.html)
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-recent20-badge="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const bUrl = curSrc ? new URL('recent20_status_badge.js?v=20261218a', curSrc).href : 'core/recent20_status_badge.js?v=20261218a';
      const s = document.createElement('script');
      s.src = bUrl;
      s.defer = true;
      s.dataset.recent20Badge = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  // A13 Self-Use 24h Vouchers Add-on (quiz_bonus / game_time / drill_1204_time)
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-self-use-vouchers="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const suUrl = curSrc ? new URL('self_use_vouchers.js?v=20261218a', curSrc).href : 'core/self_use_vouchers.js?v=20261218a';
      const s = document.createElement('script');
      s.src = suUrl;
      s.defer = true;
      s.dataset.selfUseVouchers = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  // A15 Forgot Password & Teacher Reset Approval Add-on
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-pwd-reset-a15="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const a15Url = curSrc ? new URL('pwd_reset_a15.js?v=20261217e', curSrc).href : 'core/pwd_reset_a15.js?v=20261217e';
      const s = document.createElement('script');
      s.src = a15Url;
      s.defer = true;
      s.dataset.pwdResetA15 = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  // A16 Mathematical Modeling Report Add-on (offline AES-256 vault, SSO, login notice, Form audit trail)
  if (typeof window !== 'undefined' && !window.A16_VAULT_BASE) {
    window.A16_VAULT_BASE = 'A16_vault_29files_for_github_upload/';
  }
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-modeling-a16="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const a16Url = curSrc ? new URL('modeling_a16.js?v=20261218c', curSrc).href : 'core/modeling_a16.js?v=20261218c';
      const s = document.createElement('script');
      s.src = a16Url;
      s.defer = true;
      s.dataset.modelingA16 = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  // A16 & Login Notice Ordering + Stale Notice Purge Patch
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-a16-notice-order="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const ordUrl = curSrc ? new URL('a16_notice_order_patch.js?v=20261218a', curSrc).href : 'core/a16_notice_order_patch.js?v=20261218a';
      const s = document.createElement('script');
      s.src = ordUrl;
      s.defer = true;
      s.dataset.a16NoticeOrder = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  // 4CD Formula 100 Adaptive Quiz (A2/A3) & A11 formula-4cd-3stage Gate Add-on
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-formula100-addon="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const loadSeq = [
        { url: curSrc ? new URL('../js/bank_4cd_formula100.js?v=20261217a', curSrc).href : 'js/bank_4cd_formula100.js?v=20261217a', attr: 'data-formula100-bank' },
        { url: curSrc ? new URL('adaptive_formula100.js?v=20261218a', curSrc).href : 'core/adaptive_formula100.js?v=20261218a', attr: 'data-formula100-engine' },
        { url: curSrc ? new URL('formula100_addon.js?v=20261218f', curSrc).href : 'core/formula100_addon.js?v=20261218f', attr: 'data-formula100-addon' }
      ];
      loadSeq.forEach(function (item) {
        const s = document.createElement('script');
        s.src = item.url;
        s.defer = true;
        s.setAttribute(item.attr, '1');
        document.head.appendChild(s);
      });
    } catch (e) {}
  }

  // Disable 1204 game quiz-bonus UI & accumulation across app.html and games
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-disable-1204-game-bonus="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const dUrl = curSrc ? new URL('disable_1204_game_bonus.js?v=20261218a', curSrc).href : 'core/disable_1204_game_bonus.js?v=20261218a';
      const s = document.createElement('script');
      s.src = dUrl;
      s.defer = true;
      s.dataset.disable1204GameBonus = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  // System GDP (Cumulative Mall Sales Revenue) & Total Production Add-on
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-mall-gdp-stats="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const gdpUrl = curSrc ? new URL('mall_gdp_stats.js?v=20261218a', curSrc).href : 'core/mall_gdp_stats.js?v=20261218a';
      const s = document.createElement('script');
      s.src = gdpUrl;
      s.defer = true;
      s.dataset.mallGdpStats = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  return CONFIG;
});
