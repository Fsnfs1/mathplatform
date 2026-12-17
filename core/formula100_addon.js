/**
 * core/formula100_addon.js
 * Hooks AppUI.startQuizFromBtn for A2 (聯網自適應) and A3 (離線練習) bank `4cd_formula100`:
 * - Daily 2 x 10 quota (Macau UTC+8)
 * - 5-dimension dynamic adaptive recommendation engine (MathAdaptiveFormula100)
 * - Mandatory game-interval gate between Round 1 and Round 2 requiring A11 `formula-4cd-3stage`
 */
(function () {
  'use strict';

  const BANK_ID = '4cd_formula100';
  const MODAL_ID = 'mpFormula100Modal';
  let activeState = null;
  let qTimerId = null;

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
      '<div><span style="background:#2563eb;color:#fff;padding:3px 10px;border-radius:8px;font-size:12px;font-weight:700;">今日第 ' + activeState.roundNo + ' / 2 輪</span> ' +
      '<span style="background:#fef3c7;color:#92400e;padding:3px 10px;border-radius:8px;font-size:12px;font-weight:600;">' + esc(q._adaptiveReason || '自適應推題') + '</span></div>' +
      '<div style="display:flex;align-items:center;gap:12px;font-size:13px;color:#475569;">' +
      '<span>用時 <strong id="mpF100Timer">0.0s</strong></span>' +
      '<span>第 <strong>' + (activeState.idx + 1) + '</strong> / ' + total + ' 題</span>' +
      '<button type="button" id="mpF100Close" style="border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:3px 10px;font-size:12px;cursor:pointer;">退出</button></div></div>' +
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
        activeState.records.push({
          qId: q.id,
          topic: q.topic || '',
          correct: k === q.answer,
          durationMs: ms,
        });
        renderQuestion();
      });
    });

    const closeBtn = document.getElementById('mpF100Close');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);

    const nextBtn = document.getElementById('mpF100Next');
    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        if (activeState.chosenKey === null) return;
        if (activeState.idx < total - 1) {
          activeState.idx++;
          activeState.chosenKey = null;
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
    const summary = window.MathAdaptiveFormula100.evaluateSession(activeState.sid, activeState.records);
    const weakText = summary.weakTags.length > 0
      ? '下次推題將自動加權強化：<strong>' + esc(summary.weakTags.join('、')) + '</strong>'
      : '本輪反應流暢且準確，下次將自動提高未覆蓋新公式的推題比例！';

    const gateBlock = summary.needGameForRound2
      ? '<div style="margin-top:14px;padding:14px;border-radius:12px;background:#fffbeb;border:1px solid #fcd34d;color:#92400e;font-size:14px;">' +
        '<div style="font-weight:700;margin-bottom:6px;">🎮 今日已完成 1 / 2 次公式刷題！</div>' +
        '<div style="margin-bottom:10px;">依規則不可連續兩次刷題，請先前往【A11 數學遊戲館】完成至少 1 局指定遊戲《' + esc(summary.requiredGameTitle) + '》，再回來解鎖今日第 2 次自適應刷題。</div>' +
        '<button type="button" id="mpF100GoGame" style="padding:8px 16px;border-radius:10px;border:none;background:#f59e0b;color:#0f172a;font-weight:700;cursor:pointer;">🎮 前往 A11 過三關解鎖二刷</button></div>'
      : '<div style="margin-top:14px;padding:14px;border-radius:12px;background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;font-size:14px;font-weight:700;">🏆 今日 2 / 2 次公式自適應刷題已全部完成（累計覆蓋 ' + summary.seenCount + ' / 100 題）！</div>';

    box.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">' +
      '<h4 style="margin:0;font-weight:700;color:#1d4ed8;">🧠 4CD 公式自適應 5 維度評估報告（第 ' + summary.roundNo + ' / 2 輪）</h4>' +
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
    const batch = window.MathAdaptiveFormula100.buildSessionQuestions(sid, window.BANK_4CD_FORMULA100);
    activeState = {
      sid: sid,
      roundNo: batch.roundNo,
      questions: batch.questions,
      idx: 0,
      chosenKey: null,
      records: [],
      qStartMs: performance.now(),
    };
    const modal = ensureModal();
    modal.style.display = 'flex';
    startQuestionTimer();
    renderQuestion();
  }

  window.addEventListener('message', function (ev) {
    if (ev && ev.data && ev.data.type === 'MP_FORMULA_4CD_GAME_CLEARED' && window.MathAdaptiveFormula100) {
      window.MathAdaptiveFormula100.markGameCleared(getCurrentSid(), ev.data.ts || Date.now());
    }
  });

  function installHook() {
    if (!window.AppUI || typeof window.AppUI.startQuizFromBtn !== 'function' || window.AppUI._formula100Hooked) return false;
    const orig = window.AppUI.startQuizFromBtn;
    window.AppUI.startQuizFromBtn = function (btn) {
      if (btn && btn.getAttribute('data-bank') === BANK_ID) {
        launchFormula100Session();
        return;
      }
      return orig.apply(this, arguments);
    };
    window.AppUI._formula100Hooked = true;
    return true;
  }

  if (!installHook()) {
    let tries = 0;
    const iv = setInterval(function () {
      tries++;
      if (installHook() || tries > 60) clearInterval(iv);
    }, 200);
  }
})();
