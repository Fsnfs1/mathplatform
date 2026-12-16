/**
 * core/bonus.js
 * Unified Bonus Rules Engine (A8, D5), Points Economy & Mall Ledger (A13),
 * Online Network Arena Pairing (A12, D7), and Math Game Bridge (A11, D10).
 * Also exposes `window.GameBridge` for 1-line integration in `games/*.html`.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./config.js'),
      require('./registry.js'),
      require('./storage.js'),
      require('./sync.js'),
      require('./netwatch.js')
    );
  } else {
    const mod = factory(
      root.MathCoreConfig,
      root.MathPlatformRegistry,
      root.MathCoreStorage,
      root.MathCoreSync,
      root.MathCoreNetwatch
    );
    root.MathCoreBonus = mod;
    root.GameBridge = mod.GameBridge;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function (
  CONFIG,
  REGISTRY,
  STORAGE,
  SYNC,
  NETWATCH
) {
  'use strict';

  const BONUS_DEFAULTS = (CONFIG && CONFIG.bonusDefaults) || {
    drillThresholdScore: 80,
    pointsPerExtraScore: 1,
    defaultCapScore: 60,
  };

  // P0 Anti-F12-Farming Closure Guards (not exposed on window)
  const _awardCooldownMap = {};
  const _gameReportCooldownMap = {};
  const PUSHED_KEYS_STORAGE = 'MP_V2_PUSHED_GAME_KEYS';

  function _isDevToolsSuspect() {
    try {
      if (typeof window === 'undefined') return false;
      const dw = Math.abs((window.outerWidth || 0) - (window.innerWidth || 0));
      const dh = Math.abs((window.outerHeight || 0) - (window.innerHeight || 0));
      return dw > 180 || dh > 180;
    } catch (_) {
      return false;
    }
  }

  function _loadPushedKeys() {
    return getLocalJson(PUSHED_KEYS_STORAGE, {});
  }

  function _savePushedKey(k) {
    const map = _loadPushedKeys();
    map[k] = Date.now();
    const keys = Object.keys(map);
    if (keys.length > 400) {
      keys.sort((a, b) => (map[a] || 0) - (map[b] || 0));
      keys.slice(0, keys.length - 300).forEach(oldK => { delete map[oldK]; });
    }
    setLocalJson(PUSHED_KEYS_STORAGE, map);
  }

  function _lockMethod(obj, prop) {
    try {
      if (obj && typeof obj[prop] === 'function') {
        Object.defineProperty(obj, prop, { value: obj[prop], writable: false, configurable: false });
      }
    } catch (_) {}
  }

  const POINTS_RULES = (CONFIG && CONFIG.pointsRules) || {
    practiceCorrect: 1,
    drillCorrect: 2,
    adaptiveExtraCorrect: 3,
    reviewRetestCorrect: 1,
    arenaWin: 10,
    arenaLoss: 2,
    gameTop10Daily: 5,
    streak7Days: 10,
    dailyEarnCap: 150,
  };

  const GAMES_CFG = (CONFIG && CONFIG.games) || {
    dailyFreeLimitMs: 30 * 60 * 1000,
    warnRemainingMs: 5 * 60 * 1000,
    pointsPer10MinExtra: 20,
    maxExtraMinutesPerDay: 30,
  };

  const ARENA_CFG = (CONFIG && CONFIG.arena) || {
    timezoneOffsetMinutes: 480,
    weekdayWindow: { start: '17:00', end: '19:30' },
    weekendHolidayWindow: { start: '08:00', end: '19:30' },
    pairConfirmWindowMs: 60 * 1000,
  };

  const _memStore = {};

  function getLocalJson(key, fallback) {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(key);
        if (raw) return JSON.parse(raw);
      } else if (_memStore[key] !== undefined) {
        return JSON.parse(_memStore[key]);
      }
    } catch (e) {}
    return fallback;
  }

  function setLocalJson(key, val) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(val));
      } else {
        _memStore[key] = JSON.stringify(val);
      }
    } catch (e) {}
  }

  function getMacauDateParts(ts) {
    const ms = (ts || Date.now()) + (ARENA_CFG.timezoneOffsetMinutes || 480) * 60 * 1000;
    const d = new Date(ms);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    const dayOfWeek = d.getUTCDay(); // 0=Sun .. 6=Sat
    return {
      dateStr: `${yyyy}-${mm}-${dd}`,
      timeStr: `${hh}:${min}`,
      dayOfWeek: dayOfWeek,
    };
  }

  // =========================================================================
  // 1. Automated Bonus Cap Calculator (A8, D5)
  // =========================================================================
  /**
   * Calculate final quiz/exam score with either:
   * - Drill mode (default): auto-bonus (from drill > 80) + redeemed bonus, capped at `capScore` (default 60).
   * - Correction mode (`bonusMode: 'correction'`): correction bonus (0..`maxCorrectionBonus`, default 5), capped at `capScore` (default 120).
   * Formula: final = max(raw, min(raw + bonus, capScore))
   */
  function calculateQuizFinalScore(params) {
    const p = params || {};
    const rawScore = Number(p.rawScore || 0);
    const rule = p.rule || {};
    const bonusMode = rule.bonusMode || p.bonusMode || 'drill';

    if (bonusMode === 'dynamic_1204') {
      const drill1204Bonus = Math.max(0, Number(p.drill1204Bonus || 0));
      const game1204Bonus = Math.max(0, Number(p.game1204Bonus || 0));
      const redeemedBonus = Math.max(0, Number(p.redeemedBonus || 0));
      const capScore =
        rule.capScore !== undefined && rule.capScore !== null
          ? Number(rule.capScore)
          : p.capScore !== undefined && p.capScore !== null
            ? Number(p.capScore)
            : ((CONFIG && CONFIG.bonus1204 && CONFIG.bonus1204.capScore) || 60);
      const uncappedTotal = rawScore + drill1204Bonus + game1204Bonus + redeemedBonus;
      const finalScore =
        capScore > 0 ? Math.max(rawScore, Math.min(uncappedTotal, capScore)) : uncappedTotal;
      const appliedBonus = Math.max(0, finalScore - rawScore);
      return {
        bonusMode: 'dynamic_1204',
        rawScore: rawScore,
        correctionBonus: 0,
        maxCorrectionBonus: 0,
        drillScore: 0,
        threshold: 0,
        autoBonus: drill1204Bonus + game1204Bonus,
        drill1204Bonus: drill1204Bonus,
        game1204Bonus: game1204Bonus,
        redeemedBonus: redeemedBonus,
        capScore: capScore,
        finalScore: finalScore,
        appliedBonus: appliedBonus,
      };
    }

    if (bonusMode === 'correction') {
      const maxCorrectionBonus =
        rule.maxCorrectionBonus !== undefined && rule.maxCorrectionBonus !== null
          ? Number(rule.maxCorrectionBonus)
          : p.maxCorrectionBonus !== undefined && p.maxCorrectionBonus !== null
            ? Number(p.maxCorrectionBonus)
            : 5;
      const capScore =
        rule.capScore !== undefined && rule.capScore !== null
          ? Number(rule.capScore)
          : p.capScore !== undefined && p.capScore !== null
            ? Number(p.capScore)
            : 120;
      const correctionBonus = Math.max(
        0,
        Math.min(Number(p.correctionBonus || 0), maxCorrectionBonus)
      );
      const uncappedTotal = rawScore + correctionBonus;
      const finalScore =
        capScore > 0 ? Math.max(rawScore, Math.min(uncappedTotal, capScore)) : uncappedTotal;
      const appliedBonus = Math.max(0, finalScore - rawScore);

      return {
        bonusMode: 'correction',
        rawScore: rawScore,
        correctionBonus: correctionBonus,
        maxCorrectionBonus: maxCorrectionBonus,
        drillScore: 0,
        threshold: 0,
        autoBonus: 0,
        redeemedBonus: 0,
        capScore: capScore,
        finalScore: finalScore,
        appliedBonus: appliedBonus,
      };
    }

    const drillScore = Number(p.drillScore || 0);
    const redeemedBonus = Math.max(0, Number(p.redeemedBonus || 0));

    const threshold =
      rule.threshold !== undefined ? Number(rule.threshold) : BONUS_DEFAULTS.drillThresholdScore;
    const perPoint =
      rule.perPoint !== undefined ? Number(rule.perPoint) : BONUS_DEFAULTS.pointsPerExtraScore;
    const capScore =
      rule.capScore !== undefined && rule.capScore !== null
        ? Number(rule.capScore)
        : BONUS_DEFAULTS.defaultCapScore;

    const autoBonus =
      drillScore > threshold ? Math.floor((drillScore - threshold) * perPoint) : 0;
    const uncappedTotal = rawScore + autoBonus + redeemedBonus;
    const finalScore =
      capScore > 0 ? Math.max(rawScore, Math.min(uncappedTotal, capScore)) : uncappedTotal;
    const appliedBonus = Math.max(0, finalScore - rawScore);

    return {
      bonusMode: 'drill',
      rawScore: rawScore,
      correctionBonus: 0,
      maxCorrectionBonus: 0,
      drillScore: drillScore,
      threshold: threshold,
      autoBonus: autoBonus,
      redeemedBonus: redeemedBonus,
      capScore: capScore,
      finalScore: finalScore,
      appliedBonus: appliedBonus,
    };
  }

  function calculateMajorExamFinalScore(params) {
    const p = Object.assign({}, params || {});
    const rule = Object.assign(
      { bonusMode: 'correction', maxCorrectionBonus: 5, capScore: 120 },
      p.rule || {}
    );
    return calculateQuizFinalScore(Object.assign({}, p, { bonusMode: 'correction', rule: rule }));
  }

  // =========================================================================
  // 2. Points Economy & Mall Ledger (A13)
  // =========================================================================
  const PointsLedger = {
    _key: function (sid) {
      return 'MP_V2_POINTS_' + String(sid || 'GUEST').toUpperCase();
    },

    getLedger: function (sid) {
      return getLocalJson(this._key(sid), { entries: [], mallOrders: [] });
    },

    getBalance: function (sid) {
      const ledger = this.getLedger(sid);
      let confirmed = 0;
      let pending = 0;
      ledger.entries.forEach(e => {
        if (e.revoked) return;
        if (e.status === 'pending') pending += e.amount;
        else confirmed += e.amount;
      });
      return {
        confirmed: Math.max(0, confirmed),
        pending: Math.max(0, pending),
        total: Math.max(0, confirmed + pending),
        entries: ledger.entries,
        mallOrders: ledger.mallOrders || [],
      };
    },

    awardPoints: function (sid, sourceType, customAmount, meta) {
      const now = Date.now();
      const cooldownKey = String(sid || '') + '|' + String(sourceType || '');
      const lastTs = _awardCooldownMap[cooldownKey] || 0;
      if (now - lastTs < 2500) {
        return { awarded: 0, reason: 'rate_limited', balance: this.getBalance(sid) };
      }

      const ledger = this.getLedger(sid);
      const today = getMacauDateParts().dateStr;
      const oncePerDayTypes = { dailyLogin: true, gameTop10Daily: true, game1204Play: true };
      if (oncePerDayTypes[sourceType]) {
        const alreadyToday = ledger.entries.some(
          e => !e.revoked && e.sourceType === sourceType && e.dateStr === today
        );
        if (alreadyToday) {
          return { awarded: 0, reason: 'already_awarded_today', balance: this.getBalance(sid) };
        }
      }

      const rawBase =
        typeof customAmount === 'number'
          ? customAmount
          : POINTS_RULES[sourceType] !== undefined
          ? POINTS_RULES[sourceType]
          : 1;
      const baseAmount = Number.isFinite(rawBase) ? Math.min(50, Math.max(0, rawBase)) : 0;
      if (baseAmount <= 0) {
        return { awarded: 0, reason: 'invalid_amount', balance: this.getBalance(sid) };
      }
      _awardCooldownMap[cooldownKey] = now;

      // Enforce daily earn cap against point farming
      const earnedToday = ledger.entries
        .filter(e => !e.revoked && e.amount > 0 && e.dateStr === today)
        .reduce((acc, e) => acc + e.amount, 0);

      const allowedAmount = Math.max(
        0,
        Math.min(baseAmount, (POINTS_RULES.dailyEarnCap || 150) - earnedToday)
      );
      if (allowedAmount <= 0) {
        return { awarded: 0, reason: 'daily_cap_reached', balance: this.getBalance(sid) };
      }

      const netState =
        NETWATCH && typeof NETWATCH.getState === 'function' ? NETWATCH.getState() : null;
      const isOnlineMacau = !netState || netState.status === 'GREEN';
      const isOfflinePractice = sourceType === 'practiceCorrect';

      const entry = {
        id: 'PT_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        sid: sid,
        sourceType: sourceType,
        amount: allowedAmount,
        status: !isOnlineMacau || isOfflinePractice ? 'pending' : 'confirmed',
        dateStr: today,
        ts: Date.now(),
        meta: meta || {},
        revoked: false,
      };

      ledger.entries.push(entry);
      setLocalJson(this._key(sid), ledger);

      if (SYNC && typeof SYNC.recordAction === 'function') {
        SYNC.recordAction('points_earn', entry, { sid: sid });
      }
      this.pushBalance(sid);

      return { awarded: allowedAmount, entry: entry, balance: this.getBalance(sid) };
    },

    confirmPendingPoints: function (sid) {
      const ledger = this.getLedger(sid);
      let count = 0;
      ledger.entries.forEach(e => {
        if (e.status === 'pending' && !e.revoked) {
          e.status = 'confirmed';
          count++;
        }
      });
      if (count > 0) {
        setLocalJson(this._key(sid), ledger);
        this.pushBalance(sid);
      }
      return count;
    },

    redeemPoints: function (sid, targetType, cost, meta) {
      const bal = this.getBalance(sid);
      const ptsCost = Math.abs(Number(cost || 0));
      if (bal.confirmed < ptsCost) {
        return { ok: false, error: '可用已入帳積分不足（需 ' + ptsCost + ' 積分）' };
      }

      const ledger = this.getLedger(sid);
      const today = getMacauDateParts().dateStr;
      const entry = {
        id: 'REDEEM_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        sid: sid,
        sourceType: 'redeem_' + targetType, // 'quiz_bonus' | 'game_time' | 'mall_item'
        amount: -ptsCost,
        status: 'confirmed',
        dateStr: today,
        ts: Date.now(),
        meta: meta || {},
        revoked: false,
      };
      ledger.entries.push(entry);

      if (targetType === 'mall_item') {
        ledger.mallOrders = ledger.mallOrders || [];
        ledger.mallOrders.push({
          orderId: entry.id,
          sid: sid,
          itemTitle: (meta && meta.itemTitle) || '積分禮品',
          cost: ptsCost,
          teacherStatus: 'pending_approval',
          ts: entry.ts,
        });
      } else if (targetType === 'game_time') {
        const addMin = (meta && meta.minutes) || 10;
        GameBridge.addRedeemedMinutes(sid, addMin);
      } else if (targetType === 'drill_1204_time') {
        const addMin = (meta && meta.minutes) || 10;
        Drill1204TimeBridge.addRedeemedMinutes(sid, addMin);
      }

      setLocalJson(this._key(sid), ledger);
      if (SYNC && typeof SYNC.recordAction === 'function') {
        SYNC.recordAction('points_redeem', entry, { sid: sid });
      }
      this.pushBalance(sid);
      return { ok: true, entry: entry, balance: this.getBalance(sid) };
    },

    pushBalance: function (sid) {
      try {
        if (!sid) return;
        const bal = this.getBalance(sid);
        const normSid = String(sid).trim().toUpperCase();
        const gmap = getLocalJson('MP_V2_POINTS_GLOBAL_MAP', {});
        gmap[normSid] = { confirmed: bal.confirmed, pending: bal.pending, ts: Date.now() };
        setLocalJson('MP_V2_POINTS_GLOBAL_MAP', gmap);

        const formUrl = CONFIG && CONFIG.endpoints && CONFIG.endpoints.googleFormUrl;
        const f = CONFIG && CONFIG.endpoints && CONFIG.endpoints.formFields;
        if (!formUrl || !f || typeof fetch !== 'function') return;
        const idx = String(sid).lastIndexOf('_');
        if (idx <= 0) return;
        const body = new URLSearchParams();
        body.set(f.classID, String(sid).slice(0, idx).toUpperCase());
        body.set(f.studentID, String(sid).slice(idx + 1));
        body.set(
          f.dateID,
          'POINTS_BAL|C:' + Math.round(bal.confirmed || 0) +
          '|P:' + Math.round(bal.pending || 0) +
          '|T:' + Date.now()
        );
        body.set(f.score, 'POINTS_SYNC');
        fetch(formUrl, {
          method: 'POST', mode: 'no-cors', keepalive: true,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        }).catch(function () {});
      } catch (e) {}
    },

    syncRemoteBalance: function (sid) {
      const self = this;
      return GameBridge._fetchSheetRows().then(function (rows) {
        const gmap = getLocalJson('MP_V2_POINTS_GLOBAL_MAP', {});
        rows.forEach(function (r) {
          const did = String((r && r.dateID) || '');
          if (did.indexOf('POINTS_BAL|') !== 0) return;
          const cid = String(r.classID || '').trim().toUpperCase();
          const stu = String(r.studentID || '').trim();
          if (!cid || !stu) return;
          const k = cid + '_' + stu;
          const cm = did.match(/\|C:(\d+)/), pm = did.match(/\|P:(\d+)/), tm = did.match(/\|T:(\d+)/);
          const ts = tm ? Number(tm[1]) : 0;
          const cVal = cm ? Number(cm[1]) : 0;
          const pVal = pm ? Number(pm[1]) : 0;
          if (!gmap[k] || ts >= (gmap[k].ts || 0)) {
            gmap[k] = { confirmed: cVal, pending: pVal, ts: ts };
          }
        });
        setLocalJson('MP_V2_POINTS_GLOBAL_MAP', gmap);

        if (sid) {
          const normSid = String(sid).trim().toUpperCase();
          const remoteInfo = gmap[normSid];
          if (remoteInfo) {
            const localBal = self.getBalance(sid);
            const latestLocalTs = localBal.entries.reduce(function (mx, e) {
              return Math.max(mx, Number((e && e.ts) || 0));
            }, 0);
            if (remoteInfo.ts > latestLocalTs + 2000 && remoteInfo.confirmed !== localBal.confirmed) {
              const ledger = self.getLedger(sid);
              const diff = remoteInfo.confirmed - localBal.confirmed;
              ledger.entries.push({
                id: 'SYNC_' + Date.now(),
                sid: sid,
                sourceType: 'cloud_sync',
                amount: diff,
                status: 'confirmed',
                dateStr: getMacauDateParts().dateStr,
                ts: remoteInfo.ts,
                meta: { reason: '雲端積分同步對帳' },
                revoked: false,
              });
              setLocalJson(self._key(sid), ledger);
            }
          }
        }
        return sid ? self.getBalance(sid) : gmap;
      }).catch(function () { return sid ? self.getBalance(sid) : {}; });
    },

    revokeEntry: function (sid, entryId, teacherId) {
      const ledger = this.getLedger(sid);
      const target = ledger.entries.find(e => e.id === entryId);
      if (!target) return false;
      target.revoked = true;
      target.revokedBy = teacherId || 'teacher';
      target.revokedAt = Date.now();
      setLocalJson(this._key(sid), ledger);
      return true;
    },
  };

  // =========================================================================
  // 3. Online Network Arena Schedule & Pairing (A12, D7)
  // =========================================================================
  const ArenaManager = {
    _lobbyKey: 'MP_V2_ARENA_LOBBY',

    /**
     * Check if Arena is open at given timestamp (Macau UTC+8):
     * - Mon–Fri: 17:00–19:30
     * - Sat, Sun, or Macau Public Holidays: 08:00–19:30
     */
    isOpenNow: function (ts, customHolidays) {
      const parts = getMacauDateParts(ts);
      const holidays = customHolidays || ARENA_CFG.macauHolidays || [];
      const isWeekend = parts.dayOfWeek === 0 || parts.dayOfWeek === 6;
      const isHoliday = holidays.includes(parts.dateStr);
      const win =
        isWeekend || isHoliday ? ARENA_CFG.weekendHolidayWindow : ARENA_CFG.weekdayWindow;
      const open = parts.timeStr >= win.start && parts.timeStr <= win.end;
      return {
        open: open,
        dateStr: parts.dateStr,
        timeStr: parts.timeStr,
        isWeekendOrHoliday: isWeekend || isHoliday,
        window: win,
      };
    },

    setAllowArena: function (student, allow) {
      const lobby = getLocalJson(this._lobbyKey, { pool: {}, matches: {} });
      const sid = student.classID + '_' + student.studentID;
      if (allow) {
        lobby.pool[sid] = {
          sid: sid,
          name: student.name,
          classID: student.classID,
          grade: String(student.classID || '').slice(0, 1),
          joinedAt: Date.now(),
          agreedAt: null,
        };
      } else {
        delete lobby.pool[sid];
      }
      setLocalJson(this._lobbyKey, lobby);
      return lobby.pool[sid] || null;
    },

    /**
     * Record a student clicking "同意" on an Arena invitation; if 2 terminals agree within 1 minute (60,000ms),
     * automatically pairs them with a shared question seed (D7).
     */
    acceptInvitation: function (student, acceptTs) {
      const now = acceptTs || Date.now();
      const lobby = getLocalJson(this._lobbyKey, { pool: {}, matches: {} });
      const sid = student.classID + '_' + student.studentID;
      const grade = String(student.classID || '').slice(0, 1);

      lobby.pool[sid] = {
        sid: sid,
        name: student.name || sid,
        classID: student.classID,
        grade: grade,
        joinedAt: (lobby.pool[sid] && lobby.pool[sid].joinedAt) || now,
        agreedAt: now,
      };

      const windowMs = ARENA_CFG.pairConfirmWindowMs || 60 * 1000;
      const candidates = Object.values(lobby.pool).filter(
        p => p.sid !== sid && p.agreedAt && Math.abs(now - p.agreedAt) <= windowMs
      );

      // Prioritize same-grade random match (D7)
      candidates.sort((a, b) => {
        const aSame = a.grade === grade ? 0 : 1;
        const bSame = b.grade === grade ? 0 : 1;
        return aSame !== bSame ? aSame - bSame : Math.random() - 0.5;
      });

      let match = null;
      if (candidates.length > 0) {
        const opp = candidates[0];
        const matchId = 'ARENA_' + now + '_' + Math.random().toString(36).slice(2, 6);
        match = {
          matchId: matchId,
          seed: Math.floor(Math.random() * 1000000),
          players: [lobby.pool[sid], opp],
          createdAt: now,
          status: 'READY_POPUP', // Triggers popup "進入擂台賽" on both terminals
        };
        lobby.matches[matchId] = match;
        delete lobby.pool[sid];
        delete lobby.pool[opp.sid];
      }

      setLocalJson(this._lobbyKey, lobby);
      if (SYNC && typeof SYNC.recordAction === 'function') {
        SYNC.recordAction('arena_accept', { sid: sid, matched: !!match, matchId: match && match.matchId }, { sid: sid });
      }
      return { matched: !!match, match: match };
    },
  };

  // =========================================================================
  // 4. Math Game Bridge & 30-Min Anti-Addiction (A11, D10)
  // =========================================================================
  const GameBridge = {
    _timeKey: function (sid, dateStr) {
      const prefix =
        (CONFIG && CONFIG.storageKeys && CONFIG.storageKeys.gamePlaytimePrefix) ||
        'MP_V2_GAME_TIME_';
      return prefix + String(sid || 'GUEST').toUpperCase() + '_' + (dateStr || getMacauDateParts().dateStr);
    },
    _boardKey: function (gameId) {
      return 'MP_V2_GAMEBOARD_' + String(gameId || 'trig-ratio');
    },

    getCurrentStudent: function () {
      const sess = getLocalJson('MP_V2_SESSION', null);
      if (sess && sess.classID && sess.studentID) return sess;
      return { classID: '4C', studentID: '1', name: '實名同學' };
    },

    getPlaytimeStatus: function (sid) {
      const student = sid ? { sid: sid } : this.getCurrentStudent();
      const resolvedSid = student.sid || student.classID + '_' + student.studentID;
      const rec = getLocalJson(this._timeKey(resolvedSid), {
        usedMs: 0,
        redeemedExtraMs: 0,
      });
      const totalAllowedMs =
        (GAMES_CFG.dailyFreeLimitMs || 30 * 60 * 1000) + (rec.redeemedExtraMs || 0);
      const remainingMs = Math.max(0, totalAllowedMs - (rec.usedMs || 0));
      return {
        sid: resolvedSid,
        usedMs: rec.usedMs || 0,
        redeemedExtraMs: rec.redeemedExtraMs || 0,
        totalAllowedMs: totalAllowedMs,
        remainingMs: remainingMs,
        warn: remainingMs > 0 && remainingMs <= (GAMES_CFG.warnRemainingMs || 5 * 60 * 1000),
        locked: remainingMs <= 0,
      };
    },

    recordPlayDuration: function (sid, addMs) {
      const key = this._timeKey(sid);
      const rec = getLocalJson(key, { usedMs: 0, redeemedExtraMs: 0 });
      rec.usedMs = Math.max(0, (rec.usedMs || 0) + Math.max(0, Number(addMs || 0)));
      setLocalJson(key, rec);
      // Throttled cloud upload: every 60s of accumulated play
      if (rec.usedMs - (this._lastPushedMs[sid] || 0) >= 60000) this.pushPlaytime(sid);
      return this.getPlaytimeStatus(sid);
    },

    // ---------------------------------------------------------------------
    // Cross-device daily playtime (Form row: dateID = "GTIME|<date>|U:<usedMs>|R:<redeemedMs>|T:<ts>")
    // ---------------------------------------------------------------------
    _lastPushedMs: {},

    pushPlaytime: function (sid) {
      try {
        const formUrl = CONFIG && CONFIG.endpoints && CONFIG.endpoints.googleFormUrl;
        const f = CONFIG && CONFIG.endpoints && CONFIG.endpoints.formFields;
        if (!sid || !formUrl || !f || typeof fetch !== 'function') return;
        const idx = String(sid).lastIndexOf('_');
        if (idx <= 0) return;
        const rec = getLocalJson(this._timeKey(sid), { usedMs: 0, redeemedExtraMs: 0 });
        if (!rec.usedMs) return;
        this._lastPushedMs[sid] = rec.usedMs;
        const body = new URLSearchParams();
        body.set(f.classID, String(sid).slice(0, idx).toUpperCase());
        body.set(f.studentID, String(sid).slice(idx + 1));
        body.set(f.dateID, 'GTIME|' + getMacauDateParts().dateStr + '|U:' + Math.round(rec.usedMs) +
          '|R:' + Math.round(rec.redeemedExtraMs || 0) + '|T:' + Date.now());
        body.set(f.score, 'GAME_TIME');
        fetch(formUrl, {
          method: 'POST', mode: 'no-cors', keepalive: true,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        }).catch(function () {});
      } catch (e) {}
    },

    /** Pull today's max usage for this student from all devices; local = max(local, remote). */
    syncRemotePlaytime: function (sid) {
      const self = this;
      return this._fetchSheetRows().then(function (rows) {
        const idx = String(sid).lastIndexOf('_');
        const cid = String(sid).slice(0, idx).toUpperCase();
        const stu = String(sid).slice(idx + 1);
        const today = 'GTIME|' + getMacauDateParts().dateStr + '|';
        let maxU = 0, maxR = 0;
        rows.forEach(function (r) {
          const did = String((r && r.dateID) || '');
          if (did.indexOf(today) !== 0) return;
          if (String(r.classID || '').trim().toUpperCase() !== cid || String(r.studentID || '').trim() !== stu) return;
          const u = did.match(/\|U:(\d+)/), rr = did.match(/\|R:(\d+)/);
          if (u) maxU = Math.max(maxU, Number(u[1]));
          if (rr) maxR = Math.max(maxR, Number(rr[1]));
        });
        const key = self._timeKey(sid);
        const rec = getLocalJson(key, { usedMs: 0, redeemedExtraMs: 0 });
        if (maxU > (rec.usedMs || 0) || maxR > (rec.redeemedExtraMs || 0)) {
          rec.usedMs = Math.max(rec.usedMs || 0, maxU);
          rec.redeemedExtraMs = Math.max(rec.redeemedExtraMs || 0, maxR);
          setLocalJson(key, rec);
        }
        self._lastPushedMs[sid] = Math.max(self._lastPushedMs[sid] || 0, maxU);
        return self.getPlaytimeStatus(sid);
      }).catch(function () { return self.getPlaytimeStatus(sid); });
    },

    _rowsCache: { ts: 0, p: null },
    _fetchSheetRows: function () {
      const self = this;
      if (self._rowsCache.p && Date.now() - self._rowsCache.ts < 20000) return self._rowsCache.p;
      const gasUrl = CONFIG && CONFIG.endpoints && CONFIG.endpoints.gasSheetReaderUrl;
      if (!gasUrl || typeof fetch !== 'function') return Promise.resolve([]);
      const p = fetch(gasUrl, { method: 'GET', mode: 'cors', redirect: 'follow', cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (json) { return Array.isArray(json) ? json : (json && (json.data || json.rows)) || []; })
        .catch(function () { return []; });
      self._rowsCache.ts = Date.now();
      self._rowsCache.p = p;
      return p;
    },

    addRedeemedMinutes: function (sid, minutes) {
      const key = this._timeKey(sid);
      const rec = getLocalJson(key, { usedMs: 0, redeemedExtraMs: 0 });
      const maxExtraMs = (GAMES_CFG.maxExtraMinutesPerDay || 30) * 60 * 1000;
      const addMs = Math.max(0, Number(minutes || 10)) * 60 * 1000;
      rec.redeemedExtraMs = Math.min(maxExtraMs, (rec.redeemedExtraMs || 0) + addMs);
      setLocalJson(key, rec);
      return this.getPlaytimeStatus(sid);
    },

    /**
     * Standardized score calculation (D10):
     * - 'trig-ratio' (328.HTML): native score
     * - 'bash-nim' (2.HTML) & 'ring-nim' (4.html): Win = 100 + max(0, 60 - durationSec), Loss = 0
     */
    computeGameScore: function (payload) {
      const p = payload || {};
      const gameId = p.gameId || 'trig-ratio';
      if (gameId === 'bash-nim' || gameId === 'ring-nim' || p.scoringMode === 'win_speed') {
        if (!p.win) return 0;
        const durationSec = Math.floor(Math.max(0, Number(p.durationMs || 0)) / 1000);
        return 100 + Math.max(0, 60 - durationSec);
      }
      return Math.max(0, Number(p.score || 0));
    },

    /**
     * 1-line hook called at end of `games/328.HTML`, `games/2.HTML`, `games/4.html`:
     * `window.GameBridge && window.GameBridge.report({ gameId, score, win, durationMs })`
     */
    report: function (payload) {
      const p = payload || {};
      const stu = p.student || this.getCurrentStudent();
      const sid = stu.classID + '_' + stu.studentID;
      const gameId = p.gameId || 'trig-ratio';
      const nowReport = Date.now();
      const reportKey = sid + '|' + gameId;
      if (nowReport - (_gameReportCooldownMap[reportKey] || 0) < 5000) {
        return {
          sid: sid,
          gameId: gameId,
          score: 0,
          blocked: true,
          reason: 'rate_limited',
          inTop10: false,
          top10: this.getTop10(gameId),
          playtime: this.getPlaytimeStatus(sid),
          bonus1204: null,
        };
      }
      _gameReportCooldownMap[reportKey] = nowReport;
      const durationMs = Math.min(660000, Math.max(1000, Number(p.durationMs || 15000)));

      let skipRecord = !!p.skipDurationRecord;
      if (!skipRecord && typeof window !== 'undefined' && window.parent && window.parent !== window) {
        // Embedded in app.html iframe: the parent's 1s live tracker already records playtime.
        try {
          skipRecord = !!(window.parent.AppUI && typeof window.parent.AppUI.launchGame === 'function');
        } catch (e) {}
      }
      const timeStatus = skipRecord
        ? this.getPlaytimeStatus(sid)
        : this.recordPlayDuration(sid, durationMs);
      const finalScore = this.computeGameScore({
        gameId: gameId,
        score: p.score,
        win: p.win,
        durationMs: durationMs,
      });

      const durSec = Math.max(1, durationMs / 1000);
      const isAbsurdScore =
        !Number.isFinite(finalScore) ||
        finalScore < 0 ||
        finalScore > 300000 ||
        (finalScore > 500 && durationMs < 3000) ||
        finalScore / durSec > 600;
      const dtSuspect = _isDevToolsSuspect();

      const board = getLocalJson(this._boardKey(gameId), []);
      const newEntry = {
        sid: sid,
        classID: stu.classID,
        studentID: stu.studentID,
        name: stu.name || sid,
        score: finalScore,
        win: !!p.win,
        durationMs: durationMs,
        dateStr: getMacauDateParts().dateStr,
        ts: Date.now(),
        flagged: isAbsurdScore,
        dtSuspect: dtSuspect,
      };
      if (!isAbsurdScore) {
        board.push(newEntry);
        board.sort((a, b) => b.score - a.score || a.durationMs - b.durationMs);
        setLocalJson(this._boardKey(gameId), board.slice(0, 500));
      }
      // Upload to Google Form so every device sees it (all 1204 games leave a trace even at score 0)
      if (finalScore > 0 || p.recordZeroScore || gameId === 'drill3-4cd' || gameId === 'drill3-5bc') {
        this._postRemote(Object.assign({ gameId: gameId }, newEntry));
      }
      const top10 = this.getTop10(gameId);

      const inTop10 = !isAbsurdScore && top10.some(item => item.sid === sid && item.score === finalScore && finalScore > 0);
      let awardRes = null;
      if (inTop10) {
        awardRes = PointsLedger.awardPoints(sid, 'gameTop10Daily', POINTS_RULES.gameTop10Daily, {
          gameId: gameId,
          score: finalScore,
        });
      }
      if (!isAbsurdScore) {
        Bonus1204Tracker.markGamePlayed(sid, gameId);
      }
      let bonus1204Status = null;
      if (!isAbsurdScore && (gameId === 'drill3-4cd' || gameId === 'drill3-5bc')) {
        const minQual = (CONFIG && CONFIG.bonus1204 && CONFIG.bonus1204.gameMinQualifyingScore) || 500;
        if (finalScore >= minQual && !inTop10) {
          awardRes = PointsLedger.awardPoints(sid, 'game1204Play', POINTS_RULES.game1204Play || 5, {
            gameId: gameId,
            score: finalScore,
          });
        }
        bonus1204Status = Bonus1204Tracker.recordGameScore(sid, gameId, finalScore);
      }

      if (SYNC && typeof SYNC.recordAction === 'function') {
        SYNC.recordAction(
          'game_finish',
          {
            gameId: gameId,
            score: finalScore,
            win: !!p.win,
            durationMs: durationMs,
            inTop10: inTop10,
          },
          { sid: sid, classID: stu.classID, studentID: stu.studentID }
        );
      }

      if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
        try {
          window.parent.postMessage(
            {
              type: 'MATH_GAME_REPORT',
              gameId: gameId,
              sid: sid,
              score: finalScore,
              win: !!p.win,
              durationMs: durationMs,
              inTop10: inTop10,
              pointsEntry: (awardRes && awardRes.awarded > 0 && awardRes.entry) ? awardRes.entry : null,
              top10: top10,
              playtime: timeStatus,
              bonus1204: bonus1204Status,
            },
            '*'
          );
        } catch (e) {}
      }

      return {
        sid: sid,
        gameId: gameId,
        score: finalScore,
        inTop10: inTop10,
        top10: top10,
        playtime: timeStatus,
        bonus1204: bonus1204Status,
      };
    },

    getTop10: function (gameId) {
      const gid = gameId || 'trig-ratio';
      const local = getLocalJson(this._boardKey(gid), []);
      const remote = getLocalJson(this._remoteBoardKey(gid), []);
      let lim = 10;
      try { if (/[?&]source=anniversary29/.test(String(location.search))) lim = 5; } catch (_) {}
      return this._mergeBoards(local, remote, { limit: lim });
    },

    getAllParticipantsBoard: function (gameId) {
      const gid = gameId || 'trig-ratio';
      const local = getLocalJson(this._boardKey(gid), []);
      const remote = getLocalJson(this._remoteBoardKey(gid), []);
      return this._mergeBoards(local, remote, { limit: Infinity, dedupeByStudent: true });
    },

    // ---------------------------------------------------------------------
    // Cross-device cloud leaderboard (Google Form write + GAS Sheet read)
    // Row format: classID, studentID, dateID = "GAME|<gameId>|S:<score>|D:<ms>|W:<0|1>|T:<ts>|N:<name>",
    // score = "GAME_SCORE". (Deliberately avoids "|TS:" so face-vector sync ignores these rows.)
    // ---------------------------------------------------------------------
    _remoteBoardKey: function (gameId) {
      return 'MP_V2_GAMEBOARD_REMOTE_' + String(gameId || 'trig-ratio');
    },

    _mergeBoards: function (a, b, options) {
      const opts = options || {};
      const limit = opts.limit === undefined ? 10 : opts.limit;
      const dedupeByStudent = !!opts.dedupeByStudent;
      const seen = {};
      const all = [];
      (a || []).concat(b || []).forEach(function (r) {
        if (!r || !r.classID) return;
        const k = String(r.classID).toUpperCase() + '_' + r.studentID + '_' + Number(r.score || 0) + '_' + Number(r.ts || 0);
        if (seen[k]) return;
        seen[k] = true;
        all.push(r);
      });
      let out = all;
      if (dedupeByStudent) {
        const byStu = {};
        all.forEach(function (r) {
          const cid = String(r.classID || '').trim().toUpperCase();
          const stuId = String(r.studentID || '').trim();
          const skey = cid + '_' + stuId;
          const score = Number(r.score || 0);
          const dur = Number(r.durationMs || 0);
          const ts = Number(r.ts || 0);
          const cur = byStu[skey];
          if (!cur) {
            byStu[skey] = Object.assign({}, r, {
              sid: r.sid || skey,
              classID: cid,
              playCount: 1,
              lastTs: ts,
            });
          } else {
            cur.playCount = (cur.playCount || 1) + 1;
            cur.lastTs = Math.max(cur.lastTs || 0, ts);
            const curScore = Number(cur.score || 0);
            const curDur = Number(cur.durationMs || 0);
            const curTs = Number(cur.ts || 0);
            const isBetter =
              score > curScore ||
              (score === curScore && dur < curDur) ||
              (score === curScore && dur === curDur && ts > curTs);
            if (isBetter) {
              const keepCount = cur.playCount;
              const keepLastTs = cur.lastTs;
              byStu[skey] = Object.assign({}, r, {
                sid: r.sid || skey,
                classID: cid,
                playCount: keepCount,
                lastTs: keepLastTs,
              });
            }
          }
        });
        out = Object.keys(byStu).map(function (k) { return byStu[k]; });
      }
      out.sort(function (x, y) {
        return (
          (Number(y.score || 0) - Number(x.score || 0)) ||
          (Number(x.durationMs || 0) - Number(y.durationMs || 0)) ||
          (Number(y.lastTs || y.ts || 0) - Number(x.lastTs || x.ts || 0))
        );
      });
      return Number.isFinite(limit) ? out.slice(0, limit) : out;
    },

    _postRemote: function (entry) {
      try {
        const formUrl = CONFIG && CONFIG.endpoints && CONFIG.endpoints.googleFormUrl;
        const f = CONFIG && CONFIG.endpoints && CONFIG.endpoints.formFields;
        if (!formUrl || !f || typeof fetch !== 'function') return;
        const name = String(entry.name || '').replace(/\|/g, ' ');
        const dateID = 'GAME|' + entry.gameId + '|S:' + entry.score + '|D:' + entry.durationMs +
          '|W:' + (entry.win ? 1 : 0) + '|T:' + entry.ts + '|N:' + name +
          (entry.flagged ? '|F:1' : '') + (entry.dtSuspect ? '|DT:1' : '');
        const body = new URLSearchParams();
        body.set(f.classID, entry.classID);
        body.set(f.studentID, String(entry.studentID));
        body.set(f.dateID, dateID);
        body.set(f.score, 'GAME_SCORE');
        fetch(formUrl, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
          keepalive: true,
        }).catch(function () {});
      } catch (e) {}
    },

    _pushedBoardKeys: {},

    _entryKey: function (r) {
      return String(r.classID || '').toUpperCase() + '_' + r.studentID + '_' + Number(r.score || 0) + '_' + Number(r.ts || 0);
    },

    /** Fetch all GAME rows from the Sheet, cache per game, backfill any local/offline entries missing in cloud, and return merged top10. */
    syncRemoteBoard: function (gameId) {
      const self = this;
      return this._fetchSheetRows()
        .then(function (rows) {
          const byGame = {};
          const remoteKeys = {};
          rows.forEach(function (r) {
            const did = String((r && r.dateID) || '');
            if (did.indexOf('GAME|') !== 0) return;
            const parts = did.split('|');
            const gid = parts[1];
            const kv = {};
            parts.slice(2).forEach(function (p) {
              const i = p.indexOf(':');
              if (i > 0) kv[p.slice(0, i)] = p.slice(i + 1);
            });
            const cid = String(r.classID || '').trim().toUpperCase();
            const stuId = String(r.studentID || '').trim();
            if (!gid || !cid || !stuId) return;
            const item = {
              sid: cid + '_' + stuId,
              classID: cid,
              studentID: isNaN(Number(stuId)) ? stuId : Number(stuId),
              name: kv.N || (cid + '_' + stuId),
              score: Number(kv.S || 0),
              win: kv.W === '1',
              durationMs: Number(kv.D || 0),
              ts: Number(kv.T || 0),
              remote: true,
            };
            remoteKeys[gid + '|' + self._entryKey(item)] = true;
            (byGame[gid] = byGame[gid] || []).push(item);
          });
          Object.keys(byGame).forEach(function (gid) {
            setLocalJson(self._remoteBoardKey(gid), self._mergeBoards(byGame[gid], [], { limit: 500, dedupeByStudent: false }));
          });
          // Backfill local/offline leaderboard entries that are not yet in the cloud Sheet
          const gidsToCheck = ['trig-ratio', 'bash-nim', 'ring-nim', 'drill3-4cd', 'drill3-5bc'];
          if (gameId && gidsToCheck.indexOf(gameId) === -1) gidsToCheck.push(gameId);
          const persistedPushed = _loadPushedKeys();
          const nowMs = Date.now();
          gidsToCheck.forEach(function (gid) {
            const localList = getLocalJson(self._boardKey(gid), []);
            const allowZero = gid === 'drill3-4cd' || gid === 'drill3-5bc';
            (localList || []).forEach(function (r) {
              if (!r || r.flagged || (!allowZero && Number(r.score || 0) <= 0) || !r.classID) return;
              if (nowMs - Number(r.ts || 0) > 86400000) return;
              const fullKey = gid + '|' + self._entryKey(r);
              if (remoteKeys[fullKey] || self._pushedBoardKeys[fullKey] || persistedPushed[fullKey]) return;
              self._pushedBoardKeys[fullKey] = true;
              _savePushedKey(fullKey);
              self._postRemote(Object.assign({ gameId: gid }, r));
            });
          });
          return self.getTop10(gameId);
        })
        .catch(function () { return self.getTop10(gameId); });
    },
  };

  // =========================================================================
  // 5. 1204 Drill 30-Min Daily Cap & Points Time Exchange
  // =========================================================================
  const DRILL1204_CFG = (CONFIG && CONFIG.drill1204) || {
    dailyFreeLimitMs: 30 * 60 * 1000,
    warnRemainingMs: 5 * 60 * 1000,
    pointsPer10MinExtra: 20,
    maxExtraMinutesPerDay: 60,
  };

  const Drill1204TimeBridge = {
    _timeKey: function (sid, dateStr) {
      const prefix =
        (CONFIG && CONFIG.storageKeys && CONFIG.storageKeys.drill1204TimePrefix) ||
        'MP_V2_DRILL1204_TIME_';
      return prefix + String(sid || 'GUEST').toUpperCase() + '_' + (dateStr || getMacauDateParts().dateStr);
    },
    _lastPushedMs: {},

    getPlaytimeStatus: function (sid) {
      const student = sid ? { sid: sid } : GameBridge.getCurrentStudent();
      const resolvedSid = student.sid || student.classID + '_' + student.studentID;
      const rec = getLocalJson(this._timeKey(resolvedSid), {
        usedMs: 0,
        redeemedExtraMs: 0,
      });
      const totalAllowedMs =
        (DRILL1204_CFG.dailyFreeLimitMs || 30 * 60 * 1000) + (rec.redeemedExtraMs || 0);
      const remainingMs = Math.max(0, totalAllowedMs - (rec.usedMs || 0));
      return {
        sid: resolvedSid,
        usedMs: rec.usedMs || 0,
        redeemedExtraMs: rec.redeemedExtraMs || 0,
        totalAllowedMs: totalAllowedMs,
        remainingMs: remainingMs,
        warn: remainingMs > 0 && remainingMs <= (DRILL1204_CFG.warnRemainingMs || 5 * 60 * 1000),
        locked: remainingMs <= 0,
      };
    },

    recordPlayDuration: function (sid, addMs) {
      const key = this._timeKey(sid);
      const rec = getLocalJson(key, { usedMs: 0, redeemedExtraMs: 0 });
      rec.usedMs = Math.max(0, (rec.usedMs || 0) + Math.max(0, Number(addMs || 0)));
      setLocalJson(key, rec);
      if (rec.usedMs - (this._lastPushedMs[sid] || 0) >= 60000) this.pushPlaytime(sid);
      return this.getPlaytimeStatus(sid);
    },

    addRedeemedMinutes: function (sid, minutes) {
      const key = this._timeKey(sid);
      const rec = getLocalJson(key, { usedMs: 0, redeemedExtraMs: 0 });
      const maxExtraMs = (DRILL1204_CFG.maxExtraMinutesPerDay || 60) * 60 * 1000;
      const addMs = Math.max(0, Number(minutes || 10)) * 60 * 1000;
      rec.redeemedExtraMs = Math.min(maxExtraMs, (rec.redeemedExtraMs || 0) + addMs);
      setLocalJson(key, rec);
      this.pushPlaytime(sid);
      return this.getPlaytimeStatus(sid);
    },

    pushPlaytime: function (sid) {
      try {
        const formUrl = CONFIG && CONFIG.endpoints && CONFIG.endpoints.googleFormUrl;
        const f = CONFIG && CONFIG.endpoints && CONFIG.endpoints.formFields;
        if (!sid || !formUrl || !f || typeof fetch !== 'function') return;
        const idx = String(sid).lastIndexOf('_');
        if (idx <= 0) return;
        const rec = getLocalJson(this._timeKey(sid), { usedMs: 0, redeemedExtraMs: 0 });
        if (!rec.usedMs && !rec.redeemedExtraMs) return;
        this._lastPushedMs[sid] = rec.usedMs;
        const body = new URLSearchParams();
        body.set(f.classID, String(sid).slice(0, idx).toUpperCase());
        body.set(f.studentID, String(sid).slice(idx + 1));
        body.set(f.dateID, 'DTIME1204|' + getMacauDateParts().dateStr + '|U:' + Math.round(rec.usedMs || 0) +
          '|R:' + Math.round(rec.redeemedExtraMs || 0) + '|T:' + Date.now());
        body.set(f.score, 'DRILL1204_TIME');
        fetch(formUrl, {
          method: 'POST', mode: 'no-cors', keepalive: true,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        }).catch(function () {});
      } catch (e) {}
    },

    syncRemotePlaytime: function (sid) {
      const self = this;
      return GameBridge._fetchSheetRows().then(function (rows) {
        const idx = String(sid).lastIndexOf('_');
        if (idx <= 0) return self.getPlaytimeStatus(sid);
        const cid = String(sid).slice(0, idx).toUpperCase();
        const stu = String(sid).slice(idx + 1);
        const today = 'DTIME1204|' + getMacauDateParts().dateStr + '|';
        let maxU = 0, maxR = 0;
        rows.forEach(function (r) {
          const did = String((r && r.dateID) || '');
          if (did.indexOf(today) !== 0) return;
          if (String(r.classID || '').trim().toUpperCase() !== cid || String(r.studentID || '').trim() !== stu) return;
          const u = did.match(/\|U:(\d+)/), rr = did.match(/\|R:(\d+)/);
          if (u) maxU = Math.max(maxU, Number(u[1]));
          if (rr) maxR = Math.max(maxR, Number(rr[1]));
        });
        const key = self._timeKey(sid);
        const rec = getLocalJson(key, { usedMs: 0, redeemedExtraMs: 0 });
        if (maxU > (rec.usedMs || 0) || maxR > (rec.redeemedExtraMs || 0)) {
          rec.usedMs = Math.max(rec.usedMs || 0, maxU);
          rec.redeemedExtraMs = Math.max(rec.redeemedExtraMs || 0, maxR);
          setLocalJson(key, rec);
        }
        self._lastPushedMs[sid] = Math.max(self._lastPushedMs[sid] || 0, maxU);
        return self.getPlaytimeStatus(sid);
      }).catch(function () { return self.getPlaytimeStatus(sid); });
    },
  };

  // =========================================================================
  // 6. 1204 Dynamic Escalating-Threshold Bonus Tracker (Cap at 60 = 合格)
  // =========================================================================
  const BONUS1204_CFG = Object.assign({
    capScore: 60,
    drillStepBase: 60,
    drillStepInc: 20,
    gameStepBase: 1500,
    gameStepInc: 500,
    gameMinQualifyingScore: 500,
    gameMaxSingleRunPoints: 15000,
    gameExpStepBase: 5000,
    gameExpStepGrowth: 1.45,
    drillMaxDailySessions: 2,
    requireGameBetweenDrills: true,
  }, (CONFIG && CONFIG.bonus1204) || {});

  const Bonus1204Tracker = {
    _key: function (sid) {
      return 'MP_V2_BONUS1204_' + String(sid || 'GUEST').toUpperCase();
    },

    computeDynamicBonus: function (totalPoints, stepBase, stepInc) {
      const pts = Math.max(0, Number(totalPoints || 0));
      const base = Math.max(1, Number(stepBase || 60));
      const inc = Math.max(0, Number(stepInc || 20));
      let remaining = pts;
      let spent = 0;
      let bonusEarned = 0;
      let stepCost = base;
      while (remaining >= stepCost) {
        remaining -= stepCost;
        spent += stepCost;
        bonusEarned += 1;
        stepCost = base + bonusEarned * inc;
      }
      return {
        totalPoints: pts,
        bonusEarned: bonusEarned,
        nextThresholdStep: stepCost,
        currentStepProgress: remaining,
        remainingForNext: Math.max(0, stepCost - remaining),
        cumulativeNextThreshold: spent + stepCost,
      };
    },

    computeDynamicGameBonus: function (totalPoints) {
      const pts = Math.max(0, Number(totalPoints || 0));
      const base = Math.max(1, Number(BONUS1204_CFG.gameExpStepBase || 5000));
      const growth = Math.max(1.01, Number(BONUS1204_CFG.gameExpStepGrowth || 1.45));
      let remaining = pts;
      let spent = 0;
      let bonusEarned = 0;
      let stepCost = base;
      while (remaining >= stepCost) {
        remaining -= stepCost;
        spent += stepCost;
        bonusEarned += 1;
        stepCost = Math.round(base * Math.pow(growth, bonusEarned));
      }
      return {
        totalPoints: pts,
        bonusEarned: bonusEarned,
        nextThresholdStep: stepCost,
        currentStepProgress: remaining,
        remainingForNext: Math.max(0, stepCost - remaining),
        cumulativeNextThreshold: spent + stepCost,
      };
    },

    getRecord: function (sid) {
      const raw = getLocalJson(this._key(sid), null);
      const base = {
        drillPoints: 0,
        gamePoints: 0,
        updatedAt: 0,
        dailyDrillCounts: {},
        needGameBeforeNextDrill: false,
        gamesSinceLastDrill: 0,
        lastActivityType: null,
        lastActivityDate: '',
      };
      if (!raw || typeof raw !== 'object') return base;
      return Object.assign(base, raw, {
        dailyDrillCounts: raw.dailyDrillCounts && typeof raw.dailyDrillCounts === 'object' ? raw.dailyDrillCounts : {},
      });
    },

    getDrill1204GateStatus: function (sid, nowTs) {
      const rec = this.getRecord(sid);
      const today = getMacauDateParts(nowTs).dateStr;
      const maxDaily = Math.max(1, Number(BONUS1204_CFG.drillMaxDailySessions || 2));
      const todayCount = Number((rec.dailyDrillCounts && rec.dailyDrillCounts[today]) || 0);
      const needGame = Boolean(
        BONUS1204_CFG.requireGameBetweenDrills !== false &&
        rec.needGameBeforeNextDrill &&
        rec.lastActivityDate === today &&
        todayCount >= 1
      );
      if (todayCount >= maxDaily) {
        return {
          allowed: false,
          reason: 'daily_limit_reached',
          todayCount: todayCount,
          maxDaily: maxDaily,
          remainingToday: 0,
          needGameBeforeNextDrill: true,
          gamesSinceLastDrill: Number(rec.gamesSinceLastDrill || 0),
          dateStr: today,
          message: '⚠️ 今日 1204 刷題加分已達上限（每天僅限 2 次）！今天仍可前往【A11 數學遊戲館】遊玩累積遊戲加分，明天再來刷題加分。',
        };
      }
      if (needGame) {
        return {
          allowed: false,
          reason: 'need_game_between_drills',
          todayCount: todayCount,
          maxDaily: maxDaily,
          remainingToday: Math.max(0, maxDaily - todayCount),
          needGameBeforeNextDrill: true,
          gamesSinceLastDrill: Number(rec.gamesSinceLastDrill || 0),
          dateStr: today,
          message: '⚠️ 不能連續兩次進行 1204 刷題加分！請先前往【A11 數學遊戲館】完成至少 1 次遊戲（1 次或多次皆可），即可解鎖今日第 2 次 1204 刷題加分。',
        };
      }
      return {
        allowed: true,
        reason: 'ok',
        todayCount: todayCount,
        maxDaily: maxDaily,
        remainingToday: Math.max(0, maxDaily - todayCount),
        needGameBeforeNextDrill: false,
        gamesSinceLastDrill: Number(rec.gamesSinceLastDrill || 0),
        dateStr: today,
        message: '',
      };
    },

    markGamePlayed: function (sid, gameId, nowTs) {
      const rec = this.getRecord(sid);
      const today = getMacauDateParts(nowTs).dateStr;
      rec.needGameBeforeNextDrill = false;
      rec.gamesSinceLastDrill = Number(rec.gamesSinceLastDrill || 0) + 1;
      rec.lastActivityType = 'game';
      rec.lastActivityDate = today;
      rec.updatedAt = Date.now();
      setLocalJson(this._key(sid), rec);
      this.pushBonus1204(sid);
      return this.getDrill1204GateStatus(sid, nowTs);
    },

    getStudentBonus1204: function (sid) {
      const rec = this.getRecord(sid);
      const drill = this.computeDynamicBonus(
        rec.drillPoints,
        BONUS1204_CFG.drillStepBase,
        BONUS1204_CFG.drillStepInc
      );
      const game = this.computeDynamicGameBonus(rec.gamePoints);
      return {
        sid: sid,
        capScore: BONUS1204_CFG.capScore || 60,
        drill: drill,
        game: game,
        totalQuizBonus: drill.bonusEarned + game.bonusEarned,
        drillGate: this.getDrill1204GateStatus(sid),
      };
    },

    recordDrillPoints: function (sid, addedPts, nowTs) {
      const gate = this.getDrill1204GateStatus(sid, nowTs);
      if (!gate.allowed) {
        return Object.assign(this.getStudentBonus1204(sid), {
          drillPointsRecorded: false,
          skippedReason: gate.reason,
          gate: gate,
        });
      }
      const pts = Math.max(0, Number(addedPts || 0));
      const rec = this.getRecord(sid);
      const today = gate.dateStr;
      rec.drillPoints = Number(rec.drillPoints || 0) + pts;
      rec.dailyDrillCounts[today] = gate.todayCount + 1;
      rec.needGameBeforeNextDrill = true;
      rec.gamesSinceLastDrill = 0;
      rec.lastActivityType = 'drill';
      rec.lastActivityDate = today;
      rec.updatedAt = Date.now();
      setLocalJson(this._key(sid), rec);
      this.pushBonus1204(sid);
      const nextGate = this.getDrill1204GateStatus(sid, nowTs);
      return Object.assign(this.getStudentBonus1204(sid), {
        drillPointsRecorded: true,
        gate: nextGate,
      });
    },

    recordGameScore: function (sid, gameId, score) {
      const rawScore = Math.max(0, Number(score || 0));
      const minQual = BONUS1204_CFG.gameMinQualifyingScore || 500;
      if (rawScore < minQual) return this.getStudentBonus1204(sid);
      const maxRun = Number(BONUS1204_CFG.gameMaxSingleRunPoints || 15000);
      const s = Math.min(rawScore, maxRun);
      const rec = this.getRecord(sid);
      rec.gamePoints = Number(rec.gamePoints || 0) + s;
      rec.updatedAt = Date.now();
      setLocalJson(this._key(sid), rec);
      this.pushBonus1204(sid);
      return this.getStudentBonus1204(sid);
    },

    pushBonus1204: function (sid) {
      try {
        const formUrl = CONFIG && CONFIG.endpoints && CONFIG.endpoints.googleFormUrl;
        const f = CONFIG && CONFIG.endpoints && CONFIG.endpoints.formFields;
        if (!sid || !formUrl || !f || typeof fetch !== 'function') return;
        const idx = String(sid).lastIndexOf('_');
        if (idx <= 0) return;
        const rec = this.getRecord(sid);
        const today = getMacauDateParts().dateStr;
        const dc = Number((rec.dailyDrillCounts && rec.dailyDrillCounts[today]) || 0);
        const ng = (rec.needGameBeforeNextDrill && rec.lastActivityDate === today && dc >= 1) ? 1 : 0;
        const body = new URLSearchParams();
        body.set(f.classID, String(sid).slice(0, idx).toUpperCase());
        body.set(f.studentID, String(sid).slice(idx + 1));
        body.set(
          f.dateID,
          'BONUS1204|D:' + Math.round(rec.drillPoints || 0) +
          '|G:' + Math.round(rec.gamePoints || 0) +
          '|DC:' + dc +
          '|DD:' + today +
          '|NG:' + ng +
          '|T:' + Date.now()
        );
        body.set(f.score, 'BONUS_1204');
        fetch(formUrl, {
          method: 'POST', mode: 'no-cors', keepalive: true,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        }).catch(function () {});
      } catch (e) {}
    },

    syncRemoteBonus1204: function (sid) {
      const self = this;
      return GameBridge._fetchSheetRows().then(function (rows) {
        const idx = String(sid).lastIndexOf('_');
        if (idx <= 0) return self.getStudentBonus1204(sid);
        const cid = String(sid).slice(0, idx).toUpperCase();
        const stu = String(sid).slice(idx + 1);
        const today = getMacauDateParts().dateStr;
        let maxD = 0, maxG = 0, maxDC = 0, latestTodayTs = 0, latestTodayNG = null;
        rows.forEach(function (r) {
          const did = String((r && r.dateID) || '');
          if (did.indexOf('BONUS1204|') !== 0) return;
          if (String(r.classID || '').trim().toUpperCase() !== cid || String(r.studentID || '').trim() !== stu) return;
          const dm = did.match(/\|D:(\d+)/), gm = did.match(/\|G:(\d+)/);
          if (dm) maxD = Math.max(maxD, Number(dm[1]));
          if (gm) maxG = Math.max(maxG, Number(gm[1]));
          const ddm = did.match(/\|DD:(\d{4}-\d{2}-\d{2})/), dcm = did.match(/\|DC:(\d+)/), ngm = did.match(/\|NG:([01])/);
          const tm = did.match(/\|T:(\d+)/);
          const rTs = tm ? Number(tm[1]) : 0;
          if (ddm && ddm[1] === today) {
            if (dcm) maxDC = Math.max(maxDC, Number(dcm[1]));
            if (ngm && rTs >= latestTodayTs) {
              latestTodayTs = rTs;
              latestTodayNG = ngm[1] === '1';
            }
          }
        });
        const rec = self.getRecord(sid);
        const curDC = Number((rec.dailyDrillCounts && rec.dailyDrillCounts[today]) || 0);
        let changed = false;
        if (maxD > (rec.drillPoints || 0) || maxG > (rec.gamePoints || 0)) {
          rec.drillPoints = Math.max(rec.drillPoints || 0, maxD);
          rec.gamePoints = Math.max(rec.gamePoints || 0, maxG);
          changed = true;
        }
        if (maxDC > curDC) {
          rec.dailyDrillCounts[today] = maxDC;
          rec.lastActivityDate = today;
          if (latestTodayNG !== null && latestTodayTs > (rec.updatedAt || 0)) {
            rec.needGameBeforeNextDrill = latestTodayNG;
          }
          changed = true;
        }
        if (changed) {
          rec.updatedAt = Math.max(rec.updatedAt || 0, Date.now());
          setLocalJson(self._key(sid), rec);
        }
        return self.getStudentBonus1204(sid);
      }).catch(function () { return self.getStudentBonus1204(sid); });
    },
  };

  // =========================================================================
  // 7. Dynamic-Pricing Points Mall (A13 — Scarcity & Global Points Coupled)
  // =========================================================================
  const PointsMall = {
    LAUNCH_DATE: '2026-12-08',
    INVENTORY_KEY: 'MP_V2_MALL_INVENTORY',
    CATALOG: [
      {
        id: 'quiz_bonus',
        title: '小測 +1 分（受 60 封頂限制）',
        desc: '1204 / 隨堂小測直接加 1 分（最高加至 60 分合格）',
        targetType: 'quiz_bonus',
        basePrice: 30,
        initialStock: 10,
        dailyRestock: 1,
        maxStock: 10,
        btnClass: 'btn-outline-primary',
        icon: '➕',
        meta: { bonusPoints: 1, title: '兌換小測+1分' },
      },
      {
        id: 'game_time',
        title: '遊戲時長 +10 分鐘',
        desc: '延長今日 A11 數學遊戲館可遊玩時長 10 分鐘',
        targetType: 'game_time',
        basePrice: 20,
        initialStock: 30,
        dailyRestock: 3,
        maxStock: 30,
        btnClass: 'btn-outline-success',
        icon: '⏳',
        meta: { minutes: 10, title: '兌換遊戲+10分鐘' },
      },
      {
        id: 'drill_1204_time',
        title: '1204 刷題時長 +10 分鐘',
        desc: '延長今日 1204 大測三強化題庫刷題時長 10 分鐘',
        targetType: 'drill_1204_time',
        basePrice: 20,
        initialStock: 30,
        dailyRestock: 3,
        maxStock: 30,
        btnClass: 'btn-outline-info text-dark',
        icon: '📚',
        meta: { minutes: 10, title: '兌換 1204 刷題時長 +10 分鐘' },
      },
      {
        id: 'homework_pass',
        title: '免做一次基礎作業券',
        desc: '通常指常規的書本作業，免做兩題的基礎作業量',
        targetType: 'mall_item',
        basePrice: 50,
        initialStock: 5,
        dailyRestock: 1,
        maxStock: 10,
        btnClass: 'btn-outline-warning text-dark',
        icon: '🎁',
        meta: { itemTitle: '免做一次基礎作業券（免做兩題基礎書本作業）' },
      },
      {
        id: 'stationery_gift',
        title: '數學榮譽文具禮包',
        desc: '限量精選數學榮譽文具禮包（經老師核銷發放）',
        targetType: 'mall_item',
        basePrice: 80,
        initialStock: 6,
        dailyRestock: 1,
        maxStock: 10,
        btnClass: 'btn-outline-dark',
        icon: '🛍️',
        meta: { itemTitle: '數學榮譽文具禮包' },
      },
    ],

    _daysBetween: function (dateStrA, dateStrB) {
      const a = Date.parse(dateStrA + 'T00:00:00Z');
      const b = Date.parse(dateStrB + 'T00:00:00Z');
      if (isNaN(a) || isNaN(b)) return 0;
      return Math.max(0, Math.floor((b - a) / (24 * 60 * 60 * 1000)));
    },

    _createInitialInventory: function (todayStr) {
      const items = {};
      this.CATALOG.forEach(function (it) {
        items[it.id] = { stock: it.initialStock, redeemedCount: 0 };
      });
      return { lastRestockDate: todayStr || this.LAUNCH_DATE, items: items };
    },

    getInventory: function (nowTs) {
      const today = getMacauDateParts(nowTs).dateStr;
      let inv = getLocalJson(this.INVENTORY_KEY, null);
      if (!inv || typeof inv !== 'object' || !inv.items) {
        inv = this._createInitialInventory(today);
        setLocalJson(this.INVENTORY_KEY, inv);
        return inv;
      }
      const self = this;
      this.CATALOG.forEach(function (it) {
        if (!inv.items[it.id]) inv.items[it.id] = { stock: it.initialStock, redeemedCount: 0 };
      });
      const baseDate = inv.lastRestockDate || today;
      const elapsedDays = this._daysBetween(baseDate, today);
      if (elapsedDays > 0) {
        this.CATALOG.forEach(function (it) {
          const cur = inv.items[it.id];
          cur.stock = Math.min(it.maxStock, Math.max(0, Number(cur.stock || 0)) + elapsedDays * it.dailyRestock);
        });
        inv.lastRestockDate = today;
        setLocalJson(this.INVENTORY_KEY, inv);
      }
      return inv;
    },

    getTotalRemainingPoints: function () {
      const gmap = getLocalJson('MP_V2_POINTS_GLOBAL_MAP', {});
      const merged = {};
      Object.keys(gmap || {}).forEach(function (k) {
        if (gmap[k] && typeof gmap[k].confirmed === 'number') {
          merged[k.toUpperCase()] = Math.max(0, gmap[k].confirmed);
        }
      });
      try {
        if (typeof localStorage !== 'undefined') {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.indexOf('MP_V2_POINTS_') === 0 && key !== 'MP_V2_POINTS_GLOBAL_MAP') {
              const sid = key.slice('MP_V2_POINTS_'.length).toUpperCase();
              merged[sid] = PointsLedger.getBalance(sid).confirmed;
            }
          }
        } else {
          Object.keys(_memStore).forEach(function (key) {
            if (key.indexOf('MP_V2_POINTS_') === 0 && key !== 'MP_V2_POINTS_GLOBAL_MAP') {
              const sid = key.slice('MP_V2_POINTS_'.length).toUpperCase();
              merged[sid] = PointsLedger.getBalance(sid).confirmed;
            }
          });
        }
      } catch (e) {}
      return Object.keys(merged).reduce(function (sum, k) {
        return sum + Math.max(0, Number(merged[k] || 0));
      }, 0);
    },

    computeMarketState: function (inv, totalPointsOverride) {
      let totalStock = 0;
      let totalGoodsValue = 0;
      this.CATALOG.forEach(function (it) {
        const st = inv && inv.items && inv.items[it.id] ? Math.max(0, Number(inv.items[it.id].stock || 0)) : it.initialStock;
        totalStock += st;
        totalGoodsValue += st * it.basePrice;
      });
      const totalPoints = totalPointsOverride !== undefined ? Math.max(0, Number(totalPointsOverride || 0)) : this.getTotalRemainingPoints();
      const ratio = totalPoints / Math.max(100, totalGoodsValue);
      const macroMultiplier = Math.min(3.0, Math.max(1.0, 1 + 0.35 * Math.sqrt(Math.max(0, ratio - 1))));
      return {
        totalStock: totalStock,
        totalGoodsValue: totalGoodsValue,
        totalPoints: totalPoints,
        ratio: Number(ratio.toFixed(2)),
        macroMultiplier: Number(macroMultiplier.toFixed(3)),
      };
    },

    computeDynamicPrice: function (item, stock, macroMultiplier) {
      const s = Math.max(0, Number(stock || 0));
      const maxS = Math.max(1, Number(item.maxStock || 10));
      const scarcity = Math.max(0, Math.min(1, 1 - s / maxS));
      const itemMult = 1 + 0.5 * scarcity + 1.5 * scarcity * scarcity + (s === 1 ? 0.5 : 0);
      const macro = Math.max(1.0, Number(macroMultiplier || 1.0));
      return Math.max(1, Math.round(item.basePrice * itemMult * macro));
    },

    getCatalogWithPricing: function (nowTs, totalPointsOverride) {
      const inv = this.getInventory(nowTs);
      const market = this.computeMarketState(inv, totalPointsOverride);
      const self = this;
      const items = this.CATALOG.map(function (it) {
        const stObj = inv.items[it.id] || { stock: it.initialStock, redeemedCount: 0 };
        const stock = Math.max(0, Number(stObj.stock || 0));
        const currentPrice = self.computeDynamicPrice(it, stock, market.macroMultiplier);
        return Object.assign({}, it, {
          stock: stock,
          redeemedCount: Number(stObj.redeemedCount || 0),
          currentPrice: currentPrice,
          soldOut: stock <= 0,
          macroMultiplier: market.macroMultiplier,
        });
      });
      return { market: market, items: items };
    },

    RECENT_REDEEMS_KEY: 'MP_V2_MALL_RECENT_REDEEMS',

    _getItemTitle: function (itemId) {
      const found = this.CATALOG.find(function (it) { return it.id === itemId; });
      return found ? found.title : String(itemId || '未知禮品');
    },

    getRecentRedemptions: function (limit) {
      const lim = Math.max(1, Number(limit || 20));
      const list = getLocalJson(this.RECENT_REDEEMS_KEY, []);
      return Array.isArray(list) ? list.slice(0, lim) : [];
    },

    _recordLocalRecentRedemption: function (entry) {
      const list = getLocalJson(this.RECENT_REDEEMS_KEY, []);
      const arr = Array.isArray(list) ? list : [];
      arr.unshift(entry);
      setLocalJson(this.RECENT_REDEEMS_KEY, arr.slice(0, 50));
    },

    _pushMallRedeem: function (sid, itemId, price, newStock, dateStr, ts, beforePoints) {
      try {
        const formUrl = CONFIG && CONFIG.endpoints && CONFIG.endpoints.googleFormUrl;
        const f = CONFIG && CONFIG.endpoints && CONFIG.endpoints.formFields;
        if (!sid || !formUrl || !f || typeof fetch !== 'function') return;
        const idx = String(sid).lastIndexOf('_');
        if (idx <= 0) return;
        const bPart = (beforePoints !== undefined && beforePoints !== null && isFinite(Number(beforePoints)))
          ? '|B:' + Math.round(Number(beforePoints))
          : '';
        const body = new URLSearchParams();
        body.set(f.classID, String(sid).slice(0, idx).toUpperCase());
        body.set(f.studentID, String(sid).slice(idx + 1));
        body.set(f.dateID, 'MALL_REDEEM|' + itemId + '|P:' + price + '|R:' + newStock + bPart + '|D:' + dateStr + '|T:' + ts);
        body.set(f.score, 'MALL_SYNC');
        fetch(formUrl, {
          method: 'POST', mode: 'no-cors', keepalive: true,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        }).catch(function () {});
      } catch (e) {}
    },

    redeemItem: function (sid, itemId, nowTs) {
      const catalogRes = this.getCatalogWithPricing(nowTs);
      const item = catalogRes.items.find(function (it) { return it.id === itemId; });
      if (!item) return { ok: false, error: '找不到指定的商城商品。' };
      if (item.stock <= 0) return { ok: false, error: '⚠️ 「' + item.title + '」今日庫存已售罄，請明日補貨後再來！' };

   const beforePoints = PointsLedger.getBalance(sid).confirmed;
      const cost = item.currentPrice;
      const meta = Object.assign({}, item.meta || {}, {
        mallItemId: item.id,
        dynamicPrice: cost,
        basePrice: item.basePrice,
        beforePoints: beforePoints,
      });
      const res = PointsLedger.redeemPoints(sid, item.targetType, cost, meta);
      if (!res || !res.ok) return res;

      const inv = this.getInventory(nowTs);
      inv.items[item.id].stock = Math.max(0, Number(inv.items[item.id].stock || 0) - 1);
      inv.items[item.id].redeemedCount = Number(inv.items[item.id].redeemedCount || 0) + 1;
      setLocalJson(this.INVENTORY_KEY, inv);

      const today = getMacauDateParts(nowTs).dateStr;
      const redeemTs = Date.now();
      const sepIdx = String(sid || '').lastIndexOf('_');
      this._recordLocalRecentRedemption({
        classID: sepIdx > 0 ? String(sid).slice(0, sepIdx).toUpperCase() : '',
        studentID: sepIdx > 0 ? String(sid).slice(sepIdx + 1) : String(sid || ''),
        beforePoints: beforePoints,
        cost: cost,
        itemDetail: item.title,
        ts: redeemTs,
        dateStr: today,
      });
      this._pushMallRedeem(sid, item.id, cost, inv.items[item.id].stock, today, redeemTs, beforePoints);

      return Object.assign({}, res, {
        item: item,
        paidPrice: cost,
        remainingStock: inv.items[item.id].stock,
      });
    },

    syncRemoteInventory: function (nowTs) {
      const self = this;
      return GameBridge._fetchSheetRows().then(function (rows) {
       const gmap = getLocalJson('MP_V2_POINTS_GLOBAL_MAP', {});
        const redeemCountsByDateItem = {};
        const totalRedeemsByItem = {};
        const balSnaps = {};
        const mallRedeems = [];
        const v2Redeems = [];
        const seenV2Ids = {};

        rows.forEach(function (r) {
          const did = String((r && r.dateID) || '');
          const sc = String((r && r.score) || '');
          const cid = String((r && r.classID) || '').trim().toUpperCase();
          const stu = String((r && r.studentID) || '').trim();
          const rowTs = (r && r.Timestamp) ? (Date.parse(r.Timestamp) || 0) : 0;

          if (did.indexOf('POINTS_BAL|') === 0 && cid && stu) {
            const k = cid + '_' + stu;
            const cm = did.match(/\|C:(\d+)/), pm = did.match(/\|P:(\d+)/), tm = did.match(/\|T:(\d+)/);
            const ts = tm ? Number(tm[1]) : rowTs;
            const cVal = cm ? Number(cm[1]) : 0;
            if (!gmap[k] || ts >= (gmap[k].ts || 0)) {
              gmap[k] = { confirmed: cVal, pending: pm ? Number(pm[1]) : 0, ts: ts };
            }
            if (!balSnaps[k]) balSnaps[k] = [];
            balSnaps[k].push({ ts: ts, confirmed: cVal });
          } else if (did.indexOf('MALL_REDEEM|') === 0) {
            const parts = did.split('|');
            const itemId = parts[1];
            const dm = did.match(/\|D:(\d{4}-\d{2}-\d{2})/);
            const pm = did.match(/\|P:(\d+)/);
            const bm = did.match(/\|B:(\d+)/);
            const tm = did.match(/\|T:(\d+)/);
            const dStr = dm ? dm[1] : self.LAUNCH_DATE;
            if (itemId) {
              const key = dStr + '|' + itemId;
              redeemCountsByDateItem[key] = (redeemCountsByDateItem[key] || 0) + 1;
              totalRedeemsByItem[itemId] = (totalRedeemsByItem[itemId] || 0) + 1;
              if (cid && stu && Number(stu) < 98) {
                mallRedeems.push({
                  src: 'mall',
                  classID: cid,
                  studentID: stu,
                  sid: cid + '_' + stu,
                  beforePoints: bm ? Number(bm[1]) : null,
                  cost: pm ? Number(pm[1]) : 0,
                  itemDetail: self._getItemTitle(itemId),
                  ts: tm ? Number(tm[1]) : rowTs,
                  dateStr: dStr,
                });
              }
            }
          } else if (sc.charAt(0) === '{' && sc.indexOf('points_redeem') !== -1) {
            try {
              const batch = JSON.parse(sc);
              const evs = Array.isArray(batch && batch.events) ? batch.events : [];
              evs.forEach(function (ev) {
                if (!ev || ev.action !== 'points_redeem') return;
                const p = ev.payload || {};
                if (p.revoked) return;
                const rid = p.id || (String(p.sid || '') + '_' + String(p.ts || ev.clientTs || rowTs));
                if (seenV2Ids[rid]) return;
                seenV2Ids[rid] = true;
                const evSid = String(p.sid || (cid && stu ? cid + '_' + stu : '')).toUpperCase();
                const sep = evSid.lastIndexOf('_');
                if (sep <= 0) return;
                const ecid = evSid.slice(0, sep);
                const estu = evSid.slice(sep + 1);
                if (Number(estu) >= 98) return;
                const meta = p.meta || {};
                const detail = meta.itemTitle || meta.title || self._getItemTitle(meta.mallItemId || p.sourceType);
                v2Redeems.push({
                  src: 'v2',
                  classID: ecid,
                  studentID: estu,
                  sid: evSid,
                  beforePoints: meta.beforePoints !== undefined ? Number(meta.beforePoints) : null,
                  cost: Math.abs(Number(p.amount || 0)),
                  itemDetail: detail,
                  ts: Number(p.ts || ev.clientTs || rowTs || 0),
                  dateStr: p.dateStr || getMacauDateParts(p.ts || rowTs).dateStr,
                });
              });
            } catch (e) {}
          }
        });
        setLocalJson('MP_V2_POINTS_GLOBAL_MAP', gmap);

        const combined = mallRedeems.slice();
        v2Redeems.forEach(function (v) {
          const hasMallMatch = mallRedeems.some(function (m) {
            return m.sid === v.sid && m.cost === v.cost && Math.abs(m.ts - v.ts) < 15000;
          });
          if (!hasMallMatch) combined.push(v);
        });
        combined.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });

        combined.forEach(function (item) {
          if (item.beforePoints !== null && item.beforePoints !== undefined) return;
          const snaps = balSnaps[item.sid];
          if (!snaps || !snaps.length) return;
          let bestAfter = null;
          let bestBefore = null;
          snaps.forEach(function (sn) {
            const diff = sn.ts - item.ts;
            if (diff >= -2000 && diff <= 300000) {
              if (!bestAfter || Math.abs(diff) < Math.abs(bestAfter.ts - item.ts)) bestAfter = sn;
            } else if (diff >= -600000 && diff < -2000) {
              if (!bestBefore || sn.ts > bestBefore.ts) bestBefore = sn;
            }
          });
          if (bestAfter) item.beforePoints = bestAfter.confirmed + item.cost;
          else if (bestBefore) item.beforePoints = bestBefore.confirmed;
        });

        setLocalJson(self.RECENT_REDEEMS_KEY, combined.slice(0, 50));

        const today = getMacauDateParts(nowTs).dateStr;
        const startDate = self.LAUNCH_DATE <= today ? self.LAUNCH_DATE : today;
        const days = self._daysBetween(startDate, today);
        const itemsState = {};

        self.CATALOG.forEach(function (it) {
          let stock = it.initialStock;
          const startMs = Date.parse(startDate + 'T00:00:00Z');
          for (let d = 0; d <= days; d++) {
            const dayStr = new Date(startMs + d * 86400000).toISOString().slice(0, 10);
            if (d > 0) {
              stock = Math.min(it.maxStock, stock + it.dailyRestock);
            }
            const used = redeemCountsByDateItem[dayStr + '|' + it.id] || 0;
            stock = Math.max(0, stock - used);
          }
          itemsState[it.id] = {
            stock: stock,
            redeemedCount: totalRedeemsByItem[it.id] || 0,
          };
        });

        setLocalJson(self.INVENTORY_KEY, { lastRestockDate: today, items: itemsState });
        return self.getCatalogWithPricing(nowTs);
      }).catch(function () { return self.getCatalogWithPricing(nowTs); });
    },
  };

  try {
    Object.freeze(POINTS_RULES);
    Object.freeze(GameBridge);
    _lockMethod(PointsLedger, 'awardPoints');
    _lockMethod(PointsLedger, 'confirmPendingPoints');
    _lockMethod(Bonus1204Tracker, 'recordGameScore');
    _lockMethod(Bonus1204Tracker, 'recordDrillPoints');
    _lockMethod(Drill1204TimeBridge, 'recordPlayDuration');
  } catch (_) {}

  return {
    calculateQuizFinalScore: calculateQuizFinalScore,
    calculateMajorExamFinalScore: calculateMajorExamFinalScore,
    PointsLedger: PointsLedger,
    PointsMall: PointsMall,
    ArenaManager: ArenaManager,
    GameBridge: GameBridge,
    Drill1204TimeBridge: Drill1204TimeBridge,
    Bonus1204Tracker: Bonus1204Tracker,
    getMacauDateParts: getMacauDateParts,
  };
});
