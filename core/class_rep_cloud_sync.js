/**
 * core/class_rep_cloud_sync.js (v2.0 - Server-side Auth Sheet CLASS_REPS)
 * Cross-browser & cross-device cloud sync and server-side verification for Class Representatives (科代表).
 * - Writes/reads class rep grants & removals directly via MathPlatform_Auth_V1 (`gasAuthUrl`)
 *   into private Google Sheet `MathPlatform_Auth_Accounts` (`CLASS_REPS` tab), guarded by teacher token.
 * - Verifies class rep login strictly on the server (`action=verify_class_rep_login`) — zero hashes
 *   or plaintext PINs ever leave the server or persist in browser localStorage.
 */
(function (root) {
  'use strict';

  if (root.__MP_CLASS_REP_CLOUD_SYNC_LOADED__) return;
  root.__MP_CLASS_REP_CLOUD_SYNC_LOADED__ = true;

  const CLASS_REPS_KEY = 'MP_V2_CLASS_REPS';
  const SESSION_KEY = 'MP_V2_SESSION';
  const TEACHER_SESSION_KEY = 'MP_V2_TEACHER_SESSION';
  const SYNC_TTL_MS = 4000;
  const DEFAULT_GAS_AUTH_URL = 'https://script.google.com/macros/s/AKfycbwOkGToRdgWnh6Rx6-1DyHmrY_pkifdWhiOQ0bAqY19dyxzyJtEiZQf0g4T2OPVCPVF/exec';

  let _syncCache = { ts: 0, promise: null };
  let _teacherAutoSynced = false;

  const PERM_LABELS = {
    reply_qa: '回覆提問',
    approve_mall: '商城審核',
    tune_score: '成績微調',
    set_rules: '全局規則',
  };

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeStudentId(val) {
    const s = String(val === undefined || val === null ? '' : val).trim();
    if (/^\d+$/.test(s)) return String(parseInt(s, 10));
    return s;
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
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload || {}),
    });
    if (!resp || !resp.ok) {
      throw new Error('雲端認證伺服器回應異常 (HTTP ' + (resp ? resp.status : 0) + ')');
    }
    return JSON.parse(await resp.text());
  }

  function getTeacherToken() {
    const auth = root.MathCoreAuth;
    const sess = auth && typeof auth.getTeacherSession === 'function'
      ? auth.getTeacherSession()
      : (auth && typeof auth.getBackendSession === 'function' ? auth.getBackendSession() : null);
    if (sess && sess.role === 'teacher' && sess.token) {
      return String(sess.token).trim();
    }
    return '';
  }

  function getRawStoredClassReps() {
    try {
      if (root.MathCoreStorage && typeof root.MathCoreStorage.getItem === 'function') {
        const m = root.MathCoreStorage.getItem(CLASS_REPS_KEY, {});
        return m && typeof m === 'object' ? m : {};
      }
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(CLASS_REPS_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
      }
    } catch (_) {}
    return {};
  }

  function saveRawStoredClassReps(map) {
    const safe = map && typeof map === 'object' ? map : {};
    const sanitized = {};
    Object.keys(safe).forEach(function (k) {
      const item = safe[k];
      if (!item || typeof item !== 'object' || item._removed) return;
      sanitized[k] = {
        sid: item.sid || k,
        classID: item.classID || '',
        studentID: item.studentID || '',
        name: item.name || '',
        permissions: Array.isArray(item.permissions) ? item.permissions : [],
        updatedAt: Number(item.updatedAt || 0),
        cloudSyncedAt: Number(item.cloudSyncedAt || item.updatedAt || 0),
      };
    });
    try {
      if (root.MathCoreStorage && typeof root.MathCoreStorage.setItem === 'function') {
        root.MathCoreStorage.setItem(CLASS_REPS_KEY, sanitized);
        return;
      }
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(CLASS_REPS_KEY, JSON.stringify(sanitized));
      }
    } catch (_) {}
  }

  function saveSession(session) {
    try {
      if (root.MathCoreStorage && typeof root.MathCoreStorage.setItem === 'function') {
        root.MathCoreStorage.setItem(TEACHER_SESSION_KEY, session);
        root.MathCoreStorage.setItem(SESSION_KEY, session);
        return;
      }
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(TEACHER_SESSION_KEY, JSON.stringify(session));
        localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      }
    } catch (_) {}
  }

  function getActiveClassReps() {
    const stored = getRawStoredClassReps();
    const out = {};
    Object.keys(stored).forEach(function (k) {
      const item = stored[k];
      if (!item || typeof item !== 'object' || item._removed) return;
      out[k] = Object.assign({}, item);
    });
    return out;
  }

  async function syncClassRepsFromCloud(options) {
    const opts = options || {};
    const now = Date.now();
    if (!opts.force && _syncCache.promise && now - _syncCache.ts < SYNC_TTL_MS) {
      return _syncCache.promise;
    }

    const token = getTeacherToken();
    if (!token) {
      return { ok: false, error: '請先登入教師帳號以同步雲端課代表名單', reps: getActiveClassReps() };
    }

    const run = (async function () {
      try {
        const res = await postAuthServer({
          action: 'list_class_reps',
          token: token,
        });
        if (!res || !res.ok) {
          return {
            ok: false,
            error: (res && res.error) || '讀取雲端課代表名單失敗',
            reps: getActiveClassReps(),
          };
        }
        const list = Array.isArray(res.reps) ? res.reps : [];
        const nextMap = {};
        for (let i = 0; i < list.length; i++) {
          const r = list[i];
          if (!r || !r.sid) continue;
          const sid = String(r.sid).trim().toUpperCase();
          nextMap[sid] = {
            sid: sid,
            classID: String(r.classID || '').trim().toUpperCase(),
            studentID: normalizeStudentId(r.studentID),
            name: String(r.name || '').trim(),
            permissions: Array.isArray(r.permissions) ? r.permissions : [],
            updatedAt: Number(r.updatedAt || Date.now()),
            cloudSyncedAt: Number(r.updatedAt || Date.now()),
          };
        }
        saveRawStoredClassReps(nextMap);
        return { ok: true, reps: getActiveClassReps(), cloudCount: list.length };
      } catch (err) {
        return {
          ok: false,
          error: (err && err.message) || '連線雲端認證表失敗',
          reps: getActiveClassReps(),
        };
      }
    })();

    _syncCache = { ts: now, promise: run };
    return run;
  }

  function setClassRepWithSync(params) {
    const p = params || {};
    const classID = String(p.classID || '').trim().toUpperCase();
    const studentID = normalizeStudentId(p.studentID);
    const pin = String(p.repPin || p.pin || p.password || '').trim();
    const name = String(p.name || '').trim();
    const permissions = Array.isArray(p.permissions) ? p.permissions.slice() : [];

    if (!classID || !studentID) {
      throw new Error('請選擇課代表的班級與學號');
    }
    if (!pin || pin.length < 4 || pin === '1234' || pin.toLowerCase() === 'rep2026') {
      throw new Error('課代表專屬口令須至少 4 碼，且不可使用 1234 或 rep2026');
    }

    const sid = classID + '_' + studentID;
    const token = getTeacherToken();
    const syncPromise = (async function () {
      if (!token) {
        return { ok: false, error: '找不到教師雲端登入憑證，請重新登入教師後台' };
      }
      try {
        const res = await postAuthServer({
          action: 'set_class_rep',
          token: token,
          classID: classID,
          studentID: studentID,
          name: name,
          pin: pin,
          permissions: permissions,
        });
        if (!res || !res.ok) {
          return { ok: false, error: (res && res.error) || '寫入雲端認證表失敗' };
        }
        const rep = res.rep || {
          sid: sid,
          classID: classID,
          studentID: studentID,
          name: name,
          permissions: permissions,
          updatedAt: Date.now(),
        };
        const stored = getRawStoredClassReps();
        stored[sid] = Object.assign({}, rep, { cloudSyncedAt: rep.updatedAt || Date.now() });
        saveRawStoredClassReps(stored);
        _syncCache.ts = 0;
        _syncCache.promise = null;
        return { ok: true, rep: stored[sid] };
      } catch (err) {
        return { ok: false, error: (err && err.message) || '連線雲端認證表失敗' };
      }
    })();

    return {
      sid: sid,
      classID: classID,
      studentID: studentID,
      name: name,
      permissions: permissions,
      syncPromise: syncPromise,
    };
  }

  async function removeClassRepAsync(sidOrClass, optionalStudentID) {
    let sid = String(sidOrClass || '').trim().toUpperCase();
    if (optionalStudentID !== undefined && optionalStudentID !== null) {
      sid = sid + '_' + normalizeStudentId(optionalStudentID);
    }
    if (!sid) return { ok: false, cloudSynced: false, error: '缺少課代表編號' };

    const token = getTeacherToken();
    if (!token) {
      return { ok: false, cloudSynced: false, error: '找不到教師雲端登入憑證，請重新登入教師後台' };
    }
    try {
      const res = await postAuthServer({
        action: 'remove_class_rep',
        token: token,
        sid: sid,
      });
      if (!res || !res.ok) {
        return { ok: false, cloudSynced: false, error: (res && res.error) || '移除雲端課代表失敗' };
      }
      const stored = getRawStoredClassReps();
      delete stored[sid];
      saveRawStoredClassReps(stored);
      _syncCache.ts = 0;
      _syncCache.promise = null;
      return { ok: true, cloudSynced: true, sid: sid };
    } catch (err) {
      return { ok: false, cloudSynced: false, error: (err && err.message) || '連線雲端認證表失敗' };
    }
  }

  function removeClassRepWithSync(sidOrClass, optionalStudentID) {
    removeClassRepAsync(sidOrClass, optionalStudentID).catch(function () {});
    return true;
  }

  async function loginClassRepWithCloud(params) {
    const p = params || {};
    const classID = String(p.classID || '').trim().toUpperCase();
    const studentID = normalizeStudentId(p.studentID);
    const pin = String(p.repPin || p.pin || p.password || '').trim();
    if (!classID || !studentID || !pin) {
      throw new Error('請選擇班級、學號並輸入課代表專屬口令');
    }

    const res = await postAuthServer({
      action: 'verify_class_rep_login',
      classID: classID,
      studentID: studentID,
      pin: pin,
    });
    if (!res || !res.ok || !res.token) {
      throw new Error((res && res.error) || '課代表身分或口令驗證失敗');
    }

    const now = Date.now();
    const ttlMs = (Number(res.expiresInSec) || 14400) * 1000;
    const session = {
      ok: true,
      role: 'class_rep',
      sid: res.sid || (classID + '_' + studentID),
      classID: res.classID || classID,
      studentID: res.studentID || studentID,
      name: res.name || ('課代表 #' + studentID),
      permissions: Array.isArray(res.permissions) ? res.permissions : [],
      token: res.token,
      loginAt: now,
      expiresAt: now + ttlMs,
    };
    saveSession(session);
    return { ok: true, session: session };
  }

  function renderEnhancedRepList() {
    if (typeof document === 'undefined') return;
    const box = document.getElementById('repListContainer');
    if (!box) return;
    const reps = getActiveClassReps();
    const keys = Object.keys(reps).sort();
    if (!keys.length) {
      box.innerHTML = '<div class="text-muted small">目前雲端認證表（CLASS_REPS）尚未授權任何課代表。</div>';
      return;
    }
    box.innerHTML = keys
      .map(function (k) {
        const r = reps[k];
        const permBadges = (r.permissions || [])
          .map(function (p) {
            return '<span class="badge bg-info text-dark me-1">' + escHtml(PERM_LABELS[p] || p) + '</span>';
          })
          .join('');
        return (
          '<div class="d-flex justify-content-between align-items-center border rounded p-2 mb-2 bg-light flex-wrap gap-2">' +
          '<div>' +
          '<strong>' + escHtml(r.classID) + ' 班 #' + escHtml(r.studentID) + ' ' + escHtml(r.name || '') + '</strong> ' +
          '<span class="badge bg-success ms-1">☁️ AUTH 雲端</span>' +
          '<div class="mt-1">' + (permBadges || '<span class="text-muted small">無勾選權限</span>') + '</div>' +
          '</div>' +
          '<button class="btn btn-sm btn-outline-danger py-0" onclick="TeacherApp.removeClassRepItem(\'' + escHtml(r.sid) + '\')">移除科代表</button>' +
          '</div>'
        );
      })
      .join('');
  }

  function setRepSyncUi(badgeClass, badgeText, alertClass, alertText) {
    if (typeof document === 'undefined') return;
    const badge = document.getElementById('repCloudSyncStatus');
    if (badge && badgeText) {
      badge.className = 'badge ' + (badgeClass || 'bg-secondary');
      badge.textContent = badgeText;
    }
    const alertBox = document.getElementById('repSyncAlert');
    if (alertBox) {
      if (alertText) {
        alertBox.className = 'alert ' + (alertClass || 'alert-info') + ' py-2 small mb-2';
        alertBox.textContent = alertText;
        alertBox.classList.remove('d-none');
      } else {
        alertBox.classList.add('d-none');
      }
    }
  }

  async function runTeacherCloudSync(showFeedback) {
    setRepSyncUi('bg-info text-dark', '⏳ 讀取 AUTH 雲端課代表中...', null, null);
    const btn = typeof document !== 'undefined' ? document.getElementById('btnSyncClassReps') : null;
    if (btn) btn.disabled = true;
    try {
      const pullRes = await syncClassRepsFromCloud({ force: true });
      renderEnhancedRepList();
      const total = Object.keys(getActiveClassReps()).length;
      if (pullRes && pullRes.ok) {
        setRepSyncUi(
          'bg-success',
          '🟢 AUTH 雲端已同步 (' + total + ' 位課代表)',
          showFeedback ? 'alert-success' : null,
          showFeedback
            ? '☁️ 已從 MathPlatform_Auth_Accounts (CLASS_REPS) 同步最新課代表名單（目前共 ' + total + ' 位），可於任意瀏覽器或設備直接驗證登入。'
            : null
        );
      } else {
        setRepSyncUi(
          'bg-warning text-dark',
          '⚠️ 雲端同步未完成',
          showFeedback ? 'alert-warning' : null,
          showFeedback ? ('⚠️ ' + ((pullRes && pullRes.error) || '暫時無法連線至雲端認證表。')) : null
        );
      }
      return pullRes;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function installTeacherUiHooks() {
    if (typeof document === 'undefined') return;

    const sec = document.getElementById('secRepManager');
    if (sec && !sec.dataset.cloudSyncUiInstalled) {
      sec.dataset.cloudSyncUiInstalled = '1';
      const header = sec.querySelector('.d-flex.justify-content-between');
      if (header && !document.getElementById('repCloudSyncStatus')) {
        const rightWrap = document.createElement('div');
        rightWrap.className = 'd-flex align-items-center gap-2 flex-wrap';
        const existingBadge = header.querySelector('.badge');
        const statusBadge = document.createElement('span');
        statusBadge.id = 'repCloudSyncStatus';
        statusBadge.className = 'badge bg-secondary';
        statusBadge.textContent = '尚未同步雲端';
        const syncBtn = document.createElement('button');
        syncBtn.id = 'btnSyncClassReps';
        syncBtn.type = 'button';
        syncBtn.className = 'btn btn-sm btn-outline-primary py-0';
        syncBtn.textContent = '☁️ 同步雲端課代表';
        syncBtn.addEventListener('click', function () {
          runTeacherCloudSync(true);
        });
        rightWrap.appendChild(statusBadge);
        rightWrap.appendChild(syncBtn);
        if (existingBadge) rightWrap.appendChild(existingBadge);
        header.appendChild(rightWrap);
      }
      const listBox = document.getElementById('repListContainer');
      if (listBox && listBox.parentNode && !document.getElementById('repSyncAlert')) {
        const alertBox = document.createElement('div');
        alertBox.id = 'repSyncAlert';
        alertBox.className = 'alert alert-info py-2 small d-none mb-2';
        listBox.parentNode.insertBefore(alertBox, listBox);
      }
    }

    const TA = root.TeacherApp;
    if (TA && !TA.__mpClassRepCloudWrapped) {
      TA.__mpClassRepCloudWrapped = true;

      if (typeof TA.handleRepLogin === 'function') {
        const origLogin = TA.handleRepLogin;
        TA.handleRepLogin = async function () {
          const btn = document.querySelector('button[onclick*="handleRepLogin"]');
          const origText = btn ? btn.textContent : '';
          if (btn) {
            btn.disabled = true;
            btn.textContent = '⏳ 正在核對雲端認證金鑰...';
          }
          try {
            return await origLogin.apply(this, arguments);
          } finally {
            if (btn) {
              btn.disabled = false;
              btn.textContent = origText || '🎓 以科代表身分登入後台';
            }
          }
        };
      }

      if (typeof TA.assignClassRep === 'function') {
        const origAssign = TA.assignClassRep;
        TA.assignClassRep = async function () {
          const btn = document.querySelector('button[onclick*="assignClassRep"]');
          const origText = btn ? btn.textContent : '';
          if (btn) {
            btn.disabled = true;
            btn.textContent = '⏳ 寫入雲端認證表中...';
          }
          try {
            const cls = document.getElementById('repCfgClass') && document.getElementById('repCfgClass').value;
            const sel = document.getElementById('repCfgStudent');
            const studentID = sel && sel.value;
            const name = (sel && sel.options[sel.selectedIndex] && sel.options[sel.selectedIndex].getAttribute('data-name')) || ('#' + studentID);
            const pinEl = document.getElementById('repCfgPin');
            const pin = (pinEl && pinEl.value.trim()) || '';
            if (!pin || pin.length < 4 || pin === '1234' || pin.toLowerCase() === 'rep2026') {
              alert('請設定至少 4 碼課代表專屬口令（不可使用 1234 或 rep2026）！');
              return;
            }
            origAssign.apply(this, arguments);
            const sid = String(cls || '').trim().toUpperCase() + '_' + normalizeStudentId(studentID);
            const lastPromise = root.__MP_LAST_SET_REP_SYNC_PROMISE__;
            const syncRes = lastPromise && typeof lastPromise.then === 'function' ? await lastPromise : { ok: false, error: '未觸發雲端寫入' };
            renderEnhancedRepList();
            if (syncRes && syncRes.ok) {
              if (pinEl) pinEl.value = '';
              setRepSyncUi(
                'bg-success',
                '🟢 已寫入 AUTH 雲端',
                'alert-success',
                '✅ 已將 ' + cls + ' 班 #' + studentID + ' ' + name + ' (' + sid + ') 的課代表金鑰寫入 MathPlatform_Auth_Accounts (CLASS_REPS)，現可在任意瀏覽器或設備憑此口令登入！'
              );
            } else {
              setRepSyncUi(
                'bg-danger',
                '❌ 雲端寫入失敗',
                'alert-danger',
                '❌ 授權寫入雲端認證表失敗：' + ((syncRes && syncRes.error) || '請確認教師登入未過期並重試。')
              );
            }
          } finally {
            if (btn) {
              btn.disabled = false;
              btn.textContent = origText || '➕ 授權為科代表';
            }
          }
        };
      }

      if (typeof TA.removeClassRepItem === 'function') {
        TA.removeClassRepItem = async function (sid) {
          const auth = root.MathCoreAuth;
          const sess = auth && typeof auth.getBackendSession === 'function' ? auth.getBackendSession() : null;
          if (!sess || sess.role !== 'teacher') return;
          const res = await removeClassRepAsync(sid);
          renderEnhancedRepList();
          setRepSyncUi(
            res.cloudSynced ? 'bg-success' : 'bg-danger',
            res.cloudSynced ? '🟢 AUTH 雲端已同步' : '❌ 雲端移除失敗',
            res.cloudSynced ? 'alert-info' : 'alert-danger',
            res.cloudSynced
              ? '🗑️ 已從 MathPlatform_Auth_Accounts (CLASS_REPS) 移除課代表 (' + sid + ')。'
              : ('❌ 雲端移除課代表失敗：' + (res.error || '請稍後再試'))
          );
        };
      }

      if (typeof TA.init === 'function') {
        const origInit = TA.init;
        TA.init = function () {
          const res = origInit.apply(this, arguments);
          renderEnhancedRepList();
          const auth = root.MathCoreAuth;
          const sess = auth && typeof auth.getBackendSession === 'function' ? auth.getBackendSession() : null;
          if (sess && sess.role === 'teacher' && !root.__BYPASS_SHEET_SYNC__) {
            _teacherAutoSynced = true;
            runTeacherCloudSync(false).catch(function () {});
          }
          return res;
        };
      }
    }

    if (!_teacherAutoSynced && !root.__BYPASS_SHEET_SYNC__) {
      const auth = root.MathCoreAuth;
      const sess = auth && typeof auth.getBackendSession === 'function' ? auth.getBackendSession() : null;
      const mainBox = document.getElementById('teacherMainContainer');
      if (sess && sess.role === 'teacher' && mainBox && !mainBox.classList.contains('d-none')) {
        _teacherAutoSynced = true;
        renderEnhancedRepList();
        runTeacherCloudSync(false).catch(function () {});
      }
    }
  }

  function installAuthHooks() {
    const auth = root.MathCoreAuth;
    if (!auth || auth.__mpClassRepCloudSyncInstalled) return false;
    auth.__mpClassRepCloudSyncInstalled = true;

    auth.syncClassRepsFromCloud = syncClassRepsFromCloud;
    auth.removeClassRepAsync = removeClassRepAsync;
    auth.getClassReps = getActiveClassReps;
    auth.setClassRep = function (params) {
      const rec = setClassRepWithSync(params);
      root.__MP_LAST_SET_REP_SYNC_PROMISE__ = rec && rec.syncPromise ? rec.syncPromise : null;
      return rec;
    };
    auth.removeClassRep = removeClassRepWithSync;
    auth.loginClassRep = loginClassRepWithCloud;
    return true;
  }

  function boot() {
    installAuthHooks();
    installTeacherUiHooks();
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
