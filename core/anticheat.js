/**
 * core/anticheat.js
 * Phase 3: AB-Device & Doubao Live Countermeasures for MathPlatform
 *
 * Modules:
 * 1. Dynamic Anti-Capture Watermark Overlay on `#screen-quiz .card`
 *    - Displays `{classID} #{studentID} {name} · {HH:MM:SS}` at subtle opacity
 *    - Periodic 12s timestamp refresh + subtle offset shift, `pointer-events: none`
 *    - MutationObserver self-healing + `watermark_tamper` audit event
 * 2. Anti-OCR / Anti-Copy Hardening on `#qStemBox` and option text during active quiz
 *    - Disables text selection and print output on `#screen-quiz`
 *    - Injects zero-width student signature on copy attempts + emits `stem_copy_attempt`
 * 3. Per-Question AB-Device Behavioral Detector
 *    - Hooks `MathCoreContent.QuestionTypes.render` & `AppUI.submitCurrentAnswer`
 *    - Tracks `firstInteractMs`, `totalSolveMs`, `submitAfterInteractMs`, `optionChanges`, `hadFocusLoss`
 *    - Flags AB-device pattern (long zero-interaction pause > 18s + single direct tap + rapid submit < 2.2s)
 *    - Emits `question_integrity` via `MathCoreSync.recordAction`
 * 4. Single-Swap Option Honeypot (100% Fair to Honest Students)
 *    - Eligible `single_choice` questions (>= 4 options, ~25% rate, max 2 per session)
 *    - If no interaction by `t = 7.5s`, swaps DOM positions of correct option + 1 distractor
 *      and swaps their visible `A./B./C./D.` letter badges while keeping real bound answer keys intact
 *    - Honest students reading math content always get 100% full credit; feedback letter is synced
 *    - AB-device/Doubao Live users blindly tapping the old letter slot trigger `ab_honeypot`
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MathCoreAntiCheat = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const CONFIG = {
    watermarkRefreshMs: 12000,
    watermarkOpacity: 0.055,
    abLongIdleMs: 18000,
    abRapidSubmitMs: 2200,
    abInstantTotalMs: 2500,
    honeypotDelayMs: 7500,
    honeypotRate: 0.25,
    maxHoneypotsPerSession: 2,
    minHoneypotOptions: 4,
  };

  let initialized = false;
  let watermarkTimer = null;
  let watermarkObserver = null;
  let watermarkTick = 0;
  let sessionHoneypotCount = 0;
  let activeQState = null;
  let hooksInstalled = false;
  let lastSessionSummary = {
    questionsTracked: 0,
    abSuspectCount: 0,
    honeypotArmedCount: 0,
    honeypotSwappedCount: 0,
    honeypotTriggeredCount: 0,
    watermarkTamperCount: 0,
    copyAttemptCount: 0,
  };

  function nowMono() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function getActiveStudentSession() {
    try {
      if (typeof window !== 'undefined' && window.MathCoreAuth && typeof window.MathCoreAuth.getSession === 'function') {
        const s = window.MathCoreAuth.getSession();
        if (s && s.classID && s.studentID) return s;
      }
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('math_platform_student_session');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.classID && parsed.studentID) return parsed;
        }
      }
    } catch (_) {}
    return null;
  }

  function getActiveQuizContext() {
    const ctx = { active: false, examId: 'general', mode: 'online', qid: '' };
    try {
      if (typeof document !== 'undefined') {
        const screen = document.getElementById('screen-quiz');
        if (screen && (screen.classList.contains('active') || screen.style.display === 'block')) {
          ctx.active = true;
        }
      }
      if (activeQState && activeQState.qid) {
        ctx.qid = activeQState.qid;
      }
      if (typeof window !== 'undefined' && window.MathCoreAuth && typeof window.MathCoreAuth.isOfflineSession === 'function') {
        if (window.MathCoreAuth.isOfflineSession()) ctx.mode = 'offline_pass';
      }
    } catch (_) {}
    return ctx;
  }

  function emitAuditEvent(action, payload) {
    const stu = getActiveStudentSession();
    if (!stu) return Promise.resolve(null);
    const syncMod = typeof window !== 'undefined' ? window.MathCoreSync : null;
    if (!syncMod || typeof syncMod.recordAction !== 'function') return Promise.resolve(null);
    const qCtx = getActiveQuizContext();
    return syncMod.recordAction(action, payload, {
      sid: `${stu.classID}_${stu.studentID}`,
      classID: stu.classID,
      studentID: stu.studentID,
      examId: qCtx.examId,
      qid: (payload && payload.qid) || qCtx.qid || '',
      mode: qCtx.mode,
    }).catch(function () { return null; });
  }

  function formatTimeHHMMSS(d) {
    const dt = d || new Date();
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return pad(dt.getHours()) + ':' + pad(dt.getMinutes()) + ':' + pad(dt.getSeconds());
  }

  function escapeXml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function encodeZeroWidthSignature(str) {
    const bytes = [];
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      bytes.push(s.charCodeAt(i) & 0xff);
    }
    let out = '\u200D';
    for (let b = 0; b < bytes.length; b++) {
      const bin = bytes[b].toString(2).padStart(8, '0');
      for (let k = 0; k < 8; k++) {
        out += bin[k] === '1' ? '\u200B' : '\u200C';
      }
    }
    return out + '\u200D';
  }

  function extractCorrectKey(q) {
    if (!q) return '';
    const raw = Array.isArray(q.answer)
      ? q.answer[0]
      : (q.answer !== undefined && q.answer !== null && q.answer !== ''
          ? q.answer
          : (Array.isArray(q.correctKeys) && q.correctKeys.length > 0 ? q.correctKeys[0] : q.correctAnswer));
    return String(raw || '').trim().toUpperCase();
  }

  // ==================== 1. Dynamic Anti-Capture Watermark ====================

  function buildWatermarkSvgDataUri(labelText) {
    const safe = escapeXml(labelText);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="170">` +
      `<g transform="translate(140,85) rotate(-24)">` +
      `<text x="0" y="0" text-anchor="middle" fill="rgba(15,23,42,${CONFIG.watermarkOpacity})" ` +
      `font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600" letter-spacing="0.5">${safe}</text>` +
      `<text x="0" y="54" text-anchor="middle" fill="rgba(15,23,42,${(CONFIG.watermarkOpacity * 0.85).toFixed(4)})" ` +
      `font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="500">${safe}</text>` +
      `</g></svg>`;
    return 'url("data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) + '")';
  }

  function getWatermarkLabel() {
    const stu = getActiveStudentSession();
    const t = formatTimeHHMMSS(new Date());
    let devShort = '';
    try {
      if (typeof window !== 'undefined' && window.MathCoreTelemetry && typeof window.MathCoreTelemetry.getCompactMeta === 'function') {
        const meta = window.MathCoreTelemetry.getCompactMeta();
        if (meta && meta.devId) devShort = ' · ' + String(meta.devId).slice(-4);
      }
    } catch (_) {}
    if (!stu) return 'MATH · ' + t + devShort;
    const name = stu.name ? (' ' + String(stu.name).slice(0, 8)) : '';
    return `${stu.classID} #${stu.studentID}${name} · ${t}${devShort}`;
  }

  function ensureWatermarkOverlay() {
    if (typeof document === 'undefined') return null;
    const screen = document.getElementById('screen-quiz');
    if (!screen) return null;
    const card = screen.querySelector('.card') || screen;
    if (!card) return null;

    if (card.style && !card.style.position) {
      card.style.position = 'relative';
    }

    let overlay = document.getElementById('mp-quiz-watermark');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'mp-quiz-watermark';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.style.position = 'absolute';
      overlay.style.top = '0';
      overlay.style.left = '0';
      overlay.style.right = '0';
      overlay.style.bottom = '0';
      overlay.style.pointerEvents = 'none';
      overlay.style.zIndex = '3';
      overlay.style.overflow = 'hidden';
      overlay.style.userSelect = 'none';
      overlay.style.webkitUserSelect = 'none';
      overlay.style.borderRadius = 'inherit';
      card.appendChild(overlay);
    }

    watermarkTick++;
    const shiftX = (watermarkTick * 23) % 90;
    const shiftY = (watermarkTick * 17) % 60;
    overlay.style.backgroundImage = buildWatermarkSvgDataUri(getWatermarkLabel());
    overlay.style.backgroundRepeat = 'repeat';
    overlay.style.backgroundPosition = `${shiftX}px ${shiftY}px`;
    return overlay;
  }

  function startWatermarkGuard() {
    if (typeof document === 'undefined') return;
    ensureWatermarkOverlay();

    if (!watermarkTimer) {
      watermarkTimer = setInterval(function () {
        const screen = document.getElementById('screen-quiz');
        if (!screen) return;
        const isActive = screen.classList.contains('active') || screen.style.display === 'block';
        if (isActive) {
          ensureWatermarkOverlay();
        }
      }, CONFIG.watermarkRefreshMs);
    }

    if (!watermarkObserver && typeof MutationObserver !== 'undefined') {
      const screen = document.getElementById('screen-quiz');
      const card = screen && (screen.querySelector('.card') || screen);
      if (card) {
        watermarkObserver = new MutationObserver(function (mutations) {
          const isActive = screen.classList.contains('active') || screen.style.display === 'block';
          if (!isActive) return;
          let removed = false;
          for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (m.removedNodes && m.removedNodes.length) {
              for (let j = 0; j < m.removedNodes.length; j++) {
                const n = m.removedNodes[j];
                if (n && n.id === 'mp-quiz-watermark') removed = true;
              }
            }
          }
          if (removed || !document.getElementById('mp-quiz-watermark')) {
            lastSessionSummary.watermarkTamperCount++;
            ensureWatermarkOverlay();
            emitAuditEvent('watermark_tamper', {
              count: lastSessionSummary.watermarkTamperCount,
              ts: Date.now(),
            });
          }
        });
        watermarkObserver.observe(card, { childList: true });
      }
    }
  }

  // ==================== 2. Anti-OCR / Anti-Copy Hardening ====================

  function installStemHardening() {
    if (typeof document === 'undefined') return;
    if (!document.getElementById('mp-anticheat-style')) {
      const style = document.createElement('style');
      style.id = 'mp-anticheat-style';
      style.textContent = [
        '#screen-quiz #qStemBox, #screen-quiz .q-opt-btn, #screen-quiz .q-opt-btn .opt-text {',
        '  -webkit-user-select: none !important;',
        '  user-select: none !important;',
        '  -webkit-touch-callout: none !important;',
        '}',
        '#screen-quiz .card {',
        '  position: relative;',
        '}',
        '@media print {',
        '  #screen-quiz .card { visibility: hidden !important; }',
        '  #screen-quiz .card::after {',
        '    content: "測驗作答畫面禁止列印或匯出 PDF";',
        '    visibility: visible !important;',
        '    display: block;',
        '    padding: 40px;',
        '    text-align: center;',
        '    font-size: 18px;',
        '  }',
        '}',
      ].join('\n');
      (document.head || document.documentElement).appendChild(style);
    }

    const screen = document.getElementById('screen-quiz');
    if (screen && !screen.__mpCopyHardened) {
      screen.__mpCopyHardened = true;
      screen.addEventListener('copy', function (ev) {
        try {
          lastSessionSummary.copyAttemptCount++;
          const stu = getActiveStudentSession();
          const sigText = stu ? `${stu.classID}_${stu.studentID}_${Date.now()}` : `ANON_${Date.now()}`;
          const zw = encodeZeroWidthSignature(sigText);
          const sel = typeof window !== 'undefined' && window.getSelection ? String(window.getSelection() || '') : '';
          if (ev && ev.clipboardData && typeof ev.clipboardData.setData === 'function') {
            ev.preventDefault();
            ev.clipboardData.setData('text/plain', (sel ? sel.slice(0, 60) + ' ' : '') + '[測驗題目禁止複製]' + zw);
          }
          emitAuditEvent('stem_copy_attempt', {
            qid: activeQState ? activeQState.qid : '',
            selLen: sel.length,
            count: lastSessionSummary.copyAttemptCount,
          });
        } catch (_) {}
      });
    }
  }

  // ==================== 3. Single-Swap Option Honeypot ====================

  function clearActiveHoneypotTimer() {
    if (activeQState && activeQState.honeypotTimer) {
      clearTimeout(activeQState.honeypotTimer);
      activeQState.honeypotTimer = null;
    }
  }

  function performSingleSwap(qState, container) {
    if (!qState || qState.submitted || qState.honeypotSwapped) return false;
    // 100% fairness rule: abort immediately if student has already interacted!
    if (qState.firstInteractMs !== null || qState.interactCount > 0) {
      qState.honeypotAbortedReason = 'already_interacted';
      return false;
    }
    if (!container) return false;
    const list = container.querySelector('.q-options-list');
    if (!list) return false;

    const buttons = Array.prototype.slice.call(list.querySelectorAll('.q-opt-btn'));
    if (buttons.length < CONFIG.minHoneypotOptions) return false;

    const correctKey = qState.correctKey;
    if (!correctKey) return false;

    let correctIdx = -1;
    for (let i = 0; i < buttons.length; i++) {
      const k = String(buttons[i].getAttribute('data-opt-key') || '').trim().toUpperCase();
      if (k === correctKey) {
        correctIdx = i;
        break;
      }
    }
    if (correctIdx === -1) return false;

    // Pick a distractor button at a different index
    const distractorIndices = [];
    for (let i = 0; i < buttons.length; i++) {
      if (i !== correctIdx) distractorIndices.push(i);
    }
    if (distractorIndices.length === 0) return false;

    const pickIdx = distractorIndices[Math.floor(Math.random() * distractorIndices.length)];
    const btnCorrect = buttons[correctIdx];
    const btnDistractor = buttons[pickIdx];
    const distractorKey = String(btnDistractor.getAttribute('data-opt-key') || '').trim().toUpperCase();

    const keySpanA = btnCorrect.querySelector('.opt-key');
    const keySpanB = btnDistractor.querySelector('.opt-key');
    if (!keySpanA || !keySpanB) return false;

    const oldCorrectVisualLabel = keySpanA.textContent;
    const oldDistractorVisualLabel = keySpanB.textContent;

    // Swap DOM positions cleanly using a temporary comment node
    const parent = btnCorrect.parentNode;
    if (!parent || btnDistractor.parentNode !== parent) return false;
    const marker = document.createComment('mp-swap');
    parent.insertBefore(marker, btnCorrect);
    parent.insertBefore(btnCorrect, btnDistractor);
    parent.insertBefore(btnDistractor, marker);
    parent.removeChild(marker);

    // Swap visible letter prefixes so the displayed labels remain alphabetical A. B. C. D.
    // Note: btnCorrect.onclick still submits `correctKey`, and btnDistractor.onclick still submits `distractorKey`.
    keySpanA.textContent = oldDistractorVisualLabel;
    keySpanB.textContent = oldCorrectVisualLabel;

    qState.honeypotSwapped = true;
    qState.honeypotSwapMonoTs = nowMono();
    qState.honeypotDistractorKey = distractorKey;
    qState.honeypotOldCorrectVisualKey = String(oldCorrectVisualLabel || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || correctKey;
    qState.honeypotNewCorrectVisualKey = String(oldDistractorVisualLabel || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || distractorKey;

    sessionHoneypotCount++;
    lastSessionSummary.honeypotSwappedCount++;
    return true;
  }

  function armHoneypotIfEligible(qState, q, container, options) {
    if (!qState || !q || !container) return;
    if (qState.qType !== 'single_choice' && qState.qType !== 'single_choice_5') return;
    if (options && (options.disabled || options.currentAnswer)) return;
    if (sessionHoneypotCount >= CONFIG.maxHoneypotsPerSession) return;

    const list = container.querySelector('.q-options-list');
    if (!list) return;
    const buttons = list.querySelectorAll('.q-opt-btn');
    if (!buttons || buttons.length < CONFIG.minHoneypotOptions) return;

    const correctKey = extractCorrectKey(q);
    if (!correctKey) return;
    qState.correctKey = correctKey;

    if (Math.random() >= CONFIG.honeypotRate) return;

    qState.honeypotArmed = true;
    lastSessionSummary.honeypotArmedCount++;
    qState.honeypotTimer = setTimeout(function () {
      qState.honeypotTimer = null;
      if (activeQState === qState) {
        performSingleSwap(qState, container);
      }
    }, CONFIG.honeypotDelayMs);
  }

  // ==================== 4. Per-Question AB-Device Behavioral Detector ====================

  function startQuestionTracking(q, container, options) {
    clearActiveHoneypotTimer();

    const qType = String((container && container.getAttribute('data-qtype')) || (q && q.type) || 'single_choice').trim();
    const qState = {
      qid: String((q && q.id) || ''),
      qType: qType,
      correctKey: extractCorrectKey(q),
      renderMonoTs: nowMono(),
      renderWallTs: Date.now(),
      firstInteractMs: null,
      lastInteractMs: null,
      interactCount: 0,
      optionChanges: 0,
      lastChoice: null,
      chosenSequence: [],
      hadFocusLoss: false,
      submitted: false,
      honeypotArmed: false,
      honeypotSwapped: false,
      honeypotTriggered: false,
      honeypotTimer: null,
      honeypotSwapMonoTs: null,
      honeypotDistractorKey: '',
      honeypotOldCorrectVisualKey: '',
      honeypotNewCorrectVisualKey: '',
      honeypotAbortedReason: '',
    };
    activeQState = qState;

    const markInteraction = function (choiceVal) {
      if (activeQState !== qState || qState.submitted) return;
      const elapsed = Math.max(0, Math.round(nowMono() - qState.renderMonoTs));
      if (qState.firstInteractMs === null) {
        qState.firstInteractMs = elapsed;
        clearActiveHoneypotTimer();
      }
      qState.lastInteractMs = elapsed;
      qState.interactCount++;
      if (choiceVal !== undefined && choiceVal !== null) {
        const norm = typeof choiceVal === 'string' ? choiceVal.trim().toUpperCase() : JSON.stringify(choiceVal);
        if (qState.lastChoice !== norm) {
          qState.optionChanges++;
          qState.lastChoice = norm;
          if (qState.chosenSequence.length < 8) {
            qState.chosenSequence.push(norm);
          }
        }
      }
    };

    qState.markInteraction = markInteraction;

    if (container && typeof container.addEventListener === 'function') {
      const onPointerOrKey = function () { markInteraction(); };
      container.addEventListener('pointerdown', onPointerOrKey, { passive: true });
      container.addEventListener('keydown', onPointerOrKey, { passive: true });
    }

    ensureWatermarkOverlay();
    armHoneypotIfEligible(qState, q, container, options);
    return qState;
  }

  function finalizeQuestionOnSubmit() {
    const qState = activeQState;
    if (!qState || qState.submitted) return null;
    qState.submitted = true;
    clearActiveHoneypotTimer();

    const submitMono = nowMono();
    const totalSolveMs = Math.max(0, Math.round(submitMono - qState.renderMonoTs));
    const firstInteractMs = qState.firstInteractMs;
    const submitAfterInteractMs = firstInteractMs !== null
      ? Math.max(0, Math.round(totalSolveMs - firstInteractMs))
      : null;

    const abFlags = [];
    if (
      firstInteractMs !== null &&
      firstInteractMs >= CONFIG.abLongIdleMs &&
      qState.optionChanges <= 1 &&
      submitAfterInteractMs !== null &&
      submitAfterInteractMs <= CONFIG.abRapidSubmitMs
    ) {
      abFlags.push('long_idle_single_tap');
    }
    if (totalSolveMs < CONFIG.abInstantTotalMs) {
      abFlags.push('instant_blind_submit');
    }
    if (
      qState.hadFocusLoss &&
      submitAfterInteractMs !== null &&
      submitAfterInteractMs <= CONFIG.abRapidSubmitMs
    ) {
      abFlags.push('focus_loss_then_snap');
    }

    // Check Single-Swap Honeypot trap
    let honeypotTriggered = false;
    let clickAfterSwapMs = null;
    if (qState.honeypotSwapped) {
      const finalChoice = String(qState.lastChoice || '').trim().toUpperCase();
      if (finalChoice && finalChoice === qState.honeypotDistractorKey) {
        honeypotTriggered = true;
        qState.honeypotTriggered = true;
        lastSessionSummary.honeypotTriggeredCount++;
        abFlags.push('honeypot_old_slot_hit');
        if (qState.honeypotSwapMonoTs !== null && firstInteractMs !== null) {
          const firstInteractMono = qState.renderMonoTs + firstInteractMs;
          clickAfterSwapMs = Math.max(0, Math.round(firstInteractMono - qState.honeypotSwapMonoTs));
        }
      }
    }

    const abSuspect = abFlags.length > 0;
    lastSessionSummary.questionsTracked++;
    if (abSuspect) lastSessionSummary.abSuspectCount++;

    const integrityPayload = {
      qid: qState.qid,
      qType: qState.qType,
      firstInteractMs: firstInteractMs,
      totalSolveMs: totalSolveMs,
      submitAfterInteractMs: submitAfterInteractMs,
      optionChanges: qState.optionChanges,
      hadFocusLoss: qState.hadFocusLoss,
      abSuspect: abSuspect,
      abFlags: abFlags,
      honeypotArmed: qState.honeypotArmed,
      honeypotSwapped: qState.honeypotSwapped,
      honeypotTriggered: honeypotTriggered,
    };

    emitAuditEvent('question_integrity', integrityPayload);

    if (honeypotTriggered) {
      emitAuditEvent('ab_honeypot', {
        qid: qState.qid,
        correctKey: qState.correctKey,
        chosenKey: qState.lastChoice,
        oldSlotVisualKey: qState.honeypotOldCorrectVisualKey,
        newSlotVisualKey: qState.honeypotNewCorrectVisualKey,
        swapDelayMs: CONFIG.honeypotDelayMs,
        clickAfterSwapMs: clickAfterSwapMs,
        firstInteractMs: firstInteractMs,
        totalSolveMs: totalSolveMs,
        abFlags: abFlags,
      });
    }

    return { qState: qState, integrity: integrityPayload };
  }

  function syncFeedbackLetterAfterSwap(qState) {
    if (!qState || !qState.honeypotSwapped || typeof document === 'undefined') return;
    try {
      const fb = document.getElementById('qFeedbackBox');
      if (!fb || !fb.innerHTML) return;
      const rawToken = JSON.stringify(qState.correctKey);
      const visualToken = JSON.stringify(qState.honeypotNewCorrectVisualKey);
      if (rawToken && visualToken && rawToken !== visualToken && fb.innerHTML.indexOf(rawToken) !== -1) {
        fb.innerHTML = fb.innerHTML.replace(rawToken, visualToken);
      }
    } catch (_) {}
  }

  function resetSessionState() {
    clearActiveHoneypotTimer();
    activeQState = null;
    sessionHoneypotCount = 0;
  }

  function installHooks() {
    if (hooksInstalled || typeof window === 'undefined') return;

    // Hook MathCoreContent.QuestionTypes.render
    const qt = window.MathCoreContent && window.MathCoreContent.QuestionTypes;
    if (qt && typeof qt.render === 'function' && !qt.__mpAntiCheatHooked) {
      const origRender = qt.render;
      qt.render = function (question, container, options) {
        const isQuizContainer = container && container.id === 'qInteractiveContainer';
        let opts = options;
        let boundState = null;

        if (isQuizContainer) {
          opts = Object.assign({}, options || {});
          const origOnAnswer = opts.onAnswer;
          opts.onAnswer = function (val) {
            if (boundState && typeof boundState.markInteraction === 'function') {
              boundState.markInteraction(val);
            }
            if (typeof origOnAnswer === 'function') {
              return origOnAnswer.apply(this, arguments);
            }
          };
        }

        const result = origRender.call(this, question, container, opts);

        if (isQuizContainer) {
          boundState = startQuestionTracking(question, container, opts);
        }
        return result;
      };
      qt.__mpAntiCheatHooked = true;
    }

    // Hook AppUI submit / finish / exit
    if (window.AppUI) {
      if (typeof window.AppUI.submitCurrentAnswer === 'function' && !window.AppUI.__mpAntiCheatSubmitHooked) {
        const origSubmit = window.AppUI.submitCurrentAnswer;
        window.AppUI.submitCurrentAnswer = function () {
          const prevState = activeQState;
          const out = origSubmit.apply(this, arguments);
          // Only finalize if submit succeeded (feedback box visible or btnNextQuestion shown)
          const btnNext = typeof document !== 'undefined' ? document.getElementById('btnNextQuestion') : null;
          const submitAccepted = !btnNext || !btnNext.classList.contains('d-none');
          if (submitAccepted && prevState && !prevState.submitted) {
            finalizeQuestionOnSubmit();
            syncFeedbackLetterAfterSwap(prevState);
          }
          return out;
        };
        window.AppUI.__mpAntiCheatSubmitHooked = true;
      }

      if (typeof window.AppUI.finishCurrentQuiz === 'function' && !window.AppUI.__mpAntiCheatFinishHooked) {
        const origFinish = window.AppUI.finishCurrentQuiz;
        window.AppUI.finishCurrentQuiz = function () {
          resetSessionState();
          return origFinish.apply(this, arguments);
        };
        window.AppUI.__mpAntiCheatFinishHooked = true;
      }

      if (typeof window.AppUI.saveAndExitQuiz === 'function' && !window.AppUI.__mpAntiCheatExitHooked) {
        const origExit = window.AppUI.saveAndExitQuiz;
        window.AppUI.saveAndExitQuiz = function () {
          resetSessionState();
          return origExit.apply(this, arguments);
        };
        window.AppUI.__mpAntiCheatExitHooked = true;
      }
    }

    if (
      window.MathCoreContent &&
      window.MathCoreContent.QuestionTypes &&
      window.MathCoreContent.QuestionTypes.__mpAntiCheatHooked &&
      window.AppUI &&
      window.AppUI.__mpAntiCheatSubmitHooked
    ) {
      hooksInstalled = true;
    }
  }

  function installFocusTrackers() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    if (window.__MP_ANTICHEAT_FOCUS_BOUND__) return;
    window.__MP_ANTICHEAT_FOCUS_BOUND__ = true;

    const markFocusLoss = function () {
      if (activeQState && !activeQState.submitted) {
        activeQState.hadFocusLoss = true;
      }
    };
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) markFocusLoss();
    });
    window.addEventListener('blur', markFocusLoss);
  }

  function init(customConfig) {
    if (customConfig && typeof customConfig === 'object') {
      Object.assign(CONFIG, customConfig);
    }
    if (initialized) {
      installHooks();
      return api;
    }
    initialized = true;

    const boot = function () {
      installStemHardening();
      startWatermarkGuard();
      installFocusTrackers();
      installHooks();
      // Retry hook attachment briefly in case app.html initializes AppUI after DOMContentLoaded
      if (!hooksInstalled) {
        setTimeout(installHooks, 300);
        setTimeout(installHooks, 1200);
      }
    };

    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
      } else {
        boot();
      }
    }
    return api;
  }

  function configure(overrides) {
    if (overrides && typeof overrides === 'object') {
      Object.assign(CONFIG, overrides);
    }
    return Object.assign({}, CONFIG);
  }

  function getSessionSummary() {
    return Object.assign({ sessionHoneypotCount: sessionHoneypotCount }, lastSessionSummary);
  }

  function getActiveQuestionState() {
    return activeQState ? Object.assign({}, activeQState, { honeypotTimer: undefined }) : null;
  }

  const api = {
    version: '3.0.0',
    init: init,
    configure: configure,
    ensureWatermarkOverlay: ensureWatermarkOverlay,
    resetSessionState: resetSessionState,
    getSessionSummary: getSessionSummary,
    getActiveQuestionState: getActiveQuestionState,
    _internal: {
      encodeZeroWidthSignature: encodeZeroWidthSignature,
      extractCorrectKey: extractCorrectKey,
      performSingleSwap: performSingleSwap,
    },
  };

  return api;
});
