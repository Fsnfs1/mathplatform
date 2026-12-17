/**
 * core/behavior_points_addon.js
 * MathPlatform 行為積分規則與模塊限制外掛：
 * 1. 修改個人登入密碼：每次成功修改消耗 100 積分（積分不足禁止修改）。
 * 2. A2 純本地離線練習：開啟／進入 A2 時關閉積分功能，全部題庫刷題均不累計積分、
 *    不計入小測自動加分，純供自主練習，並在卡片、選題頁與作答／結算介面標註說明。
 * 3. A6 測驗成績排名榜單：預設僅免費顯示第 1 名，每解鎖查看下一名消耗 30 積分。
 * 4. A13 積分流水（最近 20 筆積分兌換情況）：預設僅免費顯示前 5 筆，每解鎖查看下一筆消耗 10 積分。
 * 5. A13 積分商城關閉 1204 項目：關閉「小測 +1 分（quiz_bonus）」與「1204 刷題時長 +10 分鐘（drill_1204_time）」兌換功能。
 */
(function (root) {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (root.__MP_BEHAVIOR_POINTS_ADDON_INSTALLED__) return;
  root.__MP_BEHAVIOR_POINTS_ADDON_INSTALLED__ = true;

  var CHANGE_PWD_COST = 100;
  var A6_RANK_FREE_COUNT = 1;
  var A6_RANK_UNLOCK_COST = 30;
  var A13_LEDGER_FREE_COUNT = 5;
  var A13_LEDGER_UNLOCK_COST = 10;

  var CLOSED_MALL_ITEMS = {
    quiz_bonus: '1204 積分換「小測 +1 分」功能已關閉，暫停兌換。',
    drill_1204_time: '1204 積分換「刷題時長 +10 分鐘」功能已關閉，暫停兌換。',
  };

  var A6_UNLOCK_PREFIX = 'MP_V2_A6_RANK_UNLOCK_';
  var A13_UNLOCK_PREFIX = 'MP_V2_A13_LEDGER_UNLOCK_';

  var _inA2PracticeMode = false;
  var _a2HooksInstalled = false;
  var _pwdHooksInstalled = false;
  var _mallTitlePatched = false;
  var _closedMallHooksInstalled = false;
  var _a6Timer = null;
  var _a13Timer = null;
  var _mallTimer = null;
  var _a6Mutating = false;
  var _a13Mutating = false;
  var _mallMutating = false;
  var _a6Observer = null;
  var _a13Observer = null;
  var _mallObserver = null;

  /* =========================================================================
   * Common Helpers
   * ========================================================================= */
  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function safeJsonParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function getSession() {
    try {
      if (root.MathCoreAuth && typeof root.MathCoreAuth.getSession === 'function') {
        var s1 = root.MathCoreAuth.getSession();
        if (s1 && s1.classID && s1.studentID) return s1;
      }
    } catch (_) {}
    try {
      if (root.MathCoreStorage && typeof root.MathCoreStorage.getItem === 'function') {
        var s2 = root.MathCoreStorage.getItem('MP_V2_SESSION', null);
        if (s2 && s2.classID && s2.studentID) return s2;
      }
    } catch (_) {}
    try {
      var raw =
        (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('MP_V2_SESSION')) ||
        (typeof localStorage !== 'undefined' && localStorage.getItem('MP_V2_SESSION'));
      var s3 = safeJsonParse(raw, null);
      if (s3 && s3.classID && s3.studentID) return s3;
    } catch (_) {}
    return null;
  }

  function getActiveSid() {
    var s = getSession();
    if (!s || !s.classID || !s.studentID) return '';
    return String(s.classID).trim().toUpperCase() + '_' + parseInt(s.studentID, 10);
  }

  function isTeacherPreviewAccount() {
    var s = getSession();
    if (!s) return false;
    return s.role === 'teacher';
  }

  function getMacauDateStr(ts) {
    try {
      var b = root.MathCoreBonus;
      if (b && typeof b.getMacauDateParts === 'function') {
        return b.getMacauDateParts(ts || Date.now()).dateStr;
      }
    } catch (_) {}
    return new Date(Number(ts || Date.now()) + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function showNotice(msg, type) {
    try {
      if (root.MathCoreUI && typeof root.MathCoreUI.showToast === 'function') {
        root.MathCoreUI.showToast(msg, type || 'warning');
        return;
      }
    } catch (_) {}
    try {
      window.alert(msg);
    } catch (_) {}
  }

  function getConfirmedPoints(sid) {
    var targetSid = sid || getActiveSid();
    if (!targetSid) return 0;
    try {
      var b = root.MathCoreBonus;
      if (b && b.PointsLedger && typeof b.PointsLedger.getBalance === 'function') {
        var bal = b.PointsLedger.getBalance(targetSid);
        return Math.max(0, Number((bal && bal.confirmed) || 0));
      }
    } catch (_) {}
    return 0;
  }

  function submitCloudRow(classID, studentID, dateID, score) {
    try {
      if (typeof root.submitFormRecord === 'function') {
        return Promise.resolve(root.submitFormRecord(classID, studentID, dateID, score)).catch(function () {});
      }
      if (root.MathCoreAPI && typeof root.MathCoreAPI.submitFormRecord === 'function') {
        return Promise.resolve(root.MathCoreAPI.submitFormRecord(classID, studentID, dateID, score)).catch(function () {});
      }
    } catch (_) {}
    return Promise.resolve();
  }

  function refreshPointsUI(sid) {
    try {
      var b = root.MathCoreBonus;
      if (!b || !b.PointsLedger) return;
      var targetSid = sid || getActiveSid();
      if (!targetSid) return;
      var bal = b.PointsLedger.getBalance(targetSid);
      var cEl = document.getElementById('ptsConfirmedVal');
      var pEl = document.getElementById('ptsPendingVal');
      var hBox = document.getElementById('pointsHistoryBox');
      if (cEl) cEl.textContent = String(bal.confirmed);
      if (pEl) pEl.textContent = String(bal.pending);
      if (hBox && Array.isArray(bal.entries)) {
        hBox.innerHTML =
          bal.entries.length === 0
            ? '<div class="text-muted">尚無積分記錄，快去答題或挑戰遊戲賺取積分吧！</div>'
            : bal.entries
                .slice()
                .reverse()
                .map(function (e) {
                  var amt = Number(e.amount || 0);
                  return (
                    '<div class="d-flex justify-content-between border-bottom py-1">' +
                    '<span>' +
                    escHtml(e.dateStr) +
                    ' · ' +
                    escHtml(e.sourceType) +
                    ' (' +
                    (e.status === 'pending' ? '⏳待入帳' : '✅已入帳') +
                    ')</span>' +
                    '<strong class="' +
                    (amt >= 0 ? 'text-success' : 'text-danger') +
                    '">' +
                    (amt >= 0 ? '+' + amt : amt) +
                    '</strong>' +
                    '</div>'
                  );
                })
                .join('');
      }
      if (root.AppUI && typeof root.AppUI.refreshTopBadges === 'function') {
        root.AppUI.refreshTopBadges();
      }
    } catch (_) {}
  }

  /**
   * Deduct confirmed points from PointsLedger, sync balance to cloud, and log audit row.
   */
  function spendPoints(opts) {
    var cost = Math.max(0, Math.round(Number(opts.cost || 0)));
    var sid = opts.sid || getActiveSid();
    if (!sid) {
      return { ok: false, error: '請先登入學生帳號後再操作。' };
    }
    var b = root.MathCoreBonus;
    if (!b || !b.PointsLedger) {
      return { ok: false, error: '積分系統尚未載入完成，請稍候再試。' };
    }

    var balBefore = b.PointsLedger.getBalance(sid);
    var confirmedBefore = Math.max(0, Number((balBefore && balBefore.confirmed) || 0));
    if (confirmedBefore < cost) {
      return {
        ok: false,
        insufficient: true,
        confirmed: confirmedBefore,
        cost: cost,
        error: '積分不足！此操作需消耗 ' + cost + ' 積分（目前可用積分：' + confirmedBefore + ' 分）。',
      };
    }

    var now = Date.now();
    var dateStr = getMacauDateStr(now);
    var ledger = b.PointsLedger.getLedger(sid);
    ledger.entries = Array.isArray(ledger.entries) ? ledger.entries : [];

    var entryId =
      'BEH_' +
      String(opts.itemId || 'SPEND').toUpperCase() +
      '_' +
      now +
      '_' +
      Math.random().toString(36).slice(2, 6);

    ledger.entries.push({
      id: entryId,
      sid: sid,
      sourceType: opts.label || '積分行為消耗',
      amount: -cost,
      status: 'confirmed',
      dateStr: dateStr,
      ts: now,
      meta: {
        type: 'behavior_spend',
        itemId: opts.itemId || 'behavior_spend',
        cost: cost,
        detail: opts.detail || opts.label || '',
      },
      revoked: false,
    });

    try {
      localStorage.setItem(b.PointsLedger._key(sid), JSON.stringify(ledger));
    } catch (_) {}

    var balAfter = b.PointsLedger.getBalance(sid);
    var confirmedAfter = Math.max(0, Number((balAfter && balAfter.confirmed) || 0));
    var pendingAfter = Math.max(0, Number((balAfter && balAfter.pending) || 0));

    try {
      var gmap = safeJsonParse(localStorage.getItem('MP_V2_POINTS_GLOBAL_MAP'), {});
      gmap[sid] = { confirmed: confirmedAfter, pending: pendingAfter, ts: now };
      localStorage.setItem('MP_V2_POINTS_GLOBAL_MAP', JSON.stringify(gmap));
    } catch (_) {}

    try {
      if (typeof b.PointsLedger.pushBalance === 'function') {
        b.PointsLedger.pushBalance(sid);
      }
    } catch (_) {}

    // Submit corroborating MALL_REDEEM row so gas_router.js never discards balance drop to 0
    var sep = sid.lastIndexOf('_');
    if (sep > 0) {
      var cid = sid.slice(0, sep);
      var stu = sid.slice(sep + 1);
      var rowDid =
        'MALL_REDEEM|' +
        String(opts.itemId || 'behavior_spend') +
        '|P:' +
        cost +
        '|R:' +
        confirmedAfter +
        '|B:' +
        confirmedBefore +
        '|D:' +
        dateStr +
        '|T:' +
        now;
      submitCloudRow(cid, stu, rowDid, 'POINTS_SYNC');
    }

    refreshPointsUI(sid);
    return {
      ok: true,
      before: confirmedBefore,
      after: confirmedAfter,
      cost: cost,
      entryId: entryId,
    };
  }

  function patchMallItemTitles() {
    if (_mallTitlePatched) return;
    var b = root.MathCoreBonus;
    if (!b || !b.PointsMall || typeof b.PointsMall._getItemTitle !== 'function') return;
    _mallTitlePatched = true;
    var origTitle = b.PointsMall._getItemTitle.bind(b.PointsMall);
    b.PointsMall._getItemTitle = function (itemId) {
      if (itemId === 'change_password') return '🔐 修改個人登入密碼';
      if (itemId === 'a6_rank_view') return '🏆 A6 解鎖測驗成績榜單';
      if (itemId === 'a13_ledger_view') return '📜 A13 解鎖積分流水記錄';
      return origTitle(itemId);
    };
  }

  /* =========================================================================
   * Feature 1: 修改個人登入密碼消耗 100 積分 / 次
   * ========================================================================= */
  function decorateChangePasswordButton() {
    var btns = document.querySelectorAll('button, a');
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      var txt = String(btn.textContent || '');
      if (txt.indexOf('修改個人登入密碼') === -1) continue;
      if (btn.getAttribute('data-pwd-cost-decorated') === '1') continue;
      btn.setAttribute('data-pwd-cost-decorated', '1');
      var tag = document.createElement('span');
      tag.className = 'badge bg-warning text-dark ms-1';
      tag.style.fontSize = '11px';
      tag.textContent = '消耗 ' + CHANGE_PWD_COST + ' 積分/次';
      btn.appendChild(tag);
      btn.title = '每次修改個人登入密碼需消耗 ' + CHANGE_PWD_COST + ' 積分';
    }
  }

  function installPasswordPointsGate() {
    decorateChangePasswordButton();

    if (!document.__mpPwdClickGateInstalled) {
      document.__mpPwdClickGateInstalled = true;
      document.addEventListener(
        'click',
        function (ev) {
          var target = ev.target && ev.target.closest ? ev.target.closest('button, a') : null;
          if (!target) return;
          var txt = String(target.textContent || '');
          if (txt.indexOf('修改個人登入密碼') === -1) return;
          if (isTeacherPreviewAccount()) return;

          var sid = getActiveSid();
          if (!sid) return;
          var cur = getConfirmedPoints(sid);
          if (cur < CHANGE_PWD_COST) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            showNotice(
              '積分不足！修改個人登入密碼每次需消耗 ' +
                CHANGE_PWD_COST +
                ' 積分（目前可用積分：' +
                cur +
                ' 分）。',
              'warning'
            );
          }
        },
        true
      );
    }

    if (_pwdHooksInstalled || !root.MathCoreAuth) return;
    _pwdHooksInstalled = true;

    ['changeStudentPasswordServer', 'changeStudentPassword'].forEach(function (fnName) {
      if (typeof root.MathCoreAuth[fnName] !== 'function') return;
      if (root.MathCoreAuth[fnName].__mpPwdCostWrapped) return;
      var origFn = root.MathCoreAuth[fnName];
      var wrappedFn = async function () {
        if (isTeacherPreviewAccount()) {
          return await origFn.apply(this, arguments);
        }
        var sid = getActiveSid();
        if (sid) {
          var cur = getConfirmedPoints(sid);
          if (cur < CHANGE_PWD_COST) {
            var errMsg =
              '積分不足！修改個人登入密碼每次需消耗 ' +
              CHANGE_PWD_COST +
              ' 積分（目前可用積分：' +
              cur +
              ' 分）。';
            showNotice(errMsg, 'warning');
            return { ok: false, error: errMsg };
          }
          var confirmed = window.confirm(
            '確認修改個人登入密碼？\n\n本次修改成功後將消耗 ' +
              CHANGE_PWD_COST +
              ' 積分（目前可用積分：' +
              cur +
              ' 分）。'
          );
          if (!confirmed) {
            return { ok: false, cancelled: true, error: '已取消修改密碼。' };
          }
        }

        var res = await origFn.apply(this, arguments);
        var succeeded = res === true || (res && res.ok !== false && !res.error);
        if (succeeded && sid) {
          var spendRes = spendPoints({
            sid: sid,
            cost: CHANGE_PWD_COST,
            itemId: 'change_password',
            label: '🔐 修改個人登入密碼',
            detail: '修改個人登入密碼消耗 100 積分',
          });
          if (spendRes.ok) {
            showNotice(
              '✅ 密碼修改成功！已扣除 ' +
                CHANGE_PWD_COST +
                ' 積分（剩餘可用積分：' +
                spendRes.after +
                ' 分）。',
              'success'
            );
          }
        }
        return res;
      };
      wrappedFn.__mpPwdCostWrapped = true;
      root.MathCoreAuth[fnName] = wrappedFn;
    });
  }

  /* =========================================================================
   * Feature 2: A2 純本地離線練習開啟時關閉積分功能 & 全部題庫不加小測分
   * ========================================================================= */
  function isA2PracticeActive() {
    if (_inA2PracticeMode) return true;
    try {
      if (root.MathCoreStorage && typeof root.MathCoreStorage.loadActiveQuizState === 'function') {
        var st = root.MathCoreStorage.loadActiveQuizState();
        if (st && (st.mode === 'practice' || /^practice_/i.test(String(st.examId || '')))) {
          var quizScreen = document.getElementById('screen-quiz');
          if (quizScreen && quizScreen.classList.contains('active')) return true;
        }
      }
    } catch (_) {}
    try {
      if (root.MathCoreEngine && typeof root.MathCoreEngine.getState === 'function') {
        var es = root.MathCoreEngine.getState();
        if (es && (es.mode === 'practice' || /^practice_/i.test(String(es.examId || '')))) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function isA2UnlockedEnvironment() {
    try {
      var s = getSession();
      if (s && s.isOfflinePass) return true;
    } catch (_) {}
    try {
      if (root.MathCoreNetwatch && typeof root.MathCoreNetwatch.getState === 'function') {
        var ns = root.MathCoreNetwatch.getState();
        if (
          ns &&
          (ns.status === 'YELLOW' ||
            ns.status === 'RED' ||
            ns.region === 'restricted_mainland' ||
            ns.region === 'offline' ||
            ns.isMacau === false)
        ) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function decorateA2Notices() {
    var a2Cards = document.querySelectorAll('.hub-card[onclick*="openPracticeSelector(\'practice\')"]');
    for (var i = 0; i < a2Cards.length; i++) {
      var card = a2Cards[i];
      if (!card.querySelector('[data-a2-no-pts-note="1"]')) {
        var note = document.createElement('div');
        note.setAttribute('data-a2-no-pts-note', '1');
        note.style.cssText =
          'margin-top:8px;padding:6px 10px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;font-size:12px;font-weight:600;line-height:1.45;';
        note.textContent = 'ℹ️ 純自己練習：A2 開啟時關閉積分功能，全部題庫刷題不累計積分、不加小測分。';
        card.appendChild(note);
      }
    }

    var existingBanner = document.getElementById('mpA2PracticeRuleBanner');
    if (_inA2PracticeMode) {
      var host =
        document.querySelector('#screen-quiz.active .container, #screen-quiz.active') ||
        document.querySelector('#screen-practice.active .container, #screen-practice.active') ||
        document.querySelector('#practiceSelectorModal.show .modal-body') ||
        document.querySelector('.modal.show .modal-body');
      if (host) {
        if (!existingBanner) {
          existingBanner = document.createElement('div');
          existingBanner.id = 'mpA2PracticeRuleBanner';
          existingBanner.style.cssText =
            'margin:8px 0 12px;padding:10px 14px;border-radius:12px;background:#fffbeb;border:1px solid #fcd34d;color:#92400e;font-size:13px;font-weight:600;line-height:1.5;';
          existingBanner.innerHTML =
            '📴 <strong>A2 純本地離線練習模式說明：</strong>本模式已關閉積分功能，A2 內全部題庫刷題後<strong>不會累計積分</strong>，亦<strong>不會加小測分</strong>，僅供個人自主練習。';
        }
        if (existingBanner.parentNode !== host) {
          host.insertBefore(existingBanner, host.firstChild);
        }
      }
    } else if (existingBanner) {
      existingBanner.remove();
    }
  }

  function installA2NoPointsHooks() {
    decorateA2Notices();

    if (root.AppUI) {
      if (
        typeof root.AppUI.openPracticeSelector === 'function' &&
        !root.AppUI.openPracticeSelector.__mpA2Tracked
      ) {
        var origOpenSel = root.AppUI.openPracticeSelector;
        var wrappedOpenSel = function (mode) {
          _inA2PracticeMode = mode === 'practice';
          var res = origOpenSel.apply(this, arguments);
          setTimeout(decorateA2Notices, 60);
          return res;
        };
        wrappedOpenSel.__mpA2Tracked = true;
        root.AppUI.openPracticeSelector = wrappedOpenSel;
      }

      if (
        typeof root.AppUI.startQuizFromBtn === 'function' &&
        !root.AppUI.startQuizFromBtn.__mpA2Tracked
      ) {
        var origStart = root.AppUI.startQuizFromBtn;
        var wrappedStart = function (btn) {
          try {
            var m =
              (btn && (btn.getAttribute('data-mode') || (btn.dataset && btn.dataset.mode))) || '';
            var eid =
              (btn && (btn.getAttribute('data-exam') || btn.getAttribute('data-exam-id'))) || '';
            if (m) {
              _inA2PracticeMode = m === 'practice';
            } else if (/^practice_/i.test(eid)) {
              _inA2PracticeMode = true;
            } else if (/^(drill|exam)_/i.test(eid)) {
              _inA2PracticeMode = false;
            }
          } catch (_) {}
          var res = origStart.apply(this, arguments);
          setTimeout(decorateA2Notices, 80);
          return res;
        };
        wrappedStart.__mpA2Tracked = true;
        root.AppUI.startQuizFromBtn = wrappedStart;
      }

      if (
        typeof root.AppUI.resumeSavedQuiz === 'function' &&
        !root.AppUI.resumeSavedQuiz.__mpA2Tracked
      ) {
        var origResume = root.AppUI.resumeSavedQuiz;
        var wrappedResume = function () {
          try {
            if (root.MathCoreStorage && typeof root.MathCoreStorage.loadActiveQuizState === 'function') {
              var saved = root.MathCoreStorage.loadActiveQuizState();
              if (saved) {
                var sm =
                  saved.mode ||
                  (String(saved.examId || '').match(/^(practice|drill|exam)_/) || [])[1] ||
                  '';
                _inA2PracticeMode = sm === 'practice';
              }
            }
          } catch (_) {}
          var res = origResume.apply(this, arguments);
          setTimeout(decorateA2Notices, 80);
          return res;
        };
        wrappedResume.__mpA2Tracked = true;
        root.AppUI.resumeSavedQuiz = wrappedResume;
      }

      ['showHub', 'goHub', 'openPointsMall', 'openResultsScreen', 'openGamesApp'].forEach(function (fn) {
        if (typeof root.AppUI[fn] === 'function' && !root.AppUI[fn].__mpA2ExitTracked) {
          var origExit = root.AppUI[fn];
          var wrappedExit = function () {
            _inA2PracticeMode = false;
            var res = origExit.apply(this, arguments);
            setTimeout(decorateA2Notices, 40);
            return res;
          };
          wrappedExit.__mpA2ExitTracked = true;
          root.AppUI[fn] = wrappedExit;
        }
      });
    }

    if (!_a2HooksInstalled && root.MathCoreBonus) {
      _a2HooksInstalled = true;
      var B = root.MathCoreBonus;

      if (B.PointsLedger) {
        ['earn', 'addEntry', 'credit', 'award', 'recordDailyLogin', 'grant'].forEach(function (fnName) {
          if (typeof B.PointsLedger[fnName] !== 'function') return;
          if (B.PointsLedger[fnName].__mpA2Guarded) return;
          var orig = B.PointsLedger[fnName];
          var guarded = function () {
            var args = Array.prototype.slice.call(arguments);
            var isPracticeArg = args.some(function (a) {
              if (!a) return false;
              if (typeof a === 'string') return /^practice_/i.test(a) || a === 'practice';
              if (typeof a === 'object') {
                return (
                  a.mode === 'practice' ||
                  /^practice_/i.test(String(a.examId || a.sourceId || '')) ||
                  (a.meta && a.meta.mode === 'practice')
                );
              }
              return false;
            });
            if (isA2PracticeActive() || isPracticeArg) {
              var amt = 0;
              for (var k = 0; k < args.length; k++) {
                if (typeof args[k] === 'number') { amt = args[k]; break; }
                if (args[k] && typeof args[k] === 'object' && typeof args[k].amount === 'number') {
                  amt = args[k].amount;
                  break;
                }
              }
              if (amt >= 0) {
                return {
                  ok: false,
                  blocked: true,
                  amount: 0,
                  points: 0,
                  reason: 'A2_PRACTICE_NO_POINTS',
                  message: 'A2 純本地離線練習模式不累計積分，亦不加小測分。',
                };
              }
            }
            return orig.apply(this, arguments);
          };
          guarded.__mpA2Guarded = true;
          B.PointsLedger[fnName] = guarded;
        });
      }

      var targets = [B, B.BonusEngine, B.QuizBonus, B.AutoBonus, B.A8Bonus].filter(Boolean);
      targets.forEach(function (obj) {
        Object.keys(obj).forEach(function (k) {
          if (typeof obj[k] !== 'function') return;
          if (!/(bonus|award|earn|credit|quizscore|smalltest|practicepoints|onquiz)/i.test(k)) return;
          if (obj[k].__mpA2BonusGuarded) return;
          var origFn = obj[k];
          var wrapped = function () {
            var args = Array.prototype.slice.call(arguments);
            var argIsPractice = args.some(function (a) {
              if (!a) return false;
              if (typeof a === 'string') return /^practice_/i.test(a) || a === 'practice';
              if (typeof a === 'object') {
                return a.mode === 'practice' || /^practice_/i.test(String(a.examId || ''));
              }
              return false;
            });
            if (isA2PracticeActive() || argIsPractice) {
              return {
                ok: false,
                blocked: true,
                points: 0,
                bonus: 0,
                quizBonus: 0,
                reason: 'A2_PRACTICE_NO_BONUS',
                message: 'A2 純本地離線練習不累計積分、不加小測分。',
              };
            }
            return origFn.apply(this, arguments);
          };
          wrapped.__mpA2BonusGuarded = true;
          obj[k] = wrapped;
        });
      });

      if (typeof root.submitFormRecord === 'function' && !root.submitFormRecord.__mpA2BonusSubmitGuarded) {
        var origSub = root.submitFormRecord;
        var guardedSub = function (classID, studentID, dateID, score) {
          var did = String(dateID || '');
          var sc = String(score || '');
          if (
            isA2PracticeActive() &&
            (/^(POINTS_EARN|QUIZ_BONUS|A8_BONUS|BONUS_)/i.test(did) ||
              /QUIZ_BONUS|A8_BONUS/i.test(sc))
          ) {
            return Promise.resolve({ ok: false, blocked: true, reason: 'A2_PRACTICE_NO_BONUS' });
          }
          return origSub.apply(this, arguments);
        };
        guardedSub.__mpA2BonusSubmitGuarded = true;
        root.submitFormRecord = guardedSub;
      }
    }
  }

  /* =========================================================================
   * Feature 3: A6 測驗成績排名榜單（僅免費顯示第 1 名，每看下一名消耗 30 積分）
   * ========================================================================= */
  function findA6LeaderboardTable() {
    var tables = document.querySelectorAll('table');
    for (var i = 0; i < tables.length; i++) {
      var t = tables[i];
      if (t.closest && t.closest('#pointsMallRecentBox')) continue;
      var ths = t.querySelectorAll('thead th');
      if (ths.length < 3) continue;
      var headerText = '';
      for (var h = 0; h < ths.length; h++) headerText += ths[h].textContent + '|';
      if (headerText.indexOf('名次') !== -1 && headerText.indexOf('成績') !== -1) {
        var rows = t.querySelectorAll('tbody tr');
        if (rows.length > 0 && /#\s*1\b/.test(String(rows[0].textContent || ''))) {
          return t;
        }
      }
    }
    return null;
  }

  function getA6ExamKey(table) {
    var firstRow = table.querySelector('tbody tr');
    var firstSig = firstRow ? String(firstRow.textContent || '').replace(/\s+/g, '').slice(0, 24) : 'default';
    var sel =
      document.querySelector('#screen-results select, #resultsExamSelect, #examScoreSelect') || null;
    var selVal = sel && sel.value ? String(sel.value) : '';
    return (selVal || 'exam') + '_' + firstSig;
  }

  function getA6UnlockedCount(sid, examKey) {
    var raw = localStorage.getItem(A6_UNLOCK_PREFIX + sid + '_' + examKey);
    var n = parseInt(raw, 10);
    return isNaN(n) || n < A6_RANK_FREE_COUNT ? A6_RANK_FREE_COUNT : n;
  }

  function setA6UnlockedCount(sid, examKey, count) {
    try {
      localStorage.setItem(A6_UNLOCK_PREFIX + sid + '_' + examKey, String(count));
    } catch (_) {}
  }

  function applyA6LeaderboardGate() {
    if (_a6Mutating) return;
    var table = findA6LeaderboardTable();
    if (!table) return;
    var rows = table.querySelectorAll('tbody tr');
    if (!rows.length) return;

    var sid = getActiveSid() || 'GUEST';
    var examKey = getA6ExamKey(table);
    var unlocked = getA6UnlockedCount(sid, examKey);
    var total = rows.length;
    var visibleCount = Math.min(unlocked, total);

    _a6Mutating = true;
    try {
      for (var i = 0; i < total; i++) {
        rows[i].style.display = i < visibleCount ? '' : 'none';
      }

      var container = table.parentElement || table;
      var bar = container.querySelector('[data-a6-unlock-bar="1"]');
      if (!bar) {
        bar = document.createElement('div');
        bar.setAttribute('data-a6-unlock-bar', '1');
        bar.style.cssText =
          'margin-top:10px;padding:10px 14px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;font-size:13px;';
        if (table.nextSibling) {
          container.insertBefore(bar, table.nextSibling);
        } else {
          container.appendChild(bar);
        }
      }

      var stateSig = examKey + '|' + visibleCount + '|' + total;
      if (bar.getAttribute('data-state-sig') !== stateSig) {
        bar.setAttribute('data-state-sig', stateSig);
        if (visibleCount < total) {
          var nextRank = visibleCount + 1;
          bar.innerHTML =
            '<span style="color:#475569;">💎 榜單第 1 名免費顯示；每解鎖查看下一名消耗 <strong>' +
            A6_RANK_UNLOCK_COST +
            ' 積分</strong>（目前已顯示前 <strong>' +
            visibleCount +
            ' / ' +
            total +
            '</strong> 名）</span>' +
            '<button type="button" class="btn btn-sm btn-outline-primary fw-bold" data-a6-unlock-btn="1">🔓 消耗 ' +
            A6_RANK_UNLOCK_COST +
            ' 積分查看第 ' +
            nextRank +
            ' 名</button>';

          var btn = bar.querySelector('[data-a6-unlock-btn="1"]');
          if (btn) {
            btn.addEventListener('click', function () {
              var curSid = getActiveSid();
              if (!curSid) {
                showNotice('請先登入學生帳號後再解鎖榜單。', 'warning');
                return;
              }
              if (isTeacherPreviewAccount()) {
                setA6UnlockedCount(curSid, examKey, visibleCount + 1);
                applyA6LeaderboardGate();
                return;
              }
              var curPts = getConfirmedPoints(curSid);
              if (curPts < A6_RANK_UNLOCK_COST) {
                showNotice(
                  '積分不足！查看測驗成績榜單第 ' +
                    nextRank +
                    ' 名需消耗 ' +
                    A6_RANK_UNLOCK_COST +
                    ' 積分（目前可用積分：' +
                    curPts +
                    ' 分）。',
                  'warning'
                );
                return;
              }
              if (
                !window.confirm(
                  '確定消耗 ' +
                    A6_RANK_UNLOCK_COST +
                    ' 積分查看測驗成績榜單第 ' +
                    nextRank +
                    ' 名嗎？（目前可用積分：' +
                    curPts +
                    ' 分）'
                )
              ) {
                return;
              }
              var res = spendPoints({
                sid: curSid,
                cost: A6_RANK_UNLOCK_COST,
                itemId: 'a6_rank_view',
                label: '🏆 A6 查看測驗榜單第 ' + nextRank + ' 名',
                detail: '解鎖 A6 測驗成績排名第 ' + nextRank + ' 名',
              });
              if (!res.ok) {
                showNotice(res.error, 'warning');
                return;
              }
              setA6UnlockedCount(curSid, examKey, visibleCount + 1);
              showNotice(
                '✅ 已解鎖第 ' +
                  nextRank +
                  ' 名榜單！扣除 ' +
                  A6_RANK_UNLOCK_COST +
                  ' 積分（剩餘：' +
                  res.after +
                  ' 分）。',
                'success'
              );
              applyA6LeaderboardGate();
            });
          }
        } else {
          bar.innerHTML =
            '<span style="color:#065f46;font-weight:600;">✅ 已解鎖顯示全部 ' +
            total +
            ' 名榜單（第 1 名免費，後續每名消耗 ' +
            A6_RANK_UNLOCK_COST +
            ' 積分）。</span>';
        }
      }
    } finally {
      if (_a6Observer) {
        try {
          _a6Observer.takeRecords();
        } catch (_) {}
      }
      _a6Mutating = false;
    }
  }

  function scheduleA6Gate() {
    if (_a6Timer) return;
    _a6Timer = setTimeout(function () {
      _a6Timer = null;
      applyA6LeaderboardGate();
    }, 40);
  }

  /* =========================================================================
   * Feature 4: A13 積分流水（免費顯示前 5 筆，每看下一筆消耗 10 積分）
   * ========================================================================= */
  function getA13UnlockedCount(sid) {
    var raw = localStorage.getItem(A13_UNLOCK_PREFIX + sid);
    var n = parseInt(raw, 10);
    return isNaN(n) || n < A13_LEDGER_FREE_COUNT ? A13_LEDGER_FREE_COUNT : n;
  }

  function setA13UnlockedCount(sid, count) {
    try {
      localStorage.setItem(A13_UNLOCK_PREFIX + sid, String(count));
    } catch (_) {}
  }

  function applyA13LedgerGate() {
    if (_a13Mutating) return;
    var box = document.getElementById('pointsMallRecentBox');
    if (!box) return;
    var rows = box.querySelectorAll('tbody tr');
    if (!rows.length) return;

    var sid = getActiveSid() || 'GUEST';
    var unlocked = getA13UnlockedCount(sid);
    var total = rows.length;
    var visibleCount = Math.min(unlocked, total);

    _a13Mutating = true;
    try {
      for (var i = 0; i < total; i++) {
        var wantDisp = i < visibleCount ? '' : 'none';
        if (rows[i].style.display !== wantDisp) {
          rows[i].style.display = wantDisp;
        }
      }

      var parent = box.parentElement;
      if (!parent) return;
      var bar = parent.querySelector('[data-a13-unlock-bar="1"]');
      if (!bar) {
        bar = document.createElement('div');
        bar.setAttribute('data-a13-unlock-bar', '1');
        bar.style.cssText =
          'margin-top:10px;padding:10px 14px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;font-size:13px;';
        if (box.nextSibling) {
          parent.insertBefore(bar, box.nextSibling);
        } else {
          parent.appendChild(bar);
        }
      }

      var stateSig = sid + '|' + visibleCount + '|' + total;
      if (bar.getAttribute('data-state-sig') !== stateSig) {
        bar.setAttribute('data-state-sig', stateSig);
        if (visibleCount < total) {
          var nextIdx = visibleCount + 1;
          bar.innerHTML =
            '<span style="color:#475569;">💎 積分流水免費顯示前 ' +
            A13_LEDGER_FREE_COUNT +
            ' 筆；每解鎖查看下一筆消耗 <strong>' +
            A13_LEDGER_UNLOCK_COST +
            ' 積分</strong>（目前已顯示前 <strong>' +
            visibleCount +
            ' / ' +
            total +
            '</strong> 筆）</span>' +
            '<button type="button" class="btn btn-sm btn-outline-primary fw-bold" data-a13-unlock-btn="1">🔓 消耗 ' +
            A13_LEDGER_UNLOCK_COST +
            ' 積分查看第 ' +
            nextIdx +
            ' 筆</button>';

          var btn = bar.querySelector('[data-a13-unlock-btn="1"]');
          if (btn) {
            btn.addEventListener('click', function () {
              var curSid = getActiveSid();
              if (!curSid) {
                showNotice('請先登入學生帳號後再解鎖積分流水。', 'warning');
                return;
              }
              if (isTeacherPreviewAccount()) {
                setA13UnlockedCount(curSid, visibleCount + 1);
                applyA13LedgerGate();
                return;
              }
              var curPts = getConfirmedPoints(curSid);
              if (curPts < A13_LEDGER_UNLOCK_COST) {
                showNotice(
                  '積分不足！查看第 ' +
                    nextIdx +
                    ' 筆積分流水需消耗 ' +
                    A13_LEDGER_UNLOCK_COST +
                    ' 積分（目前可用積分：' +
                    curPts +
                    ' 分）。',
                  'warning'
                );
                return;
              }
              if (
                !window.confirm(
                  '確定消耗 ' +
                    A13_LEDGER_UNLOCK_COST +
                    ' 積分查看第 ' +
                    nextIdx +
                    ' 筆積分流水嗎？（目前可用積分：' +
                    curPts +
                    ' 分）'
                )
              ) {
                return;
              }
              var res = spendPoints({
                sid: curSid,
                cost: A13_LEDGER_UNLOCK_COST,
                itemId: 'a13_ledger_view',
                label: '📜 A13 查看積分流水第 ' + nextIdx + ' 筆',
                detail: '解鎖 A13 積分兌換流水第 ' + nextIdx + ' 筆',
              });
              if (!res.ok) {
                showNotice(res.error, 'warning');
                return;
              }
              setA13UnlockedCount(curSid, visibleCount + 1);
              showNotice(
                '✅ 已解鎖第 ' +
                  nextIdx +
                  ' 筆積分流水！扣除 ' +
                  A13_LEDGER_UNLOCK_COST +
                  ' 積分（剩餘：' +
                  res.after +
                  ' 分）。',
                'success'
              );
              applyA13LedgerGate();
            });
          }
        } else {
          bar.innerHTML =
            '<span style="color:#065f46;font-weight:600;">✅ 已解鎖顯示全部 ' +
            total +
            ' 筆積分流水（前 ' +
            A13_LEDGER_FREE_COUNT +
            ' 筆免費，後續每筆消耗 ' +
            A13_LEDGER_UNLOCK_COST +
            ' 積分）。</span>';
        }
      }
    } finally {
      if (_a13Observer) {
        try {
          _a13Observer.takeRecords();
        } catch (_) {}
      }
      _a13Mutating = false;
    }
  }

  function scheduleA13Gate() {
    if (_a13Timer) return;
    _a13Timer = setTimeout(function () {
      _a13Timer = null;
      applyA13LedgerGate();
    }, 40);
  }

  /* =========================================================================
   * Feature 5: 關閉 1204 積分換「小測 +1 分」與「1204 刷題時長 +10 分鐘」
   * ========================================================================= */
  function isClosedMallItem(itemId) {
    return Boolean(itemId && Object.prototype.hasOwnProperty.call(CLOSED_MALL_ITEMS, itemId));
  }

  function detectClosedItemFromButton(btn) {
    if (!btn) return '';
    if (btn.closest && (btn.closest('#pointsVouchersBox') || btn.closest('#pointsVouchersSection') || btn.closest('#pointsMallRecentBox') || btn.closest('#pointsHistoryBox'))) {
      return '';
    }
    var onclick = String(btn.getAttribute('onclick') || '');
    var dataId = String(btn.getAttribute('data-item-id') || btn.getAttribute('data-item') || '');
    if (onclick.indexOf('quiz_bonus') !== -1 || dataId === 'quiz_bonus') return 'quiz_bonus';
    if (onclick.indexOf('drill_1204_time') !== -1 || dataId === 'drill_1204_time') return 'drill_1204_time';

    var btnText = String(btn.textContent || '');
    if (btnText.indexOf('兌換') === -1 && btnText.indexOf('已關閉') === -1) return '';

    var card = btn.closest ? btn.closest('.card, .border, .mall-card, [class*="rounded"]') : btn.parentElement;
    if (!card) return '';
    var cardText = String(card.textContent || '');
    if (cardText.indexOf('小測 +1 分') !== -1 || cardText.indexOf('1204 / 隨堂小測') !== -1) {
      return 'quiz_bonus';
    }
    if (cardText.indexOf('1204 刷題時長') !== -1 || cardText.indexOf('1204 大測三強化題庫刷題時長') !== -1) {
      return 'drill_1204_time';
    }
    return '';
  }

  function applyClosedMallItemsUI() {
    if (_mallMutating) return;
    var screenPts = document.getElementById('screen-points');
    if (!screenPts) return;

    _mallMutating = true;
    try {
      var btns = screenPts.querySelectorAll('button');
      for (var i = 0; i < btns.length; i++) {
        var btn = btns[i];
        var itemId = detectClosedItemFromButton(btn);
        if (!itemId) continue;

        var reason = CLOSED_MALL_ITEMS[itemId];
        if (!btn.disabled) btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        btn.title = reason;
        if (btn.getAttribute('data-closed-mall-btn') !== itemId) {
          btn.setAttribute('data-closed-mall-btn', itemId);
          btn.textContent = '🔒 功能已關閉（暫停兌換）';
          btn.className = 'btn btn-outline-secondary w-100 fw-bold';
          btn.style.cursor = 'not-allowed';
        }

        var card = btn.closest ? btn.closest('.card, .border, .mall-card, [class*="rounded"]') : btn.parentElement;
        if (card) {
          card.style.opacity = '0.68';
          card.style.background = '#f8fafc';
          card.style.borderColor = '#cbd5e1';
          if (!card.querySelector('[data-closed-mall-badge="' + itemId + '"]')) {
            var badge = document.createElement('div');
            badge.setAttribute('data-closed-mall-badge', itemId);
            badge.style.cssText =
              'display:inline-block;margin-bottom:8px;padding:3px 10px;border-radius:999px;background:#fee2e2;color:#b91c1c;font-size:12px;font-weight:700;';
            badge.textContent = '🔒 已關閉（暫停兌換）';
            card.insertBefore(badge, card.firstChild);
          }
        }
      }
    } finally {
      if (_mallObserver) {
        try {
          _mallObserver.takeRecords();
        } catch (_) {}
      }
      _mallMutating = false;
    }
  }

  function scheduleMallGate() {
    if (_mallTimer) return;
    _mallTimer = setTimeout(function () {
      _mallTimer = null;
      applyClosedMallItemsUI();
    }, 40);
  }

  function installClosedMallItemHooks() {
    applyClosedMallItemsUI();

    // Capture-phase click guard for closed 1204 mall buttons
    if (!document.__mpClosedMallClickGuardInstalled) {
      document.__mpClosedMallClickGuardInstalled = true;
      document.addEventListener(
        'click',
        function (ev) {
          var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
          if (!btn) return;
          var itemId = detectClosedItemFromButton(btn);
          if (!itemId) return;
          ev.preventDefault();
          ev.stopImmediatePropagation();
          showNotice(CLOSED_MALL_ITEMS[itemId], 'warning');
        },
        true
      );
    }

    var b = root.MathCoreBonus;
    if (!b || _closedMallHooksInstalled) return;

    if (b.PointsMall && typeof b.PointsMall.redeemItem === 'function' && !b.PointsMall.redeemItem.__mpClosed1204Guarded) {
      var origRedeemItem = b.PointsMall.redeemItem;
      var guardedRedeemItem = function (sid, itemId, nowTs) {
        if (isClosedMallItem(itemId)) {
          showNotice(CLOSED_MALL_ITEMS[itemId], 'warning');
          return { ok: false, closed: true, error: CLOSED_MALL_ITEMS[itemId] };
        }
        return origRedeemItem.apply(this, arguments);
      };
      guardedRedeemItem.__mpClosed1204Guarded = true;
      b.PointsMall.redeemItem = guardedRedeemItem;
    }

    if (b.PointsLedger && typeof b.PointsLedger.redeemPoints === 'function' && !b.PointsLedger.redeemPoints.__mpClosed1204Guarded) {
      var origRedeemPts = b.PointsLedger.redeemPoints;
      var guardedRedeemPts = function (sid, targetType, cost, meta) {
        if (isClosedMallItem(targetType)) {
          showNotice(CLOSED_MALL_ITEMS[targetType], 'warning');
          return { ok: false, closed: true, error: CLOSED_MALL_ITEMS[targetType] };
        }
        return origRedeemPts.apply(this, arguments);
      };
      guardedRedeemPts.__mpClosed1204Guarded = true;
      b.PointsLedger.redeemPoints = guardedRedeemPts;
    }

    if (b.PointsMall && b.PointsMall.redeemItem && b.PointsMall.redeemItem.__mpClosed1204Guarded) {
      _closedMallHooksInstalled = true;
    }
  }

  /* =========================================================================
   * Bootstrap & Observers
   * ========================================================================= */
  function runAllHooks() {
    patchMallItemTitles();
    installPasswordPointsGate();
    installA2NoPointsHooks();
    installClosedMallItemHooks();
    applyA6LeaderboardGate();
    applyA13LedgerGate();
  }

  function setupObservers() {
    if (typeof MutationObserver !== 'function') return;

    var a13Box = document.getElementById('pointsMallRecentBox');
    if (a13Box && !_a13Observer) {
      _a13Observer = new MutationObserver(function () {
        if (!_a13Mutating) scheduleA13Gate();
      });
      _a13Observer.observe(a13Box, { childList: true, subtree: true });
    }

    var screenPts = document.getElementById('screen-points');
    if (screenPts && !_mallObserver) {
      _mallObserver = new MutationObserver(function () {
        if (!_mallMutating) scheduleMallGate();
      });
      _mallObserver.observe(screenPts, { childList: true, subtree: true });
    }

    var resultsScreen =
      document.getElementById('screen-results') ||
      document.getElementById('screen-a6') ||
      document.body;
    if (resultsScreen && !_a6Observer) {
      _a6Observer = new MutationObserver(function () {
        if (!_a6Mutating) scheduleA6Gate();
      });
      _a6Observer.observe(resultsScreen, { childList: true, subtree: true });
    }
  }

  function boot() {
    runAllHooks();
    setupObservers();
    setTimeout(runAllHooks, 500);
    setTimeout(runAllHooks, 1500);
    setInterval(function () {
      patchMallItemTitles();
      installPasswordPointsGate();
      installA2NoPointsHooks();
      installClosedMallItemHooks();
      applyA6LeaderboardGate();
      applyA13LedgerGate();
    }, 2000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    setTimeout(boot, 0);
  }

  root.MathBehaviorPointsAddon = {
    CHANGE_PWD_COST: CHANGE_PWD_COST,
    A6_RANK_FREE_COUNT: A6_RANK_FREE_COUNT,
    A6_RANK_UNLOCK_COST: A6_RANK_UNLOCK_COST,
    A13_LEDGER_FREE_COUNT: A13_LEDGER_FREE_COUNT,
    A13_LEDGER_UNLOCK_COST: A13_LEDGER_UNLOCK_COST,
    CLOSED_MALL_ITEMS: CLOSED_MALL_ITEMS,
    isA2PracticeActive: isA2PracticeActive,
    isA2UnlockedEnvironment: isA2UnlockedEnvironment,
    isClosedMallItem: isClosedMallItem,
    applyA6LeaderboardGate: applyA6LeaderboardGate,
    applyA13LedgerGate: applyA13LedgerGate,
    applyClosedMallItemsUI: applyClosedMallItemsUI,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
