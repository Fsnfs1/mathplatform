/**
 * core/pwd_reset_a15.js
 * A15 Forgot-Password Reset & Teacher Approval Deduction Engine.
 *
 * Rules:
 * - Reset password costs 200 points per request.
 * - If student's available points < 200, unredeemed (unverified & unexpired) mall items/vouchers
 *   in the student's account automatically offset the shortfall at 10 points per item.
 * - Student completes 4 steps in A15 (Identity -> Desired New Password -> Cost/Offset Preview ->
 *   Teacher Reset Link + QR Code).
 * - Teacher opens `password_reset_approve.html?req=...`, enters the same credential password
 *   (`issuerPass`) used in `offline_pass_issuer.html`, deducts points/items, approves, and activates
 *   the new password.
 */
(function (root, factory) {
  const mod = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  }
  if (root) {
    root.MathPwdResetA15 = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (root) {
  'use strict';

  const RESET_COST_POINTS = 200;
  const ITEM_OFFSET_POINTS = 10;
  const REQUEST_TTL_MS = 24 * 60 * 60 * 1000;
  const PROCESSED_STORE_KEY = 'MP_V2_PWD_RESET_PROCESSED';

  function getConfig() {
    return (root && root.MathCoreConfig) || null;
  }

  function getBonus() {
    return (root && root.MathCoreBonus) || null;
  }

  function getVoucherMod() {
    return (root && root.VoucherA13) || null;
  }

  function getSelfUseMod() {
    return (root && root.SelfUseVoucherA13) || null;
  }

  function getMergedRoster() {
    if (root && root.MathPlatformRegistry && typeof root.MathPlatformRegistry.getMergedRoster === 'function') {
      return root.MathPlatformRegistry.getMergedRoster(root.ROSTER_DATA);
    }
    return (root && root.ROSTER_DATA) || {};
  }

  function normalizeName(name) {
    return String(name || '').trim().replace(/\s+/g, '');
  }

  function formatCompactSid(classID, studentID) {
    const cid = String(classID || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const seatRaw = String(studentID || '').trim().replace(/[^A-Z0-9]/g, '');
    const seat = /^\d+$/.test(seatRaw) ? seatRaw.padStart(2, '0') : seatRaw;
    return cid + seat;
  }

  function generateReqId(classID, studentID) {
    const ts36 = Date.now().toString(36).toUpperCase();
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    return 'PWR-' + formatCompactSid(classID, studentID) + '-' + ts36 + '-' + rand;
  }

  // Lightweight UTF-8 Base64URL helpers
  function utf8ToBase64Url(str) {
    const bytes = (typeof TextEncoder === 'function')
      ? new TextEncoder().encode(String(str))
      : Array.from(unescape(encodeURIComponent(String(str)))).map(function (c) { return c.charCodeAt(0); });
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function base64UrlToUtf8(b64u) {
    let b64 = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (typeof TextDecoder === 'function') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(s));
  }

  // Reversible XOR mask keyed by reqId so the chosen password isn't raw plaintext in URL previews
  function xorMaskPassword(pwd, reqId) {
    const p = String(pwd || '');
    const k = String(reqId || 'MP_A15_KEY');
    let out = '';
    for (let i = 0; i < p.length; i++) {
      out += String.fromCharCode(p.charCodeAt(i) ^ k.charCodeAt(i % k.length));
    }
    return utf8ToBase64Url(out);
  }

  function xorUnmaskPassword(masked, reqId) {
    const raw = base64UrlToUtf8(masked);
    const k = String(reqId || 'MP_A15_KEY');
    let out = '';
    for (let i = 0; i < raw.length; i++) {
      out += String.fromCharCode(raw.charCodeAt(i) ^ k.charCodeAt(i % k.length));
    }
    return out;
  }

  function verifyStudentIdentity(classID, studentID, name) {
    const cid = String(classID || '').trim().toUpperCase();
    const stuStr = String(studentID || '').trim();
    const stuNum = parseInt(stuStr, 10);
    const normInputName = normalizeName(name);

    if (!cid) return { ok: false, error: '請選擇班別。' };
    if (!stuStr || isNaN(stuNum) || stuNum <= 0) return { ok: false, error: '請輸入正確的數字學號（座號）。' };
    if (stuNum === 98) return { ok: false, error: '98 號教師測試帳戶不適用學生重置密碼流程。' };
    if (!normInputName) return { ok: false, error: '請輸入您的真實姓名。' };

    const roster = getMergedRoster();
    const list = Array.isArray(roster[cid]) ? roster[cid] : [];
    const found = list.find(function (s) {
      const id = s.id !== undefined ? s.id : s.studentID;
      return parseInt(id, 10) === stuNum;
    });

    if (!found) {
      return { ok: false, error: '找不到 ' + cid + ' 班 ' + stuNum + ' 號學生記錄，請檢查班別與學號。' };
    }

    const rosterName = normalizeName(found.name);
    if (rosterName !== normInputName) {
      return { ok: false, error: '姓名與 ' + cid + ' 班 ' + stuNum + ' 號花名冊記錄不符，請核對後重新輸入。' };
    }

    return {
      ok: true,
      student: {
        classID: cid,
        studentID: stuNum,
        sid: cid + '_' + stuNum,
        name: String(found.name || '').trim(),
      },
    };
  }

  function validateNewPassword(newPassword, confirmPassword) {
    const p1 = String(newPassword || '').trim();
    const p2 = confirmPassword !== undefined ? String(confirmPassword || '').trim() : p1;
    if (p1.length < 8) {
      return { ok: false, error: '新密碼必須為至少 8 位字元，且須同時包含大寫字母、小寫字母與數字。' };
    }
    if (!/^[A-Za-z0-9]+$/.test(p1)) {
      return { ok: false, error: '新密碼僅可使用英文字母（大小寫）與數字，不可包含空白或特殊符號。' };
    }
    if (!/[A-Z]/.test(p1) || !/[a-z]/.test(p1) || !/[0-9]/.test(p1)) {
      return { ok: false, error: '新密碼必須同時包含大寫英文字母、小寫英文字母與數字（至少 8 位）。' };
    }
    if (p1 !== p2) {
      return { ok: false, error: '兩次輸入的新密碼不一致，請重新確認。' };
    }
    return { ok: true, password: p1 };
  }

  function getUnredeemedVouchersForStudent(sid) {
    const normSid = String(sid || '').trim().toUpperCase();
    const vMod = getVoucherMod();
    const suMod = getSelfUseMod();
    let list = [];
    if (vMod && typeof vMod.getStudentVouchers === 'function') {
      list = vMod.getStudentVouchers(normSid) || [];
    }
    const now = Date.now();
    const pending = list.filter(function (v) {
      if (!v || !v.voucherCode) return false;
      if (v.status === 'verified') return false;
      if (suMod && typeof suMod.getVoucherEffectiveStatus === 'function') {
        return suMod.getVoucherEffectiveStatus(v, now) === 'pending';
      }
      if (suMod && typeof suMod.isVoucherExpired === 'function' && suMod.isVoucherExpired(v, now)) {
        return false;
      }
      return true;
    });
    // Sort oldest first so older unredeemed items are offset first
    pending.sort(function (a, b) {
      return Number(a.ts || 0) - Number(b.ts || 0);
    });
    return pending;
  }

  function computeDeductionPlan(confirmedPoints, pendingPoints, unredeemedItems) {
    const confirmed = Math.max(0, Math.floor(Number(confirmedPoints || 0)));
    const pending = Math.max(0, Math.floor(Number(pendingPoints || 0)));
    const totalPoints = confirmed + pending;
    const items = Array.isArray(unredeemedItems) ? unredeemedItems : [];

    const pointsFromConfirmed = Math.min(confirmed, RESET_COST_POINTS);
    const remAfterConfirmed = Math.max(0, RESET_COST_POINTS - pointsFromConfirmed);
    const pointsFromPending = Math.min(pending, remAfterConfirmed);
    const pointsDeducted = pointsFromConfirmed + pointsFromPending;
    const shortfallAfterPoints = Math.max(0, RESET_COST_POINTS - pointsDeducted);

    const itemsNeeded = shortfallAfterPoints > 0 ? Math.ceil(shortfallAfterPoints / ITEM_OFFSET_POINTS) : 0;
    const itemsToDeduct = items.slice(0, itemsNeeded);
    const itemOffsetPoints = itemsToDeduct.length * ITEM_OFFSET_POINTS;
    const totalCovered = pointsDeducted + itemOffsetPoints;
    const remainingShortfall = Math.max(0, RESET_COST_POINTS - totalCovered);

    return {
      cost: RESET_COST_POINTS,
      itemUnitOffset: ITEM_OFFSET_POINTS,
      confirmedBefore: confirmed,
      pendingBefore: pending,
      totalPointsBefore: totalPoints,
      pointsFromConfirmed: pointsFromConfirmed,
      pointsFromPending: pointsFromPending,
      pointsDeducted: pointsDeducted,
      newConfirmed: Math.max(0, confirmed - pointsFromConfirmed),
      newPending: Math.max(0, pending - pointsFromPending),
      shortfallAfterPoints: shortfallAfterPoints,
      availableItemsCount: items.length,
      availableItems: items,
      itemsNeeded: itemsNeeded,
      itemsToDeduct: itemsToDeduct,
      itemOffsetPoints: itemOffsetPoints,
      totalCovered: totalCovered,
      remainingShortfall: remainingShortfall,
      isFullyCovered: remainingShortfall === 0,
    };
  }

  async function fetchStudentDeductionPlan(classID, studentID) {
    const cid = String(classID || '').trim().toUpperCase();
    const stuNum = parseInt(studentID, 10);
    const sid = cid + '_' + stuNum;
    const b = getBonus();
    const vMod = getVoucherMod();

    const syncTasks = [];
    if (b && b.PointsLedger && typeof b.PointsLedger.syncRemoteBalance === 'function') {
      syncTasks.push(b.PointsLedger.syncRemoteBalance(sid).catch(function () { return null; }));
    }
    if (vMod && typeof vMod.syncRemoteVouchers === 'function') {
      syncTasks.push(vMod.syncRemoteVouchers().catch(function () { return []; }));
    }
    if (syncTasks.length) {
      await Promise.all(syncTasks);
    }

    let confirmed = 0;
    let pending = 0;
    if (b && b.PointsLedger && typeof b.PointsLedger.getBalance === 'function') {
      const bal = b.PointsLedger.getBalance(sid);
      confirmed = Number((bal && bal.confirmed) || 0);
      pending = Number((bal && bal.pending) || 0);
    }
    // Also check global remote map in case local ledger had no entries
    try {
      const gmap = JSON.parse(localStorage.getItem('MP_V2_POINTS_GLOBAL_MAP') || '{}');
      const rInfo = gmap && gmap[sid];
      if (rInfo && confirmed === 0 && pending === 0) {
        confirmed = Number(rInfo.confirmed || 0);
        pending = Number(rInfo.pending || 0);
      }
    } catch (_) {}

    const unredeemed = getUnredeemedVouchersForStudent(sid);
    const plan = computeDeductionPlan(confirmed, pending, unredeemed);
    plan.sid = sid;
    plan.classID = cid;
    plan.studentID = stuNum;
    return plan;
  }

  function encodeResetRequest(params) {
    const p = params || {};
    const reqId = p.reqId || generateReqId(p.classID, p.studentID);
    const now = Number(p.ts || Date.now());
    const payload = {
      v: 1,
      id: reqId,
      c: String(p.classID || '').trim().toUpperCase(),
      s: parseInt(p.studentID, 10),
      n: String(p.name || '').trim(),
      pw: xorMaskPassword(p.newPassword, reqId),
      cost: RESET_COST_POINTS,
      ts: now,
      exp: now + REQUEST_TTL_MS,
    };
    return {
      reqId: reqId,
      payload: payload,
      token: utf8ToBase64Url(JSON.stringify(payload)),
    };
  }

  function decodeResetRequest(rawInput) {
    let token = String(rawInput || '').trim();
    if (!token) return { ok: false, error: '找不到重置密碼請求參數。' };
    if (token.indexOf('req=') !== -1) {
      try {
        const u = /^https?:\/\//i.test(token) ? new URL(token) : new URL(token, 'https://example.local/');
        token = String(u.searchParams.get('req') || '').trim();
      } catch (_) {}
    }
    try {
      const jsonStr = base64UrlToUtf8(token);
      const data = JSON.parse(jsonStr);
      if (!data || !data.id || !data.c || !data.s || !data.pw) {
        return { ok: false, error: '重置密碼鏈接格式不完整或已損毀。' };
      }
      const newPassword = xorUnmaskPassword(data.pw, data.id);
      return {
        ok: true,
        request: {
          v: data.v || 1,
          reqId: String(data.id),
          classID: String(data.c).trim().toUpperCase(),
          studentID: parseInt(data.s, 10),
          sid: String(data.c).trim().toUpperCase() + '_' + parseInt(data.s, 10),
          name: String(data.n || '').trim(),
          newPassword: newPassword,
          cost: Number(data.cost || RESET_COST_POINTS),
          ts: Number(data.ts || 0),
          exp: Number(data.exp || 0),
          expired: Boolean(data.exp && Date.now() > Number(data.exp)),
        },
      };
    } catch (_) {
      return { ok: false, error: '無法解析重置密碼鏈接，請確認複製完整。' };
    }
  }

  function buildTeacherApproveUrl(token, baseHref) {
    let base = 'https://fsnfs1.github.io/mathplatform/password_reset_approve.html';
    try {
      const ref = baseHref || (typeof window !== 'undefined' && window.location && window.location.href ? window.location.href : '');
      if (ref && /^https?:\/\//i.test(ref)) {
        base = new URL('password_reset_approve.html', ref).href;
      }
    } catch (_) {}
    return base + '?req=' + encodeURIComponent(String(token || ''));
  }

  function postSheetRow(cid, stu, dateID, score) {
    try {
      const cfg = getConfig();
      const formUrl = cfg && cfg.endpoints && cfg.endpoints.googleFormUrl;
      const f = cfg && cfg.endpoints && cfg.endpoints.formFields;
      if (!formUrl || !f || typeof fetch !== 'function') return Promise.resolve(false);
      const body = new URLSearchParams();
      body.set(f.classID, String(cid || '').toUpperCase());
      body.set(f.studentID, String(stu || '0'));
      body.set(f.dateID, String(dateID || ''));
      body.set(f.score, String(score || ''));
      return fetch(formUrl, {
        method: 'POST',
        mode: 'no-cors',
        keepalive: true,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }).then(function () { return true; }).catch(function () { return false; });
    } catch (_) {
      return Promise.resolve(false);
    }
  }

  function getLocalProcessedMap() {
    try {
      const raw = localStorage.getItem(PROCESSED_STORE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function markLocalProcessed(reqId, record) {
    try {
      const map = getLocalProcessedMap();
      map[String(reqId)] = record;
      localStorage.setItem(PROCESSED_STORE_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  async function checkRequestProcessed(reqId) {
    const id = String(reqId || '').trim();
    if (!id) return null;
    const localMap = getLocalProcessedMap();
    if (localMap[id]) return localMap[id];

    try {
      const b = getBonus();
      if (b && b.GameBridge && typeof b.GameBridge._fetchSheetRows === 'function') {
        const rows = await b.GameBridge._fetchSheetRows();
        for (let i = 0; i < (rows || []).length; i++) {
          const did = String((rows[i] && rows[i].dateID) || '');
          if (did.indexOf('PWD_RESET_DONE|' + id) === 0) {
            const pm = did.match(/\|P:(\d+)/);
            const im = did.match(/\|I:(\d+)/);
            const tm = did.match(/\|T:(\d+)/);
            const rec = {
              reqId: id,
              pointsDeducted: pm ? Number(pm[1]) : 0,
              itemsDeductedCount: im ? Number(im[1]) : 0,
              approvedAt: tm ? Number(tm[1]) : Date.now(),
              source: 'cloud',
            };
            markLocalProcessed(id, rec);
            return rec;
          }
        }
      }
    } catch (_) {}
    return null;
  }

  async function executeDeduction(classID, studentID, plan, reqId) {
    const cid = String(classID || '').trim().toUpperCase();
    const stuNum = parseInt(studentID, 10);
    const sid = cid + '_' + stuNum;
    const now = Date.now();
    const b = getBonus();
    const vMod = getVoucherMod();

    // 1. Update local PointsLedger & global map + push new POINTS_BAL to Google Sheet
    try {
      if (b && b.PointsLedger) {
        const ledger = b.PointsLedger.getLedger(sid);
        if (plan.pointsDeducted > 0) {
          ledger.entries.push({
            id: 'PWDRESET_' + now + '_' + Math.random().toString(36).slice(2, 6),
            sid: sid,
            sourceType: '🔑 A15 忘記密碼重置抵扣',
            amount: -Math.abs(plan.pointsDeducted),
            status: 'confirmed',
            dateStr: (b.getMacauDateParts ? b.getMacauDateParts(now).dateStr : new Date(now + 8 * 3600000).toISOString().slice(0, 10)),
            ts: now,
            meta: { reqId: reqId, reason: 'A15 忘記密碼重置抵扣' },
            revoked: false,
          });
          localStorage.setItem(b.PointsLedger._key(sid), JSON.stringify(ledger));
        }
      }
      const gmap = JSON.parse(localStorage.getItem('MP_V2_POINTS_GLOBAL_MAP') || '{}');
      gmap[sid] = { confirmed: plan.newConfirmed, pending: plan.newPending, ts: now };
      localStorage.setItem('MP_V2_POINTS_GLOBAL_MAP', JSON.stringify(gmap));
    } catch (_) {}

    const sheetOps = [];
    sheetOps.push(postSheetRow(
      cid,
      stuNum,
      'POINTS_BAL|C:' + Math.round(plan.newConfirmed) + '|P:' + Math.round(plan.newPending) + '|T:' + now,
      'POINTS_SYNC'
    ));

    // 2. Deduct unredeemed items (each = 10 points) by marking them verified with BY:PWD_RESET
    const deductedVoucherCodes = [];
    (plan.itemsToDeduct || []).forEach(function (v) {
      if (!v || !v.voucherCode) return;
      deductedVoucherCodes.push(v.voucherCode);
      if (vMod && typeof vMod.verifyVoucher === 'function') {
        vMod.verifyVoucher(v.voucherCode, 'PWD_RESET', '忘記密碼抵扣10積分', {
          sid: sid,
          itemId: v.itemId,
          ts: v.ts,
        });
      } else {
        sheetOps.push(postSheetRow(
          cid,
          stuNum,
          'VOUCHER_VERIFY|' + v.voucherCode + '|I:' + (v.itemId || 'mall_item') + '|BY:PWD_RESET|T:' + now,
          'VOUCHER_VERIFY'
        ));
      }
    });

    // 3. Write idempotency & audit row (use score='POINTS_SYNC' so GAS sheet reader whitelists & returns it)
    const resetDateStr = (b && b.getMacauDateParts)
      ? b.getMacauDateParts(now).dateStr
      : new Date(now + 8 * 3600000).toISOString().slice(0, 10);
    sheetOps.push(postSheetRow(
      cid,
      stuNum,
      'PWD_RESET_DONE|' + reqId + '|COST:' + RESET_COST_POINTS + '|P:' + Math.round(plan.pointsDeducted) + '|I:' + deductedVoucherCodes.length + '|B:' + Math.round(plan.totalPointsBefore || 0) + '|T:' + now,
      'POINTS_SYNC'
    ));
    // 4. Also write a MALL_REDEEM row so it appears in the school-wide "最近 20 筆積分兌換情況" table
    sheetOps.push(postSheetRow(
      cid,
      stuNum,
      'MALL_REDEEM|password_reset|P:' + RESET_COST_POINTS + '|R:0|B:' + Math.round(plan.totalPointsBefore || 0) + '|D:' + resetDateStr + '|T:' + now,
      'MALL_SYNC'
    ));

    await Promise.all(sheetOps);

    const record = {
      reqId: reqId,
      sid: sid,
      pointsDeducted: plan.pointsDeducted,
      itemsDeductedCount: deductedVoucherCodes.length,
      deductedVoucherCodes: deductedVoucherCodes,
      itemOffsetPoints: deductedVoucherCodes.length * ITEM_OFFSET_POINTS,
      newConfirmed: plan.newConfirmed,
      newPending: plan.newPending,
      approvedAt: now,
    };
    markLocalProcessed(reqId, record);
    return record;
  }


  // =========================================================================
  // Auto-mount A1 Forgot Password Link & A15 Reset Screen on app.html
  // =========================================================================
  function a15Esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  let _a15UiState = {
    student: null,
    newPassword: '',
    plan: null,
    resetUrl: '',
    reqId: '',
  };

  function a15ShowAlert(kind, msg) {
    const el = document.getElementById('a15Alert');
    if (!el) return;
    el.className = 'alert alert-' + kind + ' py-2 small mb-3';
    el.textContent = msg;
    el.classList.remove('d-none');
  }

  function a15HideAlert() {
    const el = document.getElementById('a15Alert');
    if (el) el.classList.add('d-none');
  }

  function a15SetStep(step) {
    for (let i = 1; i <= 4; i++) {
      const ind = document.getElementById('a15Ind' + i);
      const panel = document.getElementById('a15Step' + i);
      if (panel) panel.classList.toggle('d-none', i !== step);
      if (ind) {
        if (i === step) {
          ind.className = 'flex-fill py-1 px-2 rounded fw-bold bg-primary text-white';
        } else if (i < step) {
          ind.className = 'flex-fill py-1 px-2 rounded fw-semibold bg-success-subtle text-success border border-success-subtle';
        } else {
          ind.className = 'flex-fill py-1 px-2 rounded bg-light text-muted border';
        }
      }
    }
  }

  function a15PopulateClasses() {
    const sel = document.getElementById('a15ClassSelect');
    if (!sel) return;
    const roster = getMergedRoster();
    const classes = Object.keys(roster);
    sel.innerHTML = '';
    classes.forEach(function (c) {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c + ' 班';
      sel.appendChild(opt);
    });
    const gateCls = document.getElementById('gateClassSelect');
    if (gateCls && gateCls.value && classes.indexOf(gateCls.value) !== -1) {
      sel.value = gateCls.value;
    }
  }

  function openA15Module() {
    ensureA15Mounted();
    try {
      const vid = document.getElementById('faceFirstVideo');
      if (vid && vid.srcObject && typeof vid.srcObject.getTracks === 'function') {
        vid.srcObject.getTracks().forEach(function (t) { try { t.stop(); } catch (_) {} });
        vid.srcObject = null;
      }
    } catch (_) {}
    _a15UiState = { student: null, newPassword: '', plan: null, resetUrl: '', reqId: '' };
    a15HideAlert();
    a15PopulateClasses();
    ['a15SeatInput', 'a15NameInput', 'a15NewPwdInput', 'a15ConfirmPwdInput'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    a15SetStep(1);
    if (root.AppUI && typeof root.AppUI.showScreen === 'function') {
      root.AppUI.showScreen('screen-a15-reset');
    } else {
      document.querySelectorAll('.app-screen').forEach(function (el) { el.classList.remove('active'); });
      const sec = document.getElementById('screen-a15-reset');
      if (sec) sec.classList.add('active');
    }
  }

  function a15BackToGate() {
    a15HideAlert();
    if (root.AppUI && typeof root.AppUI.showScreen === 'function') {
      root.AppUI.showScreen('screen-gate');
    } else {
      document.querySelectorAll('.app-screen').forEach(function (el) { el.classList.remove('active'); });
      const sec = document.getElementById('screen-gate');
      if (sec) sec.classList.add('active');
    }
  }

  function a15GoStep(step) {
    a15HideAlert();
    a15SetStep(step);
  }

  function a15VerifyIdentity() {
    a15HideAlert();
    const cls = (document.getElementById('a15ClassSelect') || {}).value || '';
    const seat = (document.getElementById('a15SeatInput') || {}).value || '';
    const name = (document.getElementById('a15NameInput') || {}).value || '';
    const res = verifyStudentIdentity(cls, seat, name);
    if (!res.ok) {
      a15ShowAlert('danger', '❌ ' + res.error);
      return;
    }
    _a15UiState.student = res.student;
    const badge = document.getElementById('a15VerifiedStudentBadge');
    if (badge) {
      badge.innerHTML = '✅ 身分核驗通過：<strong>' + a15Esc(res.student.classID) + ' 班 ' + a15Esc(res.student.studentID) + ' 號 ' + a15Esc(res.student.name) + '</strong>';
    }
    a15SetStep(2);
  }

  async function a15ConfirmNewPassword() {
    a15HideAlert();
    if (!_a15UiState.student) { a15SetStep(1); return; }
    const p1 = (document.getElementById('a15NewPwdInput') || {}).value || '';
    const p2 = (document.getElementById('a15ConfirmPwdInput') || {}).value || '';
    const chk = validateNewPassword(p1, p2);
    if (!chk.ok) {
      a15ShowAlert('danger', '❌ ' + chk.error);
      return;
    }
    _a15UiState.newPassword = chk.password;
    a15SetStep(3);

    const loadingEl = document.getElementById('a15PlanLoading');
    const boxEl = document.getElementById('a15PlanBox');
    if (loadingEl) loadingEl.classList.remove('d-none');
    if (boxEl) boxEl.classList.add('d-none');

    try {
      const plan = await fetchStudentDeductionPlan(_a15UiState.student.classID, _a15UiState.student.studentID);
      _a15UiState.plan = plan;
      if (loadingEl) loadingEl.classList.add('d-none');
      if (boxEl) boxEl.classList.remove('d-none');

      const setTxt = function (id, val) { const el = document.getElementById(id); if (el) el.textContent = String(val); };
      setTxt('a15AvailPts', plan.totalPointsBefore);
      setTxt('a15DeductPts', plan.pointsDeducted);
      setTxt('a15AvailItems', plan.availableItemsCount);
      setTxt('a15DeductItems', plan.itemsToDeduct.length);
      setTxt('a15ItemOffsetPts', plan.itemOffsetPoints);

      const wrap = document.getElementById('a15ItemsPreviewWrap');
      const listEl = document.getElementById('a15ItemsPreviewList');
      if (plan.itemsToDeduct.length > 0 && wrap && listEl) {
        wrap.classList.remove('d-none');
        listEl.innerHTML = plan.itemsToDeduct.map(function (v) {
          return '<span class="badge bg-warning-subtle text-dark border border-warning-subtle me-1 mb-1">' +
            a15Esc(v.icon || '🎫') + ' ' + a15Esc(v.itemTitle || v.itemId) + ' (' + a15Esc(v.voucherCode) + ')</span>';
        }).join('');
      } else if (wrap) {
        wrap.classList.add('d-none');
      }

      const stEl = document.getElementById('a15PlanStatus');
      if (stEl) {
        if (plan.isFullyCovered) {
          stEl.className = 'alert alert-success py-2 small mt-2 mb-0';
          stEl.innerHTML = plan.itemsToDeduct.length > 0
            ? '✅ 積分不足部分已由 <strong>' + plan.itemsToDeduct.length + ' 件未核銷商品</strong>（抵扣 ' + plan.itemOffsetPoints + ' 積分）補足，合計達 200 積分。'
            : '✅ 賬戶積分充足，老師審核通過時將直接扣除 <strong>200 積分</strong>。';
        } else {
          stEl.className = 'alert alert-warning py-2 small mt-2 mb-0';
          stEl.innerHTML = '⚠️ 目前積分與未核銷商品合計可抵扣 <strong>' + plan.totalCovered + ' / 200 積分</strong>（尚欠 <strong>' + plan.remainingShortfall + ' 積分</strong>）。仍可生成鏈接交由老師現場審核決定。';
        }
      }
    } catch (_) {
      if (loadingEl) loadingEl.textContent = '⚠️ 暫時無法連線雲端同步積分，實際抵扣將由老師打開鏈接時即時核算。';
    }
  }

  function ensureQrScript() {
    return new Promise(function (resolve) {
      if (typeof root.qrcode === 'function') return resolve(true);
      const src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';
      const existing = document.querySelector('script[src="' + src + '"]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(typeof root.qrcode === 'function'); }, { once: true });
        existing.addEventListener('error', function () { resolve(false); }, { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(typeof root.qrcode === 'function'); };
      s.onerror = function () { resolve(false); };
      document.head.appendChild(s);
    });
  }

  async function a15GenerateResetLink() {
    a15HideAlert();
    if (!_a15UiState.student || !_a15UiState.newPassword) {
      a15ShowAlert('danger', '請先完成身分核驗與新密碼設定。');
      return;
    }
    const encoded = encodeResetRequest({
      classID: _a15UiState.student.classID,
      studentID: _a15UiState.student.studentID,
      name: _a15UiState.student.name,
      newPassword: _a15UiState.newPassword,
    });
    const url = buildTeacherApproveUrl(encoded.token, typeof window !== 'undefined' ? window.location.href : '');
    _a15UiState.reqId = encoded.reqId;
    _a15UiState.resetUrl = url;

    const reqIdEl = document.getElementById('a15ResultReqId');
    const linkEl = document.getElementById('a15GeneratedLinkBox');
    if (reqIdEl) reqIdEl.textContent = encoded.reqId;
    if (linkEl) linkEl.textContent = url;

    a15SetStep(4);

    const qrBox = document.getElementById('a15QrContainer');
    if (qrBox) {
      qrBox.innerHTML = '<div class="small text-muted">⏳ 正在生成二維碼...</div>';
      const ok = await ensureQrScript();
      if (ok && typeof root.qrcode === 'function') {
        try {
          const qr = root.qrcode(0, 'M');
          qr.addData(url);
          qr.make();
          qrBox.innerHTML = qr.createSvgTag(4, 8);
          const svg = qrBox.querySelector('svg');
          if (svg) { svg.style.maxWidth = '220px'; svg.style.height = 'auto'; }
        } catch (_) {
          qrBox.innerHTML = '<div class="small text-muted">請直接使用上方「一鍵複製鏈接」傳送給老師。</div>';
        }
      } else {
        qrBox.innerHTML = '<div class="small text-muted">請直接使用上方「一鍵複製鏈接」傳送給老師。</div>';
      }
    }
  }

  async function a15CopyResetLink() {
    if (!_a15UiState.resetUrl) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(_a15UiState.resetUrl);
        a15ShowAlert('success', '✅ 已複製重置密碼專門鏈接！請立即傳送給老師審核。');
        return;
      }
    } catch (_) {}
    window.prompt('請複製以下重置密碼專門鏈接並交給老師：', _a15UiState.resetUrl);
  }

  function ensureA15Mounted() {
    if (typeof document === 'undefined') return;
    const gateScreen = document.getElementById('screen-gate');
    const loginBtn = document.getElementById('btnGateLogin');
    if (!gateScreen || !loginBtn) return;

    // 1. Mount Forgot Password link inside A1 (#screen-gate) right below #btnGateLogin
    if (!document.getElementById('btnForgotPwdA15')) {
      const linkRow = document.createElement('div');
      linkRow.className = 'd-flex justify-content-between align-items-center mt-2 pt-2 border-top';
      linkRow.innerHTML =
        '<span class="small text-muted">忘記個人登入密碼？</span>' +
        '<button id="btnForgotPwdA15" type="button" class="btn btn-link btn-sm p-0 fw-bold text-decoration-none" onclick="MathPwdResetA15.openA15Module()">🔑 忘記密碼（前往 A15 重置）→</button>';
      loginBtn.insertAdjacentElement('afterend', linkRow);
    }

    // 2. Mount A15 Reset Password Screen right after #screen-gate
    if (!document.getElementById('screen-a15-reset')) {
      const sec = document.createElement('section');
      sec.id = 'screen-a15-reset';
      sec.className = 'app-screen';
      sec.innerHTML =
        '<div class="card shadow-sm border-0 p-4 mx-auto" style="max-width:560px;">' +
          '<div class="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">' +
            '<h4 class="fw-bold mb-0">🔑 A15 忘記密碼重置</h4>' +
            '<button type="button" class="btn btn-outline-secondary btn-sm" onclick="MathPwdResetA15.a15BackToGate()">← 返回 A1 門禁</button>' +
          '</div>' +
          '<p class="text-muted small mb-3">依序完成身分核驗、輸入打算重置的新密碼、確認積分／商品抵扣規則，即可生成重置密碼專門鏈接交給老師審核生效。</p>' +
          '<div class="d-flex justify-content-between gap-1 mb-3 text-center" style="font-size:12px;">' +
            '<div id="a15Ind1" class="flex-fill py-1 px-2 rounded fw-bold bg-primary text-white">1. 身分核驗</div>' +
            '<div id="a15Ind2" class="flex-fill py-1 px-2 rounded bg-light text-muted border">2. 新密碼</div>' +
            '<div id="a15Ind3" class="flex-fill py-1 px-2 rounded bg-light text-muted border">3. 積分抵扣</div>' +
            '<div id="a15Ind4" class="flex-fill py-1 px-2 rounded bg-light text-muted border">4. 老師鏈接</div>' +
          '</div>' +
          '<div id="a15Alert" class="alert py-2 small d-none mb-3"></div>' +
          '<div id="a15Step1">' +
            '<div class="border rounded-3 p-3 bg-light">' +
              '<div class="fw-bold small text-secondary mb-2">步驟 1：輸入班別、姓名與學號</div>' +
              '<div class="mb-2"><label class="form-label small fw-semibold mb-1">班別</label><select id="a15ClassSelect" class="form-select form-select-sm"></select></div>' +
              '<div class="mb-2"><label class="form-label small fw-semibold mb-1">學號（座號）</label><input id="a15SeatInput" type="number" inputmode="numeric" min="1" max="97" class="form-control form-control-sm" placeholder="請輸入您的學號（例如：15）" /></div>' +
              '<div class="mb-3"><label class="form-label small fw-semibold mb-1">姓名</label><input id="a15NameInput" type="text" class="form-control form-control-sm" autocomplete="off" placeholder="請輸入您的真實姓名" onkeydown="if(event.key===\'Enter\') MathPwdResetA15.a15VerifyIdentity()" /></div>' +
              '<button id="btnA15Step1Next" type="button" class="btn btn-primary w-100 fw-bold" onclick="MathPwdResetA15.a15VerifyIdentity()">下一步：核驗身分 →</button>' +
            '</div>' +
          '</div>' +
          '<div id="a15Step2" class="d-none">' +
            '<div class="border rounded-3 p-3 bg-light">' +
              '<div class="fw-bold small text-secondary mb-2">步驟 2：輸入打算重置的新密碼</div>' +
              '<div class="alert alert-info py-2 px-3 small mb-3" id="a15VerifiedStudentBadge">-</div>' +
              '<div class="mb-2"><label class="form-label small fw-semibold mb-1">打算重置的新密碼（8 位以上，須含大寫字母、小寫字母與數字）</label><input id="a15NewPwdInput" type="password" maxlength="32" autocomplete="new-password" class="form-control form-control-sm" placeholder="輸入 8 位以上大小寫字母與數字組合" /></div>' +
              '<div class="mb-3"><label class="form-label small fw-semibold mb-1">再次確認新密碼</label><input id="a15ConfirmPwdInput" type="password" maxlength="32" autocomplete="new-password" class="form-control form-control-sm" placeholder="再次輸入新密碼" onkeydown="if(event.key===\'Enter\') MathPwdResetA15.a15ConfirmNewPassword()" /></div>' +
              '<div class="d-flex gap-2">' +
                '<button type="button" class="btn btn-outline-secondary btn-sm" onclick="MathPwdResetA15.a15GoStep(1)">← 上一步</button>' +
                '<button id="btnA15Step2Next" type="button" class="btn btn-primary flex-grow-1 fw-bold" onclick="MathPwdResetA15.a15ConfirmNewPassword()">下一步：檢視積分消耗 →</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div id="a15Step3" class="d-none">' +
            '<div class="border rounded-3 p-3 bg-light">' +
              '<div class="fw-bold small text-secondary mb-2">步驟 3：重置密碼積分消耗與未核銷商品抵扣說明</div>' +
              '<div class="alert alert-warning py-2 px-3 small mb-3">' +
                '<strong>💎 扣分與抵扣規則：</strong><br>' +
                '1. 重置密碼每次消耗 <strong>200 積分</strong>。<br>' +
                '2. 若賬戶積分不足抵扣，系統將自動以賬戶中已有的<strong>未核銷商品</strong>抵扣，<strong>每件未核銷商品抵扣 10 積分</strong>。<br>' +
                '3. 實際抵扣將於老師打開重置密碼專門鏈接並審核通過時執行。' +
              '</div>' +
              '<div id="a15PlanLoading" class="small text-muted mb-3">⏳ 正在同步雲端積分與未核銷商品...</div>' +
              '<div id="a15PlanBox" class="bg-white border rounded-3 p-3 small mb-3 d-none">' +
                '<div class="d-flex justify-content-between py-1 border-bottom"><span class="text-muted">重置密碼標準消耗</span><strong class="text-danger">200 積分</strong></div>' +
                '<div class="d-flex justify-content-between py-1 border-bottom"><span class="text-muted">目前可用積分</span><span><strong id="a15AvailPts">0</strong> 積分（預計扣除 <strong class="text-primary" id="a15DeductPts">0</strong> 積分）</span></div>' +
                '<div class="d-flex justify-content-between py-1 border-bottom"><span class="text-muted">未核銷商品抵扣（10 積分／件）</span><span>現有 <strong id="a15AvailItems">0</strong> 件 → 預計抵扣 <strong class="text-warning-emphasis" id="a15DeductItems">0</strong> 件（折抵 <strong id="a15ItemOffsetPts">0</strong> 積分）</span></div>' +
                '<div id="a15ItemsPreviewWrap" class="mt-2 d-none"><div class="text-muted mb-1" style="font-size:12px;">預計用於抵扣之未核銷商品：</div><div id="a15ItemsPreviewList" class="small"></div></div>' +
                '<div id="a15PlanStatus" class="alert py-2 small mt-2 mb-0"></div>' +
              '</div>' +
              '<div class="d-flex gap-2">' +
                '<button type="button" class="btn btn-outline-secondary btn-sm" onclick="MathPwdResetA15.a15GoStep(2)">← 上一步</button>' +
                '<button id="btnA15Step3Next" type="button" class="btn btn-success flex-grow-1 fw-bold" onclick="MathPwdResetA15.a15GenerateResetLink()">下一步：生成重置密碼鏈接（交給老師）→</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div id="a15Step4" class="d-none">' +
            '<div class="border rounded-3 p-3 bg-light">' +
              '<div class="fw-bold small text-success mb-2">✅ 步驟 4：已生成重置密碼專門鏈接，請交給老師審核</div>' +
              '<div class="small text-muted mb-2">申請編號：<code id="a15ResultReqId">-</code> ｜ 有效期限：24 小時</div>' +
              '<div id="a15GeneratedLinkBox" class="p-2 rounded mb-2" style="background:#0f172a; color:#38bdf8; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:12px; word-break:break-all; user-select:all;"></div>' +
              '<div class="d-flex gap-2 mb-3">' +
                '<button type="button" class="btn btn-primary btn-sm flex-grow-1 fw-bold" onclick="MathPwdResetA15.a15CopyResetLink()">📋 一鍵複製鏈接（交給老師）</button>' +
                '<button type="button" class="btn btn-outline-secondary btn-sm" onclick="MathPwdResetA15.a15BackToGate()">返回 A1 登入</button>' +
              '</div>' +
              '<div class="text-center p-3 bg-white rounded-3 border">' +
                '<div class="small fw-semibold text-secondary mb-2">📱 老師專用審核二維碼（可截圖傳給老師或現場掃碼）</div>' +
                '<div id="a15QrContainer" class="d-flex justify-content-center"></div>' +
              '</div>' +
              '<div class="small text-muted mt-2">💡 老師打開此鏈接並輸入權證密碼後，系統將自動抵扣相應積分／商品並審核通過，您的新密碼隨即生效。</div>' +
            '</div>' +
          '</div>' +
        '</div>';
      gateScreen.insertAdjacentElement('afterend', sec);
    }

    // Check ?screen=a15 or #a15 deep-link
    try {
      const qs = new URLSearchParams(window.location.search || '');
      const hashRaw = String(window.location.hash || '').replace(/^#\??/, '').toLowerCase();
      if (qs.get('screen') === 'a15' || hashRaw === 'a15') {
        openA15Module();
      }
    } catch (_) {}
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', ensureA15Mounted);
    } else {
      ensureA15Mounted();
    }
    setTimeout(ensureA15Mounted, 300);
  }


  // =========================================================================
  // Hook MathCoreAuth so A15-reset passwords (synced via Google Sheet PWD|HASH)
  // are checked FIRST (avoiding GAS 10-min lockout & working immediately on all devices).
  // =========================================================================
  let _lastA15ProfileSyncAt = 0;

  async function tryCloudCustomPassword(auth, cid, idNum, rawKey) {
    if (!cid || isNaN(idNum) || idNum === 98 || !rawKey || rawKey === '1234' || rawKey.length < 4) {
      return false;
    }
    try {
      if (await auth.verifyStudentCustomPassword(cid, idNum, rawKey)) return true;
    } catch (_) {}
    if (typeof root.syncAllProfilesFromSheet === 'function' && (Date.now() - _lastA15ProfileSyncAt > 4000)) {
      _lastA15ProfileSyncAt = Date.now();
      try {
        await root.syncAllProfilesFromSheet();
        if (await auth.verifyStudentCustomPassword(cid, idNum, rawKey)) return true;
      } catch (_) {}
    }
    return false;
  }

  function hookAuthForResetPasswords() {
    const auth = root && root.MathCoreAuth;
    if (!auth || auth.__a15PwdHooked) return;
    if (typeof auth.verifyStudentCustomPassword !== 'function' || typeof auth.loginStudent !== 'function') return;
    auth.__a15PwdHooked = true;

    const origVerify = auth.verifyStudentRosterKey;
    if (typeof origVerify === 'function') {
      auth.verifyStudentRosterKey = async function (classID, studentID, rawKey) {
        const cid = String(classID || '').trim().toUpperCase();
        const idNum = parseInt(studentID, 10);
        const rawStr = String(rawKey || '').trim();
        if (await tryCloudCustomPassword(auth, cid, idNum, rawStr)) {
          return true;
        }
        return await origVerify.apply(this, arguments);
      };
    }

    const origLogin = auth.loginStudent;
    auth.loginStudent = async function (params) {
      const p = params || {};
      const isFaceVerified = Boolean(p.faceVerified || p.faceLoginVerified);
      const cid = String(p.classID || '').trim().toUpperCase();
      const idNum = parseInt(p.studentID, 10);
      const rawKey = String(p.secretKey || p.password || '').trim();

      if (!isFaceVerified && await tryCloudCustomPassword(auth, cid, idNum, rawKey)) {
        const roster = getMergedRoster();
        const list = Array.isArray(roster[cid]) ? roster[cid] : [];
        const found = list.find(function (s) {
          return parseInt(s.id !== undefined ? s.id : s.studentID, 10) === idNum;
        });
        const sid = cid + '_' + idNum;
        const loginTs = Date.now();
        const cryptoMod = root && root.MathCoreCrypto;
        const hashFn = (cryptoMod && typeof cryptoMod.sha256Hex === 'function')
          ? cryptoMod.sha256Hex
          : async function (s) { return String(s).slice(0, 24); };
        const tokenHash = await hashFn(sid + ':' + rawKey + ':' + loginTs);
        const signingKey = await hashFn('MP_SIGN_V2:' + sid + ':' + rawKey);
        const consentNeeded = (typeof auth.needsConsentPrompt === 'function') ? auth.needsConsentPrompt(sid) : false;
        const session = {
          ok: true,
          token: 'tk_' + String(tokenHash).slice(0, 24),
          sid: sid,
          classID: cid,
          studentID: idNum,
          name: (found && found.name) || p.name || ('學生 ' + idNum),
          grade: (found && found.grade) || (cid.startsWith('5') ? 11 : (cid.startsWith('6') ? 12 : 10)),
          role: 'student',
          isTeacherTest: false,
          directToBank: false,
          faceLoginVerified: false,
          authMethod: 'a15_reset_cloud_pwd',
          signingKey: signingKey,
          loginTs: loginTs,
          consentNeeded: consentNeeded,
        };
        if (root.MathCoreStorage && typeof root.MathCoreStorage.setItem === 'function') {
          root.MathCoreStorage.setItem('MP_V2_SESSION', session);
        }
        Object.defineProperty(session, 'session', { value: session, enumerable: false });
        setTimeout(function () { syncCloudPasswordResetDeductions(sid, true); }, 300);
        return session;
      }

      return await origLogin.apply(this, arguments);
    };
  }

  hookAuthForResetPasswords();
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', hookAuthForResetPasswords);
    setTimeout(hookAuthForResetPasswords, 200);
    setTimeout(hookAuthForResetPasswords, 800);
  }


  // =========================================================================
  // Cloud Password-Reset Deduction Sync (runs even when P1_RECONCILE_1211_LOCK
  // disables PointsLedger.syncRemoteBalance, and writes a visible ledger entry)
  // =========================================================================
  let _lastDeductionSyncMap = {};

  function getActiveStudentSid() {
    try {
      const raw = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('MP_V2_SESSION')) ||
                  (typeof localStorage !== 'undefined' && localStorage.getItem('MP_V2_SESSION'));
      if (!raw) return '';
      const s = JSON.parse(raw);
      if (s && s.classID && s.studentID && parseInt(s.studentID, 10) !== 98) {
        return String(s.classID).trim().toUpperCase() + '_' + parseInt(s.studentID, 10);
      }
    } catch (_) {}
    return '';
  }

  function formatMacauDateStr(ts) {
    const b = getBonus();
    if (b && typeof b.getMacauDateParts === 'function') {
      return b.getMacauDateParts(ts).dateStr;
    }
    return new Date(Number(ts || Date.now()) + 8 * 3600000).toISOString().slice(0, 10);
  }

  function refreshPointsUiAfterDeduction(sid) {
    try {
      const b = getBonus();
      if (!b || !b.PointsLedger || typeof document === 'undefined') return;
      const bal = b.PointsLedger.getBalance(sid);
      const cEl = document.getElementById('ptsConfirmedVal');
      const pEl = document.getElementById('ptsPendingVal');
      const hBox = document.getElementById('pointsHistoryBox');
      if (cEl) cEl.textContent = String(bal.confirmed);
      if (pEl) pEl.textContent = String(bal.pending);
      if (hBox) {
        hBox.innerHTML = bal.entries.length === 0
          ? '<div class="text-muted">尚無積分記錄，快去答題或挑戰遊戲賺取積分吧！</div>'
          : bal.entries.slice().reverse().map(function (e) {
              const amt = Number(e.amount || 0);
              return '<div class="d-flex justify-content-between border-bottom py-1">' +
                '<span>' + a15Esc(e.dateStr) + ' · ' + a15Esc(e.sourceType) + ' (' + (e.status === 'pending' ? '⏳待入帳' : '✅已入帳') + ')</span>' +
                '<strong class="' + (amt >= 0 ? 'text-success' : 'text-danger') + '">' + (amt >= 0 ? '+' + amt : amt) + '</strong>' +
              '</div>';
            }).join('');
      }
      if (root && root.AppUI && typeof root.AppUI.refreshTopBadges === 'function') {
        root.AppUI.refreshTopBadges();
      }
    } catch (_) {}
  }

  async function syncCloudPasswordResetDeductions(sid, force) {
    const normSid = String(sid || getActiveStudentSid() || '').trim().toUpperCase();
    if (!normSid || normSid.endsWith('_98')) return { applied: 0 };
    const now = Date.now();
    if (!force && _lastDeductionSyncMap[normSid] && (now - _lastDeductionSyncMap[normSid] < 5000)) {
      return { applied: 0, throttled: true };
    }
    _lastDeductionSyncMap[normSid] = now;

    const b = getBonus();
    if (!b || !b.PointsLedger || !b.GameBridge || typeof b.GameBridge._fetchSheetRows !== 'function') {
      return { applied: 0 };
    }

    let rows = [];
    try {
      rows = await b.GameBridge._fetchSheetRows();
    } catch (_) {
      return { applied: 0 };
    }
    if (!Array.isArray(rows) || !rows.length) return { applied: 0 };
    mergeAllSchoolPasswordResetsIntoRecentRedemptions(rows);

    const sep = normSid.lastIndexOf('_');
    if (sep <= 0) return { applied: 0 };
    const targetCid = normSid.slice(0, sep);
    const targetStu = normSid.slice(sep + 1);

    const explicitEvents = [];
    const pwdUpdateTsList = [];
    const pointsBalTsList = [];

    rows.forEach(function (r) {
      if (!r) return;
      const cid = String(r.classID || '').trim().toUpperCase();
      const stu = String(r.studentID || '').trim().replace(/^0+/, '');
      if (cid !== targetCid || stu !== targetStu) return;
      const did = String(r.dateID || '');

      if (did.indexOf('PWD_RESET_DONE|') === 0) {
        const parts = did.split('|');
        const reqId = parts[1] || ('REQ_' + now);
        const cm = did.match(/\|COST:(\d+)/);
        const pm = did.match(/\|P:(\d+)/);
        const im = did.match(/\|I:(\d+)/);
        const tm = did.match(/\|T:(\d+)/);
        explicitEvents.push({
          key: 'PWDRESET_' + reqId,
          reqId: reqId,
          cost: cm ? Number(cm[1]) : RESET_COST_POINTS,
          teacherDeductedPts: pm ? Number(pm[1]) : 0,
          itemsCount: im ? Number(im[1]) : 0,
          ts: tm ? Number(tm[1]) : now,
        });
      } else if (did.indexOf('PWD|HASH:') === 0) {
        const tm = did.match(/\|TS:(\d+)/);
        const ts = tm ? Number(tm[1]) : 0;
        if (ts >= 1797465600000) pwdUpdateTsList.push(ts);
      } else if (did.indexOf('POINTS_BAL|') === 0) {
        const tm = did.match(/\|T:(\d+)/);
        const ts = tm ? Number(tm[1]) : 0;
        if (ts >= 1797465600000) pointsBalTsList.push(ts);
      }
    });

    // Legacy fallback for resets approved before PWD_RESET_DONE used score='POINTS_SYNC':
    // A15 approval posts POINTS_BAL|... right before PWD|HASH:... (within 30 seconds).
    const allEvents = explicitEvents.slice();
    pwdUpdateTsList.forEach(function (pwdTs) {
      const hasExplicitNear = explicitEvents.some(function (ev) { return Math.abs(ev.ts - pwdTs) < 60000; });
      if (hasExplicitNear) return;
      const hasPairedPointsBal = pointsBalTsList.some(function (pbTs) {
        const delta = pwdTs - pbTs;
        return delta >= -5000 && delta <= 30000;
      });
      if (hasPairedPointsBal) {
        allEvents.push({
          key: 'PWDRESET_LEGACY_' + pwdTs,
          reqId: 'LEGACY_' + pwdTs,
          cost: RESET_COST_POINTS,
          teacherDeductedPts: 0,
          itemsCount: 0,
          ts: pwdTs,
        });
      }
    });

    if (!allEvents.length) return { applied: 0 };
    allEvents.sort(function (a, b2) { return a.ts - b2.ts; });

    const ledger = b.PointsLedger.getLedger(normSid);
    ledger.entries = Array.isArray(ledger.entries) ? ledger.entries : [];
    let appliedCount = 0;

    allEvents.forEach(function (ev) {
      const alreadyApplied = ledger.entries.some(function (e) {
        if (!e) return false;
        if (e.id === ev.key) return true;
        if (e.meta && e.meta.reqId && e.meta.reqId === ev.reqId) return true;
        if ((e.sourceType === 'redeem_password_reset' || String(e.sourceType || '').indexOf('A15 忘記密碼重置') !== -1) &&
            Math.abs(Number(e.ts || 0) - ev.ts) < 60000) {
          return true;
        }
        return false;
      });
      if (alreadyApplied) return;

      // Compute current confirmed & pending balances directly from ledger
      let curConfirmed = 0;
      let curPending = 0;
      ledger.entries.forEach(function (e) {
        if (!e || e.revoked) return;
        if (e.status === 'pending') curPending += Number(e.amount || 0);
        else curConfirmed += Number(e.amount || 0);
      });
      curConfirmed = Math.max(0, curConfirmed);
      curPending = Math.max(0, curPending);

      const targetPts = Math.max(0, ev.cost - (ev.itemsCount * ITEM_OFFSET_POINTS));
      const deductConfirmed = Math.min(curConfirmed, targetPts);
      const remAfterConfirmed = Math.max(0, targetPts - deductConfirmed);
      const deductPending = Math.min(curPending, remAfterConfirmed);
      const totalDeducted = deductConfirmed + deductPending;

      let label = '🔑 A15 忘記密碼重置抵扣';
      if (ev.itemsCount > 0) {
        label += '（含 ' + ev.itemsCount + ' 件商品折抵 ' + (ev.itemsCount * ITEM_OFFSET_POINTS) + ' 分）';
      } else if (totalDeducted < targetPts) {
        label += '（應扣 ' + targetPts + ' 分，餘額全扣 ' + totalDeducted + ' 分）';
      }

      ledger.entries.push({
        id: ev.key,
        sid: normSid,
        sourceType: label,
        amount: -Math.abs(deductConfirmed),
        status: 'confirmed',
        dateStr: formatMacauDateStr(ev.ts),
        ts: ev.ts,
        meta: {
          type: 'redeem_password_reset',
          reqId: ev.reqId,
          cost: ev.cost,
          itemsDeducted: ev.itemsCount,
          reason: 'A15 忘記密碼重置抵扣',
        },
        revoked: false,
      });

      if (deductPending > 0) {
        ledger.entries.push({
          id: ev.key + '_PEND',
          sid: normSid,
          sourceType: '🔑 A15 忘記密碼重置抵扣（待入帳）',
          amount: -Math.abs(deductPending),
          status: 'pending',
          dateStr: formatMacauDateStr(ev.ts),
          ts: ev.ts + 1,
          meta: { type: 'redeem_password_reset', reqId: ev.reqId },
          revoked: false,
        });
      }

      appliedCount++;
    });

    if (appliedCount > 0) {
      try {
        localStorage.setItem(b.PointsLedger._key(normSid), JSON.stringify(ledger));
        const newBal = b.PointsLedger.getBalance(normSid);
        const gmap = JSON.parse(localStorage.getItem('MP_V2_POINTS_GLOBAL_MAP') || '{}');
        gmap[normSid] = { confirmed: newBal.confirmed, pending: newBal.pending, ts: Date.now() };
        localStorage.setItem('MP_V2_POINTS_GLOBAL_MAP', JSON.stringify(gmap));
        if (typeof b.PointsLedger.pushBalance === 'function') {
          b.PointsLedger.pushBalance(normSid);
        }
      } catch (_) {}
      refreshPointsUiAfterDeduction(normSid);
    }

    return { applied: appliedCount };
  }

  function mergeAllSchoolPasswordResetsIntoRecentRedemptions(rows) {
    try {
      const b = getBonus();
      if (!b || !b.PointsMall || !Array.isArray(rows) || !rows.length) return;
      const key = b.PointsMall.RECENT_REDEEMS_KEY || 'MP_V2_MALL_RECENT_REDEEMS';
      const existing = JSON.parse(localStorage.getItem(key) || '[]');
      const list = Array.isArray(existing) ? existing.slice() : [];

      const byStudent = {};
      rows.forEach(function (r) {
        if (!r) return;
        const cid = String(r.classID || '').trim().toUpperCase();
        const stu = String(r.studentID || '').trim().replace(/^0+/, '');
        if (!cid || !stu || Number(stu) >= 98) return;
        const sid = cid + '_' + stu;
        if (!byStudent[sid]) byStudent[sid] = { cid: cid, stu: stu, explicit: [], pwdTs: [], pbList: [] };
        const did = String(r.dateID || '');
        if (did.indexOf('PWD_RESET_DONE|') === 0) {
          const cm = did.match(/\|COST:(\d+)/);
          const im = did.match(/\|I:(\d+)/);
          const bm = did.match(/\|B:(\d+)/);
          const tm = did.match(/\|T:(\d+)/);
          byStudent[sid].explicit.push({
            cost: cm ? Number(cm[1]) : RESET_COST_POINTS,
            itemsCount: im ? Number(im[1]) : 0,
            beforePoints: bm ? Number(bm[1]) : null,
            ts: tm ? Number(tm[1]) : 0,
          });
        } else if (did.indexOf('PWD|HASH:') === 0) {
          const tm = did.match(/\|TS:(\d+)/);
          const ts = tm ? Number(tm[1]) : 0;
          if (ts >= 1797465600000) byStudent[sid].pwdTs.push(ts);
        } else if (did.indexOf('POINTS_BAL|') === 0) {
          const cm = did.match(/\|C:(\d+)/);
          const tm = did.match(/\|T:(\d+)/);
          const ts = tm ? Number(tm[1]) : 0;
          if (ts > 0) byStudent[sid].pbList.push({ ts: ts, c: cm ? Number(cm[1]) : 0 });
        }
      });

      let changed = false;
      Object.keys(byStudent).forEach(function (sid) {
        const st = byStudent[sid];
        const events = st.explicit.slice();
        st.pwdTs.forEach(function (pwdTs) {
          const hasExp = st.explicit.some(function (ev) { return Math.abs(ev.ts - pwdTs) < 60000; });
          if (hasExp) return;
          const hasPaired = st.pbList.some(function (pb) {
            const d = pwdTs - pb.ts;
            return d >= -5000 && d <= 30000;
          });
          if (hasPaired) {
            // Find last balance snapshot strictly before this reset (if any)
            let beforePts = null;
            st.pbList.forEach(function (pb) {
              if (pb.ts < pwdTs - 30000) {
                if (beforePts === null || pb.ts > beforePts.ts) beforePts = pb;
              }
            });
            events.push({
              cost: RESET_COST_POINTS,
              itemsCount: 0,
              beforePoints: beforePts ? beforePts.c : null,
              ts: pwdTs,
            });
          }
        });

        events.forEach(function (ev) {
          if (!ev.ts) return;
          const dup = list.some(function (x) {
            return x && x.sid === sid &&
              Math.abs(Number(x.ts || 0) - ev.ts) < 60000 &&
              (String(x.itemDetail || '').indexOf('重置密碼') !== -1 || String(x.itemDetail || '').indexOf('password_reset') !== -1);
          });
          if (dup) return;
          const detail = ev.itemsCount > 0
            ? '🔑 A15 重置密碼（含 ' + ev.itemsCount + ' 件商品抵扣）'
            : '🔑 A15 重置密碼';
          list.push({
            src: 'a15_pwd_reset',
            classID: st.cid,
            studentID: st.stu,
            sid: sid,
            beforePoints: ev.beforePoints,
            cost: ev.cost || RESET_COST_POINTS,
            itemDetail: detail,
            ts: ev.ts,
            dateStr: formatMacauDateStr(ev.ts),
          });
          changed = true;
        });
      });

      if (changed) {
        list.sort(function (a, b2) { return Number(b2.ts || 0) - Number(a.ts || 0); });
        localStorage.setItem(key, JSON.stringify(list.slice(0, 50)));
        const box = (typeof document !== 'undefined') ? document.getElementById('pointsMallRecentBox') : null;
        if (box) {
          const top20 = list.slice(0, 20);
          box.innerHTML =
            '<table class="table table-sm table-striped table-hover align-middle mb-0">' +
              '<thead class="table-light"><tr><th>班別</th><th>學號</th><th class="text-end">兌換前積分</th><th class="text-end">扣積分</th><th>每筆兌換禮品明細</th></tr></thead>' +
              '<tbody>' + top20.map(function (r) {
                const bt = (r.beforePoints !== null && r.beforePoints !== undefined) ? String(r.beforePoints) : '—';
                return '<tr><td>' + a15Esc(r.classID || '—') + '</td><td>' + a15Esc(String(r.studentID || '—')) + '</td>' +
                  '<td class="text-end">' + a15Esc(bt) + '</td>' +
                  '<td class="text-end text-danger fw-bold">-' + Math.abs(Number(r.cost || 0)) + '</td>' +
                  '<td>' + a15Esc(r.itemDetail || '—') + '</td></tr>';
              }).join('') + '</tbody>' +
            '</table>';
        }
      }
    } catch (_) {}
  }

  function installPointsResetSyncHooks() {
    const b = getBonus();
    if (b && b.PointsMall) {
      if (typeof b.PointsMall._getItemTitle === 'function' && !b.PointsMall._getItemTitle.__a15Patched) {
        const origTitle = b.PointsMall._getItemTitle.bind(b.PointsMall);
        const patchedTitle = function (itemId) {
          if (itemId === 'password_reset') return '🔑 A15 重置密碼';
          return origTitle(itemId);
        };
        patchedTitle.__a15Patched = true;
        b.PointsMall._getItemTitle = patchedTitle;
      }
      if (typeof b.PointsMall.syncRemoteInventory === 'function' && !b.PointsMall.syncRemoteInventory.__a15Wrapped) {
        const origInvSync = b.PointsMall.syncRemoteInventory.bind(b.PointsMall);
        const wrappedInv = function () {
          return Promise.resolve(origInvSync.apply(null, arguments)).then(function (res) {
            if (b.GameBridge && typeof b.GameBridge._fetchSheetRows === 'function') {
              return b.GameBridge._fetchSheetRows().then(function (rows) {
                mergeAllSchoolPasswordResetsIntoRecentRedemptions(rows);
                return res;
              }).catch(function () { return res; });
            }
            return res;
          });
        };
        wrappedInv.__a15Wrapped = true;
        b.PointsMall.syncRemoteInventory = wrappedInv;
      }
    }
    if (b && b.PointsLedger && typeof b.PointsLedger.syncRemoteBalance === 'function') {
      if (!b.PointsLedger.syncRemoteBalance.__a15ResetWrapped) {
        const prevSync = b.PointsLedger.syncRemoteBalance.bind(b.PointsLedger);
        const wrapped = function (sid) {
          return Promise.resolve(prevSync(sid)).then(function () {
            return syncCloudPasswordResetDeductions(sid);
          }).then(function () {
            return sid ? b.PointsLedger.getBalance(sid) : {};
          }).catch(function () {
            return sid ? b.PointsLedger.getBalance(sid) : {};
          });
        };
        wrapped.__a15ResetWrapped = true;
        b.PointsLedger.syncRemoteBalance = wrapped;
      }
    }
    const activeSid = getActiveStudentSid();
    if (activeSid) {
      syncCloudPasswordResetDeductions(activeSid);
    }
  }

  if (typeof document !== 'undefined') {
    setTimeout(installPointsResetSyncHooks, 400);
    setTimeout(installPointsResetSyncHooks, 1500);
    setTimeout(installPointsResetSyncHooks, 3500);
  }

  return {
    RESET_COST_POINTS: RESET_COST_POINTS,
    ITEM_OFFSET_POINTS: ITEM_OFFSET_POINTS,
    REQUEST_TTL_MS: REQUEST_TTL_MS,
    getMergedRoster: getMergedRoster,
    verifyStudentIdentity: verifyStudentIdentity,
    validateNewPassword: validateNewPassword,
    getUnredeemedVouchersForStudent: getUnredeemedVouchersForStudent,
    computeDeductionPlan: computeDeductionPlan,
    fetchStudentDeductionPlan: fetchStudentDeductionPlan,
    encodeResetRequest: encodeResetRequest,
    decodeResetRequest: decodeResetRequest,
    buildTeacherApproveUrl: buildTeacherApproveUrl,
    checkRequestProcessed: checkRequestProcessed,
    executeDeduction: executeDeduction,
    openA15Module: openA15Module,
    a15BackToGate: a15BackToGate,
    a15GoStep: a15GoStep,
    a15VerifyIdentity: a15VerifyIdentity,
    a15ConfirmNewPassword: a15ConfirmNewPassword,
    a15GenerateResetLink: a15GenerateResetLink,
    a15CopyResetLink: a15CopyResetLink,
    ensureA15Mounted: ensureA15Mounted,
    syncCloudPasswordResetDeductions: syncCloudPasswordResetDeductions,
  };
});
