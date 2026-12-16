/**
 * core/vouchers_a13.js
 * A13 Points Mall Voucher & Teacher QR Code Verification Module.
 * - Extends MathCoreBonus.PointsMall with voucher issuance, cloud sync (Google Sheet),
 *   QR payload generation/parsing, and anti-double-redemption teacher verification.
 * - On app.html (#screen-points): displays the student's redeemed vouchers (待用券) with
 *   a downloadable/shareable pending-verification QR Code modal.
 * - On teacher.html (#secMallApprove): provides live camera QR scanning, QR image upload
 *   decoding, manual code/URL verification, URL deep-link (?verify_voucher=...) handling,
 *   and a cloud-synced voucher list with one-click verification (核銷).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./config.js'),
      require('./bonus.js')
    );
  } else {
    root.VoucherA13 = factory(root.MathCoreConfig, root.MathCoreBonus);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function (CONFIG, BONUS) {
  'use strict';

  const VOUCHERS_KEY = 'MP_V2_MALL_VOUCHERS';
  const QR_GEN_CDN = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';
  const JSQR_CDN = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
  const _memFallback = {};

  function getBonus() {
    return (typeof window !== 'undefined' && window.MathCoreBonus) || BONUS || null;
  }

  function getConfig() {
    return (typeof window !== 'undefined' && window.MathCoreConfig) || CONFIG || null;
  }

  function getLocalJson(key, fallback) {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      }
    } catch (e) {}
    return _memFallback[key] !== undefined ? JSON.parse(JSON.stringify(_memFallback[key])) : fallback;
  }

  function setLocalJson(key, val) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(val));
        return;
      }
    } catch (e) {}
    _memFallback[key] = JSON.parse(JSON.stringify(val));
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getMacauDateStr(ts) {
    const b = getBonus();
    if (b && typeof b.getMacauDateParts === 'function') {
      return b.getMacauDateParts(ts).dateStr;
    }
    const d = new Date(Number(ts || Date.now()) + 8 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }

  function formatMacauDateTime(ts) {
    const n = Number(ts || 0);
    if (!n) return '—';
    try {
      return new Intl.DateTimeFormat('zh-Hant', {
        timeZone: 'Asia/Macau',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(n));
    } catch (e) {
      return new Date(n).toLocaleString();
    }
  }

  function loadExternalScript(src) {
    return new Promise(function (resolve) {
      if (typeof document === 'undefined' || !document.head) return resolve(false);
      const existing = document.querySelector('script[src="' + src + '"]');
      if (existing) {
        if (existing.dataset.loaded === '1') return resolve(true);
        existing.addEventListener('load', function () { resolve(true); }, { once: true });
        existing.addEventListener('error', function () { resolve(false); }, { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { s.dataset.loaded = '1'; resolve(true); };
      s.onerror = function () { resolve(false); };
      document.head.appendChild(s);
    });
  }

  function getCurrentStudentSession() {
    const sources = [];
    try { if (typeof sessionStorage !== 'undefined') sources.push(sessionStorage.getItem('MP_V2_SESSION')); } catch (e) {}
    try { if (typeof localStorage !== 'undefined') sources.push(localStorage.getItem('MP_V2_SESSION')); } catch (e) {}
    for (let i = 0; i < sources.length; i++) {
      if (!sources[i]) continue;
      try {
        const s = JSON.parse(sources[i]);
        if (s && s.classID && (s.studentID !== undefined && s.studentID !== null)) return s;
      } catch (e) {}
    }
    return null;
  }

  function getActiveBackendSession() {
    if (typeof window !== 'undefined' && window.MathCoreAuth && typeof window.MathCoreAuth.getBackendSession === 'function') {
      return window.MathCoreAuth.getBackendSession();
    }
    return null;
  }

  function hasApproveMallPerm() {
    const sess = getActiveBackendSession();
    if (!sess || !sess.token) return false;
    if (sess.role === 'teacher') return true;
    if (typeof window !== 'undefined' && window.MathCoreAuth && typeof window.MathCoreAuth.hasBackendPermission === 'function') {
      return window.MathCoreAuth.hasBackendPermission(sess, 'approve_mall');
    }
    return false;
  }

  function resolveStudentLabel(sid) {
    const normSid = String(sid || '').trim().toUpperCase();
    if (!normSid) return '未知學生';
    const sep = normSid.lastIndexOf('_');
    if (sep <= 0) return normSid;
    const cid = normSid.slice(0, sep);
    const seat = normSid.slice(sep + 1);
    let name = '';
    try {
      if (typeof window !== 'undefined' && typeof window.getStudentsByClass === 'function') {
        const list = window.getStudentsByClass(cid) || [];
        const found = list.find(function (s) { return String(s.id) === String(seat); });
        if (found && found.name) name = found.name;
      }
    } catch (e) {}
    return name ? (cid + ' 班 ' + seat + ' 號 ' + name) : (cid + ' 班 ' + seat + ' 號');
  }

  // =========================================================================
  // Core Voucher Data & Cloud Sync Engine
  // =========================================================================
  function getCatalog() {
    const b = getBonus();
    return (b && b.PointsMall && Array.isArray(b.PointsMall.CATALOG)) ? b.PointsMall.CATALOG : [];
  }

  function getItemDef(itemId) {
    return getCatalog().find(function (it) { return it.id === itemId; }) || null;
  }

  function isVoucherItem(itemId) {
    const def = getItemDef(itemId);
    return Boolean(def && def.targetType === 'mall_item');
  }

  function getItemTitle(itemId) {
    const def = getItemDef(itemId);
    return def ? ((def.meta && def.meta.itemTitle) || def.title) : String(itemId || '積分待用券');
  }

  function itemShortCode(itemId) {
    if (itemId === 'homework_pass') return 'HW';
    if (itemId === 'stationery_gift') return 'ST';
    const cleaned = String(itemId || 'IT').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    return cleaned.slice(0, 2) || 'IT';
  }

  function formatCompactSid(sid) {
    const s = String(sid || '').trim().toUpperCase();
    const idx = s.lastIndexOf('_');
    if (idx <= 0) return s.replace(/[^A-Z0-9]/g, '') || 'STU';
    const cid = s.slice(0, idx).replace(/[^A-Z0-9]/g, '');
    const seatRaw = s.slice(idx + 1).replace(/[^A-Z0-9]/g, '');
    const seat = /^\d+$/.test(seatRaw) ? seatRaw.padStart(2, '0') : seatRaw;
    return cid + seat;
  }

  function generateVoucherCode(sid, itemId, ts, deterministic) {
    const compactSid = formatCompactSid(sid);
    const shortItem = itemShortCode(itemId);
    const tsNum = Number(ts || Date.now());
    const ts36 = Math.max(0, Math.floor(tsNum)).toString(36).toUpperCase();
    if (deterministic) {
      return 'VCH-' + compactSid + '-' + shortItem + '-' + ts36;
    }
    const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
    return 'VCH-' + compactSid + '-' + shortItem + '-' + ts36.slice(-5) + rand;
  }

  function getVoucherMap() {
    const m = getLocalJson(VOUCHERS_KEY, {});
    return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
  }

  function saveVoucherMap(map) {
    setLocalJson(VOUCHERS_KEY, map || {});
  }

  function upsertVoucher(voucher) {
    if (!voucher || !voucher.voucherCode) return null;
    const code = String(voucher.voucherCode).trim().toUpperCase();
    const map = getVoucherMap();
    const existing = map[code] || {};
    const merged = Object.assign({}, existing, voucher, { voucherCode: code });
    if (existing.status === 'verified') {
      merged.status = 'verified';
      merged.verifiedAt = existing.verifiedAt || merged.verifiedAt || Date.now();
      merged.verifiedBy = existing.verifiedBy || merged.verifiedBy || 'teacher';
    }
    map[code] = merged;
    saveVoucherMap(map);
    return merged;
  }

  function syncLocalLedgerOrderStatus(sid, voucherCode, status, verifiedAt, verifiedBy) {
    try {
      const b = getBonus();
      if (!sid || !b || !b.PointsLedger) return;
      const normSid = String(sid).trim().toUpperCase();
      const key = b.PointsLedger._key(normSid);
      const ledger = b.PointsLedger.getLedger(normSid);
      if (!ledger || !Array.isArray(ledger.mallOrders) || !ledger.mallOrders.length) return;
      let changed = false;
      ledger.mallOrders.forEach(function (o) {
        if (o && (String(o.voucherCode || '').toUpperCase() === voucherCode || String(o.orderId || '').toUpperCase() === voucherCode)) {
          o.voucherCode = voucherCode;
          o.status = status;
          o.teacherStatus = status === 'verified' ? 'verified' : 'pending_approval';
          if (verifiedAt) o.verifiedAt = verifiedAt;
          if (verifiedBy) o.verifiedBy = verifiedBy;
          changed = true;
        }
      });
      if (changed) setLocalJson(key, ledger);
    } catch (e) {}
  }

  function collectAllVouchers() {
    const map = getVoucherMap();
    const resultByCode = {};
    Object.keys(map).forEach(function (k) {
      const v = map[k];
      if (!v || !v.voucherCode) return;
      const code = String(v.voucherCode).trim().toUpperCase();
      resultByCode[code] = Object.assign({}, v, { voucherCode: code });
    });

    // Also include legacy local PointsLedger mallOrders if not yet in MP_V2_MALL_VOUCHERS
    try {
      if (typeof localStorage !== 'undefined') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key || key.indexOf('MP_V2_POINTS_') !== 0 || key === 'MP_V2_POINTS_GLOBAL_MAP') continue;
          const sid = key.slice('MP_V2_POINTS_'.length).toUpperCase();
          const sep = sid.lastIndexOf('_');
          const cid = sep > 0 ? sid.slice(0, sep) : '';
          const stu = sep > 0 ? sid.slice(sep + 1) : sid;
          const ledger = getLocalJson(key, null);
          if (!ledger || !Array.isArray(ledger.mallOrders)) continue;
          ledger.mallOrders.forEach(function (o) {
            if (!o) return;
            const itemId = o.itemId || (String(o.itemTitle || '').indexOf('作業') !== -1 ? 'homework_pass' : (String(o.itemTitle || '').indexOf('文具') !== -1 ? 'stationery_gift' : 'mall_item'));
            const code = String(o.voucherCode || generateVoucherCode(sid, itemId, o.ts || Date.now(), true)).trim().toUpperCase();
            if (resultByCode[code]) return;
            const dup = Object.keys(resultByCode).some(function (ek) {
              const ev = resultByCode[ek];
              return ev.sid === sid && Math.abs(Number(ev.ts || 0) - Number(o.ts || 0)) < 15000 && Number(ev.cost || 0) === Number(o.cost || 0);
            });
            if (dup) return;
            const def = getItemDef(itemId);
            resultByCode[code] = {
              voucherCode: code,
              orderId: o.orderId || '',
              sid: sid,
              classID: cid,
              studentID: stu,
              itemId: itemId,
              itemTitle: o.itemTitle || getItemTitle(itemId),
              icon: def ? def.icon : '🎫',
              cost: Math.abs(Number(o.cost || 0)),
              dateStr: getMacauDateStr(o.ts || Date.now()),
              ts: Number(o.ts || 0),
              status: (o.status === 'verified' || o.teacherStatus === 'verified') ? 'verified' : 'pending',
              verifiedAt: o.verifiedAt || null,
              verifiedBy: o.verifiedBy || null,
            };
          });
        }
      }
    } catch (e) {}

    const list = Object.keys(resultByCode).map(function (k) { return resultByCode[k]; });
    list.sort(function (a, b) {
      const aP = a.status !== 'verified' ? 0 : 1;
      const bP = b.status !== 'verified' ? 0 : 1;
      if (aP !== bP) return aP - bP;
      return Number(b.ts || 0) - Number(a.ts || 0);
    });
    return list;
  }

  function getStudentVouchers(sid) {
    const normSid = String(sid || '').trim().toUpperCase();
    if (!normSid) return [];
    return collectAllVouchers().filter(function (v) {
      return String(v.sid || '').trim().toUpperCase() === normSid;
    });
  }

  function getVoucherByCode(voucherCode) {
    const code = String(voucherCode || '').trim().toUpperCase();
    if (!code) return null;
    return collectAllVouchers().find(function (v) {
      return String(v.voucherCode || '').toUpperCase() === code;
    }) || null;
  }

  function buildVoucherQrPayload(voucher, baseUrl) {
    const v = voucher || {};
    let teacherBase = 'https://fsnfs1.github.io/mathplatform/teacher.html';
    try {
      const rawBase = baseUrl || (typeof window !== 'undefined' && window.location && window.location.href ? window.location.href : '');
      if (rawBase && /^https?:\/\//i.test(rawBase)) {
        teacherBase = new URL('teacher.html', rawBase).href;
      }
    } catch (e) {}
    const params = new URLSearchParams();
    params.set('verify_voucher', String(v.voucherCode || '').trim().toUpperCase());
    if (v.sid) params.set('sid', String(v.sid).trim().toUpperCase());
    if (v.itemId) params.set('item', String(v.itemId));
    if (v.ts) params.set('ts', String(v.ts));
    return teacherBase + '?' + params.toString();
  }

  function parseVoucherQrInput(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return null;
    if (text.indexOf('verify_voucher=') !== -1) {
      try {
        const urlObj = /^https?:\/\//i.test(text) ? new URL(text) : new URL(text, 'https://example.local/');
        const code = String(urlObj.searchParams.get('verify_voucher') || '').trim().toUpperCase();
        if (code) {
          return {
            voucherCode: code,
            sid: String(urlObj.searchParams.get('sid') || '').trim().toUpperCase(),
            itemId: String(urlObj.searchParams.get('item') || '').trim(),
            ts: Number(urlObj.searchParams.get('ts') || 0) || 0,
          };
        }
      } catch (e) {}
    }
    if (text.charAt(0) === '{') {
      try {
        const parsed = JSON.parse(text);
        const code = String(parsed.voucherCode || parsed.code || '').trim().toUpperCase();
        if (code) {
          return {
            voucherCode: code,
            sid: String(parsed.sid || '').trim().toUpperCase(),
            itemId: String(parsed.itemId || parsed.item || '').trim(),
            ts: Number(parsed.ts || 0) || 0,
          };
        }
      } catch (e) {}
    }
    const match = text.toUpperCase().match(/VCH-[A-Z0-9-]+/);
    if (match) return { voucherCode: match[0], sid: '', itemId: '', ts: 0 };
    return { voucherCode: text.toUpperCase(), sid: '', itemId: '', ts: 0 };
  }

  function postSheetRow(cid, stu, dateID, score) {
    try {
      const cfg = getConfig();
      const formUrl = cfg && cfg.endpoints && cfg.endpoints.googleFormUrl;
      const f = cfg && cfg.endpoints && cfg.endpoints.formFields;
      if (!formUrl || !f || typeof fetch !== 'function') return;
      const body = new URLSearchParams();
      body.set(f.classID, String(cid || '').toUpperCase());
      body.set(f.studentID, String(stu || '0'));
      body.set(f.dateID, String(dateID || ''));
      body.set(f.score, String(score || ''));
      fetch(formUrl, {
        method: 'POST', mode: 'no-cors', keepalive: true,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }).catch(function () {});
    } catch (e) {}
  }

  function pushVoucherIssue(voucher) {
    if (!voucher || !voucher.voucherCode) return;
    postSheetRow(
      voucher.classID,
      voucher.studentID,
      'VOUCHER_ISSUE|' + voucher.voucherCode + '|I:' + (voucher.itemId || 'mall_item') + '|P:' + Math.round(voucher.cost || 0) + '|D:' + (voucher.dateStr || getMacauDateStr()) + '|T:' + Number(voucher.ts || Date.now()),
      'VOUCHER_ISSUE'
    );
  }

  function pushVoucherVerify(voucher) {
    if (!voucher || !voucher.voucherCode) return;
    const safeBy = String(voucher.verifiedBy || 'teacher').replace(/[|\s]+/g, '_').slice(0, 32);
    postSheetRow(
      voucher.classID || 'TEACHER',
      voucher.studentID || '0',
      'VOUCHER_VERIFY|' + voucher.voucherCode + '|I:' + (voucher.itemId || 'mall_item') + '|BY:' + safeBy + '|T:' + Number(voucher.verifiedAt || Date.now()),
      'VOUCHER_VERIFY'
    );
  }

  function verifyVoucher(voucherCode, teacherName, note, fallbackMeta) {
    const code = String(voucherCode || '').trim().toUpperCase();
    if (!code) return { ok: false, error: '請提供有效的待用券券碼。' };
    let target = getVoucherByCode(code);
    if (!target && fallbackMeta && fallbackMeta.sid) {
      const normSid = String(fallbackMeta.sid).trim().toUpperCase();
      const sep = normSid.lastIndexOf('_');
      const def = getItemDef(fallbackMeta.itemId);
      target = {
        voucherCode: code,
        orderId: '',
        sid: normSid,
        classID: sep > 0 ? normSid.slice(0, sep) : '',
        studentID: sep > 0 ? normSid.slice(sep + 1) : normSid,
        itemId: fallbackMeta.itemId || 'mall_item',
        itemTitle: getItemTitle(fallbackMeta.itemId),
        icon: def ? def.icon : '🎫',
        cost: def ? def.basePrice : 0,
        dateStr: getMacauDateStr(fallbackMeta.ts || Date.now()),
        ts: Number(fallbackMeta.ts || Date.now()),
        status: 'pending',
        verifiedAt: null,
        verifiedBy: null,
      };
    }
    if (!target) {
      return { ok: false, error: '查無此待用券（' + code + '），請先點擊「同步雲端待用券」後重試。' };
    }
    if (target.status === 'verified') {
      return {
        ok: false,
        alreadyVerified: true,
        error: '此待用券已於 ' + formatMacauDateTime(target.verifiedAt) + ' 核銷過，無法重複使用！',
        voucher: target,
      };
    }
    const verifyTs = Date.now();
    const verified = Object.assign({}, target, {
      status: 'verified',
      verifiedAt: verifyTs,
      verifiedBy: String(teacherName || 'teacher').trim() || 'teacher',
      verifyNote: String(note || '').trim(),
    });
    upsertVoucher(verified);
    syncLocalLedgerOrderStatus(verified.sid, code, 'verified', verifyTs, verified.verifiedBy);
    pushVoucherVerify(verified);
    return { ok: true, voucher: verified };
  }

  function syncRemoteVouchers() {
    const b = getBonus();
    if (!b || !b.GameBridge || typeof b.GameBridge._fetchSheetRows !== 'function') {
      return Promise.resolve(collectAllVouchers());
    }
    return b.GameBridge._fetchSheetRows().then(function (rows) {
      const remoteVouchers = {};
      const verifications = {};
      const issueMatches = [];

      (rows || []).forEach(function (r) {
        const did = String((r && r.dateID) || '');
        const cid = String((r && r.classID) || '').trim().toUpperCase();
        const stu = String((r && r.studentID) || '').trim();
        const rowTs = (r && r.Timestamp) ? (Date.parse(r.Timestamp) || 0) : 0;

        if (did.indexOf('VOUCHER_ISSUE|') === 0 && cid && stu) {
          const parts = did.split('|');
          const vCode = String(parts[1] || '').trim().toUpperCase();
          const im = did.match(/\|I:([^|]+)/);
          const pm = did.match(/\|P:(\d+)/);
          const dm = did.match(/\|D:(\d{4}-\d{2}-\d{2})/);
          const tm = did.match(/\|T:(\d+)/);
          const itemId = im ? im[1] : 'mall_item';
          const evTs = tm ? Number(tm[1]) : rowTs;
          const def = getItemDef(itemId);
          if (vCode) {
            const vObj = {
              voucherCode: vCode,
              orderId: '',
              sid: cid + '_' + stu,
              classID: cid,
              studentID: stu,
              itemId: itemId,
              itemTitle: getItemTitle(itemId),
              icon: def ? def.icon : '🎫',
              cost: pm ? Number(pm[1]) : (def ? def.basePrice : 0),
              dateStr: dm ? dm[1] : getMacauDateStr(evTs),
              ts: evTs,
              status: 'pending',
              verifiedAt: null,
              verifiedBy: null,
            };
            remoteVouchers[vCode] = vObj;
            issueMatches.push(vObj);
          }
        } else if (did.indexOf('VOUCHER_VERIFY|') === 0) {
          const parts = did.split('|');
          const vCode = String(parts[1] || '').trim().toUpperCase();
          if (vCode) {
            const im = did.match(/\|I:([^|]+)/);
            const bym = did.match(/\|BY:([^|]+)/);
            const tm = did.match(/\|T:(\d+)/);
            const vTs = tm ? Number(tm[1]) : rowTs;
            const prev = verifications[vCode];
            if (!prev || vTs >= (prev.verifiedAt || 0)) {
              verifications[vCode] = {
                voucherCode: vCode,
                itemId: im ? im[1] : '',
                verifiedBy: bym ? bym[1] : 'teacher',
                verifiedAt: vTs || Date.now(),
                classID: cid,
                studentID: stu,
              };
            }
          }
        }
      });

      // Second pass: pick up legacy MALL_REDEEM rows for mall_item that don't have a matching VOUCHER_ISSUE row
      (rows || []).forEach(function (r) {
        const did = String((r && r.dateID) || '');
        if (did.indexOf('MALL_REDEEM|') !== 0) return;
        const cid = String((r && r.classID) || '').trim().toUpperCase();
        const stu = String((r && r.studentID) || '').trim();
        if (!cid || !stu) return;
        const parts = did.split('|');
        const itemId = parts[1];
        if (!isVoucherItem(itemId)) return;
        const dm = did.match(/\|D:(\d{4}-\d{2}-\d{2})/);
        const pm = did.match(/\|P:(\d+)/);
        const vm = did.match(/\|V:([A-Za-z0-9_-]+)/);
        const tm = did.match(/\|T:(\d+)/);
        const rowTs = (r && r.Timestamp) ? (Date.parse(r.Timestamp) || 0) : 0;
        const evTs = tm ? Number(tm[1]) : rowTs;
        const evSid = cid + '_' + stu;

        const matchedIssue = issueMatches.some(function (iv) {
          return iv.sid === evSid && iv.itemId === itemId && Math.abs((iv.ts || 0) - evTs) < 15000;
        });
        if (matchedIssue) return;

        const vCode = vm ? vm[1].toUpperCase() : generateVoucherCode(evSid, itemId, evTs, true);
        if (remoteVouchers[vCode]) return;
        const def = getItemDef(itemId);
        remoteVouchers[vCode] = {
          voucherCode: vCode,
          orderId: '',
          sid: evSid,
          classID: cid,
          studentID: stu,
          itemId: itemId,
          itemTitle: getItemTitle(itemId),
          icon: def ? def.icon : '🎫',
          cost: pm ? Number(pm[1]) : (def ? def.basePrice : 0),
          dateStr: dm ? dm[1] : getMacauDateStr(evTs),
          ts: evTs,
          status: 'pending',
          verifiedAt: null,
          verifiedBy: null,
        };
      });

      const localMap = getVoucherMap();
      const merged = Object.assign({}, localMap);
      Object.keys(remoteVouchers).forEach(function (vCode) {
        const rv = remoteVouchers[vCode];
        const lv = merged[vCode];
        merged[vCode] = Object.assign({}, rv, lv && lv.status === 'verified' ? {
          status: 'verified',
          verifiedAt: lv.verifiedAt,
          verifiedBy: lv.verifiedBy,
          verifyNote: lv.verifyNote || '',
        } : {});
      });
      Object.keys(verifications).forEach(function (vCode) {
        const ver = verifications[vCode];
        if (merged[vCode]) {
          merged[vCode].status = 'verified';
          merged[vCode].verifiedAt = ver.verifiedAt || merged[vCode].verifiedAt || Date.now();
          merged[vCode].verifiedBy = ver.verifiedBy || merged[vCode].verifiedBy || 'teacher';
          syncLocalLedgerOrderStatus(merged[vCode].sid, vCode, 'verified', merged[vCode].verifiedAt, merged[vCode].verifiedBy);
        } else if (ver.classID && ver.studentID) {
          const def = getItemDef(ver.itemId);
          merged[vCode] = {
            voucherCode: vCode,
            orderId: '',
            sid: ver.classID + '_' + ver.studentID,
            classID: ver.classID,
            studentID: ver.studentID,
            itemId: ver.itemId || 'mall_item',
            itemTitle: getItemTitle(ver.itemId),
            icon: def ? def.icon : '🎫',
            cost: def ? def.basePrice : 0,
            dateStr: getMacauDateStr(ver.verifiedAt || Date.now()),
            ts: ver.verifiedAt || Date.now(),
            status: 'verified',
            verifiedAt: ver.verifiedAt || Date.now(),
            verifiedBy: ver.verifiedBy || 'teacher',
          };
        }
      });
      saveVoucherMap(merged);
      return collectAllVouchers();
    }).catch(function () {
      return collectAllVouchers();
    });
  }

  // Attach voucher methods & hooks onto MathCoreBonus.PointsMall
  function installPointsMallHooks() {
    const b = getBonus();
    if (!b || !b.PointsMall || b.PointsMall.__voucherA13Hooked) return;
    const PM = b.PointsMall;
    PM.__voucherA13Hooked = true;
    PM.isVoucherItem = isVoucherItem;
    PM.generateVoucherCode = generateVoucherCode;
    PM.getAllVouchers = collectAllVouchers;
    PM.getStudentVouchers = getStudentVouchers;
    PM.getVoucherByCode = getVoucherByCode;
    PM.buildVoucherQrPayload = buildVoucherQrPayload;
    PM.parseVoucherQrInput = parseVoucherQrInput;
    PM.verifyVoucher = verifyVoucher;
    PM.syncRemoteVouchers = syncRemoteVouchers;

    const origRedeem = PM.redeemItem.bind(PM);
    PM.redeemItem = function (sid, itemId, nowTs) {
      const res = origRedeem(sid, itemId, nowTs);
      if (res && res.ok && res.item && res.item.targetType === 'mall_item') {
        const redeemTs = (res.entry && res.entry.ts) || Date.now();
        const normSid = String(sid || '').trim().toUpperCase();
        const sep = normSid.lastIndexOf('_');
        const cid = sep > 0 ? normSid.slice(0, sep) : '';
        const stu = sep > 0 ? normSid.slice(sep + 1) : normSid;
        const vCode = generateVoucherCode(normSid, res.item.id, redeemTs, false);
        const created = upsertVoucher({
          voucherCode: vCode,
          orderId: (res.entry && res.entry.id) || '',
          sid: normSid,
          classID: cid,
          studentID: stu,
          itemId: res.item.id,
          itemTitle: (res.item.meta && res.item.meta.itemTitle) || res.item.title,
          icon: res.item.icon || '🎫',
          cost: res.paidPrice || res.item.currentPrice || res.item.basePrice,
          dateStr: getMacauDateStr(nowTs || redeemTs),
          ts: redeemTs,
          status: 'pending',
          verifiedAt: null,
          verifiedBy: null,
        });
        syncLocalLedgerOrderStatus(normSid, vCode, 'pending', null, null);
        pushVoucherIssue(created);
        res.voucher = created;
      }
      return res;
    };

    const origSync = PM.syncRemoteInventory.bind(PM);
    PM.syncRemoteInventory = function (nowTs) {
      return Promise.all([origSync(nowTs), syncRemoteVouchers()]).then(function (arr) {
        return arr[0];
      });
    };
  }

  // =========================================================================
  // Student A13 UI (app.html -> #screen-points)
  // =========================================================================
  let activeStudentModalCode = '';

  function ensureStudentVoucherDom() {
    if (typeof document === 'undefined') return false;
    const screen = document.getElementById('screen-points');
    if (!screen) return false;
    if (!document.getElementById('pointsVouchersSection')) {
      const historyBox = document.getElementById('pointsHistoryBox');
      const anchor = historyBox ? historyBox.previousElementSibling : null;
      const section = document.createElement('div');
      section.id = 'pointsVouchersSection';
      section.className = 'mb-4 pt-3 border-top';
      section.innerHTML =
        '<div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">' +
          '<div class="d-flex align-items-center gap-2 flex-wrap">' +
            '<h6 class="fw-bold mb-0">🎫 我的待用券（已兌換商品）</h6>' +
            '<span id="pointsVouchersSummaryBadge" class="badge bg-warning-subtle text-dark border border-warning-subtle">載入中...</span>' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-outline-secondary" onclick="VoucherA13.refreshStudentVouchers(false)">🔄 同步核銷狀態</button>' +
        '</div>' +
        '<div class="small text-muted mb-2">兌換實體／作業免做等商品後，待用券會顯示於此；使用時請點擊「出示 / 發送待驗證 QR Code」，將 QR Code 圖片或核銷連結發給老師核銷。</div>' +
        '<div id="pointsVouchersBox" class="row g-2"></div>';
      if (anchor && anchor.parentNode) {
        anchor.parentNode.insertBefore(section, anchor);
      } else {
        const card = screen.querySelector('.card') || screen;
        card.appendChild(section);
      }
    }

    if (!document.getElementById('modalVoucherQr')) {
      const modal = document.createElement('div');
      modal.id = 'modalVoucherQr';
      modal.className = 'modal-backdrop-custom';
      modal.innerHTML =
        '<div class="modal-box" style="max-width:440px;">' +
          '<div class="d-flex justify-content-between align-items-center mb-2">' +
            '<h5 class="fw-bold mb-0">🎫 待用券待驗證 QR Code</h5>' +
            '<span id="voucherQrStatusBadge" class="badge bg-warning text-dark">🟡 待老師核銷</span>' +
          '</div>' +
          '<div id="voucherQrMetaInfo" class="small text-muted mb-2"></div>' +
          '<div class="text-center p-3 bg-light border rounded-3 mb-2">' +
            '<canvas id="voucherQrCanvas" style="max-width:100%;height:auto;border-radius:8px;box-shadow:0 2px 8px rgba(15,23,42,0.08);"></canvas>' +
            '<div id="voucherQrFallbackText" class="small text-danger mt-2 d-none"></div>' +
          '</div>' +
          '<div class="small bg-warning-subtle border border-warning-subtle rounded p-2 mb-3">' +
            '<strong>使用方式：</strong>請向老師出示此 QR Code，或點擊下方「<strong>💾 下載 QR 圖片</strong>」／「<strong>📋 複製核銷連結</strong>」傳送給老師，由老師於教師後台核銷。' +
          '</div>' +
          '<div id="voucherQrVerifyInfo" class="alert alert-success py-2 small d-none mb-2"></div>' +
          '<div class="d-grid gap-2">' +
            '<button type="button" class="btn btn-primary fw-bold" onclick="VoucherA13.downloadStudentQrImage()">💾 下載 QR Code 圖片（發給老師）</button>' +
            '<div class="d-flex gap-2">' +
              '<button type="button" class="btn btn-outline-primary btn-sm flex-grow-1 fw-semibold" onclick="VoucherA13.copyStudentVerifyLink()">📋 複製核銷連結與券碼</button>' +
              '<button type="button" class="btn btn-outline-success btn-sm flex-grow-1 fw-semibold" onclick="VoucherA13.refreshStudentVouchers(true)">🔄 檢查老師核銷狀態</button>' +
            '</div>' +
            '<button type="button" class="btn btn-outline-secondary btn-sm" onclick="VoucherA13.closeStudentQrModal()">關閉</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(modal);
    }
    return true;
  }

  function renderStudentVouchers() {
    if (!ensureStudentVoucherDom()) return;
    const sess = getCurrentStudentSession();
    const box = document.getElementById('pointsVouchersBox');
    const badge = document.getElementById('pointsVouchersSummaryBadge');
    if (!sess || !box) return;
    const sid = String(sess.classID).toUpperCase() + '_' + String(sess.studentID);
    const list = getStudentVouchers(sid);
    const pendingCount = list.filter(function (v) { return v.status !== 'verified'; }).length;
    const verifiedCount = list.length - pendingCount;
    if (badge) {
      badge.className = pendingCount > 0 ? 'badge bg-warning text-dark' : 'badge bg-light text-secondary border';
      badge.textContent = '待使用 ' + pendingCount + ' 張 · 已核銷 ' + verifiedCount + ' 張';
    }
    if (!list.length) {
      box.innerHTML = '<div class="col-12"><div class="text-muted small border rounded p-3 bg-light">尚無已兌換的待用券。兌換「免做一次基礎作業券」或「數學榮譽文具禮包」後，待用券與待驗證 QR Code 會顯示於此。</div></div>';
      return;
    }
    box.innerHTML = list.map(function (v) {
      const isVerified = v.status === 'verified';
      const borderCls = isVerified ? 'border-success-subtle bg-light' : 'border-warning bg-white shadow-sm';
      const statusBadge = isVerified
        ? '<span class="badge bg-success">✅ 已核銷</span>'
        : '<span class="badge bg-warning text-dark">🟡 待老師核銷</span>';
      const verifyLine = isVerified
        ? '<div class="text-success mt-1" style="font-size:11px;">核銷時間：' + esc(formatMacauDateTime(v.verifiedAt)) + '（' + esc(v.verifiedBy || '老師') + '）</div>'
        : '<div class="text-muted mt-1" style="font-size:11px;">需使用時請出示或傳送 QR Code 給老師核銷</div>';
      const actionBtn = isVerified
        ? '<button type="button" class="btn btn-sm btn-outline-success w-100 mt-2" onclick="VoucherA13.openStudentQrModal(\'' + esc(v.voucherCode) + '\')">查看已核銷憑證</button>'
        : '<button type="button" class="btn btn-sm btn-warning text-dark w-100 mt-2 fw-bold" onclick="VoucherA13.openStudentQrModal(\'' + esc(v.voucherCode) + '\')">📱 出示 / 發送待驗證 QR Code</button>';
      return (
        '<div class="col-12 col-md-6">' +
          '<div class="border rounded p-3 h-100 d-flex flex-column justify-content-between ' + borderCls + '">' +
            '<div>' +
              '<div class="d-flex justify-content-between align-items-start gap-2">' +
                '<div class="fw-bold small">' + esc(v.icon || '🎫') + ' ' + esc(v.itemTitle || '積分待用券') + '</div>' +
                statusBadge +
              '</div>' +
              '<div class="mt-1 small">' +
                '<span class="badge bg-light text-dark border font-monospace">' + esc(v.voucherCode) + '</span>' +
                '<span class="text-muted ms-1" style="font-size:11px;">' + esc(v.dateStr || '') + ' · 💎 ' + Number(v.cost || 0) + ' 積分</span>' +
              '</div>' +
              verifyLine +
            '</div>' +
            actionBtn +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function drawVoucherQrCard(canvas, voucher, qrUrl) {
    if (!canvas || !voucher || typeof window.qrcode !== 'function') return false;
    const qr = window.qrcode(0, 'M');
    qr.addData(qrUrl);
    qr.make();
    const modCount = qr.getModuleCount();
    const qrSize = 220;
    const padX = 24;
    const headerH = 74;
    const footerH = 66;
    const width = qrSize + padX * 2;
    const height = headerH + qrSize + footerH;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';

    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = voucher.status === 'verified' ? '#198754' : '#0f172a';
    ctx.fillRect(0, 0, width, 34);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(voucher.status === 'verified' ? '✅ A13 待用券（已核銷）' : '🎫 A13 積分商城待驗證憑證', width / 2, 22);

    const sess = getCurrentStudentSession();
    const stuLabel = sess
      ? (sess.classID + ' 班 ' + sess.studentID + ' 號 ' + (sess.name || '')).trim()
      : resolveStudentLabel(voucher.sid);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
    ctx.fillText(String(voucher.itemTitle || '積分待用券').slice(0, 22), width / 2, 52);
    ctx.fillStyle = '#475569';
    ctx.font = '12px system-ui, -apple-system, sans-serif';
    ctx.fillText(stuLabel, width / 2, 68);

    const cell = qrSize / modCount;
    ctx.fillStyle = voucher.status === 'verified' ? '#64748b' : '#0f172a';
    for (let r = 0; r < modCount; r++) {
      for (let c = 0; c < modCount; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(padX + Math.floor(c * cell), headerH + Math.floor(r * cell), Math.ceil(cell), Math.ceil(cell));
        }
      }
    }

    if (voucher.status === 'verified') {
      ctx.save();
      ctx.translate(width / 2, headerH + qrSize / 2);
      ctx.rotate(-0.22);
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.fillRect(-72, -22, 144, 44);
      ctx.strokeStyle = '#198754';
      ctx.lineWidth = 3;
      ctx.strokeRect(-72, -22, 144, 44);
      ctx.fillStyle = '#198754';
      ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
      ctx.fillText('已 核 銷', 0, 7);
      ctx.restore();
    }

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(voucher.voucherCode, width / 2, headerH + qrSize + 24);
    ctx.fillStyle = '#64748b';
    ctx.font = '11px system-ui, -apple-system, sans-serif';
    ctx.fillText('請由老師掃描或於教師後台核銷', width / 2, headerH + qrSize + 44);
    return true;
  }

  function openStudentQrModal(voucherCode) {
    ensureStudentVoucherDom();
    const v = getVoucherByCode(voucherCode);
    if (!v) {
      alert('找不到此待用券資料，請先同步核銷狀態。');
      return;
    }
    activeStudentModalCode = v.voucherCode;
    const isVerified = v.status === 'verified';
    const badge = document.getElementById('voucherQrStatusBadge');
    const metaEl = document.getElementById('voucherQrMetaInfo');
    const verifyInfo = document.getElementById('voucherQrVerifyInfo');
    const fallbackEl = document.getElementById('voucherQrFallbackText');
    const canvas = document.getElementById('voucherQrCanvas');

    if (badge) {
      badge.className = isVerified ? 'badge bg-success' : 'badge bg-warning text-dark';
      badge.textContent = isVerified ? '✅ 已核銷' : '🟡 待老師核銷';
    }
    if (metaEl) {
      metaEl.innerHTML = '<strong>' + esc(v.icon || '🎫') + ' ' + esc(v.itemTitle || '積分待用券') + '</strong><br>券碼：<code class="fw-bold">' + esc(v.voucherCode) + '</code> · 兌換日期：' + esc(v.dateStr || '—');
    }
    if (verifyInfo) {
      if (isVerified) {
        verifyInfo.classList.remove('d-none');
        verifyInfo.innerHTML = '✅ 此待用券已於 <strong>' + esc(formatMacauDateTime(v.verifiedAt)) + '</strong> 由 <strong>' + esc(v.verifiedBy || '老師') + '</strong> 核銷完成。';
      } else {
        verifyInfo.classList.add('d-none');
        verifyInfo.innerHTML = '';
      }
    }

    const modal = document.getElementById('modalVoucherQr');
    if (modal) modal.classList.add('show');

    const qrUrl = buildVoucherQrPayload(v);
    const renderCanvas = function () {
      const ok = drawVoucherQrCard(canvas, v, qrUrl);
      if (fallbackEl) {
        if (!ok) {
          fallbackEl.classList.remove('d-none');
          fallbackEl.textContent = 'QR Code 模組載入中或離線，可點擊「複製核銷連結與券碼」傳給老師：' + v.voucherCode;
        } else {
          fallbackEl.classList.add('d-none');
          fallbackEl.textContent = '';
        }
      }
    };
    if (typeof window.qrcode === 'function') {
      renderCanvas();
    } else {
      loadExternalScript(QR_GEN_CDN).then(renderCanvas);
    }
  }

  function closeStudentQrModal() {
    const modal = document.getElementById('modalVoucherQr');
    if (modal) modal.classList.remove('show');
  }

  function downloadStudentQrImage() {
    const canvas = document.getElementById('voucherQrCanvas');
    if (!canvas || !activeStudentModalCode) return;
    try {
      const link = document.createElement('a');
      link.download = 'voucher_' + activeStudentModalCode + '.png';
      link.href = canvas.toDataURL('image/png');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (e) {
      alert('下載失敗，請直接截圖此 QR Code 傳送給老師。');
    }
  }

  function copyStudentVerifyLink() {
    if (!activeStudentModalCode) return;
    const v = getVoucherByCode(activeStudentModalCode);
    if (!v) return;
    const url = buildVoucherQrPayload(v);
    const sess = getCurrentStudentSession();
    const stuName = sess ? (sess.classID + '班 ' + sess.studentID + '號 ' + (sess.name || '')).trim() : resolveStudentLabel(v.sid);
    const text = '【A13待用券核銷】' + stuName + '｜' + v.itemTitle + '｜券碼：' + v.voucherCode + '\n老師核銷連結：' + url;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(function () {
        alert('✅ 已複製待用券核銷連結與券碼，請直接貼上傳送給老師！');
      }).catch(function () {
        window.prompt('請複製以下核銷資訊傳送給老師：', text);
      });
    } else {
      window.prompt('請複製以下核銷資訊傳送給老師：', text);
    }
  }

  function refreshStudentVouchers(fromModal) {
    syncRemoteVouchers().then(function () {
      renderStudentVouchers();
      if (fromModal && activeStudentModalCode) {
        openStudentQrModal(activeStudentModalCode);
        const v = getVoucherByCode(activeStudentModalCode);
        if (v && v.status === 'verified') {
          alert('✅ 狀態已更新：此待用券已由老師核銷完成！');
        } else {
          alert('🔄 已同步雲端狀態：目前仍為「待老師核銷」。');
        }
      }
    }).catch(function () {});
  }

  function initStudentPage() {
    if (typeof document === 'undefined' || !document.getElementById('screen-points')) return;
    ensureStudentVoucherDom();
    loadExternalScript(QR_GEN_CDN);

    // Wrap AppUI.openPointsApp & AppUI.redeemMallItem
    if (window.AppUI && !window.AppUI.__voucherA13Wrapped) {
      window.AppUI.__voucherA13Wrapped = true;
      if (typeof window.AppUI.openPointsApp === 'function') {
        const origOpen = window.AppUI.openPointsApp;
        window.AppUI.openPointsApp = function () {
          const ret = origOpen.apply(this, arguments);
          renderStudentVouchers();
          syncRemoteVouchers().then(renderStudentVouchers).catch(function () {});
          return ret;
        };
      }
      if (typeof window.AppUI.redeemMallItem === 'function') {
        const origRedeemUi = window.AppUI.redeemMallItem;
        window.AppUI.redeemMallItem = function (itemId) {
          const sess = getCurrentStudentSession();
          const sid = sess ? (String(sess.classID).toUpperCase() + '_' + String(sess.studentID)) : '';
          const beforeCodes = {};
          if (sid) getStudentVouchers(sid).forEach(function (v) { beforeCodes[v.voucherCode] = true; });
          const ret = origRedeemUi.apply(this, arguments);
          renderStudentVouchers();
          if (sid && isVoucherItem(itemId)) {
            const newlyCreated = getStudentVouchers(sid).find(function (v) { return !beforeCodes[v.voucherCode]; });
            if (newlyCreated) {
              openStudentQrModal(newlyCreated.voucherCode);
            }
          }
          return ret;
        };
      }
    }

    // Observe #screen-points becoming active
    const screen = document.getElementById('screen-points');
    if (screen && typeof MutationObserver === 'function') {
      const obs = new MutationObserver(function () {
        if (screen.classList.contains('active')) {
          renderStudentVouchers();
          syncRemoteVouchers().then(renderStudentVouchers).catch(function () {});
        }
      });
      obs.observe(screen, { attributes: true, attributeFilter: ['class'] });
      if (screen.classList.contains('active')) {
        renderStudentVouchers();
        syncRemoteVouchers().then(renderStudentVouchers).catch(function () {});
      }
    }
  }

  // =========================================================================
  // Teacher Verification UI (teacher.html -> #secMallApprove)
  // =========================================================================
  let pendingUrlVoucher = null;
  let activeVerifyMeta = null;
  let scanStream = null;
  let scanRaf = 0;

  function parsePendingVoucherFromUrl() {
    try {
      if (typeof window === 'undefined' || !window.location) return null;
      const qs = new URLSearchParams(window.location.search || '');
      const code = String(qs.get('verify_voucher') || '').trim().toUpperCase();
      if (!code) return null;
      return {
        voucherCode: code,
        sid: String(qs.get('sid') || '').trim().toUpperCase(),
        itemId: String(qs.get('item') || '').trim(),
        ts: Number(qs.get('ts') || 0) || 0,
      };
    } catch (e) {
      return null;
    }
  }

  function ensureTeacherVoucherDom() {
    if (typeof document === 'undefined') return false;
    const sec = document.getElementById('secMallApprove');
    if (!sec) return false;
    const card = sec.querySelector('.section-card');
    if (!card || card.dataset.voucherA13Upgraded === '1') return true;
    card.dataset.voucherA13Upgraded = '1';
    card.innerHTML =
      '<div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">' +
        '<h5 class="fw-bold mb-0">🛍️ A13 待用券 QR 核銷 & 商城審核</h5>' +
        '<button type="button" class="btn btn-sm btn-outline-primary" onclick="VoucherA13.syncTeacherVouchers(true)">🔄 同步雲端待用券</button>' +
      '</div>' +
      '<p class="text-muted small mb-2">掃描學生出示的 QR Code、上傳學生發來的 QR 圖片，或輸入券碼／貼上核銷連結即可查詢並核銷。</p>' +
      '<div class="d-flex flex-wrap gap-2 mb-2">' +
        '<button id="btnStartVoucherScan" type="button" class="btn btn-sm btn-dark fw-semibold" onclick="VoucherA13.startTeacherScanner()">📷 掃描 QR Code</button>' +
        '<button id="btnStopVoucherScan" type="button" class="btn btn-sm btn-outline-danger d-none" onclick="VoucherA13.stopTeacherScanner()">⏹️ 停止掃描</button>' +
        '<label class="btn btn-sm btn-outline-secondary mb-0 fw-semibold" style="cursor:pointer;">' +
          '🖼️ 上傳 QR 圖片核銷' +
          '<input id="voucherQrFileInput" type="file" accept="image/*" class="d-none" onchange="VoucherA13.handleTeacherImageUpload(event)" />' +
        '</label>' +
      '</div>' +
      '<div class="input-group input-group-sm mb-2">' +
        '<input id="voucherCodeInput" type="text" class="form-control" placeholder="輸入券碼（如 VCH-4C01-...）或貼上學生發來的核銷連結" />' +
        '<button type="button" class="btn btn-primary fw-semibold" onclick="VoucherA13.lookupTeacherVoucherManual()">🔍 查詢核銷</button>' +
      '</div>' +
      '<div id="voucherScannerWrap" class="d-none mb-2 p-2 bg-dark rounded text-center">' +
        '<video id="voucherScannerVideo" playsinline muted style="width:100%;max-height:220px;border-radius:6px;object-fit:cover;"></video>' +
        '<canvas id="voucherScannerCanvas" class="d-none"></canvas>' +
        '<div class="small text-light mt-1">請將學生的待用券 QR Code 對準鏡頭...</div>' +
      '</div>' +
      '<div id="voucherVerifyCard" class="d-none border border-2 border-warning rounded-3 p-3 bg-warning-subtle mb-3"></div>' +
      '<div class="d-flex justify-content-between align-items-center mb-1">' +
        '<span class="small fw-bold text-secondary">🎫 全校雲端待用券清單</span>' +
        '<span id="teacherVoucherCountBadge" class="badge bg-light text-secondary border">0 張</span>' +
      '</div>' +
      '<div id="teacherMallList" class="small" style="max-height:320px;overflow-y:auto;"></div>';
    return true;
  }

  function renderTeacherVoucherList() {
    if (!ensureTeacherVoucherDom()) return;
    const box = document.getElementById('teacherMallList');
    const countBadge = document.getElementById('teacherVoucherCountBadge');
    if (!box) return;
    const vouchers = collectAllVouchers();
    const pendingCount = vouchers.filter(function (v) { return v.status !== 'verified'; }).length;
    if (countBadge) {
      countBadge.className = pendingCount > 0 ? 'badge bg-warning text-dark' : 'badge bg-light text-secondary border';
      countBadge.textContent = '待核銷 ' + pendingCount + ' / 共 ' + vouchers.length + ' 張';
    }
    if (!vouchers.length) {
      box.innerHTML = '<div class="text-muted">目前沒有待核銷或已兌換的積分商城待用券（可點擊上方「同步雲端待用券」重新載入）。</div>';
      return;
    }
    box.innerHTML = vouchers.map(function (v) {
      const isVerified = v.status === 'verified';
      const stuLabel = resolveStudentLabel(v.sid);
      return (
        '<div class="d-flex justify-content-between align-items-center gap-2 border-bottom py-2">' +
          '<div>' +
            '<div><strong>' + esc(stuLabel) + '</strong> 兌換 <strong>' + esc(v.icon || '🎫') + ' ' + esc(v.itemTitle || '積分待用券') + '</strong> <span class="text-muted">(' + Number(v.cost || 0) + '積分)</span></div>' +
            '<div class="text-muted" style="font-size:11px;">券碼：<code class="text-dark">' + esc(v.voucherCode) + '</code> · ' + esc(v.dateStr || '—') +
              (isVerified ? (' · ✅ ' + esc(formatMacauDateTime(v.verifiedAt)) + ' (' + esc(v.verifiedBy || '老師') + ')') : '') +
            '</div>' +
          '</div>' +
          (isVerified
            ? '<span class="badge bg-success flex-shrink-0">✅ 已核銷</span>'
            : '<button type="button" class="btn btn-sm btn-success fw-bold flex-shrink-0" onclick="VoucherA13.inspectTeacherVoucher(\'' + esc(v.voucherCode) + '\')">✅ 核銷</button>') +
        '</div>'
      );
    }).join('');
  }

  function renderTeacherVerifyCard(voucherCode, fallbackMeta) {
    ensureTeacherVoucherDom();
    const card = document.getElementById('voucherVerifyCard');
    if (!card) return;
    const code = String(voucherCode || '').trim().toUpperCase();
    if (!code) {
      card.classList.add('d-none');
      card.innerHTML = '';
      activeVerifyMeta = null;
      return;
    }
    const v = getVoucherByCode(code);
    const fb = fallbackMeta || {};
    activeVerifyMeta = Object.assign({ voucherCode: code }, fb);

    if (!v && !fb.sid) {
      card.className = 'border border-2 border-danger rounded-3 p-3 bg-danger-subtle mb-3';
      card.innerHTML =
        '<div class="d-flex justify-content-between align-items-center mb-1">' +
          '<strong class="text-danger">❌ 查無此待用券</strong>' +
          '<button type="button" class="btn-close btn-sm" onclick="VoucherA13.clearTeacherVerifyCard()"></button>' +
        '</div>' +
        '<div class="small">券碼 <code>' + esc(code) + '</code> 尚未在雲端紀錄中找到，請先點擊「🔄 同步雲端待用券」後再試。</div>';
      return;
    }

    const display = v || {
      voucherCode: code,
      sid: fb.sid || '',
      itemId: fb.itemId || 'mall_item',
      itemTitle: getItemTitle(fb.itemId),
      icon: (getItemDef(fb.itemId) || {}).icon || '🎫',
      cost: 0,
      dateStr: getMacauDateStr(fb.ts || Date.now()),
      ts: fb.ts || Date.now(),
      status: 'pending',
      isFallbackPreview: true,
    };
    const isVerified = display.status === 'verified';
    const stuLabel = resolveStudentLabel(display.sid);
    card.className = isVerified
      ? 'border border-2 border-success rounded-3 p-3 bg-success-subtle mb-3'
      : 'border border-2 border-warning rounded-3 p-3 bg-warning-subtle mb-3';
    card.innerHTML =
      '<div class="d-flex justify-content-between align-items-start gap-2 mb-2">' +
        '<div>' +
          '<div class="fw-bold">' + esc(display.icon || '🎫') + ' ' + esc(display.itemTitle || '積分待用券') + '</div>' +
          '<div class="small text-dark">學生：<strong>' + esc(stuLabel) + '</strong>（' + esc(display.sid || '—') + '）</div>' +
          '<div class="small text-muted">券碼：<code class="fw-bold text-dark">' + esc(display.voucherCode) + '</code> · 兌換日期：' + esc(display.dateStr || '—') + '</div>' +
          (display.isFallbackPreview ? '<div class="small text-warning-emphasis mt-1">ℹ️ 此券為剛兌換之即時 QR 憑證，核銷後將直接寫入雲端 Google Sheet。</div>' : '') +
        '</div>' +
        '<div class="d-flex align-items-center gap-1">' +
          '<span class="badge ' + (isVerified ? 'bg-success' : 'bg-warning text-dark') + '">' + (isVerified ? '✅ 已核銷' : '🟡 待核銷') + '</span>' +
          '<button type="button" class="btn-close btn-sm" onclick="VoucherA13.clearTeacherVerifyCard()"></button>' +
        '</div>' +
      '</div>' +
      (isVerified
        ? '<div class="small text-success fw-semibold">✅ 已於 ' + esc(formatMacauDateTime(display.verifiedAt)) + ' 由 ' + esc(display.verifiedBy || '老師') + ' 完成核銷，不可重複使用。</div>'
        : '<div class="d-flex gap-2">' +
            '<button type="button" class="btn btn-sm btn-success fw-bold flex-grow-1" onclick="VoucherA13.confirmTeacherVerify(\'' + esc(display.voucherCode) + '\')">✅ 確認核銷此待用券</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" onclick="VoucherA13.clearTeacherVerifyCard()">取消</button>' +
          '</div>');
  }

  function clearTeacherVerifyCard() {
    renderTeacherVerifyCard('', null);
  }

  function inspectTeacherVoucher(rawInput, extraMeta) {
    if (!hasApproveMallPerm()) {
      alert('您沒有「商城審核 / 核銷」權限。');
      return;
    }
    const parsed = parseVoucherQrInput(rawInput);
    if (!parsed || !parsed.voucherCode) {
      alert('請輸入有效的待用券券碼或核銷連結。');
      return;
    }
    const merged = Object.assign({}, parsed, extraMeta || {});
    const inp = document.getElementById('voucherCodeInput');
    if (inp) inp.value = merged.voucherCode;
    renderTeacherVerifyCard(merged.voucherCode, merged);
  }

  function lookupTeacherVoucherManual() {
    const inp = document.getElementById('voucherCodeInput');
    const val = inp ? inp.value.trim() : '';
    if (!val) {
      alert('請先輸入待用券券碼或貼上學生發來的核銷連結。');
      return;
    }
    inspectTeacherVoucher(val);
  }

  function confirmTeacherVerify(voucherCode) {
    if (!hasApproveMallPerm()) {
      alert('您沒有「商城審核 / 核銷」權限。');
      return;
    }
    const sess = getActiveBackendSession();
    const actor = sess
      ? (sess.role === 'teacher' ? (sess.username || 'teacher') : (sess.classID + '_' + sess.studentID + '_' + (sess.name || 'rep')))
      : 'teacher';
    const fb = (activeVerifyMeta && activeVerifyMeta.voucherCode === String(voucherCode).toUpperCase()) ? activeVerifyMeta : null;
    const res = verifyVoucher(voucherCode, actor, '', fb);
    if (!res.ok) {
      alert('⚠️ ' + (res.error || '核銷失敗'));
      renderTeacherVerifyCard(voucherCode, fb);
      renderTeacherVoucherList();
      return;
    }
    alert('✅ 核銷成功！\n學生：' + resolveStudentLabel(res.voucher.sid) + '\n商品：' + res.voucher.itemTitle + '\n券碼：' + res.voucher.voucherCode + '\n已同步寫入雲端 Google Sheet。');
    renderTeacherVerifyCard(voucherCode, fb);
    renderTeacherVoucherList();
  }

  function syncTeacherVouchers(showAlert) {
    return syncRemoteVouchers().then(function (all) {
      renderTeacherVoucherList();
      if (activeVerifyMeta && activeVerifyMeta.voucherCode) {
        renderTeacherVerifyCard(activeVerifyMeta.voucherCode, activeVerifyMeta);
      }
      if (showAlert) {
        const pending = all.filter(function (v) { return v.status !== 'verified'; }).length;
        alert('🔄 雲端待用券同步完成！共 ' + all.length + ' 張（待核銷 ' + pending + ' 張，已核銷 ' + (all.length - pending) + ' 張）。');
      }
      return all;
    }).catch(function () {
      renderTeacherVoucherList();
      return [];
    });
  }

  function stopTeacherScanner() {
    if (scanRaf) { cancelAnimationFrame(scanRaf); scanRaf = 0; }
    if (scanStream) {
      scanStream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
      scanStream = null;
    }
    const wrap = document.getElementById('voucherScannerWrap');
    const btnStart = document.getElementById('btnStartVoucherScan');
    const btnStop = document.getElementById('btnStopVoucherScan');
    if (wrap) wrap.classList.add('d-none');
    if (btnStart) btnStart.classList.remove('d-none');
    if (btnStop) btnStop.classList.add('d-none');
  }

  async function startTeacherScanner() {
    if (!hasApproveMallPerm()) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      alert('目前瀏覽器不支援相機掃碼，請使用「🖼️ 上傳 QR 圖片核銷」或手動輸入券碼。');
      return;
    }
    if (typeof window.jsQR !== 'function') {
      await loadExternalScript(JSQR_CDN);
    }
    if (typeof window.jsQR !== 'function') {
      alert('QR 掃碼解碼模組尚未載入，請檢查網路連線或手動輸入券碼。');
      return;
    }
    stopTeacherScanner();
    try {
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const wrap = document.getElementById('voucherScannerWrap');
      const video = document.getElementById('voucherScannerVideo');
      const canvas = document.getElementById('voucherScannerCanvas');
      const btnStart = document.getElementById('btnStartVoucherScan');
      const btnStop = document.getElementById('btnStopVoucherScan');
      if (wrap) wrap.classList.remove('d-none');
      if (btnStart) btnStart.classList.add('d-none');
      if (btnStop) btnStop.classList.remove('d-none');
      video.srcObject = scanStream;
      await video.play();
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const tick = function () {
        if (!scanStream) return;
        if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const qr = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'dontInvert' });
          if (qr && qr.data) {
            stopTeacherScanner();
            inspectTeacherVoucher(qr.data);
            return;
          }
        }
        scanRaf = requestAnimationFrame(tick);
      };
      scanRaf = requestAnimationFrame(tick);
    } catch (err) {
      stopTeacherScanner();
      alert('無法開啟相機（' + ((err && err.message) || '權限被拒') + '），可改用「🖼️ 上傳 QR 圖片核銷」。');
    }
  }

  async function handleTeacherImageUpload(event) {
    if (!hasApproveMallPerm()) return;
    const input = event && event.target;
    const file = input && input.files && input.files[0];
    if (!file) return;
    if (typeof window.jsQR !== 'function') {
      await loadExternalScript(JSQR_CDN);
    }
    if (typeof window.jsQR !== 'function') {
      alert('QR 圖片識別模組尚未載入，請檢查網路連線或手動輸入券碼。');
      input.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = function (ev) {
      const img = new Image();
      img.onload = function () {
        const canvas = document.createElement('canvas');
        const maxDim = 1200;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const qr = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'attemptBoth' });
        input.value = '';
        if (qr && qr.data) {
          inspectTeacherVoucher(qr.data);
        } else {
          alert('❌ 無法從此圖片中識別出 QR Code，請確認圖片清晰，或直接輸入圖片下方的券碼（VCH-...）查詢核銷。');
        }
      };
      img.onerror = function () {
        input.value = '';
        alert('讀取圖片失敗，請重試。');
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  function initTeacherPage() {
    if (typeof document === 'undefined' || !document.getElementById('secMallApprove')) return;
    pendingUrlVoucher = parsePendingVoucherFromUrl();
    loadExternalScript(JSQR_CDN);

    if (pendingUrlVoucher) {
      const overlay = document.getElementById('teacherAuthOverlay');
      if (overlay && !document.getElementById('pendingVoucherLoginBanner')) {
        const banner = document.createElement('div');
        banner.id = 'pendingVoucherLoginBanner';
        banner.className = 'alert alert-warning border-warning shadow-sm py-2 px-3 small mb-3';
        banner.innerHTML = '🎫 <strong>偵測到學生待用券核銷請求</strong>（券碼：<code>' + esc(pendingUrlVoucher.voucherCode) + '</code>' +
          (pendingUrlVoucher.sid ? (' · 學生：<strong>' + esc(resolveStudentLabel(pendingUrlVoucher.sid)) + '</strong>') : '') +
          '）。請先登入教師或授權科代表後台，登入後將自動開啟核銷視窗。';
        overlay.insertBefore(banner, overlay.firstChild);
      }
    }

    const onTeacherUnlocked = function () {
      ensureTeacherVoucherDom();
      renderTeacherVoucherList();
      syncTeacherVouchers(false).then(function () {
        if (pendingUrlVoucher && hasApproveMallPerm()) {
          const target = pendingUrlVoucher;
          pendingUrlVoucher = null;
          inspectTeacherVoucher(target.voucherCode, target);
          const sec = document.getElementById('secMallApprove');
          if (sec && typeof sec.scrollIntoView === 'function') {
            sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      });
    };

    const mainContainer = document.getElementById('teacherMainContainer');
    if (mainContainer && typeof MutationObserver === 'function') {
      const obs = new MutationObserver(function () {
        if (!mainContainer.classList.contains('d-none')) {
          onTeacherUnlocked();
        }
      });
      obs.observe(mainContainer, { attributes: true, attributeFilter: ['class'] });
      if (!mainContainer.classList.contains('d-none')) {
        onTeacherUnlocked();
      }
    }
  }

  function boot() {
    installPointsMallHooks();
    if (typeof document === 'undefined') return;
    const run = function () {
      installPointsMallHooks();
      initStudentPage();
      initTeacherPage();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run);
    } else {
      setTimeout(run, 0);
    }
  }

  boot();

  return {
    isVoucherItem: isVoucherItem,
    generateVoucherCode: generateVoucherCode,
    getAllVouchers: collectAllVouchers,
    getStudentVouchers: getStudentVouchers,
    getVoucherByCode: getVoucherByCode,
    buildVoucherQrPayload: buildVoucherQrPayload,
    parseVoucherQrInput: parseVoucherQrInput,
    verifyVoucher: verifyVoucher,
    syncRemoteVouchers: syncRemoteVouchers,
    renderStudentVouchers: renderStudentVouchers,
    openStudentQrModal: openStudentQrModal,
    closeStudentQrModal: closeStudentQrModal,
    downloadStudentQrImage: downloadStudentQrImage,
    copyStudentVerifyLink: copyStudentVerifyLink,
    refreshStudentVouchers: refreshStudentVouchers,
    syncTeacherVouchers: syncTeacherVouchers,
    renderTeacherVoucherList: renderTeacherVoucherList,
    inspectTeacherVoucher: inspectTeacherVoucher,
    lookupTeacherVoucherManual: lookupTeacherVoucherManual,
    confirmTeacherVerify: confirmTeacherVerify,
    clearTeacherVerifyCard: clearTeacherVerifyCard,
    startTeacherScanner: startTeacherScanner,
    stopTeacherScanner: stopTeacherScanner,
    handleTeacherImageUpload: handleTeacherImageUpload,
  };
});
