/**
 * core/adaptive_formula100.js
 * 高一（文）4CD 公式比賽 100 題動態自適應推題引擎
 * - 每日上限：澳門時間 (UTC+8) 最多 2 次，每次 10 題
 * - 遊戲間隔門檻：第 1 次與第 2 次之間須完成指定遊戲《高一文組公式過三關》(formula-4cd-3stage)
 * - 5 維度科學評估：EWMA 掌握度、錯題近因權重、反應流暢度(<=5s熟練/>8.5s脆弱)、遺忘曲線衰減、T1/T2/T3 覆蓋均衡
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'));
  } else {
    root.MathAdaptiveFormula100 = factory(root.MathCoreConfig);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function (CONFIG) {
  'use strict';

  const MAX_DAILY_ROUNDS = 2;
  const QUESTIONS_PER_ROUND = 10;
  const REQUIRED_GAME_ID = 'formula-4cd-3stage';
  const REQUIRED_GAME_TITLE = '公式過三關：高一文組公式闖關';
  const PROFILE_PREFIX = 'MP_V2_FORMULA100_PROFILE_';
  const GAME_UNLOCK_PREFIX = 'MP_V2_FORMULA_4CD_GAME_UNLOCK_';

  function getMacauDateStr(ts) {
    const offsetMin = (CONFIG && CONFIG.arena && CONFIG.arena.timezoneOffsetMinutes) || 480;
    const ms = (ts || Date.now()) + offsetMin * 60 * 1000;
    return new Date(ms).toISOString().slice(0, 10);
  }

  function getJson(key, fallback) {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(key);
        if (raw) return JSON.parse(raw);
      }
    } catch (e) {}
    return fallback;
  }

  function setJson(key, val) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(val));
      }
    } catch (e) {}
  }

  function loadProfile(sid) {
    const base = {
      roundCounter: 0,
      qStats: {},
      tagStats: {},
      daily: {},
      history: [],
    };
    const saved = getJson(PROFILE_PREFIX + (sid || 'GUEST'), null);
    return saved && typeof saved === 'object' ? Object.assign(base, saved) : base;
  }

  function saveProfile(sid, profile) {
    setJson(PROFILE_PREFIX + (sid || 'GUEST'), profile);
  }

  function getEffectiveMaxRounds(rec) {
    const extra = Math.max(0, Number((rec && rec.extraRounds) || 0));
    return MAX_DAILY_ROUNDS + extra;
  }

  function ensureToday(profile, dateStr) {
    const d = dateStr || getMacauDateStr();
    if (!profile.daily[d]) {
      profile.daily[d] = {
        roundsCompleted: 0,
        extraRounds: 0,
        appliedVoucherCodes: [],
        round1DoneAt: null,
        lastRoundDoneAt: null,
        gameClearedAt: null,
      };
    }
    const rec = profile.daily[d];
    if (typeof rec.extraRounds !== 'number' || !isFinite(rec.extraRounds)) rec.extraRounds = 0;
    if (!Array.isArray(rec.appliedVoucherCodes)) rec.appliedVoucherCodes = [];
    if (!rec.lastRoundDoneAt && rec.round1DoneAt) rec.lastRoundDoneAt = rec.round1DoneAt;
    try {
      if (typeof localStorage !== 'undefined') {
        const extSid = localStorage.getItem(GAME_UNLOCK_PREFIX + d + '_' + (profile._sid || ''));
        const extAny = localStorage.getItem(GAME_UNLOCK_PREFIX + d);
        const ts = Number(extSid || extAny || 0);
        const lastDone = Number(rec.lastRoundDoneAt || rec.round1DoneAt || 0);
        if (ts > 0 && (!lastDone || ts >= lastDone) && (!rec.gameClearedAt || ts > rec.gameClearedAt)) {
          rec.gameClearedAt = ts;
        }
      }
    } catch (e) {}
    return rec;
  }

  function addExtraRounds(sid, count, voucherCode, ts) {
    const add = Math.max(1, Math.floor(Number(count || 1)));
    const d = getMacauDateStr(ts);
    const profile = loadProfile(sid);
    profile._sid = sid || 'GUEST';
    const rec = ensureToday(profile, d);
    const code = voucherCode ? String(voucherCode).trim().toUpperCase() : '';
    if (code && rec.appliedVoucherCodes.indexOf(code) !== -1) {
      return {
        ok: true,
        alreadyApplied: true,
        date: d,
        extraRounds: rec.extraRounds,
        maxRounds: getEffectiveMaxRounds(rec),
        roundsCompleted: rec.roundsCompleted,
      };
    }
    rec.extraRounds = Math.max(0, Number(rec.extraRounds || 0)) + add;
    if (code) rec.appliedVoucherCodes.push(code);
    saveProfile(sid, profile);
    return {
      ok: true,
      alreadyApplied: false,
      date: d,
      extraRounds: rec.extraRounds,
      maxRounds: getEffectiveMaxRounds(rec),
      roundsCompleted: rec.roundsCompleted,
    };
  }

  function markGameCleared(sid, ts) {
    const d = getMacauDateStr(ts);
    const stamp = ts || Date.now();
    const profile = loadProfile(sid);
    profile._sid = sid || 'GUEST';
    const rec = ensureToday(profile, d);
    rec.gameClearedAt = stamp;
    saveProfile(sid, profile);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(GAME_UNLOCK_PREFIX + d, String(stamp));
        if (sid) localStorage.setItem(GAME_UNLOCK_PREFIX + d + '_' + sid, String(stamp));
      }
    } catch (e) {}
    return rec;
  }

  function getGateStatus(sid) {
    const d = getMacauDateStr();
    const profile = loadProfile(sid);
    profile._sid = sid || 'GUEST';
    const rec = ensureToday(profile, d);
    const maxRounds = getEffectiveMaxRounds(rec);
    const extraRounds = Math.max(0, Number(rec.extraRounds || 0));

    if (rec.roundsCompleted >= maxRounds) {
      return {
        allowed: false,
        reason: 'daily_limit_reached',
        roundsCompleted: rec.roundsCompleted,
        todayCount: rec.roundsCompleted,
        maxRounds: maxRounds,
        maxDaily: maxRounds,
        extraRounds: extraRounds,
        requiredGameId: REQUIRED_GAME_ID,
        requiredGameTitle: REQUIRED_GAME_TITLE,
        message: '🔒 今日 ' + rec.roundsCompleted + ' / ' + maxRounds + ' 次「高一文組公式 100 題自適應刷題」已全部完成！請明天再來，或前往 A11 繼續遊玩《' + REQUIRED_GAME_TITLE + '》（4C、4D 班亦可於 A13 積分商城兌換額外刷題機會）。',
      };
    }

    const lastDone = Number(rec.lastRoundDoneAt || rec.round1DoneAt || 0);
    const gameClearedAfterLast = Boolean(rec.gameClearedAt && (!lastDone || Number(rec.gameClearedAt) >= lastDone));

    if (rec.roundsCompleted >= 1 && !gameClearedAfterLast) {
      const nextNo = rec.roundsCompleted + 1;
      return {
        allowed: false,
        reason: 'need_formula_game_between_drills',
        roundsCompleted: rec.roundsCompleted,
        todayCount: rec.roundsCompleted,
        nextRoundNo: nextNo,
        maxRounds: maxRounds,
        maxDaily: maxRounds,
        extraRounds: extraRounds,
        requiredGameId: REQUIRED_GAME_ID,
        requiredGameTitle: REQUIRED_GAME_TITLE,
        message: '🎮 今日已完成 ' + rec.roundsCompleted + ' / ' + maxRounds + ' 次公式刷題！依規定不可連續刷題，請先前往【A11 數學遊戲館】完成至少 1 局指定遊戲《' + REQUIRED_GAME_TITLE + '》，再回來解鎖今日第 ' + nextNo + ' 次自適應刷題。',
      };
    }

    return {
      allowed: true,
      reason: 'ok',
      roundsCompleted: rec.roundsCompleted,
      todayCount: rec.roundsCompleted,
      nextRoundNo: rec.roundsCompleted + 1,
      maxRounds: maxRounds,
      maxDaily: maxRounds,
      extraRounds: extraRounds,
      requiredGameId: REQUIRED_GAME_ID,
      requiredGameTitle: REQUIRED_GAME_TITLE,
      message: '可開始今日第 ' + (rec.roundsCompleted + 1) + ' / ' + maxRounds + ' 次公式自適應刷題（10 題）。',
    };
  }

  function classifyFluency(correct, ms) {
    const sec = (ms || 0) / 1000;
    if (correct && sec <= 5.0) return { code: 'FLUENT', label: '熟練秒答' };
    if (correct && sec <= 8.5) return { code: 'SOLID', label: '穩健正確' };
    if (correct) return { code: 'FRAGILE', label: '耗時偏長（脆弱記憶）' };
    if (sec <= 3.5) return { code: 'IMPULSIVE', label: '概念混淆/衝動誤判' };
    return { code: 'GAP', label: '公式盲點' };
  }

  function buildSessionQuestions(sid, allPool) {
    const pool = Array.isArray(allPool) ? allPool : [];
    const profile = loadProfile(sid);
    const nextRound = profile.roundCounter + 1;

    const examMastery = { T1: 0.5, T2: 0.5, T3: 0.5 };
    ['T1', 'T2', 'T3'].forEach(ex => {
      const qs = pool.filter(q => q.exam === ex);
      const seen = qs.filter(q => profile.qStats[q.id]);
      if (seen.length > 0) {
        examMastery[ex] = seen.reduce((s, q) => s + profile.qStats[q.id].mastery, 0) / seen.length;
      }
    });

    const buckets = { weak: [], unseen: [], review: [] };
    pool.forEach(q => {
      const st = profile.qStats[q.id];
      const ts = profile.tagStats[q.topic];
      const examBoost = (1 - (examMastery[q.exam] || 0.5)) * 0.25;
      const jitter = Math.random() * 0.08;

      if (!st) {
        const tagWeak = ts ? (1 - ts.mastery) * 0.5 : 0.25;
        buckets.unseen.push({
          q: q,
          score: 0.6 + tagWeak + examBoost + jitter,
          reason: ts && ts.mastery < 0.6 ? '薄弱考點延伸新題' : '新公式覆蓋探索',
        });
      } else {
        const roundsSince = Math.max(1, nextRound - (st.lastRound || 0));
        const stability = 1.5 + st.mastery * 5.0;
        const forgettingRisk = 1 - Math.exp(-roundsSince / stability);
        const latencyPenalty = st.avgMs > 8500 ? 0.25 : 0;
        const recentWrongBoost = st.lastWrongRound >= nextRound - 2 && st.lastWrongRound > 0 ? 0.45 : 0;

        if (st.mastery < 0.68 || recentWrongBoost > 0) {
          buckets.weak.push({
            q: q,
            score: (1 - st.mastery) + recentWrongBoost + latencyPenalty + forgettingRisk * 0.3 + jitter,
            reason: recentWrongBoost > 0 ? '錯題回爐補救' : (latencyPenalty > 0 ? '脆弱記憶提速強化' : '薄弱公式定向鞏固'),
          });
        } else {
          buckets.review.push({
            q: q,
            score: forgettingRisk + latencyPenalty * 0.8 + examBoost + jitter,
            reason: latencyPenalty > 0 ? '提速流暢度複習' : '遺忘曲線間隔喚回',
          });
        }
      }
    });

    buckets.weak.sort((a, b) => b.score - a.score);
    buckets.unseen.sort((a, b) => b.score - a.score);
    buckets.review.sort((a, b) => b.score - a.score);

    const picked = [];
    const used = new Set();
    function pickFrom(arr, maxN, balanceExam) {
      let taken = 0;
      const exCnt = { T1: 0, T2: 0, T3: 0 };
      picked.forEach(p => { exCnt[p.q.exam] = (exCnt[p.q.exam] || 0) + 1; });
      for (const item of arr) {
        if (taken >= maxN || picked.length >= QUESTIONS_PER_ROUND) break;
        if (used.has(item.q.id)) continue;
        if (balanceExam && (exCnt[item.q.exam] || 0) >= 4) continue;
        used.add(item.q.id);
        picked.push(item);
        exCnt[item.q.exam] = (exCnt[item.q.exam] || 0) + 1;
        taken++;
      }
    }

    if (profile.roundCounter === 0) {
      pickFrom(buckets.unseen, QUESTIONS_PER_ROUND, true);
    } else {
      pickFrom(buckets.weak, 5, false);
      pickFrom(buckets.unseen, 3, true);
      pickFrom(buckets.review, 2, false);
    }
    if (picked.length < QUESTIONS_PER_ROUND) pickFrom(buckets.unseen, QUESTIONS_PER_ROUND - picked.length, false);
    if (picked.length < QUESTIONS_PER_ROUND) pickFrom(buckets.weak, QUESTIONS_PER_ROUND - picked.length, false);
    if (picked.length < QUESTIONS_PER_ROUND) pickFrom(buckets.review, QUESTIONS_PER_ROUND - picked.length, false);

    return {
      roundNo: ensureToday(profile).roundsCompleted + 1,
      questions: picked.map(x => Object.assign({}, x.q, { _adaptiveReason: x.reason })),
      reasonsById: picked.reduce((acc, x) => { acc[x.q.id] = x.reason; return acc; }, {}),
    };
  }

  function evaluateSession(sid, records) {
    const list = Array.isArray(records) ? records : [];
    const profile = loadProfile(sid);
    profile._sid = sid || 'GUEST';
    const curRound = profile.roundCounter + 1;

    let correctCount = 0;
    let totalMs = 0;
    let fluentCount = 0;
    let fragileCount = 0;
    const weakTags = [];

    list.forEach(r => {
      const ms = Math.max(300, Number(r.durationMs || 4000));
      const ok = Boolean(r.correct);
      totalMs += ms;
      if (ok) correctCount++;

      const fl = classifyFluency(ok, ms);
      if (fl.code === 'FLUENT') fluentCount++;
      if (fl.code === 'FRAGILE') fragileCount++;
      if (!ok || fl.code === 'FRAGILE') {
        if (r.topic && weakTags.indexOf(r.topic) === -1) weakTags.push(r.topic);
      }

      let obs = ok ? (ms <= 5000 ? 1.0 : (ms <= 8500 ? 0.85 : 0.68)) : (ms <= 3500 ? 0.05 : 0.12);
      const st = profile.qStats[r.qId] || {
        attempts: 0, correct: 0, wrong: 0, streak: 0,
        mastery: 0.45, avgMs: 0, lastRound: 0, lastWrongRound: 0,
      };
      st.attempts += 1;
      if (ok) { st.correct += 1; st.streak += 1; }
      else { st.wrong += 1; st.streak = 0; st.lastWrongRound = curRound; }
      st.avgMs = st.attempts === 1 ? ms : Math.round(st.avgMs * 0.6 + ms * 0.4);
      st.mastery = Math.max(0.05, Math.min(0.99, st.mastery * 0.58 + obs * 0.42));
      st.lastRound = curRound;
      profile.qStats[r.qId] = st;

      if (r.topic) {
        const ts = profile.tagStats[r.topic] || { attempts: 0, correct: 0, mastery: 0.5 };
        ts.attempts += 1;
        if (ok) ts.correct += 1;
        ts.mastery = Math.max(0.05, Math.min(0.99, ts.mastery * 0.65 + obs * 0.35));
        profile.tagStats[r.topic] = ts;
      }
    });

    const d = getMacauDateStr();
    const rec = ensureToday(profile, d);
    const maxRounds = getEffectiveMaxRounds(rec);
    const doneNow = Date.now();
    rec.roundsCompleted = Math.min(maxRounds, rec.roundsCompleted + 1);
    if (rec.roundsCompleted === 1) rec.round1DoneAt = doneNow;
    rec.lastRoundDoneAt = doneNow;
    profile.roundCounter = curRound;

    const needGameForNext = rec.roundsCompleted < maxRounds;
    const avgSec = list.length > 0 ? Number((totalMs / list.length / 1000).toFixed(1)) : 0;
    const summary = {
      date: d,
      roundNo: rec.roundsCompleted,
      maxRounds: maxRounds,
      extraRounds: Math.max(0, Number(rec.extraRounds || 0)),
      nextRoundNo: rec.roundsCompleted + 1,
      total: list.length,
      correct: correctCount,
      avgSec: avgSec,
      fluentCount: fluentCount,
      fragileCount: fragileCount,
      weakTags: weakTags.slice(0, 6),
      seenCount: Object.keys(profile.qStats).length,
      needGameForNextRound: needGameForNext,
      needGameForRound2: needGameForNext,
      requiredGameId: REQUIRED_GAME_ID,
      requiredGameTitle: REQUIRED_GAME_TITLE,
    };
    profile.history.push(summary);
    if (profile.history.length > 40) profile.history = profile.history.slice(-40);
    saveProfile(sid, profile);
    return summary;
  }

  return {
    MAX_DAILY_ROUNDS: MAX_DAILY_ROUNDS,
    QUESTIONS_PER_ROUND: QUESTIONS_PER_ROUND,
    REQUIRED_GAME_ID: REQUIRED_GAME_ID,
    REQUIRED_GAME_TITLE: REQUIRED_GAME_TITLE,
    getMacauDateStr: getMacauDateStr,
    getGateStatus: getGateStatus,
    markGameCleared: markGameCleared,
    addExtraRounds: addExtraRounds,
    buildSessionQuestions: buildSessionQuestions,
    evaluateSession: evaluateSession,
    classifyFluency: classifyFluency,
    loadProfile: loadProfile,
  };
});
