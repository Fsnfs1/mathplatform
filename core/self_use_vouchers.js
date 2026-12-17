/**
 * core/self_use_vouchers.js
 * A13 Self-Use 24-Hour Vouchers Add-on (quiz_bonus / game_time / drill_1204_time / formula100_extra_round)
 *
 * Behavior:
 *  - Redeeming quiz_bonus, game_time, drill_1204_time, or formula100_extra_round deducts points & stock immediately,
 *    but does NOT activate the bonus/playtime yet. Instead it issues a 24-hour self-use voucher.
 *  - Within 24 hours, clicking "⚡ 立即使用" opens a confirmation modal asking whether to use it;
 *    only after confirming does the effect activate immediately and get marked as "已使用（已生效）".
 *  - After 24 hours without use, the voucher automatically displays as "⌛ 過期未使用" and cannot be activated.
 *  - Physical mall_item vouchers (homework_pass, stationery_gift) remain 100% unchanged (teacher QR verify).
 */
(function (root, factory) {
  const mod = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  }
  if (root) {
    root.SelfUseVoucherA13 = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (root) {
  'use strict';

  const VOUCHERS_KEY = 'MP_V2_MALL_VOUCHERS';
  const SELF_USE_TTL_MS = 24 * 60 * 60 * 1000;
  const SELF_USE_IDS = {
    quiz_bonus: true,
    game_time: true,
    drill_1204_time: true,
    formula100_extra_round: true,
  };

  function getConfig() {
    return (root && root.MathCoreConfig) || null;
  }

  function getBonus() {
    return (root && root.MathCoreBonus) || null;
  }

  function getVoucherMod() {
    return (root && root.VoucherA13) || null;
  }

  function getLocalJson(key, fallback) {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      }
    } catch (e) {}
    return fallback;
  }

  function setLocalJson(key, value) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(value));
      }
    } catch (e) {}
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
    const d = new Date(Number(ts || Date.now()) + 8 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }

  function formatMacauDateTime(ts) {
    if (!ts) return '—';
    const d = new Date(Number(ts) + 8 * 3600 * 1000);
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }

  function formatRemainingTime(ms) {
    const rem = Math.max(0, Number(ms || 0));
    const totalMin = Math.floor(rem / 60000);
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hrs > 0) return hrs + ' 小時 ' + mins + ' 分';
    return Math.max(1, mins) + ' 分鐘';
  }

  function isSelfUseItem(itemId) {
    return Boolean(itemId && SELF_USE_IDS[itemId]);
  }

  function getItemDef(itemId) {
    const b = getBonus();
    const cat = (b && b.PointsMall && Array.isArray(b.PointsMall.CATALOG)) ? b.PointsMall.CATALOG : [];
    return cat.find(function (it) { return it.id === itemId; }) || null;
  }

  function getVoucherExpiresAt(v) {
    if (!v || !isSelfUseItem(v.itemId)) return null;
    if (v.expiresAt && isFinite(Number(v.expiresAt))) return Number(v.expiresAt);
    const baseTs = Number(v.ts || 0);
    return baseTs > 0 ? (baseTs + SELF_USE_TTL_MS) : null;
  }

  function isVoucherExpired(v, nowTs) {
    if (!v || v.status === 'verified' || !isSelfUseItem(v.itemId)) return false;
    const exp = getVoucherExpiresAt(v);
    if (!exp) return false;
    const now = typeof nowTs === 'number' ? nowTs : Date.now();
    return now > exp;
  }

  function getVoucherEffectiveStatus(v, nowTs) {
    if (!v) return 'pending';
    if (v.status === 'verified') return 'verified';
    if (isVoucherExpired(v, nowTs)) return 'expired';
    return 'pending';
  }

  function getVoucherMap() {
    const m = getLocalJson(VOUCHERS_KEY, {});
    return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
  }

  function saveVoucherMap(map) {
    setLocalJson(VOUCHERS_KEY, map || {});
  }

  function upsertVoucher(v) {
    if (!v || !v.voucherCode) return null;
    const code = String(v.voucherCode).trim().toUpperCase();
    const map = getVoucherMap();
    const existing = map[code] || {};
    const merged = Object.assign({}, existing, v, { voucherCode: code });
    if (existing.status === 'verified') {
      merged.status = 'verified';
      merged.verifiedAt = existing.verifiedAt || merged.verifiedAt || Date.now();
      merged.verifiedBy = existing.verifiedBy || merged.verifiedBy || 'self_student';
    }
    map[code] = merged;
    saveVoucherMap(map);
    return merged;
  }

  function getVoucherByCode(code) {
    const norm = String(code || '').trim().toUpperCase();
    if (!norm) return null;
    const map = getVoucherMap();
    if (map[norm]) return map[norm];
    const vm = getVoucherMod();
    return (vm && typeof vm.getVoucherByCode === 'function') ? vm.getVoucherByCode(norm) : null;
  }

  function shortCode(itemId) {
    if (itemId === 'quiz_bonus') return 'QB';
    if (itemId === 'game_time') return 'GT';
    if (itemId === 'drill_1204_time') return 'DT';
    if (itemId === 'formula100_extra_round') return 'F1';
    return 'SU';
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

  function generateSelfUseCode(sid, itemId, ts) {
    const ts36 = Math.max(0, Math.floor(Number(ts || Date.now()))).toString(36).toUpperCase();
    const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
    return 'VCH-' + formatCompactSid(sid) + '-' + shortCode(itemId) + '-' + ts36.slice(-5) + rand;
  }

  function postSheetMarker(classID, studentID, dateIdVal, scoreVal) {
    try {
      const cfg = getConfig();
      const formUrl = cfg && cfg.endpoints && cfg.endpoints.googleFormUrl;
      const f = cfg && cfg.endpoints && cfg.endpoints.formFields;
      if (!formUrl || !f || typeof fetch !== 'function' || !classID || !studentID) return;
      const body = new URLSearchParams();
      body.set(f.classID, String(classID).toUpperCase());
      body.set(f.studentID, String(studentID));
      body.set(f.dateID, dateIdVal);
      body.set(f.score, scoreVal);
      fetch(formUrl, {
        method: 'POST',
        mode: 'no-cors',
        keepalive: true,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }).catch(function () {});
    } catch (e) {}
  }

  function pushVoucherIssue(v) {
    if (!v || !v.voucherCode || !v.classID || !v.studentID) return;
    postSheetMarker(
      v.classID,
      v.studentID,
      'VOUCHER_ISSUE|' + v.voucherCode + '|I:' + v.itemId + '|P:' + Math.round(v.cost || 0) + '|D:' + (v.dateStr || getMacauDateStr()) + '|T:' + Number(v.ts || Date.now()),
      'VOUCHER_ISSUE'
    );
  }

  function pushVoucherVerify(v) {
    if (!v || !v.voucherCode || !v.classID || !v.studentID) return;
    postSheetMarker(
      v.classID,
      v.studentID,
      'VOUCHER_VERIFY|' + v.voucherCode + '|I:' + v.itemId + '|BY:self_student|T:' + Number(v.verifiedAt || Date.now()),
      'VOUCHER_VERIFY'
    );
  }

  function getCurrentStudentSession() {
    try {
      const raw = sessionStorage.getItem('MP_V2_SESSION') || localStorage.getItem('MP_V2_SESSION');
      const s = raw ? JSON.parse(raw) : null;
      if (s && s.classID && s.studentID) return s;
    } catch (e) {}
    return null;
  }

  function resolveStudentLabel(sid) {
    const s = String(sid || '').trim().toUpperCase();
    const sep = s.lastIndexOf('_');
    if (sep <= 0) return s || '未知學生';
    const cid = s.slice(0, sep);
    const seat = s.slice(sep + 1);
    let name = '';
    try {
      if (typeof window !== 'undefined' && typeof window.getStudentsByClass === 'function') {
        const list = window.getStudentsByClass(cid) || [];
        const found = list.find(function (st) { return String(st.id) === String(seat); });
        if (found && found.name) name = found.name;
      }
    } catch (e) {}
    return name ? (cid + ' 班 ' + seat + ' 號 ' + name) : (cid + ' 班 ' + seat + ' 號');
  }

  // =========================================================================
  // Core Activation Logic
  // =========================================================================
  function activateSelfUseVoucher(sid, itemId, voucherCode, meta) {
    const b = getBonus();
    if (!b || !b.PointsLedger) return { ok: false, error: '積分核心模組尚未載入' };
    if (!sid || !voucherCode) return { ok: false, error: '缺少學生或禮品券編號' };
    const code = String(voucherCode).trim().toUpperCase();
    const ledger = b.PointsLedger.getLedger(sid);
    ledger.activatedVoucherCodes = ledger.activatedVoucherCodes || {};
    if (ledger.activatedVoucherCodes[code]) {
      return { ok: true, alreadyActivated: true, itemId: itemId, voucherCode: code };
    }

    const nowTs = Date.now();
    const today = getMacauDateStr(nowTs);
    let effectText = '';

    if (itemId === 'game_time') {
      const addMin = Number((meta && meta.minutes) || 10);
      b.GameBridge.addRedeemedMinutes(sid, addMin);
      effectText = '今日 A11 數學遊戲館可遊玩時長已增加 +' + addMin + ' 分鐘';
    } else if (itemId === 'drill_1204_time') {
      const addMin = Number((meta && meta.minutes) || 10);
      b.Drill1204TimeBridge.addRedeemedMinutes(sid, addMin);
      effectText = '今日 1204 刷題時長已增加 +' + addMin + ' 分鐘';
    } else if (itemId === 'formula100_extra_round') {
      const def = getItemDef(itemId);
      if (def && b.PointsMall && typeof b.PointsMall.isItemAllowedForSid === 'function' && !b.PointsMall.isItemAllowedForSid(def, sid)) {
        return { ok: false, error: '此商品僅限 4C、4D 班學生使用，其他班級無法啟用。' };
      }
      const addRounds = Math.max(1, Number((meta && meta.extraRounds) || 1));
      if (root && root.MathAdaptiveFormula100 && typeof root.MathAdaptiveFormula100.addExtraRounds === 'function') {
        root.MathAdaptiveFormula100.addExtraRounds(sid, addRounds, code, nowTs);
      } else {
        const pKey = 'MP_V2_FORMULA100_PROFILE_' + (sid || 'GUEST');
        const prof = getLocalJson(pKey, { roundCounter: 0, qStats: {}, tagStats: {}, daily: {}, history: [] });
        prof.daily = prof.daily || {};
        const rec = prof.daily[today] || { roundsCompleted: 0, extraRounds: 0, appliedVoucherCodes: [], round1DoneAt: null, lastRoundDoneAt: null, gameClearedAt: null };
        rec.appliedVoucherCodes = Array.isArray(rec.appliedVoucherCodes) ? rec.appliedVoucherCodes : [];
        if (rec.appliedVoucherCodes.indexOf(code) === -1) {
          rec.extraRounds = Math.max(0, Number(rec.extraRounds || 0)) + addRounds;
          rec.appliedVoucherCodes.push(code);
        }
        prof.daily[today] = rec;
        setLocalJson(pKey, prof);
      }
      effectText = '今日「1218 公式 100 題」刷題機會已增加 +' + addRounds + ' 次（仍須以《公式過三關》遊戲間隔後解鎖）';
    } else if (itemId === 'quiz_bonus') {
      const bonusPts = Number((meta && meta.bonusPoints) || 1);
      const alreadyHasAct = (ledger.entries || []).some(function (e) {
        return e && !e.revoked && e.sourceType === 'redeem_quiz_bonus' && e.meta && String(e.meta.voucherCode || '').toUpperCase() === code;
      });
      if (!alreadyHasAct) {
        ledger.entries.push({
          id: 'ACT_' + code,
          sid: sid,
          sourceType: 'redeem_quiz_bonus',
          amount: 0,
          status: 'confirmed',
          dateStr: today,
          ts: nowTs,
          meta: Object.assign({}, meta || {}, {
            bonusPoints: bonusPts,
            voucherCode: code,
            title: '已使用：小測 +' + bonusPts + ' 分券（立即生效）',
          }),
          revoked: false,
        });
      }
      effectText = '小測 +' + bonusPts + ' 分（受 60 分封頂限制）已立即生效，A6 成績單將即時計算';
    } else {
      return { ok: false, error: '此商品不支援學生自行啟用' };
    }

    ledger.activatedVoucherCodes[code] = { itemId: itemId, activatedAt: nowTs };
    setLocalJson(b.PointsLedger._key(sid), ledger);
    return { ok: true, alreadyActivated: false, itemId: itemId, voucherCode: code, effectText: effectText };
  }

  function useSelfVoucher(voucherCode, nowTs) {
    const code = String(voucherCode || '').trim().toUpperCase();
    if (!code) return { ok: false, error: '請提供有效的禮品券碼。' };
    const existing = getVoucherByCode(code);
    if (!existing) return { ok: false, error: '找不到此禮品券資料，請先同步後再試。' };
    if (!isSelfUseItem(existing.itemId)) {
      return { ok: false, error: '此商品需由老師掃描 QR Code 核銷，無法自行啟用。' };
    }
    if (existing.status === 'verified') {
      return {
        ok: false,
        alreadyUsed: true,
        error: '此禮品券已於 ' + formatMacauDateTime(existing.verifiedAt) + ' 使用完畢，無法重複使用。',
        voucher: existing,
      };
    }
    const now = typeof nowTs === 'number' ? nowTs : Date.now();
    if (isVoucherExpired(existing, now)) {
      return {
        ok: false,
        expired: true,
        error: '此禮品券已超過 24 小時有效期（過期未使用），無法再啟用。',
        voucher: existing,
      };
    }

    const def = getItemDef(existing.itemId);
    const actRes = activateSelfUseVoucher(existing.sid, existing.itemId, code, def ? def.meta : {});
    if (!actRes || !actRes.ok) {
      return { ok: false, error: (actRes && actRes.error) || '啟用失敗，請稍後再試。' };
    }

    const usedVoucher = upsertVoucher(Object.assign({}, existing, {
      voucherCode: code,
      voucherMode: 'self_use',
      expiresAt: getVoucherExpiresAt(existing),
      status: 'verified',
      verifiedAt: now,
      verifiedBy: 'self_student',
      verifyNote: '學生自行點擊確認使用',
    }));
    pushVoucherVerify(usedVoucher);
    return { ok: true, voucher: usedVoucher, effectText: actRes.effectText || '已立即生效' };
  }

  // =========================================================================
  // Hooks into MathCoreBonus & VoucherA13
  // =========================================================================
  function installBonusHooks() {
    const b = getBonus();
    if (!b || !b.PointsLedger || !b.PointsMall) return false;

    // 1. Update catalog descriptions & deferActivation metadata
    if (!b.PointsMall.__selfUseCatalogPatched && Array.isArray(b.PointsMall.CATALOG)) {
      b.PointsMall.__selfUseCatalogPatched = true;
      b.PointsMall.CATALOG.forEach(function (it) {
        if (it && isSelfUseItem(it.id)) {
          it.selfUse24h = true;
          it.meta = Object.assign({}, it.meta || {}, { deferActivation: true });
          if (it.desc && it.desc.indexOf('24 小時') === -1) {
            it.desc += '；兌換後須於 24 小時內手動點擊使用生效';
          }
        }
      });
    }

    // 2. Patch PointsLedger.redeemPoints & attach activateSelfUseVoucher
    if (!b.PointsLedger.__selfUseLedgerHooked) {
      b.PointsLedger.__selfUseLedgerHooked = true;
      b.PointsLedger.activateSelfUseVoucher = activateSelfUseVoucher;
      const origRedeemPts = b.PointsLedger.redeemPoints.bind(b.PointsLedger);
      b.PointsLedger.redeemPoints = function (sid, targetType, cost, meta) {
        const isDeferred = Boolean(
          meta && meta.deferActivation &&
          (targetType === 'quiz_bonus' || targetType === 'game_time' || targetType === 'drill_1204_time' || targetType === 'formula100_extra_round')
        );
        if (!isDeferred) {
          return origRedeemPts(sid, targetType, cost, meta);
        }
        const bal = b.PointsLedger.getBalance(sid);
        const ptsCost = Math.abs(Number(cost || 0));
        if (bal.confirmed < ptsCost) {
          return { ok: false, error: '可用已入帳積分不足（需 ' + ptsCost + ' 積分）' };
        }
        const ledger = b.PointsLedger.getLedger(sid);
        const nowTs = Date.now();
        const entry = {
          id: 'REDEEM_' + nowTs + '_' + Math.random().toString(36).slice(2, 6),
          sid: sid,
          sourceType: 'redeem_voucher_' + targetType,
          amount: -ptsCost,
          status: 'confirmed',
          dateStr: getMacauDateStr(nowTs),
          ts: nowTs,
          meta: meta || {},
          revoked: false,
        };
        ledger.entries.push(entry);
        setLocalJson(b.PointsLedger._key(sid), ledger);
        try {
          if (root && root.MathCoreSync && typeof root.MathCoreSync.recordAction === 'function') {
            root.MathCoreSync.recordAction('points_redeem', entry, { sid: sid });
          }
        } catch (e) {}
        if (typeof b.PointsLedger.pushBalance === 'function') {
          b.PointsLedger.pushBalance(sid);
        }
        return { ok: true, entry: entry, deferredSelfUse: true, balance: b.PointsLedger.getBalance(sid) };
      };
    }

    // 3. Wrap PointsMall.redeemItem (works regardless of whether vouchers_a13 already wrapped it)
    if (!b.PointsMall.__selfUseRedeemHooked) {
      b.PointsMall.__selfUseRedeemHooked = true;
      const origRedeemItem = b.PointsMall.redeemItem.bind(b.PointsMall);
      b.PointsMall.redeemItem = function (sid, itemId, nowTs) {
        const res = origRedeemItem(sid, itemId, nowTs);
        if (res && res.ok && res.item && isSelfUseItem(res.item.id) && !res.voucher) {
          const redeemTs = (res.entry && res.entry.ts) || (typeof nowTs === 'number' ? nowTs : Date.now());
          const normSid = String(sid || '').trim().toUpperCase();
          const sep = normSid.lastIndexOf('_');
          const cid = sep > 0 ? normSid.slice(0, sep) : '';
          const stu = sep > 0 ? normSid.slice(sep + 1) : normSid;
          const vCode = generateSelfUseCode(normSid, res.item.id, redeemTs);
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
            voucherMode: 'self_use',
            expiresAt: redeemTs + SELF_USE_TTL_MS,
            status: 'pending',
            verifiedAt: null,
            verifiedBy: null,
          });
          pushVoucherIssue(created);
          res.voucher = created;
        }
        return res;
      };
      b.PointsMall.isSelfUseItem = isSelfUseItem;
      b.PointsMall.isVoucherExpired = isVoucherExpired;
      b.PointsMall.getVoucherEffectiveStatus = getVoucherEffectiveStatus;
      b.PointsMall.useSelfVoucher = useSelfVoucher;
    }

    return true;
  }

  function syncVerifiedQuizBonusesForCurrentStudent() {
    try {
      const sess = getCurrentStudentSession();
      if (!sess) return;
      const curSid = String(sess.classID).toUpperCase() + '_' + String(sess.studentID);
      const map = getVoucherMap();
      const todayStr = getMacauDateStr(Date.now());
      Object.keys(map).forEach(function (k) {
        const mv = map[k];
        if (!mv || mv.sid !== curSid || mv.status !== 'verified') return;
        if (mv.itemId === 'quiz_bonus') {
          const def = getItemDef(mv.itemId);
          activateSelfUseVoucher(curSid, mv.itemId, mv.voucherCode, def ? def.meta : {});
        } else if (mv.itemId === 'formula100_extra_round') {
          const vDay = getMacauDateStr(mv.verifiedAt || mv.ts || 0);
          if (vDay === todayStr) {
            const def = getItemDef(mv.itemId);
            activateSelfUseVoucher(curSid, mv.itemId, mv.voucherCode, def ? def.meta : {});
          }
        }
      });
    } catch (e) {}
  }

  // =========================================================================
  // Student Confirmation Modal & Enhanced UI Rendering
  // =========================================================================
  let activeSelfUseCode = '';
  let isRenderingStudent = false;
  let isRenderingTeacher = false;
  let stuObs = null;
  let teaObs = null;

  function ensureSelfUseConfirmModal() {
    if (typeof document === 'undefined' || !document.body) return;
    if (!document.getElementById('modalSelfUseConfirm')) {
      const sModal = document.createElement('div');
      sModal.id = 'modalSelfUseConfirm';
      sModal.className = 'modal-backdrop-custom';
      sModal.innerHTML =
        '<div class="modal-box" style="max-width:420px;">' +
          '<div class="d-flex justify-content-between align-items-center mb-2">' +
            '<h5 class="fw-bold mb-0">⚡ 確認使用禮品券</h5>' +
            '<span class="badge bg-primary-subtle text-primary border border-primary-subtle">24 小時內自行啟用</span>' +
          '</div>' +
          '<div id="selfUseConfirmItemBox" class="p-3 bg-light border rounded-3 mb-2"></div>' +
          '<div class="small bg-warning-subtle border border-warning-subtle rounded p-2 mb-3">' +
            '<strong>是否確定立即使用？</strong>確認後效果將<strong>立即生效</strong>，此券會標記為「已使用」且不可撤銷。' +
          '</div>' +
          '<div class="d-flex gap-2">' +
            '<button type="button" class="btn btn-primary fw-bold flex-grow-1" onclick="SelfUseVoucherA13.confirmSelfUseModal()">✅ 確認使用並立即生效</button>' +
            '<button type="button" class="btn btn-outline-secondary" onclick="SelfUseVoucherA13.closeSelfUseModal()">暫不使用</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(sModal);
    }
  }

  function openSelfUseModal(voucherCode) {
    ensureSelfUseConfirmModal();
    const v = getVoucherByCode(voucherCode);
    if (!v) {
      alert('找不到此禮品券資料，請先點擊同步後再試。');
      return;
    }
    const eff = getVoucherEffectiveStatus(v);
    if (eff === 'verified') {
      alert('此禮品券已於 ' + formatMacauDateTime(v.verifiedAt) + ' 使用完畢。');
      renderEnhancedStudentVouchers();
      return;
    }
    if (eff === 'expired') {
      alert('⌛ 此禮品券已超過 24 小時有效期（過期未使用），無法再啟用。');
      renderEnhancedStudentVouchers();
      return;
    }
    activeSelfUseCode = v.voucherCode;
    const itemBox = document.getElementById('selfUseConfirmItemBox');
    const exp = getVoucherExpiresAt(v);
    const remText = exp ? formatRemainingTime(exp - Date.now()) : '24 小時內';
    let effectDesc = '確認使用後將立即生效';
    if (v.itemId === 'quiz_bonus') effectDesc = '1204 / 隨堂小測立即 +1 分（受 60 分封頂限制）';
    else if (v.itemId === 'game_time') effectDesc = '今日 A11 數學遊戲館可遊玩時長立即 +10 分鐘';
    else if (v.itemId === 'drill_1204_time') effectDesc = '今日 1204 刷題時長立即 +10 分鐘';
    else if (v.itemId === 'formula100_extra_round') effectDesc = '今日「1218 公式 100 題」刷題機會立即 +1 次（仍須以《公式過三關》遊戲間隔）';
    if (itemBox) {
      itemBox.innerHTML =
        '<div class="fw-bold mb-1">' + esc(v.icon || '🎫') + ' ' + esc(v.itemTitle || '積分待用券') + '</div>' +
        '<div class="small text-dark mb-1">效果：<strong>' + esc(effectDesc) + '</strong></div>' +
        '<div class="small text-muted">券碼：<code class="text-dark fw-semibold">' + esc(v.voucherCode) + '</code></div>' +
        '<div class="small text-danger fw-semibold mt-1">⏳ 剩餘有效期：' + esc(remText) + '（截止：' + esc(formatMacauDateTime(exp)) + '）</div>';
    }
    const modal = document.getElementById('modalSelfUseConfirm');
    if (modal) modal.classList.add('show');
  }

  function closeSelfUseModal() {
    activeSelfUseCode = '';
    const modal = document.getElementById('modalSelfUseConfirm');
    if (modal) modal.classList.remove('show');
  }

  function confirmSelfUseModal() {
    if (!activeSelfUseCode) return;
    const code = activeSelfUseCode;
    const res = useSelfVoucher(code);
    closeSelfUseModal();
    renderEnhancedStudentVouchers();
    if (!res || !res.ok) {
      alert('⚠️ ' + ((res && res.error) || '使用失敗'));
      return;
    }
    try {
      if (root && root.AppUI && typeof root.AppUI.refreshTopBadges === 'function') {
        root.AppUI.refreshTopBadges();
      }
      if (root && root.MathFormula100Addon && typeof root.MathFormula100Addon.refreshBanner === 'function') {
        root.MathFormula100Addon.refreshBanner();
      }
    } catch (e) {}
    alert('✅ 已確認使用並立即生效！\n商品：' + res.voucher.itemTitle + '\n效果：' + (res.effectText || '已生效') + '\n狀態：已標記為「已使用」並同步至雲端。');
  }

  function renderEnhancedStudentVouchers() {
    if (typeof document === 'undefined' || isRenderingStudent) return;
    const box = document.getElementById('pointsVouchersBox');
    const badge = document.getElementById('pointsVouchersSummaryBadge');
    const vm = getVoucherMod();
    const sess = getCurrentStudentSession();
    if (!box || !vm || !sess) return;

    isRenderingStudent = true;
    try {
      ensureSelfUseConfirmModal();
      syncVerifiedQuizBonusesForCurrentStudent();
      const sec = document.getElementById('pointsVouchersSection');
      if (sec) {
        const descEl = sec.querySelector('.small.text-muted.mb-2');
        if (descEl) {
          descEl.innerHTML = '兌換商品後，待用券會顯示於此：<strong>加分／加時類商品</strong>須於 <strong>24 小時內</strong>手動點擊「立即使用」彈窗確認後生效（逾期將顯示「過期未使用」）；<strong>實體／作業免做類商品</strong>請出示 QR Code 由老師核銷。';
        }
      }

      const sid = String(sess.classID).toUpperCase() + '_' + String(sess.studentID);
      const nowTs = Date.now();
      const list = vm.getStudentVouchers(sid) || [];
      let pendingCount = 0;
      let verifiedCount = 0;
      let expiredCount = 0;
      list.forEach(function (v) {
        const st = getVoucherEffectiveStatus(v, nowTs);
        if (st === 'verified') verifiedCount++;
        else if (st === 'expired') expiredCount++;
        else pendingCount++;
      });

      if (badge) {
        badge.className = pendingCount > 0 ? 'badge bg-warning text-dark' : 'badge bg-light text-secondary border';
        badge.textContent = '待使用 ' + pendingCount + ' 張 · 已使用/核銷 ' + verifiedCount + ' 張' + (expiredCount > 0 ? (' · 過期未使用 ' + expiredCount + ' 張') : '');
      }

      if (!list.length) {
        box.innerHTML = '<div class="col-12"><div class="text-muted small border rounded p-3 bg-light">尚無已兌換的待用券。兌換加分／加時或實體商品後，待用券會顯示於此。</div></div>';
        return;
      }

      box.innerHTML = list.map(function (v) {
        const selfUse = isSelfUseItem(v.itemId);
        const eff = getVoucherEffectiveStatus(v, nowTs);
        const isVerified = eff === 'verified';
        const isExpired = eff === 'expired';
        let borderCls = 'border-warning bg-white shadow-sm';
        let statusBadge = '';
        let verifyLine = '';
        let actionBtn = '';

        if (selfUse) {
          const exp = getVoucherExpiresAt(v);
          if (isVerified) {
            borderCls = 'border-success-subtle bg-light';
            statusBadge = '<span class="badge bg-success">✅ 已使用（已生效）</span>';
            verifyLine = '<div class="text-success mt-1" style="font-size:11px;">使用時間：' + esc(formatMacauDateTime(v.verifiedAt)) + '（已自動生效）</div>';
            actionBtn = '<button type="button" class="btn btn-sm btn-outline-success w-100 mt-2" disabled>✅ 已使用並生效</button>';
          } else if (isExpired) {
            borderCls = 'border-secondary-subtle bg-light opacity-75';
            statusBadge = '<span class="badge bg-secondary">⌛ 過期未使用</span>';
            verifyLine = '<div class="text-danger mt-1" style="font-size:11px;">有效期已於 ' + esc(formatMacauDateTime(exp)) + ' 截止（超過 24 小時未使用）</div>';
            actionBtn = '<button type="button" class="btn btn-sm btn-outline-secondary w-100 mt-2" disabled>⌛ 過期未使用（已失效）</button>';
          } else {
            borderCls = 'border-primary bg-white shadow-sm';
            statusBadge = '<span class="badge bg-primary">⚡ 待使用（24h 內）</span>';
            const remText = exp ? formatRemainingTime(exp - nowTs) : '24 小時內';
            verifyLine = '<div class="text-primary mt-1 fw-semibold" style="font-size:11px;">⏳ 剩餘 ' + esc(remText) + '（到期：' + esc(formatMacauDateTime(exp)) + '）· 點擊使用後方生效</div>';
            actionBtn = '<button type="button" class="btn btn-sm btn-primary w-100 mt-2 fw-bold" onclick="SelfUseVoucherA13.openSelfUseModal(\'' + esc(v.voucherCode) + '\')">⚡ 立即使用（點擊彈窗確認）</button>';
          }
        } else {
          borderCls = isVerified ? 'border-success-subtle bg-light' : 'border-warning bg-white shadow-sm';
          statusBadge = isVerified
            ? '<span class="badge bg-success">✅ 已核銷</span>'
            : '<span class="badge bg-warning text-dark">🟡 待老師核銷</span>';
          verifyLine = isVerified
            ? '<div class="text-success mt-1" style="font-size:11px;">核銷時間：' + esc(formatMacauDateTime(v.verifiedAt)) + '（' + esc(v.verifiedBy || '老師') + '）</div>'
            : '<div class="text-muted mt-1" style="font-size:11px;">需使用時請出示或傳送 QR Code 給老師核銷</div>';
          actionBtn = isVerified
            ? '<button type="button" class="btn btn-sm btn-outline-success w-100 mt-2" onclick="VoucherA13.openStudentQrModal(\'' + esc(v.voucherCode) + '\')">查看已核銷憑證</button>'
            : '<button type="button" class="btn btn-sm btn-warning text-dark w-100 mt-2 fw-bold" onclick="VoucherA13.openStudentQrModal(\'' + esc(v.voucherCode) + '\')">📱 出示 / 發送待驗證 QR Code</button>';
        }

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
    } finally {
      if (stuObs) { try { stuObs.takeRecords(); } catch (_) {} }
      isRenderingStudent = false;
    }
  }

  function renderEnhancedTeacherVouchers() {
    if (typeof document === 'undefined' || isRenderingTeacher) return;
    const box = document.getElementById('teacherMallList');
    const countBadge = document.getElementById('teacherVoucherCountBadge');
    const vm = getVoucherMod();
    if (!box || !vm) return;

    isRenderingTeacher = true;
    try {
      const nowTs = Date.now();
      const vouchers = vm.getAllVouchers() || [];
      const pendingTeacherCount = vouchers.filter(function (v) {
        return !isSelfUseItem(v.itemId) && v.status !== 'verified';
      }).length;
      if (countBadge) {
        countBadge.className = pendingTeacherCount > 0 ? 'badge bg-warning text-dark' : 'badge bg-light text-secondary border';
        countBadge.textContent = '待老師核銷 ' + pendingTeacherCount + ' / 共 ' + vouchers.length + ' 張';
      }
      if (!vouchers.length) return;
      box.innerHTML = vouchers.map(function (v) {
        const selfUse = isSelfUseItem(v.itemId);
        const eff = getVoucherEffectiveStatus(v, nowTs);
        const isVerified = eff === 'verified';
        const isExpired = eff === 'expired';
        const stuLabel = resolveStudentLabel(v.sid);
        let rightBadgeOrBtn = '';
        let extraMeta = '';
        if (selfUse) {
          if (isVerified) {
            rightBadgeOrBtn = '<span class="badge bg-success flex-shrink-0">✅ 學生已使用</span>';
            extraMeta = ' · ✅ 學生已使用 ' + esc(formatMacauDateTime(v.verifiedAt));
          } else if (isExpired) {
            rightBadgeOrBtn = '<span class="badge bg-secondary flex-shrink-0">⌛ 過期未使用</span>';
            extraMeta = ' · ⌛ 已逾 24h 過期未使用';
          } else {
            const exp = getVoucherExpiresAt(v);
            rightBadgeOrBtn = '<span class="badge bg-primary-subtle text-primary border border-primary-subtle flex-shrink-0">⏳ 待學生使用（24h內）</span>';
            extraMeta = exp ? (' · 截止 ' + esc(formatMacauDateTime(exp))) : '';
          }
        } else {
          if (isVerified) {
            rightBadgeOrBtn = '<span class="badge bg-success flex-shrink-0">✅ 已核銷</span>';
            extraMeta = ' · ✅ ' + esc(formatMacauDateTime(v.verifiedAt)) + ' (' + esc(v.verifiedBy || '老師') + ')';
          } else {
            rightBadgeOrBtn = '<button type="button" class="btn btn-sm btn-success fw-bold flex-shrink-0" onclick="VoucherA13.inspectTeacherVoucher(\'' + esc(v.voucherCode) + '\')">✅ 核銷</button>';
          }
        }
        return (
          '<div class="d-flex justify-content-between align-items-center gap-2 border-bottom py-2">' +
            '<div>' +
              '<div><strong>' + esc(stuLabel) + '</strong> 兌換 <strong>' + esc(v.icon || '🎫') + ' ' + esc(v.itemTitle || '積分待用券') + '</strong> <span class="text-muted">(' + Number(v.cost || 0) + '積分)</span></div>' +
              '<div class="text-muted" style="font-size:11px;">券碼：<code class="text-dark">' + esc(v.voucherCode) + '</code> · ' + esc(v.dateStr || '—') + extraMeta + '</div>' +
            '</div>' +
            rightBadgeOrBtn +
          '</div>'
        );
      }).join('');
    } finally {
      if (teaObs) { try { teaObs.takeRecords(); } catch (_) {} }
      isRenderingTeacher = false;
    }
  }

  function installDomObservers() {
    if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return;
    const attach = function () {
      const stuBox = document.getElementById('pointsVouchersBox');
      if (stuBox && !stuBox.dataset.selfUseObserved) {
        stuBox.dataset.selfUseObserved = '1';
        stuObs = new MutationObserver(function () {
          if (!isRenderingStudent) renderEnhancedStudentVouchers();
        });
        stuObs.observe(stuBox, { childList: true });
        renderEnhancedStudentVouchers();
      }
      const teaBox = document.getElementById('teacherMallList');
      if (teaBox && !teaBox.dataset.selfUseObserved) {
        teaBox.dataset.selfUseObserved = '1';
        teaObs = new MutationObserver(function () {
          if (!isRenderingTeacher) renderEnhancedTeacherVouchers();
        });
        teaObs.observe(teaBox, { childList: true });
        renderEnhancedTeacherVouchers();
      }
    };
    attach();
    // Retry briefly while vouchers_a13.js creates DOM nodes on defer load
    let tries = 0;
    const timer = setInterval(function () {
      installBonusHooks();
      attach();
      tries++;
      if (tries >= 20) clearInterval(timer);
    }, 300);
  }

  function boot() {
    installBonusHooks();
    if (typeof document === 'undefined') return;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', installDomObservers);
    } else {
      setTimeout(installDomObservers, 0);
    }
  }

  boot();

  return {
    SELF_USE_TTL_MS: SELF_USE_TTL_MS,
    isSelfUseItem: isSelfUseItem,
    getVoucherExpiresAt: getVoucherExpiresAt,
    isVoucherExpired: isVoucherExpired,
    getVoucherEffectiveStatus: getVoucherEffectiveStatus,
    activateSelfUseVoucher: activateSelfUseVoucher,
    useSelfVoucher: useSelfVoucher,
    openSelfUseModal: openSelfUseModal,
    closeSelfUseModal: closeSelfUseModal,
    confirmSelfUseModal: confirmSelfUseModal,
    renderEnhancedStudentVouchers: renderEnhancedStudentVouchers,
    renderEnhancedTeacherVouchers: renderEnhancedTeacherVouchers,
    installBonusHooks: installBonusHooks,
  };
});
