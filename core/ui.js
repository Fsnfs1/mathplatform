/**
 * core/ui.js
 * Shared UI Helpers & Privacy-Respecting Renderers (F4, F9, F19, Section 六).
 * Works cleanly in both Browser DOM and headless/Node.js test environments.
 * - `showScreen(screenId, rootEl)`
 * - `showToast(message, type, durationMs)`
 * - `showModal({ title, bodyHtml, onConfirm, onCancel, unclosable })`
 * - `formatMMSS(totalSeconds)`
 * - `renderNetworkBanner(container, netState, pendingCount)`
 * - `formatLeaderboardName(student, displayMode, rankIndex)`
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MathCoreUI = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  let currentScreenId = null;
  const toastHistory = [];
  let activeModalState = null;

  function getDoc() {
    if (typeof document !== 'undefined' && document) {
      return document;
    }
    return null;
  }

  /**
   * Switches active screen by hiding `.app-screen` / `[data-screen]` elements and revealing `screenId`.
   */
  function showScreen(screenId, rootEl) {
    if (!screenId) return null;
    currentScreenId = String(screenId);
    const doc = rootEl || getDoc();
    if (!doc || typeof doc.querySelectorAll !== 'function') {
      return { screenId: currentScreenId, domUpdated: false };
    }

    const screens = doc.querySelectorAll('.app-screen, [data-screen]');
    for (let i = 0; i < screens.length; i++) {
      const el = screens[i];
      const matches =
        el.id === currentScreenId ||
        (el.dataset && el.dataset.screen === currentScreenId);
      if (matches) {
        if (el.classList) {
          el.classList.remove('hidden');
          el.classList.add('active');
        }
        if (el.style) el.style.display = '';
      } else {
        if (el.classList) {
          el.classList.remove('active');
          el.classList.add('hidden');
        }
        if (el.style) el.style.display = 'none';
      }
    }

    return { screenId: currentScreenId, domUpdated: true };
  }

  function getCurrentScreen() {
    return currentScreenId;
  }

  /**
   * Displays a non-blocking toast notification (e.g. `"已提交 N 笔 ✓"`).
   */
  function showToast(message, type, durationMs) {
    const toastObj = {
      message: String(message || ''),
      type: type || 'info',
      durationMs: durationMs || 3000,
      ts: Date.now(),
    };
    toastHistory.push(toastObj);
    while (toastHistory.length > 50) {
      toastHistory.shift();
    }

    const doc = getDoc();
    if (doc && doc.body && typeof doc.createElement === 'function') {
      let container = doc.getElementById('mp-v2-toast-container');
      if (!container) {
        container = doc.createElement('div');
        container.id = 'mp-v2-toast-container';
        container.className = 'mp-toast-container';
        doc.body.appendChild(container);
      }
      const item = doc.createElement('div');
      item.className = `mp-toast mp-toast-${toastObj.type}`;
      item.textContent = toastObj.message;
      container.appendChild(item);

      const timer = setTimeout(function () {
        if (item.parentNode) {
          item.parentNode.removeChild(item);
        }
      }, toastObj.durationMs);
      if (timer && typeof timer.unref === 'function') {
        timer.unref();
      }
    }

    return toastObj;
  }

  function getToastHistory() {
    return toastHistory.slice();
  }

  /**
   * Shows a modal dialog supporting `unclosable: true` (for mandatory check-ins or alerts).
   */
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showModal(options) {
    const opts = options || {};
    activeModalState = {
      title: String(opts.title || ''),
      bodyHtml: String(opts.bodyHtml || opts.body || ''),
      unclosable: Boolean(opts.unclosable),
      confirmText: opts.confirmText || '確定',
      cancelText: opts.cancelText || '取消',
      onConfirm: typeof opts.onConfirm === 'function' ? opts.onConfirm : null,
      onCancel: typeof opts.onCancel === 'function' ? opts.onCancel : null,
      open: true,
      ts: Date.now(),
    };

    const doc = getDoc();
    if (doc && doc.body && typeof doc.createElement === 'function') {
      let modalEl = doc.getElementById('mp-v2-modal-overlay');
      if (!modalEl) {
        modalEl = doc.createElement('div');
        modalEl.id = 'mp-v2-modal-overlay';
        modalEl.className = 'mp-modal-overlay';
        doc.body.appendChild(modalEl);
      }
      modalEl.style.display = 'flex';
      modalEl.innerHTML =
        `<div class="mp-modal-card" role="dialog" aria-modal="true">` +
        `<div class="mp-modal-header"><h3 class="mp-modal-title">${escapeHtml(activeModalState.title)}</h3></div>` +
        `<div class="mp-modal-body">${activeModalState.bodyHtml}</div>` +
        `<div class="mp-modal-footer">` +
        (activeModalState.unclosable
          ? ''
          : `<button type="button" id="mp-v2-modal-cancel" class="mp-btn mp-btn-secondary">${escapeHtml(activeModalState.cancelText)}</button>`) +
        `<button type="button" id="mp-v2-modal-confirm" class="mp-btn mp-btn-primary">${escapeHtml(activeModalState.confirmText)}</button>` +
        `</div></div>`;

      const confirmBtn = doc.getElementById('mp-v2-modal-confirm');
      if (confirmBtn) {
        confirmBtn.onclick = function () {
          const cb = activeModalState && activeModalState.onConfirm;
          closeModal(true);
          if (cb) cb();
        };
      }
      const cancelBtn = doc.getElementById('mp-v2-modal-cancel');
      if (cancelBtn && !activeModalState.unclosable) {
        cancelBtn.onclick = function () {
          const cb = activeModalState && activeModalState.onCancel;
          closeModal(true);
          if (cb) cb();
        };
      }
    }

    return activeModalState;
  }

  function closeModal(force) {
    if (activeModalState && activeModalState.unclosable && !force) {
      return false;
    }
    if (activeModalState) {
      activeModalState.open = false;
    }
    const doc = getDoc();
    if (doc && typeof doc.getElementById === 'function') {
      const modalEl = doc.getElementById('mp-v2-modal-overlay');
      if (modalEl && modalEl.style) {
        modalEl.style.display = 'none';
      }
    }
    return true;
  }

  function getActiveModal() {
    return activeModalState;
  }

  /**
   * Formats seconds into `MM:SS` (clamping negative values to `00:00`).
   */
  function formatMMSS(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const mm = Math.floor(sec / 60);
    const ss = sec % 60;
    return String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
  }

  /**
   * Renders network region status banner (`🟢`, `🟡`, `🔴`) + pending outbox badge (`待提交 N 筆`).
   */
  function renderNetworkBanner(container, netState, pendingCount) {
    const state = netState || { status: 'GREEN' };
    const status = String(state.status || 'GREEN').toUpperCase();
    const count = Math.max(0, parseInt(pendingCount, 10) || 0);

    let statusText = '🟢 澳門/非大陸網絡';
    if (status === 'YELLOW') {
      statusText = '🟡 回到澳門網絡後將自動提交';
    } else if (status === 'RED') {
      statusText = '🔴 離線模式（回到澳門網絡後將自動提交）';
    }

    const pendingBadgeText = `待提交 ${count} 筆`;
    const html =
      `<div class="mp-network-banner mp-net-${status.toLowerCase()}" data-net-status="${status}">` +
      `<span class="mp-net-status-text">${statusText}</span>` +
      `<span class="mp-net-pending-badge" data-pending-count="${count}">${pendingBadgeText}</span>` +
      `</div>`;

    if (container && typeof container === 'object') {
      if ('innerHTML' in container) {
        container.innerHTML = html;
      } else if ('textContent' in container) {
        container.textContent = `${statusText} | ${pendingBadgeText}`;
      }
    }

    return {
      status: status,
      statusText: statusText,
      pendingBadgeText: pendingBadgeText,
      pendingCount: count,
      html: html,
    };
  }

  /**
   * Formats student name for leaderboards according to Teacher Console privacy mode (Section 六):
   * - `'real_name'`: `"古永晴"`
   * - `'nickname'`: `"古*晴"` (or 2-char name `"谷雨"` -> `"谷*"`)
   * - `'seat_no'` / `'seat_only'`: `"4C #01"`
   * - `'anonymous'`: `"同學 #1"` (uses 1-based `rankIndex + 1` or `1`)
   * - `'hidden'`: `""` / `null` (indicates leaderboard is hidden)
   */
  function formatLeaderboardName(student, displayMode, rankIndex) {
    const mode = String(displayMode || 'real_name').trim().toLowerCase();
    if (mode === 'hidden') {
      return '';
    }

    const s = student || {};
    const rawName = String(s.name || '').trim();
    const classID = String(s.classID || s.class || '').trim().toUpperCase();
    const idNum = parseInt(s.studentID !== undefined ? s.studentID : s.id, 10);
    const padId = isNaN(idNum)
      ? String(s.studentID || s.id || '01').padStart(2, '0')
      : String(idNum).padStart(2, '0');

    if (mode === 'anonymous') {
      const rankNum =
        typeof rankIndex === 'number' && !isNaN(rankIndex) ? rankIndex + 1 : 1;
      return `同學 #${rankNum}`;
    }

    if (mode === 'seat_no' || mode === 'seat_only') {
      return classID ? `${classID} #${padId}` : `#${padId}`;
    }

    if (mode === 'nickname') {
      if (!rawName) {
        return classID ? `${classID} #${padId}` : '同學';
      }
      const chars = Array.from(rawName);
      if (chars.length <= 1) return chars[0] + '*';
      if (chars.length === 2) return chars[0] + '*';
      return (
        chars[0] +
        '*'.repeat(chars.length - 2) +
        chars[chars.length - 1]
      );
    }

    // Default: 'real_name'
    return rawName || (classID ? `${classID} #${padId}` : '未知同學');
  }

  /**
   * Filters and limits ranked leaderboard entries.
   * When `options.minScore` is a valid number, entries with `score < minScore` are excluded.
   * Caps result length to `options.limit` (defaults to 10).
   */
  function buildLeaderboardEntries(entries, options) {
    const list = Array.isArray(entries) ? entries.slice() : [];
    const opts = options && typeof options === 'object' ? options : {};
    const hasMin =
      opts.minScore !== undefined &&
      opts.minScore !== null &&
      opts.minScore !== '' &&
      !isNaN(Number(opts.minScore));
    const minScore = hasMin ? Number(opts.minScore) : null;
    const limit =
      opts.limit !== undefined && opts.limit !== null && !isNaN(Number(opts.limit))
        ? Math.max(0, Number(opts.limit))
        : 10;

    const filtered =
      minScore !== null
        ? list.filter(function (item) {
            return item && Number(item.score) >= minScore;
          })
        : list;

    return filtered.slice(0, limit);
  }

  /**
   * A11 phone detection. Returns true only for phones (iPhone/Android phone/etc.);
   * iPad, Android tablets and desktops/laptops return false.
   * `envOverride` = { ua, maxTouch, minScreen, coarsePointer } for testing.
   */
  function isPhoneDevice(envOverride) {
    const env = envOverride || {};
    const g = typeof window !== 'undefined' ? window : {};
    const nav = g.navigator || {};
    const ua = String(env.ua != null ? env.ua : nav.userAgent || '');
    const maxTouch = Number(env.maxTouch != null ? env.maxTouch : nav.maxTouchPoints || 0);
    let minScreen = env.minScreen;
    if (minScreen == null) {
      const s = g.screen || {};
      minScreen = Math.min(Number(s.width || 0), Number(s.height || 0)) || 0;
    }
    minScreen = Number(minScreen) || 0;
    let coarse = env.coarsePointer;
    if (coarse == null) {
      try {
        coarse = !!(g.matchMedia && g.matchMedia('(pointer: coarse)').matches);
      } catch (e) {
        coarse = false;
      }
    }
    // Tablets / iPad -> keep embedded iframe
    if (/iPad/i.test(ua) || /Tablet|PlayBook|Silk/i.test(ua)) return false;
    if (/Macintosh/i.test(ua) && maxTouch > 1 && minScreen >= 600) return false;
    if (/Android/i.test(ua) && !/Mobile/i.test(ua) && (minScreen === 0 || minScreen >= 600)) return false;
    // Phones
    if (/iPhone|iPod/i.test(ua)) return true;
    if (/Android/i.test(ua) && /Mobile/i.test(ua)) return true;
    if (/Windows Phone|IEMobile|BlackBerry|Opera Mini|HarmonyOS.*Phone/i.test(ua)) return true;
    if (/Macintosh/i.test(ua) && maxTouch > 1 && minScreen > 0 && minScreen <= 540) return true;
    if (/Android/i.test(ua) && minScreen > 0 && minScreen <= 540) return true;
    if (maxTouch > 0 && coarse && minScreen > 0 && minScreen <= 540) return true;
    return false;
  }

  /**
   * Browser-only policy patch for app.html:
   * 1. Password-only login gate (removes face scan camera & candidate disambiguation).
   * 2. Quiz/drill/exam submission requires scratch-paper-only photo trace with handwritten class & name.
   */
  function installPasswordAndDraftOnlyPolicy() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__MP_DRAFT_ONLY_POLICY_INSTALLED__) return;
    window.__MP_DRAFT_ONLY_POLICY_INSTALLED__ = true;

    // 0. Clear legacy faceLoginVerified flag from any cached session so it never bypasses draft trace
    try {
      ['localStorage', 'sessionStorage'].forEach(function (storeName) {
        const st = window[storeName];
        if (!st) return;
        const raw = st.getItem('MP_V2_SESSION');
        if (raw && raw.indexOf('faceLoginVerified') !== -1) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.faceLoginVerified) {
            parsed.faceLoginVerified = false;
            st.setItem('MP_V2_SESSION', JSON.stringify(parsed));
          }
        }
      });
    } catch (_) {}

    // 1. Neutralize FaceAuthModule before AppUI.init() runs so no camera or face-api models ever load
    try {
      const noopAsync = function () { return Promise.resolve(null); };
      const noop = function () {};
      window.FaceAuthModule = {
        initFaceApi: noopAsync,
        areModelsLoaded: function () { return false; },
        setDemoMode: noop,
        startCamera: noopAsync,
        stopCamera: noop,
        captureFace: noopAsync,
        startBlinkDetection: function () { return { stop: noop }; },
        identifyFace1toN: function () { return { isMatch: false, candidates: [] }; },
      };
      if (typeof window.initFaceApi === 'function') {
        window.initFaceApi = noopAsync;
      }
    } catch (_) {}

    // 2. Patch login gate DOM to password-only immediately
    function patchGateAndModalDom() {
      const gate = document.getElementById('screen-gate');
      if (gate) {
        const faceCard = document.getElementById('gateFaceCard');
        if (faceCard && faceCard.parentNode) {
          faceCard.parentNode.removeChild(faceCard);
        }
        const h4 = gate.querySelector('h4');
        if (h4) h4.textContent = '🔐 A1 密碼驗證門禁';
        const badge = gate.querySelector('.badge');
        if (badge) badge.textContent = '憑密碼登入 · 交卷拍草稿留痕';
        const introP = gate.querySelector('p.text-muted');
        if (introP) {
          introP.innerHTML =
            '請選擇班別與座號，並輸入 <strong>學生自設密碼（非1234）</strong> 或 <strong>教師發放口令</strong> 登入系統。每次題庫刷題或測驗交卷前，須拍攝寫明<strong>班別與姓名</strong>的答題草稿紙留痕。';
        }
        const credHeader = gate.querySelector('.border.rounded-3 .fw-bold.small.text-secondary');
        if (credHeader) credHeader.textContent = '🔑 帳號密碼 / 教師口令登入';
        const hints = gate.querySelectorAll('.form-text.text-muted');
        if (hints && hints[0]) {
          hints[0].textContent = '支援學生自設密碼（預設 1234 不可直接登入）及老師發放口令。';
        }
      }

      // Update Hub A4 description & Quiz header check-in button
      const hubCards = document.querySelectorAll('#screen-hub .hub-card p');
      for (let i = 0; i < hubCards.length; i++) {
        if (hubCards[i].textContent && hubCards[i].textContent.indexOf('二選一打卡') !== -1) {
          hubCards[i].textContent = '15 分鐘限時、防切屏、手寫班別姓名草稿紙拍照留痕、中斷續答';
        }
      }
      const quizBtns = document.querySelectorAll('#screen-quiz button');
      for (let j = 0; j < quizBtns.length; j++) {
        const oc = quizBtns[j].getAttribute('onclick') || '';
        if (oc.indexOf("openCheckinModal('mid')") !== -1) {
          quizBtns[j].textContent = '📝 拍草稿留痕';
        }
      }

      // Replace Modal 2 with Scratch-Paper-Only Photo Trace modal (class + name handwritten required)
      const modalCheckin = document.getElementById('modalCheckin');
      if (modalCheckin) {
        const card = modalCheckin.querySelector('.modal-card');
        if (card) {
          card.innerHTML =
            '<h5 id="checkinModalTitle" class="fw-bold mb-2">📝 交卷前請拍攝答題草稿留痕</h5>' +
            '<p id="checkinModalDesc" class="small text-muted mb-2">' +
            '請在答題草稿紙上<strong>清楚寫上自己的「班別」與「姓名」</strong>，然後拍攝草稿紙照片上傳留痕，完成後即可交卷結算。' +
            '</p>' +
            '<div id="checkinStudentBanner" class="alert alert-info py-2 px-3 small mb-3">' +
            '✍️ 請確認草稿紙上已清楚寫明：<strong id="checkinExpectedIdentity">班別 姓名</strong>' +
            '</div>' +
            '<div class="mb-2">' +
            '<label for="checkinFileInput" class="form-label small fw-semibold mb-1">📷 拍攝或選擇答題草稿紙照片（必傳）</label>' +
            '<input type="file" id="checkinFileInput" accept="image/*" capture="environment" class="form-control" onchange="AppUI.previewCheckinPhoto(this)" />' +
            '</div>' +
            '<div id="checkinPreviewWrap" class="text-center mb-2 d-none">' +
            '<img id="checkinPreviewImg" class="img-fluid rounded border" style="max-height:180px; object-fit:contain;" alt="草稿紙預覽" />' +
            '</div>' +
            '<div class="mb-2">' +
            '<label for="checkinSignatureInput" class="form-label small fw-semibold mb-1">✍️ 確認草稿紙上所寫「班別與姓名」</label>' +
            '<input type="text" id="checkinSignatureInput" class="form-control form-control-sm" placeholder="請輸入班別與姓名（例如：4C 張小明）" />' +
            '</div>' +
            '<div class="form-check mb-2">' +
            '<input class="form-check-input" type="checkbox" id="checkinConfirmClassNameCheck" />' +
            '<label class="form-check-label small" for="checkinConfirmClassNameCheck">' +
            '我確認草稿紙照片清晰，且已在紙上親筆寫明<strong>班別與姓名</strong>' +
            '</label>' +
            '</div>' +
            '<div id="checkinAlert" class="alert alert-danger py-1 small d-none mb-2"></div>' +
            '<div class="d-flex gap-2">' +
            '<button id="btnCheckinSubmit" class="btn btn-success flex-grow-1 fw-bold" onclick="AppUI.submitCheckinModal()">✅ 上傳草稿留痕並交卷</button>' +
            '<button id="btnCheckinLater" class="btn btn-outline-secondary" onclick="AppUI.cancelCheckinModal()">返回作答</button>' +
            '</div>';
        }
      }
    }

    patchGateAndModalDom();

    // 3. Wrap AppUI after it initializes on DOMContentLoaded
    function getCurrentStudentFromSession() {
      try {
        if (window.MathCoreEngine && typeof window.MathCoreEngine.getActiveSession === 'function') {
          const s = window.MathCoreEngine.getActiveSession();
          if (s && s.state && s.state.student) return s.state.student;
        }
      } catch (_) {}
      try {
        if (window.MathCoreAuth && typeof window.MathCoreAuth.getSession === 'function') {
          const authSess = window.MathCoreAuth.getSession();
          if (authSess && authSess.classID) return authSess;
        }
      } catch (_) {}
      try {
        const raw = localStorage.getItem('MP_V2_SESSION') || sessionStorage.getItem('MP_V2_SESSION');
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      return null;
    }

    function stripFaceTraceBadge() {
      const badge = document.getElementById('studentInfoBadge');
      if (badge && badge.textContent && badge.textContent.indexOf('已刷臉留痕') !== -1) {
        badge.textContent = badge.textContent.replace(/\s*·\s*📸已刷臉留痕/g, '');
      }
    }

    function wrapAppUI() {
      if (!window.AppUI || window.AppUI.__draftOnlyWrapped) return;
      window.AppUI.__draftOnlyWrapped = true;

      let activeCheckinStage = 'submit';
      let pendingSubmitAction = null;

      const origFinish = window.AppUI.finishCurrentQuiz;
      const origNext = window.AppUI.nextQuestion;
      const origStartQuiz = window.AppUI.startQuizSession;
      const origHandleLogin = window.AppUI.handleGateLogin;

      window.AppUI.startGateCamera = async function () {};
      window.AppUI.captureAndRecognizeGate = async function () {};
      window.AppUI.selectGateCandidate = function () {};

      window.AppUI.previewCheckinPhoto = function (input) {
        const wrap = document.getElementById('checkinPreviewWrap');
        const img = document.getElementById('checkinPreviewImg');
        if (!wrap || !img) return;
        const file = input && input.files && input.files[0];
        if (!file) {
          wrap.classList.add('d-none');
          img.removeAttribute('src');
          return;
        }
        const reader = new FileReader();
        reader.onload = function (ev) {
          img.src = ev.target.result;
          wrap.classList.remove('d-none');
        };
        reader.readAsDataURL(file);
      };

      window.AppUI.cancelCheckinModal = function () {
        pendingSubmitAction = null;
        const modal = document.getElementById('modalCheckin');
        if (modal) modal.classList.remove('show');
      };

      window.AppUI.openCheckinModal = function (stage, allowCancel) {
        activeCheckinStage = stage || 'submit';
        const isSubmit = activeCheckinStage === 'submit';
        const canCancel = allowCancel !== undefined ? Boolean(allowCancel) : !isSubmit;

        const stu = getCurrentStudentFromSession();
        const expectedClass = stu && stu.classID ? String(stu.classID).trim() : '';
        const expectedName = stu && stu.name ? String(stu.name).trim() : '';

        const titleEl = document.getElementById('checkinModalTitle');
        const submitBtn = document.getElementById('btnCheckinSubmit');
        const laterBtn = document.getElementById('btnCheckinLater');
        const identityEl = document.getElementById('checkinExpectedIdentity');
        const fileInput = document.getElementById('checkinFileInput');
        const previewWrap = document.getElementById('checkinPreviewWrap');
        const previewImg = document.getElementById('checkinPreviewImg');
        const sigInput = document.getElementById('checkinSignatureInput');
        const confirmChk = document.getElementById('checkinConfirmClassNameCheck');
        const alertEl = document.getElementById('checkinAlert');

        if (titleEl) {
          titleEl.textContent = isSubmit ? '📝 交卷前請拍攝答題草稿留痕' : '📝 拍攝答題草稿留痕';
        }
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = isSubmit ? '✅ 上傳草稿留痕並交卷' : '✅ 確認上傳草稿留痕';
        }
        if (laterBtn) {
          laterBtn.textContent = isSubmit ? '返回作答' : '稍後';
          laterBtn.classList.toggle('d-none', !canCancel);
        }
        if (identityEl) {
          identityEl.textContent = expectedClass && expectedName
            ? expectedClass + ' 班 ' + expectedName
            : (expectedName || '本人班別與姓名');
        }
        if (fileInput) fileInput.value = '';
        if (previewWrap) previewWrap.classList.add('d-none');
        if (previewImg) previewImg.removeAttribute('src');
        if (sigInput) {
          sigInput.value = expectedClass && expectedName ? expectedClass + ' ' + expectedName : '';
        }
        if (confirmChk) confirmChk.checked = false;
        if (alertEl) alertEl.classList.add('d-none');

        const modal = document.getElementById('modalCheckin');
        if (modal) modal.classList.add('show');
      };

      window.AppUI.submitCheckinModal = function () {
        const fileInput = document.getElementById('checkinFileInput');
        const sigInput = document.getElementById('checkinSignatureInput');
        const confirmChk = document.getElementById('checkinConfirmClassNameCheck');
        const submitBtn = document.getElementById('btnCheckinSubmit');
        const alertEl = document.getElementById('checkinAlert');
        const file = fileInput && fileInput.files && fileInput.files[0];
        const sigText = sigInput ? sigInput.value.trim() : '';

        if (!file) {
          if (alertEl) {
            alertEl.textContent = '⚠️ 請先拍攝或選擇寫有「班別與姓名」的答題草稿紙照片！';
            alertEl.classList.remove('d-none');
          }
          return;
        }

        const stu = getCurrentStudentFromSession();
        const expectedClass = stu && stu.classID ? String(stu.classID).trim() : '';
        const expectedName = stu && stu.name ? String(stu.name).trim() : '';
        const hasClass = !expectedClass || sigText.toUpperCase().indexOf(expectedClass.toUpperCase()) !== -1;
        const hasName = !expectedName || sigText.indexOf(expectedName) !== -1;
        if (!sigText || !hasClass || !hasName) {
          if (alertEl) {
            alertEl.textContent =
              '⚠️ 請在確認欄填寫您的班別與姓名（例如：' +
              (expectedClass ? expectedClass + ' ' : '') +
              (expectedName || '班別 姓名') +
              '）！';
            alertEl.classList.remove('d-none');
          }
          return;
        }

        if (confirmChk && !confirmChk.checked) {
          if (alertEl) {
            alertEl.textContent = '⚠️ 請先勾選確認草稿紙上已親筆寫明「班別與姓名」！';
            alertEl.classList.remove('d-none');
          }
          return;
        }

        if (alertEl) alertEl.classList.add('d-none');
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = '⏳ 正在上傳草稿留痕...';
        }

        const reader = new FileReader();
        reader.onload = async function (ev) {
          try {
            const sess = window.MathCoreEngine && typeof window.MathCoreEngine.getActiveSession === 'function'
              ? window.MathCoreEngine.getActiveSession()
              : null;
            if (sess && typeof sess.recordCheckin === 'function') {
              await sess.recordCheckin({
                stage: activeCheckinStage,
                method: 'scratch_paper',
                classID: expectedClass,
                studentName: expectedName,
                imageBase64: ev.target.result,
                signatureText: sigText,
                signatureConfirmed: true,
              });
            }
            const modal = document.getElementById('modalCheckin');
            if (modal) modal.classList.remove('show');
            if (typeof pendingSubmitAction === 'function') {
              const fn = pendingSubmitAction;
              pendingSubmitAction = null;
              fn();
            } else {
              showToast('✅ 答題草稿留痕已上傳！', 'success');
            }
          } catch (err) {
            if (alertEl) {
              alertEl.textContent = '⚠️ 上傳草稿時發生錯誤，請重試。';
              alertEl.classList.remove('d-none');
            }
          } finally {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = activeCheckinStage === 'submit' ? '✅ 上傳草稿留痕並交卷' : '✅ 確認上傳草稿留痕';
            }
          }
        };
        reader.onerror = function () {
          if (alertEl) {
            alertEl.textContent = '⚠️ 讀取草稿照片失敗，請重新拍攝或選擇照片。';
            alertEl.classList.remove('d-none');
          }
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = activeCheckinStage === 'submit' ? '✅ 上傳草稿留痕並交卷' : '✅ 確認上傳草稿留痕';
          }
        };
        reader.readAsDataURL(file);
      };

      function needsDraftTrace() {
        const sess = window.MathCoreEngine && typeof window.MathCoreEngine.getActiveSession === 'function'
          ? window.MathCoreEngine.getActiveSession()
          : null;
        if (!sess || !sess.state || sess.state.completed) return false;
        if (window.MathCoreEngine && typeof window.MathCoreEngine.hasScratchPaperCheckin === 'function') {
          return !window.MathCoreEngine.hasScratchPaperCheckin(sess);
        }
        return true;
      }

      if (typeof origFinish === 'function') {
        window.AppUI.finishCurrentQuiz = function (reason) {
          if (needsDraftTrace()) {
            const allowCancel = reason === 'user_submit';
            pendingSubmitAction = function () {
              origFinish(reason);
            };
            window.AppUI.openCheckinModal('submit', allowCancel);
            return;
          }
          return origFinish(reason);
        };
      }

      if (typeof origNext === 'function') {
        window.AppUI.nextQuestion = function () {
          const sess = window.MathCoreEngine && typeof window.MathCoreEngine.getActiveSession === 'function'
            ? window.MathCoreEngine.getActiveSession()
            : null;
          const isLastQuestion = Boolean(
            sess && sess.state && Array.isArray(sess.state.questions) &&
            sess.state.currentIndex + 1 >= sess.state.questions.length
          );
          if (isLastQuestion && needsDraftTrace()) {
            pendingSubmitAction = function () {
              origNext();
            };
            window.AppUI.openCheckinModal('submit', false);
            return;
          }
          return origNext();
        };
      }

      if (typeof origStartQuiz === 'function') {
        window.AppUI.startQuizSession = function () {
          pendingSubmitAction = null;
          const res = origStartQuiz.apply(this, arguments);
          // Do not force a check-in modal at exam start before any scratch paper is written
          const modal = document.getElementById('modalCheckin');
          if (modal) modal.classList.remove('show');
          return res;
        };
      }

      if (typeof origHandleLogin === 'function') {
        window.AppUI.handleGateLogin = async function () {
          const res = await origHandleLogin.apply(this, arguments);
          stripFaceTraceBadge();
          return res;
        };
      }

      stripFaceTraceBadge();
      setTimeout(stripFaceTraceBadge, 0);
      setTimeout(stripFaceTraceBadge, 500);
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        patchGateAndModalDom();
        wrapAppUI();
      });
    } else {
      patchGateAndModalDom();
      wrapAppUI();
    }
  }

  installPasswordAndDraftOnlyPolicy();

  /**
   * A14 高階數學建模專屬模塊：
   * 1. 於主頁 .hub-grid 最上方為「高階數學建模」班同學常駐顯示【A14 高階建模任務工作台】卡片，
   *    避免誤關通知彈窗後找不到 tasks/modeling_icecream_workbench.html 入口。
   * 2. 於通知彈窗 #modalNotice 顯示建模任務通知時，自動附加一鍵跳轉按鈕。
   */
  function installA14ModelingModule() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__MP_A14_MODELING_INSTALLED__) return;
    window.__MP_A14_MODELING_INSTALLED__ = true;

    const MODELING_CLASS = '高階數學建模';
    const WORKBENCH_URL = 'tasks/modeling_icecream_workbench.html';

    function isModelingStudentActive() {
      try {
        if (window.MathCoreAuth && typeof window.MathCoreAuth.getSession === 'function') {
          const s = window.MathCoreAuth.getSession();
          if (s && String(s.classID || '').trim() === MODELING_CLASS) return true;
        }
      } catch (_) {}
      try {
        const raw = localStorage.getItem('MP_V2_SESSION') || sessionStorage.getItem('MP_V2_SESSION');
        if (raw) {
          const parsed = JSON.parse(raw);
          const stu = (parsed && parsed.student) || parsed;
          if (stu && String(stu.classID || '').trim() === MODELING_CLASS) return true;
        }
      } catch (_) {}
      try {
        const titleEl = document.getElementById('hubWelcomeTitle');
        const badgeEl = document.getElementById('studentInfoBadge');
        if (titleEl && titleEl.textContent && titleEl.textContent.indexOf(MODELING_CLASS) !== -1) return true;
        if (badgeEl && badgeEl.textContent && badgeEl.textContent.indexOf(MODELING_CLASS) !== -1) return true;
      } catch (_) {}
      return false;
    }

    function openModelingWorkbench() {
      window.location.href = WORKBENCH_URL;
    }

    function syncA14Card() {
      const hubGrid = document.querySelector('#screen-hub .hub-grid');
      if (!hubGrid) return;
      const shouldShow = isModelingStudentActive();
      let card = document.getElementById('hubCardA14Modeling');
      if (!card) {
        card = document.createElement('div');
        card.id = 'hubCardA14Modeling';
        card.className = 'hub-card';
        card.style.border = '2px solid #f59e0b';
        card.style.background = 'linear-gradient(135deg, #fffbeb 0%, #eef2ff 100%)';
        card.innerHTML =
          '<div class="d-flex justify-content-between align-items-center mb-1">' +
          '<span class="fs-3">🧪</span>' +
          '<span class="badge bg-warning text-dark">高階建模專屬</span>' +
          '</div>' +
          '<h6 class="fw-bold mb-1">A14 高階建模任務工作台</h6>' +
          '<p class="text-muted small mb-0">下載《學習材料.docx》原稿、AI 濃度自檢清單、報告優化與一鍵上傳 Google Drive（誤關通知隨時從此進入）</p>';
        card.onclick = openModelingWorkbench;
        hubGrid.insertBefore(card, hubGrid.firstChild);
      }
      card.style.display = shouldShow ? '' : 'none';
      if (window.AppUI && typeof window.AppUI.openModelingWorkbench !== 'function') {
        window.AppUI.openModelingWorkbench = openModelingWorkbench;
      }
    }

    function syncNoticeWorkbenchButton() {
      const bodyEl = document.getElementById('modalNoticeBody');
      const ackBtn = document.getElementById('btnNoticeAck');
      if (!bodyEl || !ackBtn || !ackBtn.parentNode) return;
      const text = bodyEl.textContent || '';
      const isModelingNotice =
        text.indexOf('modeling_icecream_workbench.html') !== -1 ||
        text.indexOf('A14 高階建模任務工作台') !== -1;

      let jumpBtn = document.getElementById('btnNoticeOpenA14');
      if (isModelingNotice) {
        if (!jumpBtn) {
          jumpBtn = document.createElement('button');
          jumpBtn.id = 'btnNoticeOpenA14';
          jumpBtn.type = 'button';
          jumpBtn.className = 'btn btn-success w-100 fw-bold py-2 mt-3';
          jumpBtn.style.minHeight = '44px';
          jumpBtn.style.touchAction = 'manipulation';
          jumpBtn.textContent = '🚀 立即前往 A14 任務工作台（下載原稿與上傳報告）';
          jumpBtn.onclick = openModelingWorkbench;
          ackBtn.parentNode.insertBefore(jumpBtn, ackBtn);
        }
        jumpBtn.style.display = '';
        ackBtn.classList.remove('mt-3');
        ackBtn.classList.add('mt-2');
      } else if (jumpBtn) {
        jumpBtn.style.display = 'none';
        ackBtn.classList.remove('mt-2');
        ackBtn.classList.add('mt-3');
      }
    }

    function attachObservers() {
      syncA14Card();
      syncNoticeWorkbenchButton();
      if (typeof MutationObserver !== 'function') return;

      ['hubWelcomeTitle', 'studentInfoBadge'].forEach(function (id) {
        const el = document.getElementById(id);
        if (el) {
          new MutationObserver(syncA14Card).observe(el, { childList: true, characterData: true, subtree: true });
        }
      });

      const noticeBody = document.getElementById('modalNoticeBody');
      if (noticeBody) {
        new MutationObserver(syncNoticeWorkbenchButton).observe(noticeBody, { childList: true, characterData: true, subtree: true });
      }

      if (window.AppUI && !window.AppUI.__MP_A14_HOOKED__) {
        window.AppUI.__MP_A14_HOOKED__ = true;
        if (typeof window.AppUI.showScreen === 'function') {
          const origShow = window.AppUI.showScreen;
          window.AppUI.showScreen = function (screenId) {
            const r = origShow.apply(this, arguments);
            if (screenId === 'screen-hub') syncA14Card();
            return r;
          };
        }
        if (typeof window.AppUI.handleGateLogin === 'function') {
          const origLoginUi = window.AppUI.handleGateLogin;
          window.AppUI.handleGateLogin = async function () {
            const r = await origLoginUi.apply(this, arguments);
            syncA14Card();
            setTimeout(syncA14Card, 150);
            return r;
          };
        }
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', attachObservers);
    } else {
      attachObservers();
    }
    setTimeout(syncA14Card, 200);
    setTimeout(syncA14Card, 1000);
  }

  installA14ModelingModule();

  /**
   * 教師測試帳戶 (98號) 登入適配器（伺服器端 GAS 驗證版）：
   * 已全面改由 core/auth.js -> MathPlatform_Auth_V1 伺服器端驗證，
   * 不再在前端保留任何教師或測試帳戶密碼雜湊。
   */
  function installTeacherTest98AuthAdapter() {
    if (typeof window === 'undefined' || !window.MathCoreAuth) return;
    window.MathCoreAuth.__MP_TEST98_ADAPTER_INSTALLED__ = true;
  }

  installTeacherTest98AuthAdapter();

  /**
   * Phase 1: 離線教師簽章臨時口令 UI 與防護 (MP1 RSA-2048, 10分鐘有效)
   * 直接掛載於既有密碼驗證門禁，保留「憑密碼登入 · 交卷拍草稿留痕」政策不變。
   */
  function installOfflineTeacherPassUI() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__MP_OFFLINE_PASS_UI_INSTALLED__) return;
    window.__MP_OFFLINE_PASS_UI_INSTALLED__ = true;

    let _offlineQrStream = null;
    let _offlineQrTimer = null;
    let _pendingOfflineSession = null;
    let _lastLoginHitNetworkError = false;
    let _jsQrLoadingPromise = null;

    function isOfflineSessionActive() {
      try {
        const s = window.MathCoreAuth && typeof window.MathCoreAuth.getSession === 'function'
          ? window.MathCoreAuth.getSession()
          : null;
        return Boolean(s && (s.isOfflinePass || s.authMethod === 'offline_teacher_signed_pass'));
      } catch (_) {
        return false;
      }
    }

    function applyOfflineSessionBadges() {
      const isOff = isOfflineSessionActive();
      const badge = document.getElementById('studentInfoBadge');
      if (badge && isOff && badge.textContent && badge.textContent.indexOf('離線臨時口令') === -1) {
        badge.textContent = badge.textContent.trim() + ' · 🟠離線臨時口令';
      }
      const btnChangePwd = document.getElementById('btnOpenChangePwd');
      if (btnChangePwd && isOff) {
        btnChangePwd.classList.add('d-none');
      }
    }

    function ensureJsQrLoaded() {
      if (typeof window.jsQR === 'function') return Promise.resolve(true);
      if (_jsQrLoadingPromise) return _jsQrLoadingPromise;
      _jsQrLoadingPromise = new Promise(function (resolve) {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
        s.async = true;
        s.onload = function () { resolve(typeof window.jsQR === 'function'); };
        s.onerror = function () { resolve(false); };
        document.head.appendChild(s);
      });
      return _jsQrLoadingPromise;
    }

    function injectOfflineGateButtonAndModal() {
      // 1. Trigger button directly below #btnGateLogin
      const btnGate = document.getElementById('btnGateLogin');
      if (btnGate && !document.getElementById('btnOpenOfflinePass')) {
        const wrap = document.createElement('div');
        wrap.className = 'text-center mt-2';
        wrap.innerHTML =
          '<button id="btnOpenOfflinePass" type="button" class="btn btn-link btn-sm text-decoration-none text-secondary fw-semibold">' +
          '🌐 無法連線或處於內地網路？使用老師發放的離線臨時口令' +
          '</button>';
        if (btnGate.parentNode) {
          btnGate.parentNode.insertBefore(wrap, btnGate.nextSibling);
        }
        const triggerBtn = document.getElementById('btnOpenOfflinePass');
        if (triggerBtn) {
          triggerBtn.addEventListener('click', function () {
            if (window.AppUI && typeof window.AppUI.openOfflinePassModal === 'function') {
              window.AppUI.openOfflinePassModal(false);
            }
          });
        }
      }

      // 2. Modal #modalOfflinePass
      if (!document.getElementById('modalOfflinePass')) {
        const modal = document.createElement('div');
        modal.id = 'modalOfflinePass';
        modal.className = 'modal-backdrop-custom';
        modal.innerHTML =
          '<div class="modal-card" style="max-width:480px;">' +
          '<div class="d-flex justify-content-between align-items-center mb-2">' +
          '<h5 class="fw-bold mb-0">🔑 離線教師臨時口令登入</h5>' +
          '<span class="badge bg-warning text-dark">限時 10 分鐘</span>' +
          '</div>' +
          '<p id="offlinePassHint" class="small text-muted mb-2">' +
          '無法連線 Google 驗證伺服器時，請向老師索取專屬臨時口令（<code>MP1.</code> 開頭）貼於下方，或直接掃描老師傳來的 QR Code。' +
          '</p>' +
          '<div id="offlinePassTargetBanner" class="alert alert-light border py-2 px-3 small mb-2">' +
          '目前選擇：<strong id="offlinePassTargetLabel">-</strong>' +
          '</div>' +
          '<div class="mb-2">' +
          '<label for="offlinePassInput" class="form-label small fw-semibold mb-1">貼上臨時口令（MP1.xxx.xxx）</label>' +
          '<textarea id="offlinePassInput" rows="3" class="form-control form-control-sm font-monospace" placeholder="請貼上老師發放的 MP1. 開頭臨時口令..."></textarea>' +
          '</div>' +
          '<div class="mb-2">' +
          '<button id="btnToggleOfflineQr" type="button" class="btn btn-outline-primary btn-sm w-100 fw-semibold">📷 開啟相機掃描口令 QR Code</button>' +
          '</div>' +
          '<div id="offlineQrScanWrap" class="text-center mb-2 d-none">' +
          '<video id="offlineQrVideo" autoplay playsinline muted class="w-100 rounded border bg-dark" style="max-height:220px; object-fit:cover;"></video>' +
          '<div id="offlineQrStatus" class="small text-muted mt-1">請將鏡頭對準老師發放的 QR Code...</div>' +
          '</div>' +
          '<div id="offlinePassAlert" class="alert alert-danger py-1 small d-none mb-2"></div>' +
          '<div class="d-flex gap-2">' +
          '<button id="btnSubmitOfflinePass" type="button" class="btn btn-success flex-grow-1 fw-bold">✅ 離線驗章並進入系統</button>' +
          '<button id="btnCloseOfflinePass" type="button" class="btn btn-outline-secondary">取消</button>' +
          '</div>' +
          '</div>';
        document.body.appendChild(modal);

        const btnToggle = document.getElementById('btnToggleOfflineQr');
        const btnSubmit = document.getElementById('btnSubmitOfflinePass');
        const btnClose = document.getElementById('btnCloseOfflinePass');
        if (btnToggle) btnToggle.addEventListener('click', function () { window.AppUI && window.AppUI.toggleOfflineQrScanner(); });
        if (btnSubmit) btnSubmit.addEventListener('click', function () { window.AppUI && window.AppUI.submitOfflinePassLogin(); });
        if (btnClose) btnClose.addEventListener('click', function () { window.AppUI && window.AppUI.closeOfflinePassModal(); });
      }
    }

    function stopOfflineQrScanner() {
      if (_offlineQrTimer) {
        clearInterval(_offlineQrTimer);
        _offlineQrTimer = null;
      }
      if (_offlineQrStream) {
        try {
          _offlineQrStream.getTracks().forEach(function (t) { t.stop(); });
        } catch (_) {}
        _offlineQrStream = null;
      }
      const video = document.getElementById('offlineQrVideo');
      if (video) {
        try { video.srcObject = null; } catch (_) {}
      }
      const wrap = document.getElementById('offlineQrScanWrap');
      if (wrap) wrap.classList.add('d-none');
      const btn = document.getElementById('btnToggleOfflineQr');
      if (btn) btn.textContent = '📷 開啟相機掃描口令 QR Code';
    }

    function openOfflinePassModal(autoTriggered) {
      injectOfflineGateButtonAndModal();
      const modal = document.getElementById('modalOfflinePass');
      const alertEl = document.getElementById('offlinePassAlert');
      const hintEl = document.getElementById('offlinePassHint');
      const targetEl = document.getElementById('offlinePassTargetLabel');
      const clsSel = document.getElementById('gateClassSelect');
      const stuSel = document.getElementById('gateStudentSelect');
      const cls = clsSel ? clsSel.value : '';
      const stuText = stuSel && stuSel.options[stuSel.selectedIndex] ? stuSel.options[stuSel.selectedIndex].text : '';

      if (targetEl) targetEl.textContent = cls ? (cls + ' 班 ' + stuText) : '尚未選擇班別與座號';
      if (alertEl) {
        alertEl.classList.add('d-none');
        alertEl.textContent = '';
      }
      if (hintEl) {
        hintEl.innerHTML = autoTriggered
          ? '<strong class="text-danger">⚠️ 偵測到目前無法連線 Google 驗證伺服器（可能處於離線或內地受限網路）。</strong>請向老師索取 10 分鐘離線臨時口令（<code>MP1.</code> 開頭）貼於下方或直接掃碼登入。'
          : '無法連線 Google 驗證伺服器時，請向老師索取專屬臨時口令（<code>MP1.</code> 開頭）貼於下方，或直接掃描老師傳來的 QR Code。';
      }
      if (modal) modal.classList.add('show');
    }

    function closeOfflinePassModal() {
      stopOfflineQrScanner();
      const modal = document.getElementById('modalOfflinePass');
      if (modal) modal.classList.remove('show');
    }

    async function toggleOfflineQrScanner() {
      const wrap = document.getElementById('offlineQrScanWrap');
      const video = document.getElementById('offlineQrVideo');
      const statusEl = document.getElementById('offlineQrStatus');
      const btn = document.getElementById('btnToggleOfflineQr');
      const alertEl = document.getElementById('offlinePassAlert');

      if (_offlineQrStream) {
        stopOfflineQrScanner();
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (alertEl) {
          alertEl.textContent = '目前瀏覽器不支援相機掃碼，請直接複製貼上 MP1. 口令。';
          alertEl.classList.remove('d-none');
        }
        return;
      }

      if (alertEl) alertEl.classList.add('d-none');
      if (wrap) wrap.classList.remove('d-none');
      if (btn) btn.textContent = '⏹ 關閉掃碼鏡頭';
      if (statusEl) statusEl.textContent = '⏳ 正在啟動相機...';

      try {
        _offlineQrStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false
        });
        video.srcObject = _offlineQrStream;
        await video.play();
      } catch (_) {
        stopOfflineQrScanner();
        if (alertEl) {
          alertEl.textContent = '無法開啟相機權限，請改用貼上 MP1. 口令文字。';
          alertEl.classList.remove('d-none');
        }
        return;
      }

      const hasNative = typeof window.BarcodeDetector === 'function';
      const detector = hasNative ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
      if (!hasNative) {
        await ensureJsQrLoaded();
      }
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (statusEl) statusEl.textContent = '請將鏡頭對準老師發放的 QR Code...';

      _offlineQrTimer = setInterval(async function () {
        if (!video || video.readyState < 2 || !video.videoWidth) return;
        let decoded = '';
        try {
          if (detector) {
            const codes = await detector.detect(video);
            if (codes && codes.length > 0 && codes[0].rawValue) {
              decoded = String(codes[0].rawValue).trim();
            }
          } else if (typeof window.jsQR === 'function') {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const res = window.jsQR(imgData.data, imgData.width, imgData.height);
            if (res && res.data) decoded = String(res.data).trim();
          }
        } catch (_) {}

        if (decoded && decoded.indexOf('MP1.') === 0) {
          const inputEl = document.getElementById('offlinePassInput');
          if (inputEl) inputEl.value = decoded;
          stopOfflineQrScanner();
          submitOfflinePassLogin();
        }
      }, 320);
    }

    async function submitOfflinePassLogin() {
      const alertEl = document.getElementById('offlinePassAlert');
      const btn = document.getElementById('btnSubmitOfflinePass');
      const passcode = (document.getElementById('offlinePassInput')?.value || '').trim();
      const clsSel = document.getElementById('gateClassSelect');
      const stuSel = document.getElementById('gateStudentSelect');
      const classID = clsSel ? clsSel.value : '';
      const studentID = stuSel ? stuSel.value : '';

      if (!window.MathCoreAuth || typeof window.MathCoreAuth.loginWithOfflinePass !== 'function') {
        if (alertEl) {
          alertEl.textContent = '系統離線驗證模組尚未就緒，請重新整理頁面。';
          alertEl.classList.remove('d-none');
        }
        return;
      }

      if (alertEl) alertEl.classList.add('d-none');
      const origText = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ 正在進行 RSA-2048 離線驗章...';
      }

      try {
        const session = await window.MathCoreAuth.loginWithOfflinePass({
          passcode: passcode,
          classID: classID,
          studentID: studentID,
          baseRosterData: window.ROSTER_DATA
        });
        closeOfflinePassModal();

        // Hand off verified offline session into AppUI.handleGateLogin -> onLoginSuccess without page reload
        _pendingOfflineSession = session;
        if (clsSel && session.classID) {
          clsSel.value = session.classID;
          clsSel.dispatchEvent(new Event('change'));
        }
        if (stuSel && session.studentID !== undefined) {
          stuSel.value = String(session.studentID);
        }
        const secretInput = document.getElementById('gateSecretInput');
        if (secretInput) secretInput.value = 'OFFLINE_MP1_VERIFIED';

        if (window.AppUI && typeof window.AppUI.handleGateLogin === 'function') {
          await window.AppUI.handleGateLogin();
        }
        if (secretInput) secretInput.value = '';
        applyOfflineSessionBadges();
        setTimeout(applyOfflineSessionBadges, 120);
      } catch (err) {
        _pendingOfflineSession = null;
        if (alertEl) {
          alertEl.textContent = '❌ ' + ((err && err.message) || '離線口令驗證失敗');
          alertEl.classList.remove('d-none');
        }
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = origText;
        }
      }
    }

    function hookAuthAndAppUI() {
      injectOfflineGateButtonAndModal();

      // Wrap MathCoreAuth.loginStudent once to support seamless offline session handoff & GAS_UNREACHABLE detection
      if (window.MathCoreAuth && typeof window.MathCoreAuth.loginStudent === 'function' && !window.MathCoreAuth.__MP_OFFLINE_WRAPPED__) {
        window.MathCoreAuth.__MP_OFFLINE_WRAPPED__ = true;
        const origLoginStudent = window.MathCoreAuth.loginStudent;
        window.MathCoreAuth.loginStudent = async function () {
          if (_pendingOfflineSession) {
            const sess = _pendingOfflineSession;
            _pendingOfflineSession = null;
            _lastLoginHitNetworkError = false;
            return sess;
          }
          _lastLoginHitNetworkError = false;
          try {
            return await origLoginStudent.apply(this, arguments);
          } catch (err) {
            if (err && (err.code === 'GAS_UNREACHABLE' || err.isNetworkError)) {
              _lastLoginHitNetworkError = true;
            }
            throw err;
          }
        };
      }

      if (window.AppUI && !window.AppUI.__MP_OFFLINE_UI_WRAPPED__) {
        window.AppUI.__MP_OFFLINE_UI_WRAPPED__ = true;
        window.AppUI.openOfflinePassModal = openOfflinePassModal;
        window.AppUI.closeOfflinePassModal = closeOfflinePassModal;
        window.AppUI.toggleOfflineQrScanner = toggleOfflineQrScanner;
        window.AppUI.stopOfflineQrScanner = stopOfflineQrScanner;
        window.AppUI.submitOfflinePassLogin = submitOfflinePassLogin;

        if (typeof window.AppUI.handleGateLogin === 'function') {
          const prevHandleGateLogin = window.AppUI.handleGateLogin;
          window.AppUI.handleGateLogin = async function () {
            _lastLoginHitNetworkError = false;
            const res = await prevHandleGateLogin.apply(this, arguments);
            if (_lastLoginHitNetworkError) {
              _lastLoginHitNetworkError = false;
              openOfflinePassModal(true);
            } else {
              applyOfflineSessionBadges();
            }
            return res;
          };
        }

        if (typeof window.AppUI.redeemMallItem === 'function') {
          const prevRedeem = window.AppUI.redeemMallItem;
          window.AppUI.redeemMallItem = function () {
            if (isOfflineSessionActive()) {
              alert('⚠️ 目前使用「離線臨時口令」登入，為防止積分重複兌換，請在恢復正常連線並改用個人密碼登入後再兌換商品。');
              return;
            }
            return prevRedeem.apply(this, arguments);
          };
        }

        if (typeof window.AppUI.submitChangeStudentPassword === 'function') {
          const prevChangePwd = window.AppUI.submitChangeStudentPassword;
          window.AppUI.submitChangeStudentPassword = function () {
            if (isOfflineSessionActive()) {
              alert('⚠️ 目前使用「離線臨時口令」登入，無法於離線模式修改個人密碼，請恢復連線後再操作。');
              return;
            }
            return prevChangePwd.apply(this, arguments);
          };
        }
      }

      applyOfflineSessionBadges();
      setTimeout(applyOfflineSessionBadges, 250);
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', hookAuthAndAppUI);
    } else {
      hookAuthAndAppUI();
    }
  }

  installOfflineTeacherPassUI();

  /**
   * Phase 2: 自動載入三層靜默設備指紋與行為遙測模組 (core/telemetry.js)
   * 免改動 app.html，載入完成後自動掛載畫面停留、切屏/分屏、剪貼簿與生物節律監測。
   */
  function installTelemetryBootstrap() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__MP_TELEMETRY_BOOTSTRAPPED__) return;
    window.__MP_TELEMETRY_BOOTSTRAPPED__ = true;

    if (window.MathCoreTelemetry && typeof window.MathCoreTelemetry.init === 'function') {
      window.MathCoreTelemetry.init();
      return;
    }
    const existing = document.querySelector('script[src*="core/telemetry.js"]');
    if (existing) return;
    const s = document.createElement('script');
    s.src = 'core/telemetry.js?v=20261216p2';
    s.async = true;
    s.onload = function () {
      if (window.MathCoreTelemetry && typeof window.MathCoreTelemetry.init === 'function') {
        window.MathCoreTelemetry.init();
      }
    };
    (document.head || document.documentElement).appendChild(s);
  }

  installTelemetryBootstrap();

  /**
   * Phase 3: 自動載入 AB 機與豆包實時答題防制模組 (core/anticheat.js)
   * 免改動 app.html，自動掛載動態防拍浮水印、防複製硬化、單題行為偵測與公平單次選項交換蜜罐。
   */
  function installAnticheatBootstrap() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__MP_ANTICHEAT_BOOTSTRAPPED__) return;
    window.__MP_ANTICHEAT_BOOTSTRAPPED__ = true;

    if (window.MathCoreAntiCheat && typeof window.MathCoreAntiCheat.init === 'function') {
      window.MathCoreAntiCheat.init();
      return;
    }
    const existing = document.querySelector('script[src*="core/anticheat.js"]');
    if (existing) return;
    const s = document.createElement('script');
    s.src = 'core/anticheat.js?v=20261216p3';
    s.async = true;
    s.onload = function () {
      if (window.MathCoreAntiCheat && typeof window.MathCoreAntiCheat.init === 'function') {
        window.MathCoreAntiCheat.init();
      }
    };
    (document.head || document.documentElement).appendChild(s);
  }

  installAnticheatBootstrap();

  /**
   * Phase 4: 學生交卷前作答與留痕確認摘要（掛載於 #modalCheckin）
   * 在學生交卷拍攝草稿紙留痕時，自動呈現作答完成度、未答題號提醒、耗時、登入模式與設備留痕狀態，
   * 並於上傳草稿完成後自動觸發一次背景事件同步。
   */
  function installPreSubmitSummaryEnhancement() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__MP_PRESUBMIT_SUMMARY_INSTALLED__) return;
    window.__MP_PRESUBMIT_SUMMARY_INSTALLED__ = true;

    function buildSummaryHtml() {
      let totalQ = 0;
      let answeredQ = 0;
      const unansweredNums = [];
      let elapsedSec = 0;
      try {
        const sess = window.MathCoreEngine && typeof window.MathCoreEngine.getActiveSession === 'function'
          ? window.MathCoreEngine.getActiveSession()
          : null;
        if (sess && sess.state) {
          const qs = Array.isArray(sess.state.questions) ? sess.state.questions : [];
          const ans = sess.state.answers || {};
          totalQ = qs.length;
          for (let i = 0; i < qs.length; i++) {
            const q = qs[i];
            const val = q && q.id !== undefined ? ans[q.id] : undefined;
            const hasVal = val !== undefined && val !== null && val !== '' && (!Array.isArray(val) || val.length > 0);
            if (hasVal) answeredQ++;
            else unansweredNums.push(i + 1);
          }
          if (sess.state.startedAt) {
            elapsedSec = Math.max(0, Math.floor((Date.now() - Number(sess.state.startedAt)) / 1000));
          }
        }
      } catch (_) {}

      let isOffline = false;
      try {
        const s = window.MathCoreAuth && typeof window.MathCoreAuth.getSession === 'function'
          ? window.MathCoreAuth.getSession()
          : null;
        isOffline = Boolean(s && (s.isOfflinePass || s.authMethod === 'offline_teacher_signed_pass'));
      } catch (_) {}

      let devTail = '';
      try {
        if (window.MathCoreTelemetry && typeof window.MathCoreTelemetry.getCompactMeta === 'function') {
          const m = window.MathCoreTelemetry.getCompactMeta();
          if (m && m.devId) devTail = String(m.devId).slice(-4).toUpperCase();
        }
      } catch (_) {}

      let focusNotice = '✅ 作答環境留痕正常（系統已記錄本次設備與作答時序）';
      try {
        const acSum = window.MathCoreAntiCheat && typeof window.MathCoreAntiCheat.getSessionSummary === 'function'
          ? window.MathCoreAntiCheat.getSessionSummary()
          : null;
        if (acSum && (acSum.copyAttemptCount > 0 || acSum.watermarkTamperCount > 0)) {
          focusNotice = '⚠️ 系統已自動記錄作答期間的環境變動留痕，將連同草稿紙一併供老師審閱';
        }
      } catch (_) {}

      const modeBadge = isOffline
        ? '<span class="badge bg-warning text-dark">🟠 離線臨時口令</span>'
        : '<span class="badge bg-success">🟢 線上密碼驗證</span>';
      const unansHtml = unansweredNums.length > 0
        ? `<div class="text-danger fw-semibold mt-1">⚠️ 尚有 ${unansweredNums.length} 題未作答（第 ${unansweredNums.slice(0, 8).join('、')}${unansweredNums.length > 8 ? '…' : ''} 題），可點「返回作答」補做。</div>`
        : (totalQ > 0 ? '<div class="text-success fw-semibold mt-1">✅ 全部題目皆已作答完成！</div>' : '');

      return (
        '<div class="fw-bold mb-1">📊 交卷前作答與留痕確認摘要</div>' +
        `<div class="d-flex flex-wrap gap-2 align-items-center mb-1">` +
        (totalQ > 0 ? `<span>作答進度：<strong>${answeredQ} / ${totalQ} 題</strong></span>` : '') +
        (elapsedSec > 0 ? `<span>耗時：<strong>${formatMMSS(elapsedSec)}</strong></span>` : '') +
        modeBadge +
        (devTail ? `<span class="text-muted">設備碼 <code>DEV-${escapeHtml(devTail)}</code></span>` : '') +
        '</div>' +
        unansHtml +
        `<div class="text-muted mt-1" style="font-size:0.78rem;">${focusNotice}</div>`
      );
    }

    function hookModalSummary() {
      if (!window.AppUI || window.AppUI.__MP_PRESUBMIT_HOOKED__) return;
      window.AppUI.__MP_PRESUBMIT_HOOKED__ = true;

      if (typeof window.AppUI.openCheckinModal === 'function') {
        const prevOpen = window.AppUI.openCheckinModal;
        window.AppUI.openCheckinModal = function (stage, allowCancel) {
          const out = prevOpen.apply(this, arguments);
          try {
            const banner = document.getElementById('checkinStudentBanner');
            if (banner && banner.parentNode) {
              let box = document.getElementById('checkinPreSubmitSummary');
              if (!box) {
                box = document.createElement('div');
                box.id = 'checkinPreSubmitSummary';
                box.className = 'alert alert-light border py-2 px-3 small mb-2';
                banner.parentNode.insertBefore(box, banner);
              }
              if ((stage || 'submit') === 'submit') {
                box.innerHTML = buildSummaryHtml();
                box.classList.remove('d-none');
              } else {
                box.classList.add('d-none');
              }
            }
          } catch (_) {}
          return out;
        };
      }

      if (typeof window.AppUI.submitCheckinModal === 'function') {
        const prevSub = window.AppUI.submitCheckinModal;
        window.AppUI.submitCheckinModal = function () {
          const out = prevSub.apply(this, arguments);
          try {
            if (window.MathCoreSync && typeof window.MathCoreSync.flushNow === 'function') {
              setTimeout(function () {
                window.MathCoreSync.flushNow().catch(function () {});
              }, 800);
            }
          } catch (_) {}
          return out;
        };
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', hookModalSummary);
    } else {
      hookModalSummary();
    }
    setTimeout(hookModalSummary, 350);
  }

  installPreSubmitSummaryEnhancement();

  return {
    isPhoneDevice: isPhoneDevice,
    showScreen: showScreen,
    getCurrentScreen: getCurrentScreen,
    showToast: showToast,
    getToastHistory: getToastHistory,
    showModal: showModal,
    closeModal: closeModal,
    getActiveModal: getActiveModal,
    formatMMSS: formatMMSS,
    renderNetworkBanner: renderNetworkBanner,
    formatLeaderboardName: formatLeaderboardName,
    buildLeaderboardEntries: buildLeaderboardEntries,
  };
});
