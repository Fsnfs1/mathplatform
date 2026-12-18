/**
 * core/mall_gdp_stats.js
 * System GDP (Gross Domestic Product / Cumulative Mall Sales Revenue) & Total Output Add-on.
 * - Aggregates ALL deduplicated cloud mall sales (MALL_REDEEM + v2 points_redeem, excluding test IDs >= 98)
 *   without the 50-row truncation of MP_V2_MALL_RECENT_REDEEMS.
 * - Extends MathCoreBonus.PointsMall with getSystemGdpStats(), enriches computeMarketState(),
 *   optimistically updates on redeemItem(), and renders System GDP & Total Production
 *   directly inside #pointsMallMarketBar alongside 全體剩餘積分總量.
 */
(function (root) {
  'use strict';

  if (root.__MP_MALL_GDP_INSTALLED__) return;
  root.__MP_MALL_GDP_INSTALLED__ = true;

  var GDP_STATS_KEY = 'MP_V2_MALL_GDP_STATS';
  var RECENT_KEY = 'MP_V2_MALL_RECENT_REDEEMS';
  var _memFallback = {};
  var _mallHooked = false;
  var _observerInstalled = false;
  var _syncingGdp = false;

  function getBonus() {
    return root.MathCoreBonus || null;
  }

  function getLocalJson(key, fallback) {
    try {
      if (typeof localStorage !== 'undefined') {
        var raw = localStorage.getItem(key);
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

  function isRealStudentNum(stuStr) {
    var n = Number(stuStr);
    return isNaN(n) || n < 98;
  }

  function computeGdpFromRows(rows) {
    var mallRedeems = [];
    var v2Redeems = [];
    var seenV2Ids = {};

    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      var did = String((r && r.dateID) || '');
      var sc = String((r && r.score) || '');
      var cid = String((r && r.classID) || '').trim().toUpperCase();
      var stu = String((r && r.studentID) || '').trim();
      var rowTs = (r && r.Timestamp) ? (Date.parse(r.Timestamp) || 0) : 0;

      if (did.indexOf('MALL_REDEEM|') === 0) {
        var parts = did.split('|');
        var itemId = parts[1];
        var pm = did.match(/\|P:(\d+)/);
        var tm = did.match(/\|T:(\d+)/);
        if (itemId && cid && stu && isRealStudentNum(stu)) {
          mallRedeems.push({
            sid: cid + '_' + stu,
            itemId: itemId,
            cost: pm ? Number(pm[1]) : 0,
            ts: tm ? Number(tm[1]) : rowTs,
          });
        }
      } else if (sc.charAt(0) === '{' && sc.indexOf('points_redeem') !== -1) {
        try {
          var batch = JSON.parse(sc);
          var evs = Array.isArray(batch && batch.events) ? batch.events : [];
          evs.forEach(function (ev) {
            if (!ev || ev.action !== 'points_redeem') return;
            var p = ev.payload || {};
            if (p.revoked) return;
            var rid = p.id || (String(p.sid || '') + '_' + String(p.ts || ev.clientTs || rowTs));
            if (seenV2Ids[rid]) return;
            seenV2Ids[rid] = true;
            var evSid = String(p.sid || (cid && stu ? cid + '_' + stu : '')).toUpperCase();
            var sep = evSid.lastIndexOf('_');
            if (sep <= 0) return;
            var estu = evSid.slice(sep + 1);
            if (!isRealStudentNum(estu)) return;
            var meta = p.meta || {};
            v2Redeems.push({
              sid: evSid,
              itemId: String(meta.mallItemId || p.sourceType || 'other'),
              cost: Math.abs(Number(p.amount || 0)),
              ts: Number(p.ts || ev.clientTs || rowTs || 0),
            });
          });
        } catch (e) {}
      }
    });

    var combined = mallRedeems.slice();
    v2Redeems.forEach(function (v) {
      var hasMallMatch = mallRedeems.some(function (m) {
        return m.sid === v.sid && m.cost === v.cost && Math.abs(m.ts - v.ts) < 15000;
      });
      if (!hasMallMatch) combined.push(v);
    });

    var totalSalesRevenue = 0;
    var salesByItem = {};
    combined.forEach(function (entry) {
      var c = Math.abs(Number((entry && entry.cost) || 0));
      totalSalesRevenue += c;
      var k = String((entry && entry.itemId) || 'other');
      if (!salesByItem[k]) salesByItem[k] = { count: 0, revenue: 0 };
      salesByItem[k].count += 1;
      salesByItem[k].revenue += c;
    });

    return {
      totalSalesRevenue: Math.round(totalSalesRevenue),
      totalSalesCount: combined.length,
      salesByItem: salesByItem,
      updatedAt: Date.now(),
    };
  }

  function getSystemGdpStats(totalPointsOverride) {
    var b = getBonus();
    var pm = b && b.PointsMall;
    var totalPoints = totalPointsOverride !== undefined
      ? Math.max(0, Number(totalPointsOverride || 0))
      : (pm && typeof pm.getTotalRemainingPoints === 'function' ? pm.getTotalRemainingPoints() : 0);

    var saved = getLocalJson(GDP_STATS_KEY, null);
    var salesRevenue = 0;
    var salesCount = 0;
    var salesByItem = {};
    var updatedAt = 0;

    if (saved && typeof saved === 'object' && typeof saved.totalSalesRevenue === 'number') {
      salesRevenue = Math.max(0, Math.round(saved.totalSalesRevenue));
      salesCount = Math.max(0, Math.round(Number(saved.totalSalesCount || 0)));
      salesByItem = (saved.salesByItem && typeof saved.salesByItem === 'object') ? saved.salesByItem : {};
      updatedAt = Number(saved.updatedAt || 0);
    } else {
      var list = getLocalJson(RECENT_KEY, []);
      if (Array.isArray(list)) {
        list.forEach(function (entry) {
          if (!entry) return;
          var c = Math.abs(Number(entry.cost || 0));
          salesRevenue += c;
          salesCount += 1;
          var key = String(entry.itemId || entry.itemDetail || 'other');
          if (!salesByItem[key]) salesByItem[key] = { count: 0, revenue: 0 };
          salesByItem[key].count += 1;
          salesByItem[key].revenue += c;
        });
      }
      salesRevenue = Math.round(salesRevenue);
    }

    return {
      gdpSalesRevenue: salesRevenue,
      gdpSalesCount: salesCount,
      totalRemainingPoints: totalPoints,
      totalProducedPoints: totalPoints + salesRevenue,
      salesByItem: salesByItem,
      updatedAt: updatedAt,
    };
  }

  function recordLocalGdpSale(itemId, cost) {
    var c = Math.abs(Number(cost || 0));
    var cur = getSystemGdpStats();
    var byItem = Object.assign({}, cur.salesByItem || {});
    var key = String(itemId || 'other');
    var prev = byItem[key] ? Object.assign({}, byItem[key]) : { count: 0, revenue: 0 };
    prev.count += 1;
    prev.revenue += c;
    byItem[key] = prev;
    setLocalJson(GDP_STATS_KEY, {
      totalSalesRevenue: cur.gdpSalesRevenue + c,
      totalSalesCount: cur.gdpSalesCount + 1,
      salesByItem: byItem,
      updatedAt: Date.now(),
    });
  }

  function renderMarketBar() {
    if (typeof document === 'undefined') return;
    var bar = document.getElementById('pointsMallMarketBar');
    if (!bar) return;
    var b = getBonus();
    var pm = b && b.PointsMall;
    if (!pm || typeof pm.getCatalogWithPricing !== 'function') return;

    var data = pm.getCatalogWithPricing();
    var m = data && data.market;
    if (!m) return;

    var gdp = getSystemGdpStats(m.totalPoints);
    var sig = [m.totalPoints, gdp.gdpSalesRevenue, gdp.gdpSalesCount, m.totalStock, m.macroMultiplier].join('|');
    if (bar.dataset.gdpSig === sig && bar.querySelector('[data-mp-gdp-inline="1"]')) return;

    bar.dataset.gdpSig = sig;
    bar.innerHTML =
      '📊 <strong>動態供需定價：</strong>' +
      '全體剩餘積分總量 <strong>' + m.totalPoints + '</strong> 分 · ' +
      '<span data-mp-gdp-inline="1">系統生產總量 <strong>' + gdp.totalProducedPoints + '</strong> 分' +
      '（系統生產總值 GDP / 累計賣出收益 <strong>' + gdp.gdpSalesRevenue + '</strong> 分，共 <strong>' + gdp.gdpSalesCount + '</strong> 筆）</span> · ' +
      '商城剩餘總量 <strong>' + m.totalStock + '</strong> 件 · ' +
      '供需倍率 <strong>' + Number(m.macroMultiplier || 1).toFixed(2) + '×</strong> ' +
      '<span class="text-muted">（商品剩餘越少或全體積分越高，兌換單價越高）</span>';
  }

  function refreshFromCloud() {
    var b = getBonus();
    if (!b || !b.GameBridge || typeof b.GameBridge._fetchSheetRows !== 'function') {
      return Promise.resolve(getSystemGdpStats());
    }
    if (_syncingGdp) return Promise.resolve(getSystemGdpStats());
    _syncingGdp = true;
    return b.GameBridge._fetchSheetRows().then(function (rows) {
      var stats = computeGdpFromRows(rows);
      setLocalJson(GDP_STATS_KEY, stats);
      renderMarketBar();
      return getSystemGdpStats();
    }).catch(function () {
      return getSystemGdpStats();
    }).finally(function () {
      _syncingGdp = false;
    });
  }

  function installMallHooks() {
    if (_mallHooked) return true;
    var b = getBonus();
    var pm = b && b.PointsMall;
    if (!pm) return false;
    _mallHooked = true;

    pm.GDP_STATS_KEY = GDP_STATS_KEY;
    pm.getSystemGdpStats = getSystemGdpStats;

    if (typeof pm.computeMarketState === 'function') {
      var origCompute = pm.computeMarketState.bind(pm);
      pm.computeMarketState = function (inv, totalPointsOverride) {
        var res = origCompute(inv, totalPointsOverride);
        var gdp = getSystemGdpStats(res ? res.totalPoints : totalPointsOverride);
        return Object.assign({}, res, {
          gdpSalesRevenue: gdp.gdpSalesRevenue,
          gdpSalesCount: gdp.gdpSalesCount,
          totalProducedPoints: gdp.totalProducedPoints,
          salesByItem: gdp.salesByItem,
        });
      };
    }

    if (typeof pm.redeemItem === 'function') {
      var origRedeem = pm.redeemItem.bind(pm);
      pm.redeemItem = function (sid, itemId, nowTs) {
        var res = origRedeem(sid, itemId, nowTs);
        if (res && res.ok) {
          var sep = String(sid || '').lastIndexOf('_');
          var stuStr = sep > 0 ? String(sid).slice(sep + 1) : String(sid || '');
          if (isRealStudentNum(stuStr)) {
            recordLocalGdpSale(itemId, res.paidPrice || 0);
          }
          setTimeout(renderMarketBar, 0);
        }
        return res;
      };
    }

    if (typeof pm.syncRemoteInventory === 'function') {
      var origSync = pm.syncRemoteInventory.bind(pm);
      pm.syncRemoteInventory = function (nowTs) {
        return origSync(nowTs).then(function (catalogRes) {
          return refreshFromCloud().then(function () {
            renderMarketBar();
            return pm.getCatalogWithPricing(nowTs);
          });
        });
      };
    }

    return true;
  }

  function installBarObserver() {
    if (_observerInstalled || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    var bar = document.getElementById('pointsMallMarketBar');
    if (!bar) return;
    _observerInstalled = true;
    var obs = new MutationObserver(function () {
      if (!bar.querySelector('[data-mp-gdp-inline="1"]')) {
        renderMarketBar();
      }
    });
    obs.observe(bar, { childList: true, subtree: true, characterData: true });
    renderMarketBar();
  }

  function loadPointsLeaderboardAddon() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.querySelector('script[data-points-leaderboard-a13="1"]')) return;
    try {
      var curSrc = (document.currentScript && document.currentScript.src) || '';
      var lbUrl = curSrc
        ? new URL('points_leaderboard_a13.js?v=20261218a', curSrc).href
        : 'core/points_leaderboard_a13.js?v=20261218a';
      var s = document.createElement('script');
      s.src = lbUrl;
      s.defer = true;
      s.dataset.pointsLeaderboardA13 = '1';
      document.head.appendChild(s);
    } catch (e) {}
  }

  function bootstrap() {
    installMallHooks();
    installBarObserver();
    renderMarketBar();
    loadPointsLeaderboardAddon();
  }

  root.MallGdpStats = {
    GDP_STATS_KEY: GDP_STATS_KEY,
    computeGdpFromRows: computeGdpFromRows,
    getStats: getSystemGdpStats,
    refreshFromCloud: refreshFromCloud,
    renderMarketBar: renderMarketBar,
  };

  loadPointsLeaderboardAddon();

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
    } else {
      bootstrap();
    }
    var tries = 0;
    var timer = setInterval(function () {
      tries += 1;
      bootstrap();
      if ((_mallHooked && _observerInstalled) || tries >= 40) {
        clearInterval(timer);
      }
    }, 250);
  } else {
    bootstrap();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
