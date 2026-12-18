/**
 * core/recent20_status_badge.js
 * Decorates A13 "最近 20 筆積分兌換情況" (#pointsMallRecentBox) with live
 * cloud-synced voucher verification badges (✅ 已核銷 / 🟡 待核銷),
 * Macau redemption timestamps (兌換時間), and clean column alignment.
 */
(function (root) {
  'use strict';

  const VOUCHERS_KEY = 'MP_V2_MALL_VOUCHERS';
  let decorating = false;
  let boxObserver = null;
  let decorateTimer = null;
  let syncedOnce = false;

  function scheduleDecorate() {
    if (decorateTimer) return;
    decorateTimer = setTimeout(function () {
      decorateTimer = null;
      decorateMallRecentBox();
    }, 16);
  }

  function safeParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function purgeSyntheticLegacyDuplicates() {
    try {
      if (typeof localStorage === 'undefined') return;
      const map = safeParse(localStorage.getItem(VOUCHERS_KEY), null);
      if (!map || typeof map !== 'object') return;
      const realList = Object.keys(map).map(function (k) { return map[k]; }).filter(function (v) {
        return v && v.voucherCode && !/-L[A-Z0-9]+$/i.test(String(v.voucherCode));
      });
      if (!realList.length) return;
      let changed = false;
      Object.keys(map).forEach(function (k) {
        if (!/-L[A-Z0-9]+$/i.test(k)) return;
        const lv = map[k];
        if (!lv || lv.status === 'verified') return;
        const shadowed = realList.some(function (rv) {
          return String(rv.sid || '').toUpperCase() === String(lv.sid || '').toUpperCase() &&
            String(rv.itemId || '') === String(lv.itemId || '') &&
            Math.abs(Number(rv.ts || 0) - Number(lv.ts || 0)) <= 15000;
        });
        if (shadowed) {
          delete map[k];
          changed = true;
        }
      });
      if (changed) {
        localStorage.setItem(VOUCHERS_KEY, JSON.stringify(map));
      }
    } catch (e) {}
  }

  function getAllVouchers() {
    purgeSyntheticLegacyDuplicates();
    if (root.VoucherA13 && typeof root.VoucherA13.getAllVouchers === 'function') {
      try {
        const list = root.VoucherA13.getAllVouchers();
        if (Array.isArray(list)) return list;
      } catch (e) {}
    }
    const map = safeParse(localStorage.getItem(VOUCHERS_KEY), {});
    return Object.keys(map || {}).map(function (k) { return map[k]; }).filter(Boolean);
  }

  function isVoucherEntry(entry, detailText) {
    const itemId = entry && entry.itemId ? String(entry.itemId) : '';
    if (itemId && root.VoucherA13 && typeof root.VoucherA13.isVoucherItem === 'function') {
      if (root.VoucherA13.isVoucherItem(itemId)) return true;
    }
    if (itemId === 'homework_pass' || itemId === 'stationery_gift') return true;
    const text = String(detailText || (entry && entry.itemDetail) || '');
    return /免做一次基礎作業券|數學榮譽文具禮包/.test(text);
  }

  function inferItemId(entry, detailText) {
    if (entry && entry.itemId) return String(entry.itemId);
    const text = String(detailText || (entry && entry.itemDetail) || '');
    if (text.indexOf('免做一次基礎作業券') >= 0) return 'homework_pass';
    if (text.indexOf('數學榮譽文具禮包') >= 0) return 'stationery_gift';
    return '';
  }

  function findBestVoucherMatch(sid, itemId, cost, ts, vouchers, usedCodes) {
    const candidates = vouchers.filter(function (v) {
      if (!v || !v.voucherCode || usedCodes[v.voucherCode]) return false;
      if (String(v.sid || '').toUpperCase() !== sid) return false;
      if (itemId && v.itemId && String(v.itemId) !== itemId) return false;
      return true;
    });
    if (!candidates.length) return null;

    const absCost = Math.abs(Number(cost || 0));
    const entryTs = Number(ts || 0);

    // 1. Exact timestamp match (within 60s), preferring verified & real non-legacy codes
    if (entryTs > 0) {
      const closePool = candidates.filter(function (v) {
        return Math.abs(Number(v.ts || 0) - entryTs) <= 60000;
      });
      if (closePool.length) {
        closePool.sort(function (a, b) {
          const aVer = a.status === 'verified' ? 1 : 0;
          const bVer = b.status === 'verified' ? 1 : 0;
          if (aVer !== bVer) return bVer - aVer;
          const aLeg = /-L[A-Z0-9]+$/i.test(String(a.voucherCode || '')) ? 1 : 0;
          const bLeg = /-L[A-Z0-9]+$/i.test(String(b.voucherCode || '')) ? 1 : 0;
          if (aLeg !== bLeg) return aLeg - bLeg;
          return Math.abs(Number(a.ts || 0) - entryTs) - Math.abs(Number(b.ts || 0) - entryTs);
        });
        return closePool[0];
      }
    }

    // 2. Same cost + nearest timestamp
    const costMatches = absCost > 0
      ? candidates.filter(function (v) { return Math.abs(Number(v.cost || 0)) === absCost; })
      : [];
    const pool = costMatches.length ? costMatches : candidates;

    if (entryTs > 0) {
      pool.sort(function (a, b) {
        return Math.abs(Number(a.ts || 0) - entryTs) - Math.abs(Number(b.ts || 0) - entryTs);
      });
    } else {
      pool.sort(function (a, b) {
        return Number(b.ts || 0) - Number(a.ts || 0);
      });
    }
    return pool[0] || null;
  }

  function ensureTableFixStyle() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('mpRecent20TableFixStyle')) return;
    const st = document.createElement('style');
    st.id = 'mpRecent20TableFixStyle';
    st.textContent = [
      '#pointsMallRecentBox table { font-variant-numeric: tabular-nums; }',
      '#pointsMallRecentBox th, #pointsMallRecentBox td { white-space: nowrap; vertical-align: middle; }',
      '#pointsMallRecentBox th:nth-child(2), #pointsMallRecentBox td:nth-child(2) { text-align: center !important; }',
      '#pointsMallRecentBox th:nth-child(3), #pointsMallRecentBox td:nth-child(3) { text-align: center !important; }',
      '#pointsMallRecentBox th:nth-child(4), #pointsMallRecentBox td:nth-child(4) { text-align: center !important; padding-right: 1rem; }',
      '#pointsMallRecentBox th[data-vch-time-col="1"], #pointsMallRecentBox td[data-vch-time-col="1"] { text-align: center !important; color: #64748b; font-size: 12px; padding-left: 0.75rem; padding-right: 0.75rem; }',
      '#pointsMallRecentBox th:last-child, #pointsMallRecentBox td:last-child { text-align: left !important; white-space: normal; padding-left: 0.75rem; }',
    ].join('\n');
    document.head.appendChild(st);
  }

  function formatMacauShortTime(entry) {
    if (!entry) return '—';
    const ts = Number(entry.ts || 0);
    if (ts > 0 && isFinite(ts)) {
      const d = new Date(ts + 8 * 3600 * 1000);
      const pad = function (n) { return n < 10 ? '0' + n : String(n); };
      return pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
    }
    const ds = String(entry.dateStr || '').trim();
    return ds ? (ds.length >= 10 ? ds.slice(5, 10) : ds) : '—';
  }

  function decorateMallRecentBox() {
    if (decorating || typeof document === 'undefined') return;
    const box = document.getElementById('pointsMallRecentBox');
    if (!box) return;
    const rowsDom = box.querySelectorAll('tbody tr');
    if (!rowsDom || !rowsDom.length) return;

    const recentData =
      root.MathCoreBonus &&
      root.MathCoreBonus.PointsMall &&
      typeof root.MathCoreBonus.PointsMall.getRecentRedemptions === 'function'
        ? root.MathCoreBonus.PointsMall.getRecentRedemptions(20)
        : [];
    const vouchers = getAllVouchers();
    const usedCodes = {};

    ensureTableFixStyle();

    decorating = true;
    try {
      const theadTr = box.querySelector('thead tr');
      if (theadTr && !theadTr.querySelector('th[data-vch-time-col="1"]')) {
        const ths = theadTr.querySelectorAll('th');
        if (ths.length >= 5) {
          const timeTh = document.createElement('th');
          timeTh.setAttribute('data-vch-time-col', '1');
          timeTh.textContent = '兌換時間';
          theadTr.insertBefore(timeTh, ths[ths.length - 1]);
        }
      }

      for (let i = 0; i < rowsDom.length; i++) {
        const tr = rowsDom[i];
        const tds = tr.querySelectorAll('td');
        if (!tds || tds.length < 5) continue;

        const detailTd = tds[tds.length - 1];
        const existingBadges = detailTd.querySelectorAll('[data-vch-recent-badge="1"]');
        const cid = String(tds[0].textContent || '').trim().toUpperCase();
        const stu = String(tds[1].textContent || '').trim();
        const costText = String(tds[3].textContent || '').replace(/[^\d]/g, '');
        const rawDetailText = String(detailTd.textContent || '')
          .replace(/✅\s*已核銷|🟡\s*待核銷/g, '')
          .trim();

        let entry = recentData[i] || null;
        if (
          entry &&
          (String(entry.classID || '').trim().toUpperCase() !== cid ||
            String(entry.studentID || '').trim() !== stu)
        ) {
          entry = null;
        }

        const wantTimeText = formatMacauShortTime(entry);
        let timeTd = tr.querySelector('td[data-vch-time-col="1"]');
        if (!timeTd) {
          timeTd = document.createElement('td');
          timeTd.setAttribute('data-vch-time-col', '1');
          timeTd.textContent = wantTimeText;
          tr.insertBefore(timeTd, detailTd);
        } else if (timeTd.textContent !== wantTimeText) {
          timeTd.textContent = wantTimeText;
        }

        if (!isVoucherEntry(entry, rawDetailText)) {
          for (let b = 0; b < existingBadges.length; b++) {
            existingBadges[b].remove();
          }
          continue;
        }

        const sid = cid + '_' + stu;
        const itemId = inferItemId(entry, rawDetailText);
        const cost = entry ? entry.cost : Number(costText || 0);
        const ts = entry ? entry.ts : 0;
        const matched = findBestVoucherMatch(sid, itemId, cost, ts, vouchers, usedCodes);
        if (matched && matched.voucherCode) {
          usedCodes[matched.voucherCode] = true;
        }

        const isVerified = Boolean(matched && matched.status === 'verified');
        const wantText = isVerified ? '✅ 已核銷' : '🟡 待核銷';
        const wantClass = isVerified
          ? 'badge bg-success ms-1'
          : 'badge bg-warning text-dark ms-1';
        const wantTitle = (isVerified && matched.verifiedBy)
          ? ('已由 ' + matched.verifiedBy + ' 核銷')
          : '';

        if (
          existingBadges.length === 1 &&
          existingBadges[0].textContent === wantText &&
          existingBadges[0].className === wantClass &&
          (existingBadges[0].title || '') === wantTitle
        ) {
          continue;
        }

        for (let b = 0; b < existingBadges.length; b++) {
          existingBadges[b].remove();
        }
        const badge = document.createElement('span');
        badge.setAttribute('data-vch-recent-badge', '1');
        badge.className = wantClass;
        badge.style.fontSize = '11px';
        badge.style.verticalAlign = 'middle';
        badge.textContent = wantText;
        if (wantTitle) {
          badge.title = wantTitle;
        }
        detailTd.appendChild(badge);
      }
    } finally {
      if (boxObserver) {
        try { boxObserver.takeRecords(); } catch (_) {}
      }
      decorating = false;
    }
  }

  function triggerCloudSyncOnce() {
    if (syncedOnce) return;
    if (root.VoucherA13 && typeof root.VoucherA13.syncRemoteVouchers === 'function') {
      syncedOnce = true;
      Promise.resolve(root.VoucherA13.syncRemoteVouchers())
        .then(function () { decorateMallRecentBox(); })
        .catch(function () {});
    }
  }

  function wrapVoucherA13() {
    const v = root.VoucherA13;
    if (!v || v.__recent20BadgeWrapped) return;
    v.__recent20BadgeWrapped = true;

    if (typeof v.renderStudentVouchers === 'function') {
      const origRender = v.renderStudentVouchers;
      v.renderStudentVouchers = function () {
        const res = origRender.apply(this, arguments);
        decorateMallRecentBox();
        return res;
      };
    }

    if (typeof v.syncRemoteVouchers === 'function') {
      const origSync = v.syncRemoteVouchers;
      v.syncRemoteVouchers = function () {
        const p = origSync.apply(this, arguments);
        return Promise.resolve(p).then(function (res) {
          decorateMallRecentBox();
          return res;
        });
      };
    }
  }

  function init() {
    if (typeof document === 'undefined') return;
    const box = document.getElementById('pointsMallRecentBox');
    if (!box) return;

    wrapVoucherA13();
    decorateMallRecentBox();

    if (typeof MutationObserver === 'function' && !boxObserver) {
      boxObserver = new MutationObserver(function () {
        if (!decorating) {
          scheduleDecorate();
        }
      });
      boxObserver.observe(box, { childList: true, subtree: true });
    }

    const screenPts = document.getElementById('screen-points');
    if (screenPts && typeof MutationObserver === 'function') {
      const scrObs = new MutationObserver(function () {
        if (screenPts.classList.contains('active')) {
          wrapVoucherA13();
          decorateMallRecentBox();
          triggerCloudSyncOnce();
        }
      });
      scrObs.observe(screenPts, { attributes: true, attributeFilter: ['class'] });
      if (screenPts.classList.contains('active')) {
        triggerCloudSyncOnce();
      }
    }

    setTimeout(function () {
      wrapVoucherA13();
      decorateMallRecentBox();
      triggerCloudSyncOnce();
    }, 800);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      setTimeout(init, 0);
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
