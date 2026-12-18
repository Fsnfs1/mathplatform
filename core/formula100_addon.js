/**
 * core/formula100_addon.js
 * Hooks AppUI.startQuizFromBtn & AppUI.openPracticeSelector for A2 (聯網自適應) and A3 (離線練習) bank `4cd_formula100`:
 * - Runtime-registers `4cd_formula100` (pinned to #1 in A2/A3) & A11 `formula-4cd-3stage` even if browser caches `registry.js?v=20261210`
 * - Replaces the A2/A3 top banner (#drill1204Banner) with the pinned "1218 公式 100 挑戰" status banner
 * - Daily 2 x 10 quota (Macau UTC+8)
 * - 5-dimension dynamic adaptive recommendation engine (MathAdaptiveFormula100)
 * - Mandatory game-interval gate between Round 1 and Round 2 requiring A11 `formula-4cd-3stage`
 * - Breakpoint save & resume (localStorage per-student daily draft)
 */
(function () {
  'use strict';

  const BANK_ID = '4cd_formula100';
  const MODAL_ID = 'mpFormula100Modal';
  const DRAFT_PREFIX = 'MP_V2_FORMULA100_DRAFT_';
  let activeState = null;
  let qTimerId = null;
  let bannerObserver = null;
  let isRenderingBanner = false;

  function ensureRegistryEntries() {
    const bankDef = {
      id: '4cd_formula100',
      title: '高一（文）1218 公式 100 挑戰（動態自適應・每日 2×10 題）',
      globalVar: 'BANK_4CD_FORMULA100',
      script: 'js/bank_4cd_formula100.js',
      classes: ['4C', '4D', '高階數學建模'],
      isFormula100: true,
    };
    const examDef = {
      id: 'drill_4cd_formula100',
      title: '4CD 1218 公式 100 挑戰（動態自適應・每日 2×10 題）',
      bankId: '4cd_formula100',
      mode: 'drill',
      classes: ['4C', '4D', '高階數學建模'],
      timeLimitMin: 0,
      feedbackMode: 'immediate',
      adaptiveFormula100: true,
    };
    const gameDef = {
      id: 'formula-4cd-3stage',
      title: '公式過三關：高一文組公式闖關',
      path: 'games/formula-4cd-3stage.html',
      scoringMode: 'native',
      classes: ['4C', '4D', '高階數學建模'],
      isFormula4CDGame: true,
    };

    try {
      const cfg = window.MathCoreConfig;
      if (cfg && cfg.games && Array.isArray(cfg.games.catalog)) {
        if (!cfg.games.catalog.some(function (g) { return g && g.id === gameDef.id; })) {
          cfg.games.catalog.push(gameDef);
        }
      }
    } catch (e) {}

    try {
      const reg = window.MathPlatformRegistry;
      if (!reg) return false;
      if (typeof reg.registerBank === 'function') reg.registerBank(bankDef);
      if (typeof reg.registerExam === 'function') reg.registerExam(examDef);
      if (typeof reg.registerGame === 'function') reg.registerGame(gameDef);
      // Pin 4cd_formula100 to index 0 so it always appears as the #1 card in A2 & A3
      if (Array.isArray(reg.banks)) {
        const idx = reg.banks.findIndex(function (b) { return b && b.id === BANK_ID; });
        if (idx > 0) {
          const item = reg.banks.splice(idx, 1)[0];
          reg.banks.unshift(item);
        }
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  ensureRegistryEntries();

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function getCurrentSid() {
    try {
      if (window.MathCoreAuth && typeof window.MathCoreAuth.getSession === 'function') {
        const s = window.MathCoreAuth.getSession();
        if (s && s.classID && s.studentID) return s.classID + '_' + s.studentID;
      }
      const raw = localStorage.getItem('MP_V2_SESSION') || localStorage.getItem('math_session');
      if (raw) {
        const p = JSON.parse(raw);
        if (p && p.classID && p.studentID) return p.classID + '_' + p.studentID;
      }
    } catch (e) {}
    return 'GUEST';
  }

  function getTodayDateStr() {
    try {
      if (window.MathAdaptiveFormula100 && typeof window.MathAdaptiveFormula100.getMacauDateStr === 'function') {
        return window.MathAdaptiveFormula100.getMacauDateStr();
      }
      if (window.MathCoreBonus && typeof window.MathCoreBonus.getMacauDateParts === 'function') {
        return window.MathCoreBonus.getMacauDateParts().dateStr;
      }
    } catch (e) {}
    return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }

  function getDraftKey(sid) {
    return DRAFT_PREFIX + String(sid || 'GUEST');
  }

  function clearDraft(sid) {
    try {
      localStorage.removeItem(getDraftKey(sid));
    } catch (e) {}
  }

  function saveDraft(state) {
    if (!state || !state.sid || !Array.isArray(state.questions) || !state.questions.length) return;
    try {
      const payload = {
        sid: state.sid,
        dateStr: state.dateStr || getTodayDateStr(),
        roundNo: state.roundNo,
        maxRounds: state.maxRounds || 2,
        questions: state.questions,
        idx: state.idx,
        chosenKey: state.chosenKey,
        records: Array.isArray(state.records) ? state.records : [],
        savedAt: Date.now(),
      };
      localStorage.setItem(getDraftKey(state.sid), JSON.stringify(payload));
    } catch (e) {}
  }

  function loadDraft(sid) {
    try {
      const raw = localStorage.getItem(getDraftKey(sid));
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d || d.sid !== sid) return null;
      if (d.dateStr !== getTodayDateStr()) {
        clearDraft(sid);
        return null;
      }
      if (!Array.isArray(d.questions) || !d.questions.length) {
        clearDraft(sid);
        return null;
      }
      if (typeof d.idx !== 'number' || d.idx < 0 || d.idx >= d.questions.length) {
        clearDraft(sid);
        return null;
      }
      if (!Array.isArray(d.records)) d.records = [];
      const eng = window.MathAdaptiveFormula100;
      if (eng && typeof eng.getGateStatus === 'function') {
        const g = eng.getGateStatus(sid);
        const doneCnt = Number(g.roundsCompleted != null ? g.roundsCompleted : (g.todayCount || 0));
        if (typeof d.roundNo === 'number' && doneCnt >= d.roundNo) {
          clearDraft(sid);
          return null;
        }
      }
      return d;
    } catch (e) {
      return null;
    }
  }


  function recordWrongQuestionToA5(sid, q, chosenKey) {
    try {
      const storage = window.MathCoreStorage;
      if (!storage || typeof storage.saveWrongQuestion !== 'function' || !q || !q.id) return;
      const cleanOptions = Array.isArray(q.options)
        ? q.options.map(function (o) { return { key: o.key, text: o.text }; })
        : [];
      storage.saveWrongQuestion(sid || getCurrentSid(), {
        id: q.id,
        qid: q.id,
        examId: 'drill_4cd_formula100',
        bankId: BANK_ID,
        type: q.type || 'single_choice',
        topic: q.topic || '1218 公式 100',
        category: q.category || q.module || q.topic || '1218 公式 100',
        difficulty: q.difficulty || 'L1',
        stem: q.stem || '',
        options: cleanOptions,
        answer: q.answer,
        correctAnswer: q.answer,
        userAnswer: chosenKey != null ? chosenKey : '（1218 刷題錯題）',
        explanation: q.explanation || '',
        hints: Array.isArray(q.hints) ? q.hints : [],
        timestamp: Date.now(),
      });
    } catch (e) {}
  }

  function backfillFormula100WrongQuestions(sid) {
    try {
      const targetSid = sid || getCurrentSid();
      if (!targetSid || targetSid === 'GUEST') return 0;
      const storage = window.MathCoreStorage;
      const bank = window.BANK_4CD_FORMULA100;
      if (!storage || typeof storage.saveWrongQuestion !== 'function' || typeof storage.getWrongQuestions !== 'function') return 0;
      if (!Array.isArray(bank) || !bank.length) return 0;

      const existing = storage.getWrongQuestions(targetSid) || [];
      const existingIds = new Set(existing.map(function (w) { return String((w && (w.qid || w.id)) || ''); }));
      const bankMap = new Map();
      bank.forEach(function (q) {
        if (q && q.id) bankMap.set(String(q.id), q);
      });

      let added = 0;
      // 1. Backfill from MathAdaptiveFormula100 historical profile (qStats where wrong > 0)
      const eng = window.MathAdaptiveFormula100;
      if (eng && typeof eng.loadProfile === 'function') {
        const profile = eng.loadProfile(targetSid);
        const qStats = (profile && (profile.qStats || profile.items)) || {};
        Object.keys(qStats).forEach(function (qId) {
          const st = qStats[qId];
          if (!st || !(Number(st.wrong || 0) > 0)) return;
          if (existingIds.has(String(qId))) return;
          const q = bankMap.get(String(qId));
          if (!q) return;
          recordWrongQuestionToA5(targetSid, q, '（1218 刷題錯題）');
          existingIds.add(String(qId));
          added++;
        });
      }

      // 2. Backfill from any in-progress 1218 draft
      const draft = loadDraft(targetSid);
      if (draft && Array.isArray(draft.records)) {
        const draftQMap = new Map();
        (Array.isArray(draft.questions) ? draft.questions : []).forEach(function (q) {
          if (q && q.id) draftQMap.set(String(q.id), q);
        });
        draft.records.forEach(function (r) {
          if (!r || r.correct !== false || !r.qId) return;
          if (existingIds.has(String(r.qId))) return;
          const q = draftQMap.get(String(r.qId)) || bankMap.get(String(r.qId));
          if (!q) return;
          recordWrongQuestionToA5(targetSid, q, r.chosenKey != null ? r.chosenKey : '（1218 刷題錯題）');
          existingIds.add(String(r.qId));
          added++;
        });
      }
      return added;
    } catch (e) {
      return 0;
    }
  }

  function isExamSelectorActive() {
    try {
      const titleEl = document.getElementById('selectorTitle');
      return Boolean(titleEl && titleEl.textContent && titleEl.textContent.indexOf('限時測驗') >= 0);
    } catch (e) {
      return false;
    }
  }

  function renderFormula100SelectorBanner() {
    const banner = document.getElementById('drill1204Banner');
    if (!banner || isExamSelectorActive()) return;
    if (isRenderingBanner) return;
    isRenderingBanner = true;

    try {
      const sid = getCurrentSid();
      const eng = window.MathAdaptiveFormula100;
      const gate = eng && typeof eng.getGateStatus === 'function'
        ? eng.getGateStatus(sid)
        : { allowed: true, roundsCompleted: 0, maxRounds: 2, extraRounds: 0, reason: 'ok', requiredGameTitle: '公式過三關：高一文組公式闖關' };
      const doneCnt = Number(gate.roundsCompleted != null ? gate.roundsCompleted : (gate.todayCount || 0));
      const maxCnt = Number(gate.maxRounds != null ? gate.maxRounds : (gate.maxDaily || 2));
      const extraCnt = Math.max(0, Number(gate.extraRounds || 0));
      const profile = eng && typeof eng.loadProfile === 'function' ? eng.loadProfile(sid) : { qStats: {} };
      const qStats = (profile && (profile.qStats || profile.items)) || {};
      const seenCount = Object.keys(qStats).length;
      const masteredCount = Object.values(qStats).filter(function (it) {
        return it && ((it.mastery >= 0.8) || (it.ewma >= 0.8)) && it.attempts >= 1;
      }).length;

      const draft = loadDraft(sid);
      let statusBadgeHtml = '';
      let actionBtnHtml = '';
      let resumeNoticeHtml = '';
      if (draft && gate.allowed) {
        const doneQ = Array.isArray(draft.records) ? draft.records.length : 0;
        const totalQ = Array.isArray(draft.questions) ? draft.questions.length : 10;
        statusBadgeHtml = '<span class="badge bg-warning text-dark fs-6">📂 第 ' + draft.roundNo + ' 輪斷點進度：已完成 ' + doneQ + ' / ' + totalQ + ' 題</span>';
        actionBtnHtml = '<button type="button" id="mpF100BannerStart" class="btn btn-sm btn-warning fw-bold text-dark">▶ 繼續上次作答（斷點續做）</button>';
        resumeNoticeHtml = '<div class="alert alert-warning py-2 px-3 mt-2 mb-0 small d-flex justify-content-between align-items-center flex-wrap gap-2">' +
          '<span>📂 發現未完成的 1218 公式第 ' + draft.roundNo + ' 輪進度（已完成 <strong>' + doneQ + ' / ' + totalQ + '</strong> 題），點擊「繼續上次作答」將從斷點無縫接續。</span>' +
          '</div>';
      } else if (gate.reason === 'need_formula_game_between_drills') {
        const nextR = doneCnt + 1;
        statusBadgeHtml = '<span class="badge bg-warning text-dark fs-6">🔒 第 ' + nextR + ' 輪待解鎖：須先完成 1 局《公式過三關》</span>';
        actionBtnHtml = '<button type="button" id="mpF100BannerGoGame" class="btn btn-sm btn-warning fw-bold text-dark">🎮 前往 A11 公式過三關解鎖第 ' + nextR + ' 輪</button>';
      } else if (gate.reason === 'daily_limit_reached') {
        statusBadgeHtml = '<span class="badge bg-success fs-6">🏆 今日 ' + doneCnt + ' / ' + maxCnt + ' 次挑戰已全部完成</span>';
        actionBtnHtml = '<button type="button" id="mpF100BannerGoGame" class="btn btn-sm btn-outline-primary fw-bold">🎮 前往 A11 數學遊戲館</button>';
      } else {
        const nextRound = doneCnt + 1;
        statusBadgeHtml = nextRound >= 2
          ? '<span class="badge bg-success fs-6">🔓 遊戲間隔已完成 · 今日第 ' + nextRound + ' 輪就緒</span>'
          : '<span class="badge bg-success fs-6">✅ 今日第 1 輪就緒（每次 10 題）</span>';
        actionBtnHtml = '<button type="button" id="mpF100BannerStart" class="btn btn-sm btn-primary fw-bold">🚀 立即開始 1218 公式 100 挑戰</button>';
      }

      const todayPillCls = doneCnt >= maxCnt
        ? 'bg-success'
        : (doneCnt >= 1 ? 'bg-warning text-dark' : 'bg-info text-dark');
      const extraBadgeHtml = extraCnt > 0
        ? '<span class="badge bg-primary-subtle text-primary border border-primary-subtle">✨ 已兌換 +' + extraCnt + ' 次額外機會</span>'
        : '';

      banner.setAttribute('data-formula100-banner', '1');
      banner.innerHTML =
        '<div class="p-3 rounded-3 border border-primary-subtle bg-light">' +
        '  <div class="d-flex justify-content-between align-items-start flex-wrap gap-2">' +
        '    <div>' +
        '      <div class="fw-bold text-primary">🎯 1218 公式 100 挑戰規則（5 維動態自適應 + 每日基本 2 次 × 10 題 · 每輪之間須間隔《公式過三關》遊戲）</div>' +
        '      <div class="small text-secondary mb-2">高一（文）4CD 通用公式與規律 100 題 · 已覆蓋 <strong>' + seenCount + ' / 100</strong> 題 · 熟練掌握 <strong>' + masteredCount + '</strong> 題（依答題流暢度、錯題權重與遺忘曲線動態出題）</div>' +
        '      <div class="d-flex flex-wrap align-items-center gap-2">' +
        '        <span class="badge ' + todayPillCls + '">📊 今日公式刷題：' + doneCnt + ' / ' + maxCnt + ' 次</span>' +
        '        ' + extraBadgeHtml +
        '        ' + statusBadgeHtml +
        '        ' + actionBtnHtml +
        '      </div>' +
        '      ' + resumeNoticeHtml +
        '    </div>' +
        '  </div>' +
        '</div>';
      banner.classList.remove('d-none');

      const startBtn = document.getElementById('mpF100BannerStart');
      if (startBtn) startBtn.addEventListener('click', launchFormula100Session);
      const goGameBtn = document.getElementById('mpF100BannerGoGame');
      if (goGameBtn) {
        goGameBtn.addEventListener('click', function () {
          if (window.AppUI && typeof window.AppUI.openGamesApp === 'function') window.AppUI.openGamesApp();
        });
      }
    } catch (e) {} finally {
      isRenderingBanner = false;
    }
  }

  function installBannerObserver() {
    const banner = document.getElementById('drill1204Banner');
    if (!banner || bannerObserver) return;
    bannerObserver = new MutationObserver(function () {
      if (isRenderingBanner || isExamSelectorActive()) return;
      if (banner.innerHTML && banner.innerHTML.indexOf('1218 公式 100 挑戰') === -1 && !banner.classList.contains('d-none')) {
        renderFormula100SelectorBanner();
      }
    });
    bannerObserver.observe(banner, { childList: true, subtree: false, attributes: true, attributeFilter: ['class'] });
  }

  function typeset(el) {
    try {
      if (window.MathJax && typeof window.MathJax.typesetPromise === 'function') {
        window.MathJax.typesetPromise(el ? [el] : undefined).catch(function () {});
      }
    } catch (e) {}
  }

  function stopTimer() {
    if (qTimerId !== null) { clearInterval(qTimerId); qTimerId = null; }
  }

  function ensureModal() {
    let el = document.getElementById(MODAL_ID);
    if (el) return el;
    el = document.createElement('div');
    el.id = MODAL_ID;
    el.style.cssText = 'position:fixed;inset:0;z-index:1065;background:rgba(15,23,42,0.72);display:none;align-items:center;justify-content:center;padding:16px;overflow-y:auto;';
    el.innerHTML = '<div id="mpF100Box" style="background:#ffffff;color:#0f172a;max-width:760px;width:100%;border-radius:18px;box-shadow:0 24px 60px rgba(0,0,0,.35);padding:22px;max-height:92vh;overflow-y:auto;"></div>';
    document.body.appendChild(el);
    return el;
  }

  function closeModal() {
    stopTimer();
    const el = document.getElementById(MODAL_ID);
    if (el) el.style.display = 'none';
    activeState = null;
    renderFormula100SelectorBanner();
  }

  function saveAndExitSession() {
    if (!activeState) {
      closeModal();
      return;
    }
    saveDraft(activeState);
    const doneQ = Array.isArray(activeState.records) ? activeState.records.length : 0;
    const totalQ = Array.isArray(activeState.questions) ? activeState.questions.length : 10;
    closeModal();
    try {
      alert('💾 已將當前 1218 公式答題進度保存在本地瀏覽器（已完成 ' + doneQ + ' / ' + totalQ + ' 題），隨時可從斷點繼續作答！');
    } catch (e) {}
  }

  function renderQuestion() {
    const box = document.getElementById('mpF100Box');
    if (!box || !activeState) return;
    const q = activeState.questions[activeState.idx];
    const total = activeState.questions.length;
    const chosen = activeState.chosenKey;

    const optsHtml = q.options.map(function (o) {
      let bg = '#ffffff', border = '#cbd5e1', color = '#0f172a';
      if (chosen !== null) {
        if (o.key === q.answer) { bg = '#ecfdf5'; border = '#10b981'; color = '#065f46'; }
        else if (o.key === chosen && chosen !== q.answer) { bg = '#fff1f2'; border = '#f43f5e'; color = '#9f1239'; }
        else { bg = '#f8fafc'; border = '#e2e8f0'; color = '#64748b'; }
      }
      return (
        '<button type="button" class="mp-f100-opt" data-key="' + esc(o.key) + '"' + (chosen !== null ? ' disabled' : '') +
        ' style="width:100%;text-align:left;padding:12px 14px;border-radius:12px;border:2px solid ' + border + ';background:' + bg + ';color:' + color + ';display:flex;align-items:flex-start;gap:10px;cursor:' + (chosen !== null ? 'default' : 'pointer') + ';margin-bottom:8px;">' +
        '<span style="font-weight:700;min-width:24px;">' + esc(o.key) + '.</span>' +
        '<span style="flex:1;">' + o.text + '</span></button>'
      );
    }).join('');

    let fbHtml = '';
    if (chosen !== null) {
      const last = activeState.records[activeState.records.length - 1];
      const fl = window.MathAdaptiveFormula100.classifyFluency(last.correct, last.durationMs);
      fbHtml =
        '<div style="padding:12px 14px;border-radius:12px;margin-top:10px;background:' + (last.correct ? '#ecfdf5' : '#fff1f2') + ';border:1px solid ' + (last.correct ? '#a7f3d0' : '#fecdd3') + ';font-size:14px;">' +
        '<div style="font-weight:700;margin-bottom:4px;">' + (last.correct ? '✅ 回答正確' : '❌ 回答有誤，正確答案：' + esc(q.answer)) + ' · ' + esc(fl.label) + '（' + (last.durationMs / 1000).toFixed(1) + 's）</div>' +
        '<div><strong>通用公式解析：</strong>' + q.explanation + '</div></div>';
    }

    box.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;">' +
      '<div><span style="background:#2563eb;color:#fff;padding:3px 10px;border-radius:8px;font-size:12px;font-weight:700;">1218 公式 100 · 今日第 ' + activeState.roundNo + ' / ' + (activeState.maxRounds || 2) + ' 輪</span> ' +
      '<span style="background:#fef3c7;color:#92400e;padding:3px 10px;border-radius:8px;font-size:12px;font-weight:600;">' + esc(q._adaptiveReason || '自適應推題') + '</span></div>' +
      '<div style="display:flex;align-items:center;gap:12px;font-size:13px;color:#475569;">' +
      '<span>用時 <strong id="mpF100Timer">0.0s</strong></span>' +
      '<span>第 <strong>' + (activeState.idx + 1) + '</strong> / ' + total + ' 題</span>' +
      '<button type="button" id="mpF100Close" style="border:1px solid #f59e0b;background:#fffbeb;color:#92400e;font-weight:700;border-radius:8px;padding:4px 10px;font-size:12px;cursor:pointer;">💾 保存並退出</button></div></div>' +
      '<div style="font-size:12px;color:#64748b;margin-bottom:6px;">' + esc(q.module) + ' · ' + esc(q.topic) + '</div>' +
      '<div style="font-size:17px;font-weight:600;line-height:1.6;margin-bottom:14px;">' + q.stem + '</div>' +
      '<div>' + optsHtml + '</div>' +
      fbHtml +
      '<div style="display:flex;justify-content:flex-end;margin-top:14px;">' +
      '<button type="button" id="mpF100Next"' + (chosen === null ? ' disabled' : '') + ' style="padding:10px 20px;border-radius:10px;border:none;background:' + (chosen === null ? '#cbd5e1' : '#2563eb') + ';color:#fff;font-weight:700;cursor:' + (chosen === null ? 'not-allowed' : 'pointer') + ';">' +
      (activeState.idx === total - 1 ? '完成本輪並生成科學評估報告 →' : '下一題 →') + '</button></div>';

    box.querySelectorAll('.mp-f100-opt').forEach(function (b) {
      b.addEventListener('click', function () {
        if (activeState.chosenKey !== null) return;
        stopTimer();
        const k = b.getAttribute('data-key');
        const ms = Math.max(300, Math.round(performance.now() - activeState.qStartMs));
        activeState.chosenKey = k;
        const isCorrect = k === q.answer;
        activeState.records.push({
          qId: q.id,
          topic: q.topic || '',
          chosenKey: k,
          correct: isCorrect,
          durationMs: ms,
        });
        if (!isCorrect) {
          recordWrongQuestionToA5(activeState.sid, q, k);
        }
        saveDraft(activeState);
        renderQuestion();
      });
    });

    const closeBtn = document.getElementById('mpF100Close');
    if (closeBtn) closeBtn.addEventListener('click', saveAndExitSession);

    const nextBtn = document.getElementById('mpF100Next');
    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        if (activeState.chosenKey === null) return;
        if (activeState.idx < total - 1) {
          activeState.idx++;
          activeState.chosenKey = null;
          saveDraft(activeState);
          startQuestionTimer();
          renderQuestion();
        } else {
          finishRound();
        }
      });
    }

    typeset(box);
  }

  function startQuestionTimer() {
    stopTimer();
    activeState.qStartMs = performance.now();
    qTimerId = setInterval(function () {
      const t = document.getElementById('mpF100Timer');
      if (t && activeState) t.textContent = ((performance.now() - activeState.qStartMs) / 1000).toFixed(1) + 's';
    }, 100);
  }

  function finishRound() {
    stopTimer();
    const box = document.getElementById('mpF100Box');
    const sid = activeState.sid;
    const summary = window.MathAdaptiveFormula100.evaluateSession(sid, activeState.records);
    clearDraft(sid);
    activeState = null;
    renderFormula100SelectorBanner();

    const weakText = summary.weakTags.length > 0
      ? '下次推題將自動加權強化：<strong>' + esc(summary.weakTags.join('、')) + '</strong>'
      : '本輪反應流暢且準確，下次將自動提高未覆蓋新公式的推題比例！';

    const totalMax = summary.maxRounds || 2;
    const nextRNo = summary.nextRoundNo || (summary.roundNo + 1);
    const needNextGame = Boolean(summary.needGameForNextRound != null ? summary.needGameForNextRound : summary.needGameForRound2);
    const gateBlock = needNextGame
      ? '<div style="margin-top:14px;padding:14px;border-radius:12px;background:#fffbeb;border:1px solid #fcd34d;color:#92400e;font-size:14px;">' +
        '<div style="font-weight:700;margin-bottom:6px;">🎮 今日已完成 ' + summary.roundNo + ' / ' + totalMax + ' 次公式刷題！</div>' +
        '<div style="margin-bottom:10px;">依規則不可連續刷題，請先前往【A11 數學遊戲館】完成至少 1 局指定遊戲《' + esc(summary.requiredGameTitle) + '》，再回來解鎖今日第 ' + nextRNo + ' 次自適應刷題。</div>' +
        '<button type="button" id="mpF100GoGame" style="padding:8px 16px;border-radius:10px;border:none;background:#f59e0b;color:#0f172a;font-weight:700;cursor:pointer;">🎮 前往 A11 過三關解鎖第 ' + nextRNo + ' 輪</button></div>'
      : '<div style="margin-top:14px;padding:14px;border-radius:12px;background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;font-size:14px;font-weight:700;">🏆 今日 ' + summary.roundNo + ' / ' + totalMax + ' 次公式自適應刷題已全部完成（累計覆蓋 ' + summary.seenCount + ' / 100 題）！</div>';

    box.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">' +
      '<h4 style="margin:0;font-weight:700;color:#1d4ed8;">🧠 1218 公式 100 挑戰 · 5 維評估報告（第 ' + summary.roundNo + ' / ' + totalMax + ' 輪）</h4>' +
      '<button type="button" id="mpF100Done" style="padding:6px 14px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;">關閉</button></div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:14px;">' +
      '<div style="padding:12px;border-radius:12px;background:#eff6ff;"><div style="font-size:12px;color:#475569;">本輪得分</div><div style="font-size:22px;font-weight:700;color:#1d4ed8;">' + summary.correct + ' / ' + summary.total + '</div></div>' +
      '<div style="padding:12px;border-radius:12px;background:#ecfdf5;"><div style="font-size:12px;color:#475569;">熟練秒答 (≤5s)</div><div style="font-size:22px;font-weight:700;color:#047857;">' + summary.fluentCount + ' 題</div></div>' +
      '<div style="padding:12px;border-radius:12px;background:#fffbeb;"><div style="font-size:12px;color:#475569;">脆弱記憶 (>8.5s)</div><div style="font-size:22px;font-weight:700;color:#b45309;">' + summary.fragileCount + ' 題</div></div>' +
      '<div style="padding:12px;border-radius:12px;background:#f8fafc;"><div style="font-size:12px;color:#475569;">均速 / 覆蓋率</div><div style="font-size:18px;font-weight:700;">' + summary.avgSec + 's · ' + summary.seenCount + '%</div></div></div>' +
      '<div style="padding:12px 14px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;font-size:14px;">' + weakText + '</div>' +
      gateBlock;

    document.getElementById('mpF100Done').addEventListener('click', closeModal);
    const goGame = document.getElementById('mpF100GoGame');
    if (goGame) {
      goGame.addEventListener('click', function () {
        closeModal();
        if (window.AppUI && typeof window.AppUI.openGamesApp === 'function') window.AppUI.openGamesApp();
      });
    }
  }

  function launchFormula100Session() {
    if (!window.BANK_4CD_FORMULA100 || !window.MathAdaptiveFormula100) {
      alert('公式題庫仍在載入中，請稍候 1 秒再試。');
      return;
    }
    const sid = getCurrentSid();
    const gate = window.MathAdaptiveFormula100.getGateStatus(sid);
    if (!gate.allowed) {
      alert(gate.message);
      if (gate.reason === 'need_formula_game_between_drills' && window.AppUI && typeof window.AppUI.openGamesApp === 'function') {
        window.AppUI.openGamesApp();
      }
      return;
    }
    const draft = loadDraft(sid);
    if (draft) {
      let resumeIdx = draft.idx;
      let resumeChosen = draft.chosenKey;
      if (resumeChosen !== null && resumeIdx < draft.questions.length - 1) {
        resumeIdx++;
        resumeChosen = null;
      }
      activeState = {
        sid: sid,
        dateStr: draft.dateStr || getTodayDateStr(),
        roundNo: draft.roundNo,
        maxRounds: gate.maxRounds || draft.maxRounds || 2,
        questions: draft.questions,
        idx: resumeIdx,
        chosenKey: resumeChosen,
        records: draft.records,
        qStartMs: performance.now(),
      };
      saveDraft(activeState);
    } else {
      const batch = window.MathAdaptiveFormula100.buildSessionQuestions(sid, window.BANK_4CD_FORMULA100);
      activeState = {
        sid: sid,
        dateStr: getTodayDateStr(),
        roundNo: batch.roundNo,
        maxRounds: gate.maxRounds || 2,
        questions: batch.questions,
        idx: 0,
        chosenKey: null,
        records: [],
        qStartMs: performance.now(),
      };
      saveDraft(activeState);
    }
    const modal = ensureModal();
    modal.style.display = 'flex';
    if (activeState.chosenKey === null) {
      startQuestionTimer();
    } else {
      stopTimer();
    }
    renderQuestion();
  }

  // Listen for unlock postMessage from games/formula-4cd-3stage.html
  window.addEventListener('message', function (ev) {
    if (ev && ev.data && ev.data.type === 'MP_FORMULA_4CD_GAME_CLEARED' && window.MathAdaptiveFormula100) {
      window.MathAdaptiveFormula100.markGameCleared(getCurrentSid(), ev.data.ts || Date.now());
      renderFormula100SelectorBanner();
    }
  });


  // =========================================================================
  // A13 Points Mall Item: 1218 公式 100 題額外刷題機會 +1 次（僅限 4C/4D 班）
  // - 上架 5 件、每日補貨 +1 件（上限 10 件）、初始基準價 50 積分、24 小時自助待用券
  // - 僅限 4C、4D 班學生兌換與啟用，其他班級無法兌換
  // =========================================================================
  const EXTRA_ITEM_ID = 'formula100_extra_round';
  const EXTRA_ITEM_LAUNCH_DATE = '2026-12-18';
  const EXTRA_ITEM_ALLOWED_CLASSES = ['4C', '4D'];
  const STATIONERY_GIFT_DESC = '限量精選文具禮包（經老師核銷發放）。核銷時可二選一：領取精選文具，或向老師洽商觸發神秘抵用效果——巧妙「抹平」課堂上或作業簿上的某種遺憾✨';
  let mallGridObserver = null;
  let mallDecorating = false;

  function isFormula100MallAllowedForSid(item, sid) {
    if (!item || !Array.isArray(item.allowedClasses) || !item.allowedClasses.length) return true;
    const raw = String(sid || '').trim().toUpperCase();
    const sep = raw.lastIndexOf('_');
    const cid = sep > 0 ? raw.slice(0, sep) : raw;
    if (!cid) return false;
    return item.allowedClasses.some(function (c) {
      return String(c || '').trim().toUpperCase() === cid;
    });
  }

  function decorateFormula100MallCard() {
    if (mallDecorating || typeof document === 'undefined') return;
    const grid = document.getElementById('pointsMallGrid');
    if (!grid) return;
    const btn = grid.querySelector('button[onclick*="formula100_extra_round"]');
    const stBtn = grid.querySelector('button[onclick*="stationery_gift"]');
    if (!btn && !stBtn) return;
    mallDecorating = true;
    try {
      if (stBtn) {
        const stCard = stBtn.closest('.border.rounded') || stBtn.parentElement;
        if (stCard) {
          const stDescEl = stCard.querySelector('.text-muted');
          if (stDescEl && stDescEl.textContent !== STATIONERY_GIFT_DESC) {
            stDescEl.textContent = STATIONERY_GIFT_DESC;
          }
        }
      }
      if (!btn) return;
      const sid = getCurrentSid();
      const allowed = isFormula100MallAllowedForSid({ allowedClasses: EXTRA_ITEM_ALLOWED_CLASSES }, sid);
      const card = btn.closest('.border.rounded') || btn.parentElement;
      if (card) {
        const titleEl = card.querySelector('.fw-bold.small');
        if (titleEl && !titleEl.querySelector('[data-f100-class-badge="1"]')) {
          const badge = document.createElement('span');
          badge.setAttribute('data-f100-class-badge', '1');
          badge.className = allowed
            ? 'badge bg-primary-subtle text-primary border border-primary-subtle ms-1'
            : 'badge bg-secondary-subtle text-secondary border ms-1';
          badge.textContent = allowed ? '🎓 僅限 4C/4D 班' : '🔒 僅限 4C/4D 班';
          titleEl.appendChild(badge);
        }
        if (!allowed) {
          card.style.opacity = '0.72';
          card.style.background = '#f8fafc';
        }
      }
      if (!allowed) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        btn.className = 'btn btn-sm btn-outline-secondary w-100 mt-2 fw-bold';
        btn.textContent = '🔒 僅限 4C/4D 班兌換';
        btn.style.cursor = 'not-allowed';
      }
    } finally {
      if (mallGridObserver) {
        try { mallGridObserver.takeRecords(); } catch (_) {}
      }
      mallDecorating = false;
    }
  }

  function installFormula100MallItem() {
    const b = window.MathCoreBonus;
    if (!b || !b.PointsMall || !Array.isArray(b.PointsMall.CATALOG)) return false;
    const PM = b.PointsMall;

    if (typeof PM.isItemAllowedForSid !== 'function') {
      PM.isItemAllowedForSid = isFormula100MallAllowedForSid;
    }

    const stItem = PM.CATALOG.find(function (it) { return it && it.id === 'stationery_gift'; });
    if (stItem) {
      stItem.desc = STATIONERY_GIFT_DESC;
    }

    if (!PM.CATALOG.some(function (it) { return it && it.id === EXTRA_ITEM_ID; })) {
      const extraDef = {
        id: EXTRA_ITEM_ID,
        title: '1218 公式 100 題額外刷題機會 +1 次',
        desc: '增加今日 1 次「1218 公式 100 題」刷題機會（須以《高一文組公式過三關》遊戲間隔；僅限 4C、4D 班兌換）；兌換後須於 24 小時內手動點擊使用生效',
        targetType: EXTRA_ITEM_ID,
        basePrice: 50,
        initialStock: 5,
        dailyRestock: 1,
        maxStock: 10,
        launchDate: EXTRA_ITEM_LAUNCH_DATE,
        allowedClasses: EXTRA_ITEM_ALLOWED_CLASSES.slice(),
        selfUse24h: true,
        btnClass: 'btn-outline-primary',
        icon: '🧮',
        meta: {
          extraRounds: 1,
          deferActivation: true,
          title: '兌換 1218 公式 100 題額外刷題機會 +1 次',
        },
      };
      const stIdx = PM.CATALOG.findIndex(function (it) { return it && it.id === 'stationery_gift'; });
      if (stIdx >= 0) PM.CATALOG.splice(stIdx, 0, extraDef);
      else PM.CATALOG.push(extraDef);
    }

    if (!PM.__f100ClassRedeemWrapped && typeof PM.redeemItem === 'function') {
      PM.__f100ClassRedeemWrapped = true;
      const origRedeem = PM.redeemItem.bind(PM);
      PM.redeemItem = function (sid, itemId, nowTs) {
        const def = PM.CATALOG.find(function (it) { return it && it.id === itemId; });
        if (def && !PM.isItemAllowedForSid(def, sid)) {
          const clsLabel = Array.isArray(def.allowedClasses) ? def.allowedClasses.join('、') : '4C、4D';
          return {
            ok: false,
            classRestricted: true,
            error: '🔒 「' + def.title + '」僅限 ' + clsLabel + ' 班學生兌換，其他班級無法兌換。',
          };
        }
        return origRedeem(sid, itemId, nowTs);
      };
    }

    if (!PM.__f100SyncLaunchWrapped && typeof PM.syncRemoteInventory === 'function') {
      PM.__f100SyncLaunchWrapped = true;
      const origSync = PM.syncRemoteInventory.bind(PM);
      PM.syncRemoteInventory = function (nowTs) {
        return Promise.resolve(origSync(nowTs)).then(function () {
          const fetchP = (b.GameBridge && typeof b.GameBridge._fetchSheetRows === 'function')
            ? b.GameBridge._fetchSheetRows().catch(function () { return []; })
            : Promise.resolve([]);
          return fetchP.then(function (rows) {
            try {
              const today = b.getMacauDateParts ? b.getMacauDateParts(nowTs).dateStr : EXTRA_ITEM_LAUNCH_DATE;
              const startD = EXTRA_ITEM_LAUNCH_DATE <= today ? EXTRA_ITEM_LAUNCH_DATE : today;
              const days = typeof PM._daysBetween === 'function' ? PM._daysBetween(startD, today) : 0;
              const startMs = Date.parse(startD + 'T00:00:00Z');
              const countsByDate = {};
              let totalRedeems = 0;
              (Array.isArray(rows) ? rows : []).forEach(function (r) {
                const did = String((r && r.dateID) || '');
                if (did.indexOf('MALL_REDEEM|' + EXTRA_ITEM_ID + '|') !== 0) return;
                const dm = did.match(/\|D:(\d{4}-\d{2}-\d{2})/);
                const dStr = dm ? dm[1] : startD;
                countsByDate[dStr] = (countsByDate[dStr] || 0) + 1;
                totalRedeems++;
              });
              const def = PM.CATALOG.find(function (it) { return it && it.id === EXTRA_ITEM_ID; });
              if (def && typeof localStorage !== 'undefined') {
                let stock = def.initialStock;
                for (let d = 0; d <= days; d++) {
                  const dayStr = new Date(startMs + d * 86400000).toISOString().slice(0, 10);
                  if (d > 0) stock = Math.min(def.maxStock, stock + def.dailyRestock);
                  stock = Math.max(0, stock - (countsByDate[dayStr] || 0));
                }
                const rawInv = localStorage.getItem(PM.INVENTORY_KEY);
                const inv = rawInv ? JSON.parse(rawInv) : { lastRestockDate: today, items: {} };
                inv.items = inv.items || {};
                inv.items[EXTRA_ITEM_ID] = { stock: stock, redeemedCount: totalRedeems };
                localStorage.setItem(PM.INVENTORY_KEY, JSON.stringify(inv));
              }
            } catch (e) {}
            return PM.getCatalogWithPricing(nowTs);
          });
        });
      };
    }

    if (typeof document !== 'undefined') {
      if (!document.__mpF100MallClickGuard) {
        document.__mpF100MallClickGuard = true;
        document.addEventListener('click', function (ev) {
          const btn = ev.target && ev.target.closest ? ev.target.closest('button[onclick*="formula100_extra_round"]') : null;
          if (!btn) return;
          const sid = getCurrentSid();
          if (!isFormula100MallAllowedForSid({ allowedClasses: EXTRA_ITEM_ALLOWED_CLASSES }, sid)) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            alert('🔒 「1218 公式 100 題額外刷題機會 +1 次」僅限 4C、4D 班學生兌換，其他班級無法兌換。');
          }
        }, true);
      }
      const grid = document.getElementById('pointsMallGrid');
      if (grid && !mallGridObserver && typeof MutationObserver !== 'undefined') {
        mallGridObserver = new MutationObserver(function () {
          if (!mallDecorating) decorateFormula100MallCard();
        });
        mallGridObserver.observe(grid, { childList: true, subtree: true });
      }
      decorateFormula100MallCard();
    }
    return true;
  }

  function installHook() {
    ensureRegistryEntries();
    installFormula100MallItem();
    installBannerObserver();
    if (!window.AppUI || typeof window.AppUI.startQuizFromBtn !== 'function' || window.AppUI._formula100Hooked) return false;
    const origStart = window.AppUI.startQuizFromBtn;
    window.AppUI.startQuizFromBtn = function (btn) {
      if (btn && btn.getAttribute('data-bank') === BANK_ID) {
        launchFormula100Session();
        return;
      }
      return origStart.apply(this, arguments);
    };

    if (typeof window.AppUI.openPracticeSelector === 'function') {
      const origOpenSel = window.AppUI.openPracticeSelector;
      window.AppUI.openPracticeSelector = function (mode) {
        ensureRegistryEntries();
        const ret = origOpenSel.apply(this, arguments);
        if (mode !== 'exam') {
          renderFormula100SelectorBanner();
          setTimeout(renderFormula100SelectorBanner, 50);
        }
        return ret;
      };
    }

    if (typeof window.AppUI.openGamesApp === 'function') {
      const origOpenGames = window.AppUI.openGamesApp;
      window.AppUI.openGamesApp = function () {
        ensureRegistryEntries();
        return origOpenGames.apply(this, arguments);
      };
    }

    if (typeof window.AppUI.openReviewApp === 'function' && !window.AppUI.openReviewApp.__f100BackfillWrapped) {
      const origOpenReview = window.AppUI.openReviewApp;
      const wrappedOpenReview = function () {
        backfillFormula100WrongQuestions(getCurrentSid());
        return origOpenReview.apply(this, arguments);
      };
      wrappedOpenReview.__f100BackfillWrapped = true;
      if (origOpenReview.__mpGateWrapped) wrappedOpenReview.__mpGateWrapped = true;
      window.AppUI.openReviewApp = wrappedOpenReview;
    }

    backfillFormula100WrongQuestions(getCurrentSid());

    window.AppUI._formula100Hooked = true;

    // If user already opened selector before this deferred script finished, refresh list & banner immediately
    try {
      const selScreen = document.getElementById('screen-selector');
      const listEl = document.getElementById('selectorList');
      if (selScreen && selScreen.classList.contains('active')) {
        if (listEl && !listEl.querySelector('[data-bank="4cd_formula100"]') && !isExamSelectorActive()) {
          const titleEl = document.getElementById('selectorTitle');
          const t = titleEl ? titleEl.textContent : '';
          const curMode = t.indexOf('離線') >= 0 ? 'practice' : 'drill';
          if (typeof window.AppUI.openPracticeSelector === 'function') {
            window.AppUI.openPracticeSelector(curMode);
          }
        } else if (!isExamSelectorActive()) {
          renderFormula100SelectorBanner();
        }
      }
    } catch (e) {}

    return true;
  }

  window.addEventListener('pagehide', function () {
    if (activeState) saveDraft(activeState);
  });
  window.addEventListener('beforeunload', function () {
    if (activeState) saveDraft(activeState);
  });

  window.MathFormula100Addon = {
    refreshBanner: renderFormula100SelectorBanner,
    hasDraft: function () { return Boolean(loadDraft(getCurrentSid())); },
    saveAndExit: saveAndExitSession,
    backfillWrongQuestions: backfillFormula100WrongQuestions,
  };

  if (!installHook()) {
    let tries = 0;
    const iv = setInterval(function () {
      tries++;
      if (installHook() || tries > 60) clearInterval(iv);
    }, 200);
  }
})();
