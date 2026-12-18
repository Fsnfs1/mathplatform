/**
 * core/auth_sheet_pwd_bridge.js
 * Bridges A6 student self-service password changes (`AppUI.submitChangeStudentPassword`)
 * and A9 teacher password resets (`TeacherApp.resetSelectedStudentPassword`) exclusively to
 * MathPlatform_Auth_V1 (`gasAuthUrl`) -> private Google Sheet `MathPlatform_Auth_Accounts` (`AUTH_ACCOUNTS`).
 * Zero legacy RAW sheet (`saveStudentPassword`) writes.
 */
(function (root) {
  'use strict';

  if (root.__MP_AUTH_SHEET_PWD_BRIDGE_LOADED__) return;
  root.__MP_AUTH_SHEET_PWD_BRIDGE_LOADED__ = true;

  const DEFAULT_GAS_AUTH_URL = 'https://script.google.com/macros/s/AKfycbwOkGToRdgWnh6Rx6-1DyHmrY_pkifdWhiOQ0bAqY19dyxzyJtEiZQf0g4T2OPVCPVF/exec';
  let bridgeLastResetCopyText = '';

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTs(ts) {
    const n = Number(ts) || Date.now();
    try {
      return new Intl.DateTimeFormat('zh-Hant', {
        timeZone: 'Asia/Macau',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: false,
      }).format(new Date(n));
    } catch (_) {
      return new Date(n).toLocaleString();
    }
  }

  function getGasAuthUrl() {
    if (root.MathCoreConfig && root.MathCoreConfig.endpoints && root.MathCoreConfig.endpoints.gasAuthUrl) {
      return String(root.MathCoreConfig.endpoints.gasAuthUrl).trim();
    }
    return DEFAULT_GAS_AUTH_URL;
  }

  async function postAuthServer(payload) {
    const auth = root.MathCoreAuth;
    if (auth && typeof auth.postAuthGas === 'function') {
      return await auth.postAuthGas(Object.assign({ _timeoutMs: 10000 }, payload || {}));
    }
    const url = getGasAuthUrl();
    const hasAbort = typeof AbortController === 'function';
    const ctrl = hasAbort ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (_) {} }, 10000) : null;
    try {
      const opts = {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload || {}),
      };
      if (ctrl) opts.signal = ctrl.signal;
      const resp = await fetch(url, opts);
      if (!resp || !resp.ok) {
        throw new Error('雲端認證伺服器回應異常 (HTTP ' + (resp ? resp.status : 0) + ')');
      }
      return JSON.parse(await resp.text());
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  async function teacherSetStudentPasswordServer(params) {
    const p = params || {};
    const auth = root.MathCoreAuth;
    const tSess = auth && typeof auth.getTeacherSession === 'function' ? auth.getTeacherSession() : null;
    const token = String(p.token || (tSess && tSess.token) || '').trim();
    const classID = String(p.classID || '').trim().toUpperCase();
    const studentID = String(p.studentID !== undefined && p.studentID !== null ? p.studentID : '').trim();
    const newPassword = String(p.newPassword || '').trim();
    if (!token) {
      return { ok: false, error: '找不到有效的教師雲端登入憑證，請重新登入教師後台' };
    }
    return await postAuthServer({
      action: 'teacher_set_student_password',
      token: token,
      classID: classID,
      studentID: studentID,
      newPassword: newPassword,
    });
  }

  function installAuthHelpers() {
    const auth = root.MathCoreAuth;
    if (!auth) return;
    if (typeof auth.teacherSetStudentPasswordServer !== 'function') {
      auth.teacherSetStudentPasswordServer = teacherSetStudentPasswordServer;
    }
  }

  function installAppA6Hook() {
    const appUI = root.AppUI;
    if (!appUI || typeof appUI.submitChangeStudentPassword !== 'function' || appUI.__mpAuthSheetPwdWrapped) {
      return;
    }
    appUI.__mpAuthSheetPwdWrapped = true;

    appUI.submitChangeStudentPassword = async function () {
      const auth = root.MathCoreAuth;
      const sess = auth && typeof auth.getSession === 'function' ? auth.getSession() : null;
      if (!sess || !sess.classID || sess.studentID === undefined || String(sess.studentID) === '98' || sess.isTeacherTest) {
        return;
      }

      const oldInp = document.getElementById('stuOldPwdInput');
      const newInp = document.getElementById('stuNewPwdInput');
      const confirmInp = document.getElementById('stuConfirmPwdInput');
      const alertBox = document.getElementById('stuChangePwdAlert');
      const btn = document.getElementById('btnSubmitChangePwd');

      function showPwdAlert(kind, msg) {
        if (!alertBox) return;
        alertBox.className = 'alert alert-' + kind + ' py-2 small mb-2';
        alertBox.textContent = msg;
        alertBox.classList.remove('d-none');
      }

      const oldPwd = oldInp ? oldInp.value.trim() : '';
      const newPwd = newInp ? newInp.value.trim() : '';
      const confirmPwd = confirmInp ? confirmInp.value.trim() : '';

      if (!oldPwd) {
        showPwdAlert('danger', '❌ 請輸入目前密碼或教師發放口令。');
        return;
      }
      if (!/^\d{4,}$/.test(newPwd)) {
        showPwdAlert('danger', '❌ 新密碼必須為至少 4 位純數字。');
        return;
      }
      if (newPwd === '1234') {
        showPwdAlert('danger', '❌ 不可將密碼設為預設 1234，請換一個 4 位以上數字密碼。');
        return;
      }
      if (newPwd === oldPwd) {
        showPwdAlert('danger', '❌ 新密碼不得與目前使用的密碼相同。');
        return;
      }
      if (newPwd !== confirmPwd) {
        showPwdAlert('danger', '❌ 兩次輸入的新密碼不一致，請重新確認。');
        return;
      }
      if (!auth || typeof auth.changeStudentPasswordServer !== 'function') {
        showPwdAlert('danger', '❌ 雲端認證模組未就緒，請重新整理頁面。');
        return;
      }

      const cid = String(sess.classID).trim().toUpperCase();
      const sid = String(sess.studentID).trim();
      const origBtnText = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ 正在寫入雲端認證表...';
      }

      try {
        let serverRes = await auth.changeStudentPasswordServer({
          oldPassword: oldPwd,
          newPassword: newPwd,
        });

        // 若本機登入憑證已過期或缺失，嘗試以舊密碼靜默重新取得伺服器 token 後重試一次
        if ((!serverRes || !serverRes.ok) && serverRes && /憑證|過期/.test(String(serverRes.error || ''))) {
          try {
            const reAuth = await auth.loginStudent({
              classID: cid,
              studentID: sid,
              secretKey: oldPwd,
            });
            const freshToken = (reAuth && reAuth.session && reAuth.session.token) || (reAuth && reAuth.token) || '';
            if (freshToken) {
              serverRes = await auth.changeStudentPasswordServer({
                token: freshToken,
                oldPassword: oldPwd,
                newPassword: newPwd,
              });
            }
          } catch (_) {}
        }

        if (!serverRes || !serverRes.ok) {
          showPwdAlert('danger', '❌ ' + ((serverRes && serverRes.error) || '原密碼不正確或雲端更新失敗，請重新確認。'));
          return;
        }

        if (oldInp) oldInp.value = '';
        if (newInp) newInp.value = '';
        if (confirmInp) confirmInp.value = '';

        showPwdAlert('success', '✅ 個人密碼已直接更新至雲端認證表（AUTH_ACCOUNTS）！下次於任何瀏覽器或設備皆可用新密碼登入。');
      } catch (err) {
        showPwdAlert('danger', '❌ ' + ((err && err.message) || '連線雲端認證伺服器失敗，請確認網路後再試。'));
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = origBtnText || '✅ 儲存並同步雲端';
        }
      }
    };
  }

  function resolveStudentName(cls, sid) {
    try {
      if (typeof root.getStudentName === 'function') {
        const n = root.getStudentName(cls, sid);
        if (n) return n;
      }
      const roster = root.STUDENT_ROSTER || root.ROSTER;
      if (roster && roster[cls]) {
        const list = roster[cls];
        if (Array.isArray(list)) {
          const hit = list.find(function (s) { return String(s && (s.id !== undefined ? s.id : s.studentID)) === String(sid); });
          if (hit && hit.name) return hit.name;
        } else if (typeof list === 'object' && list[sid]) {
          return typeof list[sid] === 'string' ? list[sid] : (list[sid].name || ('#' + sid));
        }
      }
    } catch (_) {}
    return '#' + sid;
  }

  function installTeacherPwdResetHook() {
    const TA = root.TeacherApp;
    if (!TA || typeof TA.resetSelectedStudentPassword !== 'function' || TA.__mpAuthSheetPwdResetWrapped) {
      return;
    }
    TA.__mpAuthSheetPwdResetWrapped = true;

    const origCopy = TA.copyLastResetMessage;
    TA.copyLastResetMessage = async function () {
      if (bridgeLastResetCopyText) {
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(bridgeLastResetCopyText);
            alert('✅ 已複製給學生的密碼重設通知訊息！');
            return;
          }
        } catch (_) {}
        window.prompt('請複製以下訊息發送給學生：', bridgeLastResetCopyText);
        return;
      }
      if (typeof origCopy === 'function') {
        return await origCopy.apply(this, arguments);
      }
    };

    TA.resetSelectedStudentPassword = async function () {
      const clsSel = document.getElementById('pwdResetClassSelect');
      const stuSel = document.getElementById('pwdResetStudentSelect');
      const inp = document.getElementById('pwdResetNewInput');
      const btn = document.getElementById('btnConfirmPwdReset');
      const resultBox = document.getElementById('pwdResetResultBox');

      function showErr(msg) {
        if (!resultBox) return;
        resultBox.className = 'alert alert-danger small mb-3';
        resultBox.textContent = msg;
        resultBox.classList.remove('d-none');
      }

      const cls = clsSel ? String(clsSel.value || '').trim().toUpperCase() : '';
      const sid = stuSel ? String(stuSel.value || '').trim() : '';
      const newPin = inp ? String(inp.value || '').trim() : '';

      if (!cls || !sid || sid === '98') {
        showErr('❌ 請選擇有效的班別與學生座號（不含 98 號教師測試帳號）。');
        return;
      }
      if (!/^\d{4,}$/.test(newPin)) {
        showErr('❌ 新臨時密碼必須為至少 4 位純數字（建議點擊「🎲 生成」取得 6 位數字密碼）。');
        return;
      }
      if (newPin === '1234') {
        showErr('❌ 學生端禁止以 1234 登入，請設定非 1234 的新密碼！');
        return;
      }

      const auth = root.MathCoreAuth;
      const tSess = auth && typeof auth.getTeacherSession === 'function' ? auth.getTeacherSession() : null;
      if (!tSess || tSess.role !== 'teacher' || !tSess.token) {
        showErr('❌ 找不到有效的教師雲端登入憑證，請重新登入教師後台。');
        return;
      }

      const origBtnText = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ 寫入 AUTH_ACCOUNTS 中...';
      }

      try {
        const serverRes = await teacherSetStudentPasswordServer({
          classID: cls,
          studentID: sid,
          newPassword: newPin,
        });
        if (!serverRes || !serverRes.ok) {
          showErr('❌ ' + ((serverRes && serverRes.error) || '寫入雲端認證表 (AUTH_ACCOUNTS) 失敗，請確認教師登入未過期。'));
          return;
        }

        // Non-sensitive local audit log only (never persist plaintext PIN)
        try {
          const audit = JSON.parse(localStorage.getItem('MP_V2_TEACHER_AUDIT_LOG') || '[]');
          audit.unshift({ packId: 'password_reset', sid: cls + '_' + sid, action: 'password_reset', ts: new Date().toISOString() });
          localStorage.setItem('MP_V2_TEACHER_AUDIT_LOG', JSON.stringify(audit.slice(0, 50)));
        } catch (_) {}

        if (inp) inp.value = '';
        const stuName = (serverRes && serverRes.name) || resolveStudentName(cls, sid);
        const updatedAt = (serverRes && serverRes.updatedAt) || Date.now();
        bridgeLastResetCopyText = cls + ' 班 ' + sid + ' 號 ' + stuName + ' 同學，你的數學平台 (app.html) 登入密碼已重設為：' + newPin + '，請使用新密碼登入（登入後可在「個人成績與帳戶」頁面自行更改）。';

        if (resultBox) {
          resultBox.className = 'alert alert-success small mb-3';
          resultBox.innerHTML =
            '<div class="d-flex justify-content-between align-items-start flex-wrap gap-2">' +
              '<div>' +
                '<div class="fw-bold mb-1">✅ 已重設 ' + escHtml(cls) + ' 班 ' + escHtml(sid) + ' 號 ' + escHtml(stuName) + ' 的登入密碼！</div>' +
                '<div>臨時新密碼：<code class="fs-6 bg-white px-2 py-1 rounded border">' + escHtml(newPin) + '</code> · 生效時間：<strong>' + escHtml(formatTs(updatedAt)) + '</strong></div>' +
                '<div class="mt-1">☁️ <strong>已直接寫入雲端認證表（AUTH_ACCOUNTS，加鹽 SHA-256 雜湊）</strong>，不再寫入舊 RAW 表；該生在手機或任意瀏覽器開啟 <code>app.html</code> 即可立即以新密碼登入。</div>' +
              '</div>' +
              '<div class="d-flex gap-2">' +
                '<button type="button" class="btn btn-sm btn-outline-dark fw-semibold" onclick="TeacherApp.copyLastResetMessage()">📋 複製通知訊息給學生</button>' +
              '</div>' +
            '</div>';
          resultBox.classList.remove('d-none');
        }
      } catch (err) {
        showErr('❌ ' + ((err && err.message) || '連線雲端認證伺服器失敗，請確認網路後重試。'));
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = origBtnText || '✅ 重設並同步雲端';
        }
      }
    };
  }

  function boot() {
    installAuthHelpers();
    installAppA6Hook();
    installTeacherPwdResetHook();
  }

  boot();
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    }
    setTimeout(boot, 80);
    setTimeout(boot, 400);
    setTimeout(boot, 1200);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
