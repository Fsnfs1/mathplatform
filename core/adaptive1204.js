/**
 * core/adaptive1204.js
 * 1204 大測三強化訓練：5 檔自適應推題引擎 + 公平積分體系 + 防秒猜護欄 + 雙榜單
 * Works as both CommonJS (`module.exports`) and Browser global (`window.MathAdaptive1204`).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'));
  } else {
    root.MathAdaptive1204 = factory(root.MathCoreConfig);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function (CONFIG) {
  'use strict';

  const LEVEL_SPECS = {
    1: { estTimeSec: 20, minReadSec: 3, basePoints: 2 },
    2: { estTimeSec: 30, minReadSec: 4, basePoints: 4 },
    3: { estTimeSec: 45, minReadSec: 5, basePoints: 7 },
    4: { estTimeSec: 65, minReadSec: 6, basePoints: 12 },
    5: { estTimeSec: 85, minReadSec: 8, basePoints: 18 },
  };

  const TIER_QUOTAS = {
    1: { 1: 8, 2: 5, 3: 1, 4: 0, 5: 0 },
    2: { 1: 3, 2: 5, 3: 4, 4: 0, 5: 0 },
    3: { 1: 0, 2: 2, 3: 5, 4: 3, 5: 0 },
    4: { 1: 0, 2: 0, 3: 3, 4: 4, 5: 2 },
    5: { 1: 0, 2: 0, 3: 1, 4: 3, 5: 4 },
  };

  const DIAGNOSTIC_QUOTAS = { 1: 2, 2: 2, 3: 3, 4: 2, 5: 1 };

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

  function getMacauDateStr(ts) {
    const offsetMin = (CONFIG && CONFIG.arena && CONFIG.arena.timezoneOffsetMinutes) || 480;
    const ms = (ts || Date.now()) + offsetMin * 60 * 1000;
    return new Date(ms).toISOString().slice(0, 10);
  }

  function stateKey(sid, bankId) {
    return 'MP_V2_1204_STATE_' + String(sid || 'GUEST').toUpperCase() + '_' + String(bankId || '4cd_1204');
  }

  function lbKey(kind, bankId) {
    return 'MP_V2_1204_LB_' + String(kind || 'ABILITY').toUpperCase() + '_' + String(bankId || '4cd_1204');
  }

  function remoteLbKey(kind, bankId) {
    return 'MP_V2_1204_LB_REMOTE_' + String(kind || 'ABILITY').toUpperCase() + '_' + String(bankId || '4cd_1204');
  }

  function getDefaultState() {
    return {
      currentTier: null,
      sessionCount: 0,
      cycleCount: 0,
      recentAccs: [],
      dailyScoredSessions: {},
      tierUpAwarded: [],
      questionStatus: {},
      wrongHistory: {},
      slowQids: [],
      wrongPrereqTags: [],
      abilityPoints: 0,
      growthPoints: 0,
      totalDrill1204Points: 0,
      wrongClearedCount: 0,
      streakDays: 0,
      lastSessionDate: null,
    };
  }

  function getState(sid, bankId) {
    const def = getDefaultState();
    const raw = getLocalJson(stateKey(sid, bankId), null);
    if (!raw || typeof raw !== 'object') return def;
    return Object.assign({}, def, raw, {
      recentAccs: Array.isArray(raw.recentAccs) ? raw.recentAccs : [],
      dailyScoredSessions: raw.dailyScoredSessions && typeof raw.dailyScoredSessions === 'object' ? raw.dailyScoredSessions : {},
      tierUpAwarded: Array.isArray(raw.tierUpAwarded) ? raw.tierUpAwarded : [],
      questionStatus: raw.questionStatus && typeof raw.questionStatus === 'object' ? raw.questionStatus : {},
      wrongHistory: raw.wrongHistory && typeof raw.wrongHistory === 'object' ? raw.wrongHistory : {},
      slowQids: Array.isArray(raw.slowQids) ? raw.slowQids : [],
      wrongPrereqTags: Array.isArray(raw.wrongPrereqTags) ? raw.wrongPrereqTags : [],
    });
  }

  function saveState(sid, bankId, state) {
    setLocalJson(stateKey(sid, bankId), state);
    return state;
  }

  function shuffle(arr, rng) {
    const out = arr.slice();
    const rand = rng || Math.random;
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function getQuestionLevel(q) {
    const l = Number(q && q.level);
    if (l >= 1 && l <= 5) return l;
    const d = String((q && q.difficulty) || '');
    const m = d.match(/L(\d)/i);
    if (m) return Math.max(1, Math.min(5, Number(m[1])));
    return 1;
  }

  function getSpec(level) {
    return LEVEL_SPECS[Math.max(1, Math.min(5, Number(level) || 1))] || LEVEL_SPECS[1];
  }

  function buildSessionQuestions(sid, bankId, allQuestions, opts) {
    const pool = Array.isArray(allQuestions) ? allQuestions.slice() : [];
    const options = opts || {};
    const rng = options.rng || Math.random;
    const st = getState(sid, bankId);
    const is5BC = String(bankId || '').indexOf('5bc') >= 0;

    if (pool.length === 0) {
      return {
        isDiagnostic: true,
        tier: 3,
        cycleCount: st.cycleCount || 0,
        questions: [],
        estTotalSec: 0,
        reflowCount: 0,
      };
    }

    // Check if all questions are mastered_2 -> enter/advance cyclic review
    const allMastered = pool.length > 0 && pool.every(function (q) {
      return st.questionStatus[q.id] === 'mastered_2';
    });
    if (allMastered) {
      st.cycleCount = (st.cycleCount || 0) + 1;
      saveState(sid, bankId, st);
    }

    const isDiagnostic = st.currentTier === null || st.sessionCount === 0;
    const tier = isDiagnostic ? 3 : Math.max(1, Math.min(5, Number(st.currentTier) || 1));
    const quotaMap = Object.assign({}, isDiagnostic ? DIAGNOSTIC_QUOTAS : TIER_QUOTAS[tier]);
    const totalTarget = Object.keys(quotaMap).reduce(function (acc, k) {
      return acc + quotaMap[k];
    }, 0);

    const selected = [];
    const selectedIds = {};
    const moduleCounts = {};
    const maxMajorModCount = is5BC ? Math.floor(totalTarget * 0.6) : totalTarget;

    function canTakeModule(q) {
      if (!is5BC) return true;
      const mod = q.module || q.category || '';
      if (mod !== '數列' && mod !== '計數原理與排列') return true;
      return (moduleCounts[mod] || 0) < maxMajorModCount;
    }

    function addQuestion(q, tagReason) {
      if (!q || selectedIds[q.id]) return false;
      selectedIds[q.id] = true;
      const mod = q.module || q.category || '';
      moduleCounts[mod] = (moduleCounts[mod] || 0) + 1;
      const lvl = getQuestionLevel(q);
      const spec = getSpec(lvl);
      selected.push(Object.assign({}, q, {
        level: lvl,
        estTimeSec: q.estTimeSec || spec.estTimeSec,
        minReadSec: q.minReadSec || spec.minReadSec,
        basePoints: q.basePoints || spec.basePoints,
        _pickReason: tagReason || 'quota',
        _statusBefore: st.questionStatus[q.id] || 'new',
      }));
      return true;
    }

    if (isDiagnostic) {
      // Cold-start diagnostic: L1x2, L2x2, L3x3, L4x2, L5x1; for 5BC: 5 數列 + 4 計數原理與排列 + 1 數學歸納法
      if (is5BC) {
        const indPool = shuffle(pool.filter(function (q) { return q.module === '數學歸納法'; }), rng);
        let pickedInd = false;
        // Prefer L3 or L2 induction question for diagnostic
        const indPref = indPool.filter(function (q) { return getQuestionLevel(q) >= 2 && getQuestionLevel(q) <= 4; });
        const indPick = indPref[0] || indPool[0];
        if (indPick && addQuestion(indPick, 'diagnostic')) {
          const lvl = getQuestionLevel(indPick);
          quotaMap[lvl] = Math.max(0, (quotaMap[lvl] || 0) - 1);
          pickedInd = true;
        }
        const targetMods = { '數列': 5, '計數原理與排列': 4 };
        if (!pickedInd) targetMods['數列'] = 6;
        [1, 2, 3, 4, 5].forEach(function (lvl) {
          let need = quotaMap[lvl] || 0;
          const candidates = shuffle(pool.filter(function (q) {
            return !selectedIds[q.id] && getQuestionLevel(q) === lvl && q.module !== '數學歸納法';
          }), rng);
          candidates.sort(function (a, b) {
            const remA = (targetMods[a.module] || 0) - (moduleCounts[a.module] || 0);
            const remB = (targetMods[b.module] || 0) - (moduleCounts[b.module] || 0);
            return remB - remA;
          });
          for (let i = 0; i < candidates.length && need > 0; i++) {
            const q = candidates[i];
            if ((moduleCounts[q.module] || 0) < (targetMods[q.module] || 10)) {
              if (addQuestion(q, 'diagnostic')) need--;
            }
          }
          // Fallback if strict module target blocked
          for (let i = 0; i < candidates.length && need > 0; i++) {
            if (addQuestion(candidates[i], 'diagnostic')) need--;
          }
        });
      } else {
        [1, 2, 3, 4, 5].forEach(function (lvl) {
          const need = quotaMap[lvl] || 0;
          const candidates = shuffle(pool.filter(function (q) {
            return !selectedIds[q.id] && getQuestionLevel(q) === lvl;
          }), rng);
          for (let i = 0; i < candidates.length && i < need; i++) {
            addQuestion(candidates[i], 'diagnostic');
          }
        });
      }
      // Order diagnostic micro-gradient easy -> hard
      selected.sort(function (a, b) { return a.level - b.level; });
      return {
        isDiagnostic: true,
        tier: tier,
        cycleCount: st.cycleCount || 0,
        questions: selected,
        estTotalSec: selected.reduce(function (s, q) { return s + q.estTimeSec; }, 0),
        reflowCount: 0,
      };
    }

    // Regular Adaptive Session (>= 2)
    const nextSessionIdx = (st.sessionCount || 0) + 1;
    const maxReflow = Math.min(3, Math.floor(totalTarget * 0.3));
    let reflowCount = 0;

    // 1. Error reflow (+1 and +3 sessions)
    const reflowCandidates = pool.filter(function (q) {
      const status = st.questionStatus[q.id];
      if (status !== 'wrong' && status !== 'mastered_1') return false;
      const hist = st.wrongHistory[q.id];
      if (!hist) return false;
      const diff = nextSessionIdx - Number(hist.missedAtSession || 0);
      return diff === 1 || diff === 3 || status === 'wrong';
    });
    // Sort exact +1 / +3 matches first
    reflowCandidates.sort(function (a, b) {
      const da = nextSessionIdx - Number((st.wrongHistory[a.id] && st.wrongHistory[a.id].missedAtSession) || 0);
      const db = nextSessionIdx - Number((st.wrongHistory[b.id] && st.wrongHistory[b.id].missedAtSession) || 0);
      const exactA = (da === 1 || da === 3) ? 0 : 1;
      const exactB = (db === 1 || db === 3) ? 0 : 1;
      if (exactA !== exactB) return exactA - exactB;
      return Math.abs(getQuestionLevel(a) - tier) - Math.abs(getQuestionLevel(b) - tier);
    });

    for (let i = 0; i < reflowCandidates.length && reflowCount < maxReflow && selected.length < totalTarget; i++) {
      const q = reflowCandidates[i];
      if (!canTakeModule(q)) continue;
      if (addQuestion(q, 'reflow')) {
        reflowCount++;
        // Replace one quota slot from same or closest level
        const ql = getQuestionLevel(q);
        if (quotaMap[ql] > 0) {
          quotaMap[ql]--;
        } else {
          const availLvls = [1, 2, 3, 4, 5].filter(function (l) { return quotaMap[l] > 0; });
          if (availLvls.length > 0) {
            availLvls.sort(function (a, b) { return Math.abs(a - ql) - Math.abs(b - ql); });
            quotaMap[availLvls[0]]--;
          }
        }
      }
    }

    // 2. Prerequisite remediation priority list (for L1-L3 slots)
    const prereqSet = {};
    (st.wrongPrereqTags || []).forEach(function (t) { prereqSet[t] = true; });

    // Helper to pick candidates at a specific level with priority:
    // new + prereq match -> new -> wrong -> slow -> mastered_1 -> mastered_2 (cyclic)
    function pickFromPool(lvl, need, enforceModuleCap) {
      let picked = 0;
      const sameLvl = pool.filter(function (q) { return !selectedIds[q.id] && getQuestionLevel(q) === lvl; });
      const newPrereq = shuffle(sameLvl.filter(function (q) {
        return (!st.questionStatus[q.id] || st.questionStatus[q.id] === 'new') && prereqSet[q.prereqTag];
      }), rng);
      const newNormal = shuffle(sameLvl.filter(function (q) {
        return (!st.questionStatus[q.id] || st.questionStatus[q.id] === 'new') && !prereqSet[q.prereqTag];
      }), rng);
      const wrongSame = shuffle(sameLvl.filter(function (q) {
        return st.questionStatus[q.id] === 'wrong';
      }), rng);
      const slowSame = shuffle(sameLvl.filter(function (q) {
        return st.slowQids.indexOf(q.id) >= 0;
      }), rng);
      const mastered1 = shuffle(sameLvl.filter(function (q) {
        return st.questionStatus[q.id] === 'mastered_1';
      }), rng);
      const mastered2 = shuffle(sameLvl.filter(function (q) {
        return st.questionStatus[q.id] === 'mastered_2';
      }), rng);

      const ordered = newPrereq.concat(newNormal, wrongSame, slowSame, mastered1, mastered2);
      for (let i = 0; i < ordered.length && picked < need; i++) {
        const q = ordered[i];
        if (enforceModuleCap && !canTakeModule(q)) continue;
        const reason = prereqSet[q.prereqTag] && (!st.questionStatus[q.id] || st.questionStatus[q.id] === 'new')
          ? 'prereq_remediation'
          : (st.questionStatus[q.id] === 'mastered_2' ? 'cyclic_review' : 'quota');
        if (addQuestion(q, reason)) picked++;
      }
      return picked;
    }

    // 3. Fill level quotas
    [5, 4, 3, 2, 1].forEach(function (lvl) {
      const need = quotaMap[lvl] || 0;
      if (need <= 0) return;
      const got = pickFromPool(lvl, need, true);
      quotaMap[lvl] = need - got;
    });

    // 4. Exhaustion fallback: fill any unfilled slots from adjacent/lower levels (L2-L3 new -> slow -> cyclic)
    let remainingSlots = totalTarget - selected.length;
    if (remainingSlots > 0) {
      const fallbackLevels = [3, 2, 4, 1, 5];
      for (let idx = 0; idx < fallbackLevels.length && remainingSlots > 0; idx++) {
        const got = pickFromPool(fallbackLevels[idx], remainingSlots, true);
        remainingSlots -= got;
      }
    }
    // Final safety fallback ignoring module cap if bank pool is tiny
    if (selected.length < totalTarget) {
      const allRem = shuffle(pool.filter(function (q) { return !selectedIds[q.id]; }), rng);
      for (let i = 0; i < allRem.length && selected.length < totalTarget; i++) {
        addQuestion(allRem[i], 'fallback');
      }
    }

    // 5. For 5BC Tier >= 3, group any 數學歸納法 questions contiguously as a micro-group
    if (is5BC && tier >= 3) {
      const indItems = selected.filter(function (q) { return q.module === '數學歸納法'; });
      const nonIndItems = selected.filter(function (q) { return q.module !== '數學歸納法'; });
      if (indItems.length >= 2) {
        indItems.sort(function (a, b) { return (a.num || 0) - (b.num || 0); });
        const insertAt = Math.min(nonIndItems.length, Math.max(1, Math.floor(nonIndItems.length / 2)));
        const merged = nonIndItems.slice(0, insertAt).concat(indItems, nonIndItems.slice(insertAt));
        selected.length = 0;
        Array.prototype.push.apply(selected, merged);
      }
    }

    return {
      isDiagnostic: false,
      tier: tier,
      cycleCount: st.cycleCount || 0,
      questions: selected,
      estTotalSec: selected.reduce(function (s, q) { return s + q.estTimeSec; }, 0),
      reflowCount: reflowCount,
    };
  }

  /**
   * In-session guardrail:
   * - 3 consecutive wrong -> lower remaining unanswered questions by 1 level
   * - 4 consecutive fast correct (elapsedSec <= estTimeSec) -> raise last 2 unanswered questions by 1 level
   */
  function applyInSessionGuardrail(sessionQuestions, currentIndex, recentResults, allQuestions) {
    const qs = Array.isArray(sessionQuestions) ? sessionQuestions : [];
    const pool = Array.isArray(allQuestions) ? allQuestions : [];
    const results = Array.isArray(recentResults) ? recentResults : [];
    const usedIds = {};
    qs.forEach(function (q) { if (q && q.id) usedIds[q.id] = true; });

    // Check last 3 wrong
    if (results.length >= 3) {
      const last3 = results.slice(-3);
      if (last3.every(function (r) { return !r.isCorrect; })) {
        let swapped = 0;
        for (let i = currentIndex + 1; i < qs.length; i++) {
          const curLvl = getQuestionLevel(qs[i]);
          if (curLvl <= 1) continue;
          const targetLvl = curLvl - 1;
          const repl = pool.find(function (cand) {
            return !usedIds[cand.id] && getQuestionLevel(cand) === targetLvl;
          });
          if (repl) {
            usedIds[repl.id] = true;
            const spec = getSpec(targetLvl);
            qs[i] = Object.assign({}, repl, {
              level: targetLvl,
              estTimeSec: repl.estTimeSec || spec.estTimeSec,
              minReadSec: repl.minReadSec || spec.minReadSec,
              basePoints: repl.basePoints || spec.basePoints,
              _pickReason: 'guardrail_down',
            });
            swapped++;
          }
        }
        return { action: swapped > 0 ? 'downgrade_remaining' : 'none', swapped: swapped };
      }
    }

    // Check last 4 fast correct
    if (results.length >= 4) {
      const last4 = results.slice(-4);
      const allFastCorrect = last4.every(function (r) {
        const est = Number(r.estTimeSec || getSpec(r.level).estTimeSec);
        return r.isCorrect && Number(r.elapsedSec || 0) <= est && Number(r.elapsedSec || 0) >= getSpec(r.level).minReadSec;
      });
      if (allFastCorrect) {
        let swapped = 0;
        const startIdx = Math.max(currentIndex + 1, qs.length - 2);
        for (let i = startIdx; i < qs.length; i++) {
          const curLvl = getQuestionLevel(qs[i]);
          if (curLvl >= 5) continue;
          const targetLvl = curLvl + 1;
          const repl = pool.find(function (cand) {
            return !usedIds[cand.id] && getQuestionLevel(cand) === targetLvl;
          });
          if (repl) {
            usedIds[repl.id] = true;
            const spec = getSpec(targetLvl);
            qs[i] = Object.assign({}, repl, {
              level: targetLvl,
              estTimeSec: repl.estTimeSec || spec.estTimeSec,
              minReadSec: repl.minReadSec || spec.minReadSec,
              basePoints: repl.basePoints || spec.basePoints,
              _pickReason: 'guardrail_up',
            });
            swapped++;
          }
        }
        return { action: swapped > 0 ? 'upgrade_last2' : 'none', swapped: swapped };
      }
    }

    return { action: 'none', swapped: 0 };
  }

  const _evalCooldownBySid = {};

  function _getLastEvalTs(key) {
    const mem = _evalCooldownBySid[key] || 0;
    let sess = 0;
    try {
      if (typeof sessionStorage !== 'undefined') {
        sess = Number(sessionStorage.getItem('MP_1204_EVAL_' + key) || 0);
      }
    } catch (_) {}
    return Math.max(mem, sess);
  }

  function _setLastEvalTs(key, ts) {
    _evalCooldownBySid[key] = ts;
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('MP_1204_EVAL_' + key, String(ts));
      }
    } catch (_) {}
  }

  function evaluateSession(sid, bankId, sessionRecords, meta) {
    const records = Array.isArray(sessionRecords) ? sessionRecords : [];
    const info = meta || {};
    const st = getState(sid, bankId);
    const today = getMacauDateStr();
    const evalKey = String(sid || '') + '|' + String(bankId || '');
    const nowEval = Date.now();
    if (nowEval - _getLastEvalTs(evalKey) < 15000) {
      return {
        sid: sid,
        bankId: bankId,
        blocked: true,
        reason: 'cooldown_active',
        totalPoints: 0,
        cumulativeAbilityPoints: st.abilityPoints,
        cumulativeGrowthPoints: st.growthPoints,
      };
    }
    const rawElapsedSum = records.reduce(function (acc, r) {
      return acc + Math.max(0, Number((r && r.elapsedSec) || 0));
    }, 0);
    if (records.length > 0 && rawElapsedSum < Math.max(3, records.length * 1.2)) {
      return {
        sid: sid,
        bankId: bankId,
        blocked: true,
        reason: 'invalid_timing',
        totalPoints: 0,
        cumulativeAbilityPoints: st.abilityPoints,
        cumulativeGrowthPoints: st.growthPoints,
      };
    }
    _setLastEvalTs(evalKey, nowEval);
    const nextSessionIdx = (st.sessionCount || 0) + 1;
    const wasDiagnostic = st.currentTier === null || st.sessionCount === 0;
    const prevTier = st.currentTier || 3;

    let correctCount = 0;
    let totalElapsedSec = 0;
    let totalEstSec = 0;
    let hastyCount = 0;
    let rawWeightedBase = 0;
    let wrongClearedThisRound = 0;
    let maxLevel = 1;
    let maxLevelTotal = 0;
    let maxLevelCorrect = 0;
    let l12Total = 0;
    let l12Correct = 0;
    let l3Correct = 0;
    let l45Correct = 0;

    records.forEach(function (r) {
      const lvl = getQuestionLevel(r);
      if (lvl > maxLevel) maxLevel = lvl;
    });

    const newWrongPrereqs = [];
    records.forEach(function (r) {
      const lvl = getQuestionLevel(r);
      const spec = getSpec(lvl);
      const est = Number(r.estTimeSec || spec.estTimeSec);
      const minRead = Number(r.minReadSec || spec.minReadSec);
      const basePts = Number(r.basePoints || spec.basePoints);
      const elapsed = Math.max(0, Number(r.elapsedSec || 0));
      const statusBefore = r.statusBefore || st.questionStatus[r.qid] || 'new';

      totalElapsedSec += elapsed;
      totalEstSec += est;
      if (lvl <= 2) l12Total++;
      if (lvl === maxLevel) maxLevelTotal++;

      const isHasty = elapsed < minRead;
      if (isHasty) hastyCount++;

      if (r.isCorrect) {
        correctCount++;
        if (lvl <= 2) l12Correct++;
        if (lvl === 3) l3Correct++;
        if (lvl >= 4) l45Correct++;
        if (lvl === maxLevel) maxLevelCorrect++;

        // Status multiplier
        let statusMult = 1.0;
        if (statusBefore === 'wrong') {
          statusMult = 0.7;
          st.questionStatus[r.qid] = 'mastered_1';
          st.wrongHistory[r.qid] = st.wrongHistory[r.qid] || { missedAtSession: nextSessionIdx, retestWins: 0 };
          st.wrongHistory[r.qid].retestWins = (st.wrongHistory[r.qid].retestWins || 0) + 1;
        } else if (statusBefore === 'mastered_1') {
          statusMult = 0.7;
          st.questionStatus[r.qid] = 'mastered_2';
          st.wrongClearedCount = (st.wrongClearedCount || 0) + 1;
          wrongClearedThisRound++;
          delete st.wrongHistory[r.qid];
        } else if (statusBefore === 'mastered_2') {
          statusMult = (st.cycleCount || 0) >= 1 ? 0.5 : 0;
        } else {
          st.questionStatus[r.qid] = 'mastered_2';
        }

        let qPts = Math.round(basePts * statusMult);
        if (isHasty) {
          qPts = Math.floor(qPts * 0.5);
        }
        rawWeightedBase += qPts;

        // Track slow (>1.5x est) vs improved speed
        if (elapsed > est * 1.5) {
          if (st.slowQids.indexOf(r.qid) === -1) st.slowQids.push(r.qid);
        } else {
          st.slowQids = st.slowQids.filter(function (id) { return id !== r.qid; });
        }
      } else {
        st.questionStatus[r.qid] = 'wrong';
        st.wrongHistory[r.qid] = { missedAtSession: nextSessionIdx, retestWins: 0 };
        if (lvl >= 4 && r.prereqTag) {
          newWrongPrereqs.push(r.prereqTag);
        }
      }
    });

    if (newWrongPrereqs.length > 0) {
      st.wrongPrereqTags = newWrongPrereqs.slice(-5);
    } else if (records.length > 0 && correctCount / records.length >= 0.8) {
      st.wrongPrereqTags = [];
    }

    const totalQ = records.length || 1;
    const acc = correctCount / totalQ;
    const hastyPenalized = hastyCount >= 3;

    // Accuracy multiplier
    let accMult = 1.0;
    if (hastyPenalized) {
      accMult = 1.0;
    } else if (acc >= 0.9) {
      accMult = 1.2;
    } else if (acc >= 0.8) {
      accMult = 1.1;
    } else if (acc >= 0.6) {
      accMult = 1.0;
    } else {
      accMult = 0.9;
    }

    const scaledBase = Math.floor(rawWeightedBase * accMult);

    // Focus bonus (+5, max 2 per day, cancelled if >= 3 hasty)
    const todayScored = Number(st.dailyScoredSessions[today] || 0);
    let focusBonus = 0;
    if (!hastyPenalized && records.length > 0 && todayScored < 2) {
      focusBonus = 5;
      st.dailyScoredSessions[today] = todayScored + 1;
    }

    // Compute new Tier
    let newTier = prevTier;
    let tierChangeReason = '維持當前檔位';
    if (wasDiagnostic) {
      const l12Acc = l12Total > 0 ? l12Correct / l12Total : 1;
      if (correctCount >= 9 && l45Correct >= 2) newTier = 5;
      else if (correctCount >= 8 && l45Correct >= 1) newTier = 4;
      else if (correctCount >= 6 && l3Correct >= 2) newTier = 3;
      else if (correctCount >= 4 && l12Acc >= 0.5) newTier = 2;
      else newTier = 1;
      tierChangeReason = '診斷定檔為 Tier ' + newTier;
    } else {
      const avgTimeRatio = totalEstSec > 0 ? totalElapsedSec / totalEstSec : 1;
      const maxLevelAcc = maxLevelTotal > 0 ? maxLevelCorrect / maxLevelTotal : 1;
      const lastAcc = st.recentAccs.length > 0 ? st.recentAccs[st.recentAccs.length - 1] : 1;

      if (prevTier <= 3 && acc >= 0.95 && avgTimeRatio < 0.8) {
        newTier = Math.min(5, prevTier + 2);
        tierChangeReason = '表現極佳！快速跳級 +2 檔';
      } else if (acc >= 0.8 && maxLevelAcc >= 0.5 && totalElapsedSec <= 720) {
        newTier = Math.min(5, prevTier + 1);
        tierChangeReason = '達標常規升級 +1 檔';
      } else if (acc < 0.6 || (acc < 0.65 && lastAcc < 0.65)) {
        newTier = Math.max(1, prevTier - 1);
        tierChangeReason = '保護性降級 -1 檔（補強基礎）';
      }
    }

    // Progress / Growth bonuses
    let tierJumpBonus = 0;
    if (!wasDiagnostic && newTier > prevTier && st.tierUpAwarded.indexOf(newTier) === -1) {
      tierJumpBonus = 15;
      st.tierUpAwarded.push(newTier);
    } else if (wasDiagnostic && newTier >= 1) {
      st.tierUpAwarded.push(newTier);
    }

    let improveBonus = 0;
    if (st.recentAccs.length >= 1) {
      const avgRecent = st.recentAccs.reduce(function (a, b) { return a + b; }, 0) / st.recentAccs.length;
      if (acc >= avgRecent + 0.1) {
        improveBonus = 8;
      }
    }

    const growthEarned = focusBonus + tierJumpBonus + improveBonus;
    const totalPoints = scaledBase + growthEarned;

    // Update student state
    st.currentTier = newTier;
    st.sessionCount = nextSessionIdx;
    st.recentAccs = st.recentAccs.concat([acc]).slice(-3);
    st.abilityPoints = (st.abilityPoints || 0) + totalPoints;
    st.growthPoints = (st.growthPoints || 0) + growthEarned + wrongClearedThisRound * 5;
    st.totalDrill1204Points = (st.totalDrill1204Points || 0) + totalPoints;
    if (st.lastSessionDate !== today) {
      st.streakDays = (st.streakDays || 0) + 1;
      st.lastSessionDate = today;
    }
    saveState(sid, bankId, st);

    // Update dual local leaderboards
    const studentName = info.name || sid;
    const classID = info.classID || String(sid).split('_')[0];
    const studentID = info.studentID || String(sid).split('_')[1] || '1';
    const lbEntry = {
      sid: sid,
      classID: classID,
      studentID: studentID,
      name: studentName,
      tier: newTier,
      abilityPoints: st.abilityPoints,
      growthPoints: st.growthPoints,
      wrongClearedCount: st.wrongClearedCount,
      streakDays: st.streakDays,
      ts: Date.now(),
    };
    upsertLeaderboard(lbKey('ABILITY', bankId), lbEntry, 'abilityPoints');
    upsertLeaderboard(lbKey('GROWTH', bankId), lbEntry, 'growthPoints');
    pushRemoteState(bankId, lbEntry);

    return {
      sid: sid,
      bankId: bankId,
      wasDiagnostic: wasDiagnostic,
      prevTier: prevTier,
      newTier: newTier,
      tierChangeReason: tierChangeReason,
      correctCount: correctCount,
      totalQuestions: records.length,
      accuracy: acc,
      totalElapsedSec: Math.round(totalElapsedSec),
      hastyCount: hastyCount,
      hastyPenalized: hastyPenalized,
      rawWeightedBase: rawWeightedBase,
      accMult: accMult,
      scaledBase: scaledBase,
      focusBonus: focusBonus,
      tierJumpBonus: tierJumpBonus,
      improveBonus: improveBonus,
      totalPoints: totalPoints,
      cumulativeAbilityPoints: st.abilityPoints,
      cumulativeGrowthPoints: st.growthPoints,
      cycleCount: st.cycleCount || 0,
      wrongClearedThisRound: wrongClearedThisRound,
    };
  }

  function upsertLeaderboard(key, entry, sortField) {
    const list = getLocalJson(key, []);
    const idx = list.findIndex(function (x) { return x && x.sid === entry.sid; });
    if (idx >= 0) {
      list[idx] = Object.assign({}, list[idx], entry, {
        abilityPoints: Math.max(Number(list[idx].abilityPoints || 0), Number(entry.abilityPoints || 0)),
        growthPoints: Math.max(Number(list[idx].growthPoints || 0), Number(entry.growthPoints || 0)),
      });
    } else {
      list.push(entry);
    }
    list.sort(function (a, b) {
      return Number(b[sortField] || 0) - Number(a[sortField] || 0);
    });
    setLocalJson(key, list.slice(0, 30));
  }

  function mergeLb(local, remote, sortField) {
    const bySid = {};
    (local || []).concat(remote || []).forEach(function (r) {
      if (!r || !r.sid) return;
      const cur = bySid[r.sid];
      if (!cur || Number(r[sortField] || 0) > Number(cur[sortField] || 0)) {
        bySid[r.sid] = r;
      }
    });
    return Object.keys(bySid)
      .map(function (k) { return bySid[k]; })
      .sort(function (a, b) { return Number(b[sortField] || 0) - Number(a[sortField] || 0); })
      .slice(0, 10);
  }

  function getDualLeaderboards(bankId) {
    const abLocal = getLocalJson(lbKey('ABILITY', bankId), []);
    const abRemote = getLocalJson(remoteLbKey('ABILITY', bankId), []);
    const grLocal = getLocalJson(lbKey('GROWTH', bankId), []);
    const grRemote = getLocalJson(remoteLbKey('GROWTH', bankId), []);
    return {
      ability: mergeLb(abLocal, abRemote, 'abilityPoints'),
      growth: mergeLb(grLocal, grRemote, 'growthPoints'),
    };
  }

  function pushRemoteState(bankId, entry) {
    try {
      const formUrl = CONFIG && CONFIG.endpoints && CONFIG.endpoints.googleFormUrl;
      const f = CONFIG && CONFIG.endpoints && CONFIG.endpoints.formFields;
      if (!formUrl || !f || typeof fetch !== 'function') return;
      const name = String(entry.name || '').replace(/\|/g, ' ');
      const dateID =
        'DRILL1204|' +
        bankId +
        '|A:' + Math.round(entry.abilityPoints || 0) +
        '|G:' + Math.round(entry.growthPoints || 0) +
        '|TR:' + Number(entry.tier || 1) +
        '|WC:' + Number(entry.wrongClearedCount || 0) +
        '|T:' + Date.now() +
        '|N:' + name;
      const body = new URLSearchParams();
      body.set(f.classID, entry.classID);
      body.set(f.studentID, String(entry.studentID));
      body.set(f.dateID, dateID);
      body.set(f.score, 'DRILL1204_SCORE');
      fetch(formUrl, {
        method: 'POST',
        mode: 'no-cors',
        keepalive: true,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }).catch(function () {});
    } catch (e) {}
  }

  function syncRemoteLeaderboards(bankId) {
    const gasUrl = CONFIG && CONFIG.endpoints && CONFIG.endpoints.gasSheetReaderUrl;
    if (!gasUrl || typeof fetch !== 'function') {
      return Promise.resolve(getDualLeaderboards(bankId));
    }
    return fetch(gasUrl, { method: 'GET', mode: 'cors', redirect: 'follow', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (json) {
        const rows = Array.isArray(json) ? json : (json && (json.data || json.rows)) || [];
        const byBank = {};
        rows.forEach(function (r) {
          const did = String((r && r.dateID) || '');
          if (did.indexOf('DRILL1204|') !== 0) return;
          const parts = did.split('|');
          const bId = parts[1];
          const kv = {};
          parts.slice(2).forEach(function (p) {
            const idx = p.indexOf(':');
            if (idx > 0) kv[p.slice(0, idx)] = p.slice(idx + 1);
          });
          const cid = String(r.classID || '').trim().toUpperCase();
          const stu = String(r.studentID || '').trim();
          if (!bId || !cid || !stu) return;
          const item = {
            sid: cid + '_' + stu,
            classID: cid,
            studentID: stu,
            name: kv.N || (cid + '_' + stu),
            abilityPoints: Number(kv.A || 0),
            growthPoints: Number(kv.G || 0),
            tier: Number(kv.TR || 1),
            wrongClearedCount: Number(kv.WC || 0),
            ts: Number(kv.T || 0),
          };
          (byBank[bId] = byBank[bId] || []).push(item);
        });
        Object.keys(byBank).forEach(function (bId) {
          setLocalJson(remoteLbKey('ABILITY', bId), mergeLb([], byBank[bId], 'abilityPoints'));
          setLocalJson(remoteLbKey('GROWTH', bId), mergeLb([], byBank[bId], 'growthPoints'));
        });
        return getDualLeaderboards(bankId);
      })
      .catch(function () { return getDualLeaderboards(bankId); });
  }

  try {
    Object.freeze(LEVEL_SPECS);
    Object.freeze(TIER_QUOTAS);
    Object.freeze(DIAGNOSTIC_QUOTAS);
  } catch (_) {}

  const _api = {
    LEVEL_SPECS: LEVEL_SPECS,
    TIER_QUOTAS: TIER_QUOTAS,
    DIAGNOSTIC_QUOTAS: DIAGNOSTIC_QUOTAS,
    getState: getState,
    saveState: saveState,
    buildSessionQuestions: buildSessionQuestions,
    applyInSessionGuardrail: applyInSessionGuardrail,
    evaluateSession: evaluateSession,
    getDualLeaderboards: getDualLeaderboards,
    syncRemoteLeaderboards: syncRemoteLeaderboards,
  };
  try {
    ['evaluateSession', 'applyInSessionGuardrail', 'buildSessionQuestions'].forEach(function (fn) {
      Object.defineProperty(_api, fn, { value: _api[fn], writable: false, configurable: false });
    });
  } catch (_) {}
  return _api;
});
