/**
 * core/class_rep_cloud_sync.js
 * Cross-browser & cross-device cloud sync for Class Representatives (科代表).
 * - Persists class rep grants/removals via Google Form (`V2_BATCH_CLASS_REP_SET|` / `V2_BATCH_CLASS_REP_REMOVE|`)
 *   using salted SHA-256 PIN hashes (never sends plaintext PINs to Google Sheet).
 * - Reads & reconciles latest cloud state via GAS Sheet Reader (`action=ann29_vouchers`) on login & teacher boot.
 * - Automatically migrates pre-existing local-only class reps to cloud when teacher opens teacher.html.
 */
(function (root) {
  'use strict';

  if (root.__MP_CLASS_REP_CLOUD_SYNC_LOADED__) return;
  root.__MP_CLASS_REP_CLOUD_SYNC_LOADED__ = true;

  const CLASS_REPS_KEY = 'MP_V2_CLASS_REPS';
  const SESSION_KEY = 'MP_V2_SESSION';
  const TEACHER_SESSION_KEY = 'MP_V2_TEACHER_SESSION';
  const SET_PREFIX = 'V2_BATCH_CLASS_REP_SET|';
  const REMOVE_PREFIX = 'V2_BATCH_CLASS_REP_REMOVE|';
  const PIN_SALT_PREFIX = 'MP_CLASS_REP_PIN_V1:';
  const SYNC_TTL_MS = 5000;
  const SYNC_TIMEOUT_MS = 8000;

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

  function encodeUtf8(str) {
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(String(str));
    }
    if (typeof Buffer === 'function') {
      return new Uint8Array(Buffer.from(String(str), 'utf8'));
    }
    const utf8 = unescape(encodeURIComponent(String(str)));
    const out = new Uint8Array(utf8.length);
    for (let i = 0; i < utf8.length; i++) out[i] = utf8.charCodeAt(i);
    return out;
  }

  function sha256HexPureJs(input) {
    const bytes = encodeUtf8(String(input || ''));
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const H = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    const bitLen = bytes.length * 8;
    const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
    const padded = new Uint8Array(padLen);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    padded[padLen - 8] = (hi >>> 24) & 0xff;
    padded[padLen - 7] = (hi >>> 16) & 0xff;
    padded[padLen - 6] = (hi >>> 8) & 0xff;
    padded[padLen - 5] = hi & 0xff;
    padded[padLen - 4] = (lo >>> 24) & 0xff;
    padded[padLen - 3] = (lo >>> 16) & 0xff;
    padded[padLen - 2] = (lo >>> 8) & 0xff;
    padded[padLen - 1] = lo & 0xff;

    const W = new Uint32Array(64);
    for (let offset = 0; offset < padLen; offset += 64) {
      for (let i = 0; i < 16; i++) {
        W[i] =
          ((padded[offset + i * 4] << 24) |
            (padded[offset + i * 4 + 1] << 16) |
            (padded[offset + i * 4 + 2] << 8) |
            padded[offset + i * 4 + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const s0 =
          ((W[i - 15] >>> 7) | (W[i - 15] << 25)) ^
          ((W[i - 15] >>> 18) | (W[i - 15] << 14)) ^
          (W[i - 15] >>> 3);
        const s1 =
          ((W[i - 2] >>> 17) | (W[i - 2] << 15)) ^
          ((W[i - 2] >>> 19) | (W[i - 2] << 13)) ^
          (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return H.map(function (v) { return v.toString(16).padStart(8, '0'); }).join('');
  }

  async function computeClassRepPinHash(sid, pin) {
    const normSid = String(sid || '').trim().toUpperCase();
    const normPin = String(pin || '').trim();
    const material = PIN_SALT_PREFIX + normSid + ':' + normPin;
    try {
      const cryptoMod = root.MathCoreCrypto;
      if (cryptoMod && typeof cryptoMod.sha256Hex === 'function') {
        return String(await cryptoMod.sha256Hex(material)).toLowerCase();
      }
    } catch (_) {}
    return sha256HexPureJs(material).toLowerCase();
  }

  function getEndpoints() {
    const cfg = root.MathCoreConfig && root.MathCoreConfig.endpoints ? root.MathCoreConfig.endpoints : {};
    return {
      googleFormUrl: String(cfg.googleFormUrl || '').trim(),
      formFields: cfg.formFields || {
        classID: 'entry.36224366',
        studentID: 'entry.600557645',
        dateID: 'entry.1143025062',
        score: 'entry.330929545',
      },
      gasSheetReaderUrl: String(cfg.gasSheetReaderUrl || '').trim(),
    };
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
    try {
      if (root.MathCoreStorage && typeof root.MathCoreStorage.setItem === 'function') {
        root.MathCoreStorage.setItem(CLASS_REPS_KEY, safe);
        return;
      }
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(CLASS_REPS_KEY, JSON.stringify(safe));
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

  async function postCloudEvent(classID, studentID, dateID, payloadObj) {
    const ep = getEndpoints();
    if (!ep.googleFormUrl || !ep.formFields || typeof fetch !== 'function') {
      return { ok: false, error: 'missing_cloud_endpoint' };
    }
    try {
      const body = new URLSearchParams();
      body.set(ep.formFields.classID, String(classID || '').trim().toUpperCase());
      body.set(ep.formFields.studentID, String(studentID || '0').trim());
      body.set(ep.formFields.dateID, String(dateID || ''));
      body.set(ep.formFields.score, JSON.stringify(payloadObj || {}));
      await fetch(ep.googleFormUrl, {
        method: 'POST',
        mode: 'no-cors',
        keepalive: true,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      _syncCache.ts = 0;
      _syncCache.promise = null;
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'cloud_post_failed' };
    }
  }

  async function syncClassRepsFromCloud(options) {
    const opts = options || {};
    const now = Date.now();
    if (!opts.force && _syncCache.promise && now - _syncCache.ts < SYNC_TTL_MS) {
      return _syncCache.promise;
    }

    const ep = getEndpoints();
    if (!ep.gasSheetReaderUrl || typeof fetch !== 'function') {
      return { ok: false, error: 'missing_sheet_reader', reps: getActiveClassReps(), cloudEvents: 0 };
    }

    const run = (async function () {
      if (opts.force && typeof root.__MP_GAS_CLEAR_CACHE__ === 'function') {
        try { root.__MP_GAS_CLEAR_CACHE__(); } catch (_) {}
      }

      const url =
        ep.gasSheetReaderUrl +
        (ep.gasSheetReaderUrl.indexOf('?') >= 0 ? '&' : '?') +
        'action=ann29_vouchers&_t=' +
        Date.now();

      const hasAbort = typeof AbortController === 'function';
      const ctrl = hasAbort ? new AbortController() : null;
      const timer = ctrl
        ? setTimeout(function () { try { ctrl.abort(); } catch (_) {} }, SYNC_TIMEOUT_MS)
        : null;

      try {
        const init = {
          method: 'GET',
          mode: 'cors',
          redirect: 'follow',
          credentials: 'omit',
        };
        if (ctrl) init.signal = ctrl.signal;
        const resp = await fetch(url, init);
        if (!resp || !resp.ok) {
          return { ok: false, error: 'HTTP_' + (resp ? resp.status : 0), reps: getActiveClassReps(), cloudEvents: 0 };
        }
        const json = await resp.json();
        const rows = Array.isArray(json) ? json : (json && (json.rows || json.data)) || [];
        const cloudLatest = {};
        let matched = 0;

        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          if (!row || typeof row !== 'object') continue;
          const did = String(row.dateID || '');
          const isSet = did.indexOf(SET_PREFIX) === 0;
          const isRemove = did.indexOf(REMOVE_PREFIX) === 0;
          if (!isSet && !isRemove) continue;

          matched++;
          let parsed = null;
          try {
            if (typeof row.score === 'string' && row.score.trim()) {
              parsed = JSON.parse(row.score);
            } else if (row.score && typeof row.score === 'object') {
              parsed = row.score;
            }
          } catch (_) {
            parsed = null;
          }

          const parts = did.split('|');
          const sidFromDid = String(parts[1] || '').trim().toUpperCase();
          const tm = did.match(/\|T:(\d+)/);
          const rowTs = row.Timestamp ? Date.parse(row.Timestamp) || 0 : 0;
          const updatedAt = Number((parsed && parsed.updatedAt) || (tm ? tm[1] : 0) || rowTs || 0);

          const classID = String((parsed && parsed.classID) || row.classID || (sidFromDid.split('_')[0] || '')).trim().toUpperCase();
          const studentID = normalizeStudentId((parsed && parsed.studentID) || row.studentID || (sidFromDid.split('_')[1] || ''));
          const sid = String((parsed && parsed.sid) || sidFromDid || (classID && studentID ? classID + '_' + studentID : '')).trim().toUpperCase();
          if (!sid) continue;

          const prev = cloudLatest[sid];
          if (!prev || updatedAt >= prev.updatedAt) {
            if (isRemove || (parsed && parsed.action === 'remove')) {
              cloudLatest[sid] = {
                _removed: true,
                sid: sid,
                updatedAt: updatedAt,
                cloudSyncedAt: updatedAt,
              };
            } else if (parsed && (parsed.pinHash || parsed.repPin)) {
              cloudLatest[sid] = {
                sid: sid,
                classID: classID,
                studentID: studentID,
                name: String(parsed.name || sid),
                pinHash: parsed.pinHash ? String(parsed.pinHash).toLowerCase() : '',
                permissions: Array.isArray(parsed.permissions) ? parsed.permissions.slice() : ['reply_qa', 'approve_mall'],
                updatedAt: updatedAt,
                cloudSyncedAt: updatedAt,
                syncedFromCloud: true,
              };
            }
          }
        }

        const stored = getRawStoredClassReps();
        let changed = false;
        const sids = Object.keys(cloudLatest);
        for (let j = 0; j < sids.length; j++) {
          const sid = sids[j];
          const cloudRec = cloudLatest[sid];
          const localRec = stored[sid];
          const localTs = Number((localRec && localRec.updatedAt) || 0);
          if (!localRec || cloudRec.updatedAt >= localTs) {
            if (cloudRec._removed) {
              stored[sid] = {
                _removed: true,
                updatedAt: cloudRec.updatedAt,
                cloudSyncedAt: cloudRec.cloudSyncedAt,
              };
            } else {
              const nextRec = Object.assign({}, cloudRec);
              if (localRec && localRec.repPin) {
                const localHash = await computeClassRepPinHash(sid, localRec.repPin);
                if (!nextRec.pinHash || localHash === nextRec.pinHash) {
                  nextRec.repPin = localRec.repPin;
                }
              }
              stored[sid] = nextRec;
            }
            changed = true;
          }
        }
        if (changed) saveRawStoredClassReps(stored);

        return { ok: true, cloudEvents: matched, reps: getActiveClassReps() };
      } catch (err) {
        return { ok: false, error: (err && err.message) || 'cloud_sync_failed', reps: getActiveClassReps(), cloudEvents: 0 };
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();

    _syncCache = { ts: now, promise: run };
    return run;
  }

  function setClassRepWithSync(params) {
    const p = params || {};
    const classID = String(p.classID || '').trim().toUpperCase();
    const studentID = normalizeStudentId(p.studentID);
    if (!classID || !studentID) throw new Error('請指定科代表的班別與學號');
    const sid = classID + '_' + studentID;
    const repPin = String(p.repPin || p.pin || '').trim();
    if (!repPin || repPin.length < 4) throw new Error('請設定至少 4 碼科代表專屬口令');
    const permissions = Array.isArray(p.permissions) ? p.permissions.slice() : ['reply_qa', 'approve_mall'];
    const updatedAt = Date.now();

    const stored = getRawStoredClassReps();
    const rec = {
      sid: sid,
      classID: classID,
      studentID: studentID,
      name: String(p.name || sid),
      repPin: repPin,
      permissions: permissions,
      updatedAt: updatedAt,
    };
    stored[sid] = rec;
    saveRawStoredClassReps(stored);

    const syncPromise = p.skipCloudSync
      ? Promise.resolve({ ok: true, skipped: true })
      : (async function () {
          const pinHash = await computeClassRepPinHash(sid, repPin);
          const cur = getRawStoredClassReps();
          if (cur[sid] && cur[sid].updatedAt === updatedAt) {
            cur[sid].pinHash = pinHash;
            saveRawStoredClassReps(cur);
          }
          const res = await postCloudEvent(
            classID,
            studentID,
            SET_PREFIX + sid + '|T:' + updatedAt,
            {
              v: 1,
              action: 'set',
              sid: sid,
              classID: classID,
              studentID: studentID,
              name: rec.name,
              pinHash: pinHash,
              permissions: permissions,
              updatedAt: updatedAt,
            }
          );
          if (res && res.ok) {
            const latest = getRawStoredClassReps();
            if (latest[sid] && latest[sid].updatedAt === updatedAt) {
              latest[sid].pinHash = pinHash;
              latest[sid].cloudSyncedAt = updatedAt;
              saveRawStoredClassReps(latest);
            }
          }
          return res;
        })();

    Object.defineProperty(rec, 'syncPromise', {
      value: syncPromise,
      enumerable: false,
      configurable: true,
    });
    return rec;
  }

  function removeClassRepWithSync(sidOrClass, optionalStudentID) {
    const stored = getRawStoredClassReps();
    const key =
      optionalStudentID !== undefined
        ? String(sidOrClass || '').trim().toUpperCase() + '_' + normalizeStudentId(optionalStudentID)
        : String(sidOrClass || '').trim().toUpperCase();
    if (!stored[key] || stored[key]._removed) return false;
    const updatedAt = Date.now();
    stored[key] = { _removed: true, updatedAt: updatedAt };
    saveRawStoredClassReps(stored);

    const parts = key.split('_');
    postCloudEvent(
      parts[0] || 'TEACHER',
      parts.slice(1).join('_') || '0',
      REMOVE_PREFIX + key + '|T:' + updatedAt,
      { v: 1, action: 'remove', sid: key, updatedAt: updatedAt }
    ).catch(function () {});
    return true;
  }

  async function removeClassRepAsync(sidOrClass, optionalStudentID) {
    const stored = getRawStoredClassReps();
    const key =
      optionalStudentID !== undefined
        ? String(sidOrClass || '').trim().toUpperCase() + '_' + normalizeStudentId(optionalStudentID)
        : String(sidOrClass || '').trim().toUpperCase();
    if (!stored[key] || stored[key]._removed) {
      return { ok: false, removed: false, cloudSynced: false };
    }
    const updatedAt = Date.now();
    stored[key] = { _removed: true, updatedAt: updatedAt };
    saveRawStoredClassReps(stored);

    const parts = key.split('_');
    const res = await postCloudEvent(
      parts[0] || 'TEACHER',
      parts.slice(1).join('_') || '0',
      REMOVE_PREFIX + key + '|T:' + updatedAt,
      { v: 1, action: 'remove', sid: key, updatedAt: updatedAt }
    );
    if (res && res.ok) {
      const latest = getRawStoredClassReps();
      if (latest[key] && latest[key]._removed && latest[key].updatedAt === updatedAt) {
        latest[key].cloudSyncedAt = updatedAt;
        saveRawStoredClassReps(latest);
      }
    }
    return { ok: true, removed: true, cloudSynced: Boolean(res && res.ok) };
  }

  async function pushAllLocalClassRepsToCloud() {
    const stored = getRawStoredClassReps();
    const keys = Object.keys(stored);
    let pushed = 0;
    let failed = 0;
    for (let i = 0; i < keys.length; i++) {
      const sid = keys[i];
      const rec = stored[sid];
      if (!rec || typeof rec !== 'object' || rec._removed) continue;
      const updatedAt = Number(rec.updatedAt || Date.now());
      if (rec.cloudSyncedAt && Number(rec.cloudSyncedAt) >= updatedAt) continue;
      if (!rec.pinHash && !rec.repPin) continue;

      const pinHash = rec.pinHash || (await computeClassRepPinHash(sid, rec.repPin));
      const classID = rec.classID || sid.split('_')[0];
      const studentID = rec.studentID || sid.split('_')[1] || '0';
      const res = await postCloudEvent(
        classID,
        studentID,
        SET_PREFIX + sid + '|T:' + updatedAt,
        {
          v: 1,
          action: 'set',
          sid: sid,
          classID: classID,
          studentID: studentID,
          name: String(rec.name || sid),
          pinHash: pinHash,
          permissions: Array.isArray(rec.permissions) ? rec.permissions.slice() : ['reply_qa', 'approve_mall'],
          updatedAt: updatedAt,
        }
      );
      if (res && res.ok) {
        rec.pinHash = pinHash;
        rec.updatedAt = updatedAt;
        rec.cloudSyncedAt = updatedAt;
        pushed++;
      } else {
        failed++;
      }
    }
    if (pushed > 0) saveRawStoredClassReps(stored);
    return { ok: failed === 0, pushed: pushed, failed: failed };
  }

  async function loginClassRepWithCloud(params) {
    const p = params || {};
    const classID = String(p.classID || '').trim().toUpperCase();
    const studentID = normalizeStudentId(p.studentID);
    if (!classID || !studentID) throw new Error('請輸入班別與學號');
    const sid = classID + '_' + studentID;
    const pin = String(p.repPin || p.pin || p.password || '').trim();
    if (!pin) throw new Error('請輸入科代表專屬口令');

    let syncRes = { ok: true };
    if (!p.skipCloudSync) {
      syncRes = await syncClassRepsFromCloud({ force: true });
    }

    const map = getActiveClassReps();
    const rep = map[sid];
    if (!rep) {
      if (!syncRes.ok) {
        throw new Error('該學生 (' + sid + ') 尚未被老師設定為科代表（且雲端同步暫時無法連線，請檢查網絡後重試）');
      }
      throw new Error('該學生 (' + sid + ') 尚未被老師設定為科代表');
    }

    const enteredHash = await computeClassRepPinHash(sid, pin);
    const pinOk =
      (rep.pinHash && String(rep.pinHash).toLowerCase() === enteredHash) ||
      (rep.repPin && String(rep.repPin) === pin);
    if (!pinOk) {
      throw new Error('科代表專屬口令不正確');
    }

    const session = {
      token: 'REP_' + sid + '_' + Date.now(),
      sid: sid,
      classID: rep.classID,
      studentID: rep.studentID,
      name: rep.name,
      role: 'class_rep',
      permissions: rep.permissions || [],
      loginTs: Date.now(),
    };
    saveSession(session);
    return session;
  }

  function renderEnhancedRepList() {
    if (typeof document === 'undefined') return;
    const box = document.getElementById('repListContainer');
    if (!box) return;
    const map = getActiveClassReps();
    const entries = Object.values(map);
    if (entries.length === 0) {
      box.innerHTML = '<div class="text-muted">目前尚未設定任何科代表。可由上方選擇學生並勾選權限後點擊「授權為科代表」。</div>';
      return;
    }
    box.innerHTML = entries
      .map(function (r) {
        const pbadges = (r.permissions || [])
          .map(function (p) {
            return '<span class="badge bg-info text-dark me-1">' + escHtml(PERM_LABELS[p] || p) + '</span>';
          })
          .join('');
        const pinHtml = r.repPin
          ? '<code>' + escHtml(r.repPin) + '</code>'
          : '<span class="badge bg-secondary">已雲端雜湊同步</span>';
        const cloudBadge =
          r.cloudSyncedAt || r.syncedFromCloud
            ? '<span class="badge bg-success-subtle text-success border border-success-subtle ms-1">☁️ 雲端已同步</span>'
            : '<span class="badge bg-warning-subtle text-dark border border-warning-subtle ms-1">待同步雲端</span>';
        return (
          '<div class="d-flex justify-content-between align-items-center border rounded px-3 py-2 mb-1 bg-light flex-wrap gap-2">' +
          '<div>' +
          '<strong>' + escHtml(r.classID) + ' #' + escHtml(r.studentID) + ' ' + escHtml(r.name) + '</strong>' +
          cloudBadge +
          '<span class="text-muted ms-2">口令: ' + pinHtml + '</span>' +
          '<span class="ms-2">' + pbadges + '</span>' +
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
    if (alertBox && alertText) {
      alertBox.className = 'alert ' + (alertClass || 'alert-info') + ' py-2 small mb-2';
      alertBox.textContent = alertText;
      alertBox.classList.remove('d-none');
    }
  }

  async function runTeacherCloudSync(showFeedback) {
    setRepSyncUi('bg-info text-dark', '⏳ 同步雲端科代表中...', null, null);
    const btn = typeof document !== 'undefined' ? document.getElementById('btnSyncClassReps') : null;
    if (btn) btn.disabled = true;
    try {
      const pushRes = await pushAllLocalClassRepsToCloud();
      const pullRes = await syncClassRepsFromCloud({ force: true });
      renderEnhancedRepList();
      const total = Object.keys(getActiveClassReps()).length;
      if (pullRes && pullRes.ok) {
        setRepSyncUi(
          'bg-success',
          '🟢 雲端已同步 (' + total + ' 位科代表)',
          showFeedback ? 'alert-success' : null,
          showFeedback
            ? '☁️ 科代表雲端同步完成（目前共 ' + total + ' 位' + (pushRes.pushed > 0 ? '，已補傳 ' + pushRes.pushed + ' 位本機舊設定至雲端' : '') + '），可於任意瀏覽器或設備登入。'
            : null
        );
      } else {
        setRepSyncUi(
          'bg-secondary',
          '⚠️ 離線 / 僅本機快取',
          showFeedback ? 'alert-warning' : null,
          showFeedback ? '⚠️ 暫時無法連線至雲端讀取科代表名單，目前顯示本機瀏覽器紀錄。' : null
        );
      }
      return pullRes;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function installTeacherUiHooks() {
    if (typeof document === 'undefined') return;

    // 1. Inject cloud sync controls into #secRepManager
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
        syncBtn.textContent = '☁️ 同步雲端科代表';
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

    // 2. Wrap TeacherApp methods if available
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
            btn.textContent = '⏳ 正在雲端驗證科代表身分...';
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
            btn.textContent = '⏳ 同步雲端中...';
          }
          try {
            const cls = document.getElementById('repCfgClass') && document.getElementById('repCfgClass').value;
            const sel = document.getElementById('repCfgStudent');
            const studentID = sel && sel.value;
            const name = (sel && sel.options[sel.selectedIndex] && sel.options[sel.selectedIndex].getAttribute('data-name')) || ('#' + studentID);
            const pinEl = document.getElementById('repCfgPin');
            const pin = (pinEl && pinEl.value.trim()) || '';
            if (!pin || pin.length < 4) {
              alert('請設定至少 4 碼科代表專屬口令！');
              return;
            }
            origAssign.apply(this, arguments);
            renderEnhancedRepList();
            const sid = String(cls || '').trim().toUpperCase() + '_' + normalizeStudentId(studentID);
            const lastPromise = root.__MP_LAST_SET_REP_SYNC_PROMISE__;
            const syncRes = lastPromise && typeof lastPromise.then === 'function' ? await lastPromise : { ok: false };
            renderEnhancedRepList();
            if (syncRes && syncRes.ok) {
              setRepSyncUi(
                'bg-success',
                '🟢 雲端已同步',
                'alert-success',
                '✅ 已授權 ' + cls + ' 班 #' + studentID + ' ' + name + ' (' + sid + ') 為科代表並同步至雲端，該科代表現可在任意瀏覽器或設備使用專屬口令登入！'
              );
            } else {
              setRepSyncUi(
                'bg-warning text-dark',
                '⚠️ 僅本機儲存',
                'alert-warning',
                '⚠️ 已在本機授權 ' + cls + ' 班 #' + studentID + ' ' + name + '，但雲端寫入暫時失敗；恢復連線後請點擊「☁️ 同步雲端科代表」補傳。'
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
            res.cloudSynced ? 'bg-success' : 'bg-warning text-dark',
            res.cloudSynced ? '🟢 雲端已同步' : '⚠️ 僅本機移除',
            res.cloudSynced ? 'alert-info' : 'alert-warning',
            res.cloudSynced
              ? '🗑️ 已移除科代表 (' + sid + ') 並同步至雲端。'
              : '🗑️ 已在本機移除科代表 (' + sid + ')，但雲端同步暫時失敗。'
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

    // 3. Auto-sync once if teacher is already unlocked before this deferred script loaded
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

    auth.computeClassRepPinHash = computeClassRepPinHash;
    auth.syncClassRepsFromCloud = syncClassRepsFromCloud;
    auth.pushAllLocalClassRepsToCloud = pushAllLocalClassRepsToCloud;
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
