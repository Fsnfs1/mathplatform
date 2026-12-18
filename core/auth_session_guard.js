/**
 * core/auth_session_guard.js
 * 工序 3 + 工序 4:
 * 1. 移除 core/auth.js 本地免密/明文口令後備通道 (Path 0 faceVerified 本地假 token、舊版同步 loginClassRep)。
 * 2. 在線恢復 MP_V2_SESSION (app.html) 與 MP_V2_TEACHER_SESSION (teacher.html) 時自動向雲端
 *    MathPlatform_Auth_V1 (`verify_token`) 驗票；若伺服器明確判定無效或偵測到前端偽造 token，強制清退。
 * 3. 若內層相容掛鉤 (如 pwd_reset_a15.js) 回傳本地 tk_* 憑證，直接向雲端 verify_student_login 升級為正式憑證，
 *    並在登入失敗時抑制 A16 建模通知彈窗覆蓋登入頁。
 */
(function (root) {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__MP_AUTH_SESSION_GUARD_INSTALLED__) return;
  window.__MP_AUTH_SESSION_GUARD_INSTALLED__ = true;

  var SESSION_KEY = 'MP_V2_SESSION';
  var TEACHER_SESSION_KEY = 'MP_V2_TEACHER_SESSION';

  function isClientFakeToken(token) {
    var tk = String(token || '').trim();
    if (!tk) return true;
    return /^tk_/i.test(tk) || /^REP_/i.test(tk);
  }

  function isOfflinePassObj(s) {
    if (!s || typeof s !== 'object') return false;
    if (s.isOfflinePass === true) return true;
    if (s.authMethod === 'offline_teacher_signed_pass') return true;
    if (typeof s.token === 'string' && s.token.indexOf('offline_mp1_') === 0) return true;
    return false;
  }

  function readJsonStorage(store, key) {
    try {
      if (!store || typeof store.getItem !== 'function') return null;
      var raw = store.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function readStudentSession() {
    try {
      if (root.MathCoreAuth && typeof root.MathCoreAuth.getSession === 'function') {
        var s = root.MathCoreAuth.getSession();
        if (s && s.token) return s;
      }
    } catch (_) {}
    return readJsonStorage(root.localStorage, SESSION_KEY) || readJsonStorage(root.sessionStorage, SESSION_KEY);
  }

  function readTeacherSession() {
    try {
      if (root.MathCoreAuth && typeof root.MathCoreAuth.getTeacherSession === 'function') {
        var s = root.MathCoreAuth.getTeacherSession();
        if (s && s.token) return s;
      }
    } catch (_) {}
    return readJsonStorage(root.localStorage, TEACHER_SESSION_KEY);
  }

  var DEFAULT_GAS_AUTH_URL = 'https://script.google.com/macros/s/AKfycbwOkGToRdgWnh6Rx6-1DyHmrY_pkifdWhiOQ0bAqY19dyxzyJtEiZQf0g4T2OPVCPVF/exec';

  function getGasAuthUrl() {
    try {
      if (root.MathCoreConfig && root.MathCoreConfig.endpoints && root.MathCoreConfig.endpoints.gasAuthUrl) {
        return String(root.MathCoreConfig.endpoints.gasAuthUrl).trim();
      }
    } catch (_) {}
    return DEFAULT_GAS_AUTH_URL;
  }

  async function postAuthGasDirect(payload) {
    var url = getGasAuthUrl();
    if (!url || typeof fetch !== 'function') return null;
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { try { controller.abort(); } catch (_) {} }, 6500) : null;
    try {
      var opts = {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload || {})
      };
      if (controller) opts.signal = controller.signal;
      var resp = await fetch(url, opts);
      if (!resp || !resp.ok) return null;
      var text = await resp.text();
      return JSON.parse(text);
    } catch (_) {
      return null;
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  function suppressPrematureA16Notice() {
    try { if (root.sessionStorage) root.sessionStorage.setItem('MP_A16_NOTICE_DISMISSED', '1'); } catch (_) {}
    var removeNow = function () {
      try {
        var gate = document.getElementById('screen-gate');
        var stu = readStudentSession();
        var hasValid = Boolean(stu && stu.token && !isClientFakeToken(stu.token));
        if ((gate && gate.classList.contains('active')) || !hasValid) {
          var notice = document.getElementById('a16LoginNotice');
          if (notice) notice.remove();
        }
      } catch (_) {}
    };
    removeNow();
    setTimeout(removeNow, 700);
    setTimeout(removeNow, 1200);
  }

  function purgeStudentSession() {
    try { if (root.MathCoreAuth && typeof root.MathCoreAuth.logout === 'function') root.MathCoreAuth.logout(); } catch (_) {}
    try { if (root.MathCoreStorage && typeof root.MathCoreStorage.removeItem === 'function') root.MathCoreStorage.removeItem(SESSION_KEY); } catch (_) {}
    try { if (root.localStorage) root.localStorage.removeItem(SESSION_KEY); } catch (_) {}
    try { if (root.sessionStorage) root.sessionStorage.removeItem(SESSION_KEY); } catch (_) {}
    suppressPrematureA16Notice();
  }

  function purgeTeacherSession() {
    try { if (root.MathCoreAuth && typeof root.MathCoreAuth.logoutTeacher === 'function') root.MathCoreAuth.logoutTeacher(); } catch (_) {}
    try { if (root.MathCoreStorage && typeof root.MathCoreStorage.removeItem === 'function') root.MathCoreStorage.removeItem(TEACHER_SESSION_KEY); } catch (_) {}
    try { if (root.localStorage) root.localStorage.removeItem(TEACHER_SESSION_KEY); } catch (_) {}
  }

  function notifyInvalid(msg) {
    if (root.MathCoreUI && typeof root.MathCoreUI.showToast === 'function') {
      try { root.MathCoreUI.showToast(msg, 'danger'); return; } catch (_) {}
    }
    var tAlert = document.getElementById('teacherAuthAlert');
    if (tAlert) {
      tAlert.textContent = '❌ ' + msg;
      tAlert.classList.remove('d-none');
    }
  }

  // =========================================================================
  // 工序 3: 鎖閉 core/auth.js 本地後備通道
  // =========================================================================
  function hardenAuthMethods() {
    var auth = root.MathCoreAuth;
    if (!auth) return;

    // 3A. 禁止 loginStudent Path 0 (免密 faceVerified 直通) 及無雲端 token 的本地假 token
    if (typeof auth.loginStudent === 'function' && !auth.loginStudent.__mpCloudHardened) {
      var origLoginStudent = auth.loginStudent;
      var hardenedLoginStudent = async function (params) {
        var p = params || {};
        var rawKey = String(p.secretKey || p.password || '').trim();
        if (!rawKey) {
          throw new Error('已停用本地免密登入，請輸入個人密碼或老師口令進行雲端驗證');
        }
        var cleanParams = Object.assign({}, p, { faceVerified: false, faceLoginVerified: false });
        var res = await origLoginStudent.call(this, cleanParams);
        var sess = (res && res.session) || res;
        if (!sess || !sess.token || isClientFakeToken(sess.token)) {
          // If an inner hook (e.g. pwd_reset_a15.js) returned a local tk_* session without calling GAS,
          // upgrade it directly via cloud MathPlatform_Auth_V1 (verify_student_login).
          var upCls = String((sess && sess.classID) || p.classID || '').trim().toUpperCase();
          var upSid = String(parseInt((sess && sess.studentID !== undefined ? sess.studentID : p.studentID), 10) || '');
          if (upCls && upSid && rawKey) {
            var gasRes = await postAuthGasDirect({
              action: 'verify_student_login',
              classID: upCls,
              studentID: upSid,
              password: rawKey
            });
            if (gasRes && gasRes.ok && gasRes.token && !isClientFakeToken(gasRes.token)) {
              sess.token = gasRes.token;
              sess.authSource = 'gas_auth_v1';
              sess.authMethod = 'password_or_key';
              if (gasRes.name) sess.name = gasRes.name;
              if (gasRes.expiresInSec) sess.expiresInSec = gasRes.expiresInSec;
              try {
                if (root.MathCoreStorage && typeof root.MathCoreStorage.setItem === 'function') {
                  root.MathCoreStorage.setItem(SESSION_KEY, sess);
                }
              } catch (_) {}
              try { if (root.localStorage) root.localStorage.setItem(SESSION_KEY, JSON.stringify(sess)); } catch (_) {}
              try { if (root.sessionStorage) root.sessionStorage.setItem(SESSION_KEY, JSON.stringify(sess)); } catch (_) {}
              return res;
            }
            if (gasRes && gasRes.ok === false) {
              purgeStudentSession();
              throw new Error(gasRes.error || '個人密碼或老師口令不正確，請重新確認後輸入');
            }
          }
          purgeStudentSession();
          throw new Error('雲端認證未回傳有效憑證，已拒絕本地兜底登入');
        }
        return res;
      };
      hardenedLoginStudent.__mpCloudHardened = true;
      auth.loginStudent = hardenedLoginStudent;
    }

    // 3B. 若 loginClassRep 仍為舊版同步本地明文比對，強制改為雲端 fail-closed 驗證
    if (typeof auth.loginClassRep === 'function' && !auth.loginClassRep.__mpCloudHardened) {
      var origClassRep = auth.loginClassRep;
      var isAlreadyAsyncCloud = origClassRep.constructor && origClassRep.constructor.name === 'AsyncFunction';
      if (!isAlreadyAsyncCloud) {
        var cloudOnlyClassRep = async function (params) {
          var p = params || {};
          var classID = String(p.classID || '').trim().toUpperCase();
          var studentID = String(parseInt(p.studentID, 10) || p.studentID || '').trim();
          var pin = String(p.repPin || p.pin || p.password || '').trim();
          if (!classID || !studentID || !pin) {
            throw new Error('請完整填寫班級、座號與科代表口令');
          }
          if (typeof auth.postAuthGas !== 'function') {
            throw new Error('雲端認證介面尚未就緒，已拒絕本地明文驗證');
          }
          var res = await auth.postAuthGas({
            action: 'verify_class_rep_login',
            classID: classID,
            studentID: studentID,
            pin: pin
          });
          if (!res || !res.ok || !res.token || isClientFakeToken(res.token)) {
            throw new Error((res && res.error) || '科代表雲端驗證失敗');
          }
          var session = {
            ok: true,
            token: res.token,
            sid: classID + '_' + studentID,
            classID: classID,
            studentID: parseInt(studentID, 10) || studentID,
            name: res.name || (classID + ' 科代表 #' + studentID),
            role: 'class_rep',
            permissions: Array.isArray(res.permissions) ? res.permissions : [],
            authSource: 'gas_auth_v1',
            loginTs: Date.now()
          };
          try { if (root.MathCoreStorage && typeof root.MathCoreStorage.setItem === 'function') { root.MathCoreStorage.setItem(TEACHER_SESSION_KEY, session); root.MathCoreStorage.setItem(SESSION_KEY, session); } } catch (_) {}
          try { if (root.localStorage) { root.localStorage.setItem(TEACHER_SESSION_KEY, JSON.stringify(session)); root.localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } } catch (_) {}
          return session;
        };
        cloudOnlyClassRep.__mpCloudHardened = true;
        auth.loginClassRep = cloudOnlyClassRep;
      }
    }

    // 3C. hasBackendPermission 拒絕前端偽造 token (REP_ / tk_)
    if (typeof auth.hasBackendPermission === 'function' && !auth.hasBackendPermission.__mpCloudHardened) {
      var origHasPerm = auth.hasBackendPermission;
      var hardenedHasPerm = function (sessionOrPerm, maybePerm) {
        var sess = typeof sessionOrPerm === 'string'
          ? (maybePerm || readTeacherSession() || readStudentSession())
          : sessionOrPerm;
        if (!sess || !sess.token || isClientFakeToken(sess.token)) return false;
        return origHasPerm.apply(this, arguments);
      };
      hardenedHasPerm.__mpCloudHardened = true;
      auth.hasBackendPermission = hardenedHasPerm;
    }
  }

  // =========================================================================
  // 工序 4: 恢復登入態時向雲端驗票 (verify_token)
  // =========================================================================
  function forceStudentRelogin(reasonMsg) {
    purgeStudentSession();
    notifyInvalid(reasonMsg);
    try {
      if (root.AppUI && typeof root.AppUI.logout === 'function') {
        root.AppUI.logout();
        return;
      }
    } catch (_) {}
    var gate = document.getElementById('screen-gate');
    if (gate) {
      document.querySelectorAll('.app-screen').forEach(function (el) { el.classList.remove('active'); });
      gate.classList.add('active');
    }
  }

  function forceTeacherRelogin(reasonMsg) {
    var existing = readTeacherSession();
    purgeTeacherSession();
    if (existing && existing.role === 'class_rep') {
      purgeStudentSession();
    }
    var overlay = document.getElementById('teacherAuthOverlay');
    var mainEl = document.getElementById('teacherMainContainer');
    var topActions = document.getElementById('teacherTopbarActions');
    if (overlay) overlay.classList.remove('d-none');
    if (mainEl) mainEl.classList.add('d-none');
    if (topActions) topActions.classList.add('d-none');
    notifyInvalid(reasonMsg);
  }

  function isIdentityMismatch(localSess, serverRes) {
    if (!localSess || !serverRes || typeof serverRes !== 'object') return false;
    if (serverRes.role && localSess.role && String(serverRes.role).toLowerCase() !== String(localSess.role).toLowerCase()) {
      var is98 = String(localSess.studentID) === '98' && String(serverRes.studentID || '') === '98';
      if (!is98) return true;
    }
    if (serverRes.classID && localSess.classID && String(serverRes.classID).toUpperCase() !== String(localSess.classID).toUpperCase()) {
      return true;
    }
    if (serverRes.studentID !== undefined && serverRes.studentID !== null && localSess.studentID !== undefined) {
      if (String(parseInt(serverRes.studentID, 10) || serverRes.studentID) !== String(parseInt(localSess.studentID, 10) || localSess.studentID)) {
        return true;
      }
    }
    return false;
  }

  async function verifyRestoredSessions() {
    var auth = root.MathCoreAuth;
    if (!auth || typeof auth.verifyTokenServer !== 'function') return { skipped: 'no_auth' };
    var isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    var outcomes = { student: 'none', teacher: 'none' };

    // 1. Verify Student Session on app.html (skip offline pass)
    var isAppPage = Boolean(document.getElementById('screen-gate') || document.getElementById('screen-hub'));
    if (isAppPage) {
      var stu = readStudentSession();
      if (stu && stu.token && !isOfflinePassObj(stu)) {
        if (isClientFakeToken(stu.token)) {
          forceStudentRelogin('偵測到非雲端簽發的本地憑證，請重新透過雲端登入。');
          outcomes.student = 'purged_fake';
        } else if (isOnline) {
          try {
            var sRes = await auth.verifyTokenServer(stu.token);
            if (sRes && sRes.valid === false) {
              forceStudentRelogin('登入憑證已過期或無效，請重新登入。');
              outcomes.student = 'purged_invalid';
            } else if (sRes && sRes.ok === true && sRes.valid === true && isIdentityMismatch(stu, sRes)) {
              forceStudentRelogin('偵測到本機帳號資訊與雲端憑證不符，已強制登出。');
              outcomes.student = 'purged_mismatch';
            } else if (sRes && sRes.ok === true && sRes.valid === true) {
              outcomes.student = 'verified';
            }
          } catch (_) {
            // Network unreachable -> do not falsely kick out while offline/restricted
            outcomes.student = 'network_deferred';
          }
        }
      }
    }

    // 2. Verify Teacher / Class Rep Session on teacher.html
    var isTeacherPage = Boolean(document.getElementById('teacherAuthOverlay'));
    if (isTeacherPage) {
      var tch = readTeacherSession();
      if (tch && tch.token) {
        if (isClientFakeToken(tch.token)) {
          forceTeacherRelogin('偵測到無效的本地後台憑證，請重新登入。');
          outcomes.teacher = 'purged_fake';
        } else if (isOnline) {
          try {
            var tRes = await auth.verifyTokenServer(tch.token);
            var tRole = String((tRes && tRes.role) || tch.role || '').toLowerCase();
            if (tRes && tRes.valid === false) {
              forceTeacherRelogin('教師／科代表雲端憑證已失效，請重新驗證登入。');
              outcomes.teacher = 'purged_invalid';
            } else if (tRes && tRes.ok === true && tRes.valid === true && tRole !== 'teacher' && tRole !== 'class_rep') {
              forceTeacherRelogin('憑證角色權限不符，已鎖定後台。');
              outcomes.teacher = 'purged_role';
            } else if (tRes && tRes.ok === true && tRes.valid === true) {
              outcomes.teacher = 'verified';
            }
          } catch (_) {
            outcomes.teacher = 'network_deferred';
          }
        }
      }
    }

    return outcomes;
  }

  function guardA16NoticeModal() {
    try {
      var a16 = root.MathModelingA16;
      if (a16 && typeof a16.showLoginNotice === 'function' && !a16.showLoginNotice.__mpGuarded) {
        var origShow = a16.showLoginNotice;
        var guardedShow = function (sess) {
          var gate = document.getElementById('screen-gate');
          if (gate && gate.classList.contains('active')) return;
          var live = readStudentSession();
          if (!live || !live.token || isClientFakeToken(live.token)) return;
          return origShow.call(this, live);
        };
        guardedShow.__mpGuarded = true;
        a16.showLoginNotice = guardedShow;
      }
    } catch (_) {}
  }

  function boot() {
    hardenAuthMethods();
    guardA16NoticeModal();
    verifyRestoredSessions();
    setTimeout(function () { hardenAuthMethods(); guardA16NoticeModal(); }, 350);
    setTimeout(function () { hardenAuthMethods(); guardA16NoticeModal(); }, 1000);
    window.addEventListener('online', function () {
      hardenAuthMethods();
      guardA16NoticeModal();
      verifyRestoredSessions();
    });
  }

  root.MathAuthSessionGuard = {
    hardenAuthMethods: hardenAuthMethods,
    verifyRestoredSessions: verifyRestoredSessions,
    isClientFakeToken: isClientFakeToken
  };

  hardenAuthMethods();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
