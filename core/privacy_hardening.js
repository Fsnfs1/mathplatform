/**
 * core/privacy_hardening.js
 * Runtime biometric privacy & credential hardening:
 * 1. Removes legacy facial-recognition login UI (#gateFaceCard) and face-photo check-in option (#chkFace) on app.html.
 * 2. Purges any residual local/session face-trace caches (MP_V2_FACE_TRACE_*, math_face_*, faceProfile*).
 * 3. Blocks client-side face-vector sync/upload hooks (enhanceStudentVector / FACE_VEC form records).
 * 4. Clears weak pre-filled default PIN (rep2026) in teacher.html.
 * 5. Permanently disables legacy RAW-sheet password verification (`verifyStudentCustomPassword` & `pwd_reset_a15.js` login hook)
 *    so ALL student logins verify exclusively against MathPlatform_Auth_V1 (`AUTH_ACCOUNTS`).
 */
(function (root) {
  'use strict';

  function blockLegacyRawPasswordAuth() {
    try {
      const auth = root && root.MathCoreAuth;
      if (!auth) return;
      // Prevent core/pwd_reset_a15.js from intercepting loginStudent / verifyStudentRosterKey with old RAW-sheet hashes
      auth.__a15PwdHooked = true;
      // Disable legacy RAW-sheet/localStorage password verifier across the entire platform
      if (!auth.__legacyRawPwdDisabled) {
        auth.verifyStudentCustomPassword = async function () { return false; };
        auth.__legacyRawPwdDisabled = true;
      }
    } catch (e) {}
  }

  function purgeResidualFaceStorage() {
    try {
      if (typeof sessionStorage !== 'undefined') {
        const sKeys = [];
        for (let i = 0; i < sessionStorage.length; i++) {
          const k = sessionStorage.key(i);
          if (k && (/^MP_V2_FACE_TRACE_/i.test(k) || /face_?(vec|profile|descriptor)/i.test(k))) {
            sKeys.push(k);
          }
        }
        sKeys.forEach(function (k) {
          try { sessionStorage.removeItem(k); } catch (e) {}
        });
      }
    } catch (e) {}

    try {
      if (typeof localStorage !== 'undefined') {
        const lKeys = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && (/^(math_face_|MP_V2_FACE_|face_profile_)/i.test(k))) {
            lKeys.push(k);
          }
        }
        lKeys.forEach(function (k) {
          try { localStorage.removeItem(k); } catch (e) {}
        });
      }
    } catch (e) {}
  }

  function disableFaceVectorHooks() {
    try {
      root.PRELOADED_STUDENT_FACES = {};
    } catch (e) {}

    try {
      root.enhanceStudentVector = function () { return false; };
    } catch (e) {}

    try {
      if (typeof root.submitFormRecord === 'function' && !root.submitFormRecord.__faceGuardWrapped) {
        const origSubmit = root.submitFormRecord;
        const guarded = function (classID, studentID, dateID, score) {
          const did = String(dateID || '');
          const sc = String(score || '');
          if (
            /^FACE\|/i.test(did) ||
            /FACE_VEC|FACE_ENROLL|FACE_LOGIN/i.test(sc) ||
            (/^-?\d+\.\d{3,},-?\d+\.\d{3,}/.test(did) && did.indexOf('|TS:') >= 0)
          ) {
            return Promise.resolve({ ok: false, blocked: true, reason: 'BIOMETRIC_UPLOAD_DISABLED' });
          }
          return origSubmit.apply(this, arguments);
        };
        guarded.__faceGuardWrapped = true;
        root.submitFormRecord = guarded;
      }
    } catch (e) {}
  }

  function hardenDom() {
    if (typeof document === 'undefined') return;

    // 1. Remove legacy face-scan login card on app.html
    const gateFaceCard = document.getElementById('gateFaceCard');
    if (gateFaceCard) {
      try {
        const video = document.getElementById('faceFirstVideo');
        if (video && video.srcObject && typeof video.srcObject.getTracks === 'function') {
          video.srcObject.getTracks().forEach(function (t) { t.stop(); });
          video.srcObject = null;
        }
      } catch (e) {}
      gateFaceCard.remove();
    }

    // 2. Remove face-photo option in A4 exam check-in modal; default to signed+dated scratch paper
    const chkFace = document.getElementById('chkFace');
    const chkScratch = document.getElementById('chkScratch');
    if (chkFace) {
      const faceLabel = document.querySelector('label[for="chkFace"]');
      if (faceLabel) faceLabel.remove();
      chkFace.remove();
    }
    if (chkScratch) {
      chkScratch.checked = true;
      const scratchLabel = document.querySelector('label[for="chkScratch"]');
      if (scratchLabel) {
        scratchLabel.textContent = '📝 上傳帶親筆簽名及今日日期的草稿紙照片';
      }
      const modal = document.getElementById('modalCheckin');
      if (modal) {
        const title = modal.querySelector('h5');
        if (title) title.textContent = '📷 測驗草稿紙拍照存證';
        const desc = modal.querySelector('p');
        if (desc) desc.textContent = '請拍攝並上傳「帶有親筆簽名（班別、姓名）及今日日期的草稿紙照片」存檔至雲端 Drive。';
      }
      const fileInp = document.getElementById('checkinFileInput');
      if (fileInp) {
        fileInp.setAttribute('capture', 'environment');
      }
    }

    // 3. Clear weak default class-rep PIN (rep2026) on teacher.html
    const repPin = document.getElementById('repCfgPin');
    if (repPin && String(repPin.value || '').trim() === 'rep2026') {
      repPin.value = '';
      repPin.placeholder = '請設定 6 位以上自訂口令';
    }
  }

  function runAll() {
    blockLegacyRawPasswordAuth();
    purgeResidualFaceStorage();
    disableFaceVectorHooks();
    hardenDom();
  }

  runAll();
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', runAll);
    } else {
      setTimeout(runAll, 0);
    }
    setTimeout(blockLegacyRawPasswordAuth, 80);
    setTimeout(blockLegacyRawPasswordAuth, 350);
  }

  // Behavior Points & A2/A6/A13 Rules Add-on loader
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-behavior-points-addon="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const bpUrl = curSrc ? new URL('behavior_points_addon.js?v=20261217n', curSrc).href : 'core/behavior_points_addon.js?v=20261217n';
      const s = document.createElement('script');
      s.src = bpUrl;
      s.defer = true;
      s.setAttribute('data-behavior-points-addon', '1');
      document.head.appendChild(s);
    } catch (e) {}
  }

  // Class Representative (科代表) Cross-Browser Cloud Sync Add-on loader
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-class-rep-cloud-sync="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const crUrl = curSrc ? new URL('class_rep_cloud_sync.js?v=20261218c', curSrc).href : 'core/class_rep_cloud_sync.js?v=20261218c';
      const s = document.createElement('script');
      s.src = crUrl;
      s.defer = true;
      s.setAttribute('data-class-rep-cloud-sync', '1');
      document.head.appendChild(s);
    } catch (e) {}
  }

  // Auth Sheet Password Bridge (A6 & Teacher Reset -> AUTH_ACCOUNTS) loader
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-auth-sheet-pwd-bridge="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const pbUrl = curSrc ? new URL('auth_sheet_pwd_bridge.js?v=20261218b', curSrc).href : 'core/auth_sheet_pwd_bridge.js?v=20261218b';
      const s = document.createElement('script');
      s.src = pbUrl;
      s.defer = true;
      s.setAttribute('data-auth-sheet-pwd-bridge', '1');
      document.head.appendChild(s);
    } catch (e) {}
  }

  // Auth Session Guard (工序 3 & 4: disable local auth fallbacks + cloud verify_token on restore)
  if (typeof document !== 'undefined' && document.head && !document.querySelector('script[data-auth-session-guard="1"]')) {
    try {
      const curSrc = (document.currentScript && document.currentScript.src) || '';
      const sgUrl = curSrc ? new URL('auth_session_guard.js?v=20261218a', curSrc).href : 'core/auth_session_guard.js?v=20261218a';
      const s = document.createElement('script');
      s.src = sgUrl;
      s.defer = true;
      s.setAttribute('data-auth-session-guard', '1');
      document.head.appendChild(s);
    } catch (e) {}
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
