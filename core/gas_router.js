/**
 * core/gas_router.js
 * Lightweight GAS Snapshot+Delta Route Dispatcher & Per-Route Cache (20s TTL).
 * Automatically routes high-school (`ann29`) sheet reads to fine-grained GAS endpoints:
 * - PointsLedger.syncRemoteBalance / PointsMall.syncRemoteInventory -> ?action=ann29_mall
 * - GameBridge / Drill1204TimeBridge / Bonus1204Tracker per-student -> ?action=ann29_student&classID=...&studentID=...
 * - GameBridge.syncRemoteBoard                                      -> ?action=ann29_board&prefix=GAME
 * - MathCoreAdaptive1204.syncRemoteLeaderboards                     -> ?action=ann29_board&prefix=DRILL1204
 * - VoucherA13.syncRemoteVouchers                                   -> ?action=ann29_vouchers
 * - PersistenceModule.syncAllProfilesFromSheet                      -> ?action=ann29_profiles
 * - PersistenceModule.fetchStudentFromSheet                         -> ?action=ann29_profiles&classID=...&studentID=...
 */
(function (root) {
  'use strict';

  if (root.__MP_GAS_ROUTER_INSTALLED__) return;
  root.__MP_GAS_ROUTER_INSTALLED__ = true;

  var CACHE_TTL_MS = 20000;
  var _routeCache = {};
  var _activeRouteQs = '';
  var _unwrapRowsForNextFetch = false;

  function getGasReaderUrl() {
    var cfg = root.MathCoreConfig;
    if (cfg && cfg.endpoints && cfg.endpoints.gasSheetReaderUrl) {
      return String(cfg.endpoints.gasSheetReaderUrl).trim();
    }
    var pcfg = root.PERSISTENCE_CONFIG || (root.PersistenceModule && root.PersistenceModule.PERSISTENCE_CONFIG);
    if (pcfg && pcfg.gasSheetReaderUrl) {
      return String(pcfg.gasSheetReaderUrl).trim();
    }
    return '';
  }

  function buildQs(params) {
    if (!params || typeof params !== 'object') return '';
    var keys = Object.keys(params).sort();
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var v = params[k];
      if (v !== undefined && v !== null && String(v) !== '') {
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
      }
    }
    return parts.join('&');
  }

  function appendQs(baseUrl, qs) {
    if (!qs) return baseUrl;
    return baseUrl + (baseUrl.indexOf('?') >= 0 ? '&' : '?') + qs;
  }

  function parseSid(sid) {
    var s = String(sid || '').trim();
    var idx = s.lastIndexOf('_');
    if (idx <= 0) return null;
    var cid = s.slice(0, idx).trim().toUpperCase();
    var stu = s.slice(idx + 1).trim();
    return (cid && stu) ? { classID: cid, studentID: stu } : null;
  }

  function installFetchInterceptor() {
    if (typeof root.fetch !== 'function' || root.fetch.__mpGasRouterWrapped) return;
    var origFetch = root.fetch.bind(root);
    var wrappedFetch = function (input, init) {
      var gasUrl = getGasReaderUrl();
      var routeQs = _activeRouteQs;
      var shouldUnwrap = _unwrapRowsForNextFetch;
      if (gasUrl && routeQs && typeof input === 'string' && input.indexOf(gasUrl) === 0 && input.indexOf('action=') === -1) {
        var targetUrl = appendQs(input, routeQs);
        var p = origFetch(targetUrl, init);
        if (shouldUnwrap) {
          return p.then(function (resp) {
            if (!resp || typeof resp.json !== 'function') return resp;
            var origJson = resp.json.bind(resp);
            return new Proxy(resp, {
              get: function (target, prop) {
                if (prop === 'json') {
                  return function () {
                    return origJson().then(function (data) {
                      if (Array.isArray(data)) return data;
                      if (data && Array.isArray(data.rows)) return data.rows;
                      if (data && Array.isArray(data.data)) return data.data;
                      return data;
                    });
                  };
                }
                var val = target[prop];
                return typeof val === 'function' ? val.bind(target) : val;
              }
            });
          });
        }
        return p;
      }
      return origFetch(input, init);
    };
    wrappedFetch.__mpGasRouterWrapped = true;
    root.fetch = wrappedFetch;
  }

  function withRoute(qs, fn, ctx, args, unwrapRows) {
    var prevQs = _activeRouteQs;
    var prevUnwrap = _unwrapRowsForNextFetch;
    _activeRouteQs = qs || '';
    _unwrapRowsForNextFetch = !!unwrapRows;
    try {
      return fn.apply(ctx, args);
    } finally {
      _activeRouteQs = prevQs;
      _unwrapRowsForNextFetch = prevUnwrap;
    }
  }

  function hookBonusModule() {
    var B = root.MathCoreBonus;
    if (!B || !B.GameBridge || B.GameBridge.__mpGasRouterHooked) return;
    B.GameBridge.__mpGasRouterHooked = true;

    B.GameBridge._fetchSheetRows = function (params) {
      var gasUrl = getGasReaderUrl();
      if (!gasUrl || typeof root.fetch !== 'function') return Promise.resolve([]);
      var qs = params ? buildQs(params) : _activeRouteQs;
      var cacheKey = qs || '__ALL__';
      var hit = _routeCache[cacheKey];
      if (hit && hit.p && Date.now() - hit.ts < CACHE_TTL_MS) {
        return hit.p;
      }
      var fullUrl = appendQs(gasUrl, qs);
      var p = root.fetch(fullUrl, { method: 'GET', mode: 'cors', redirect: 'follow', cache: 'no-store' })
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (json) { return Array.isArray(json) ? json : (json && (json.data || json.rows)) || []; })
        .catch(function () { return []; });
      _routeCache[cacheKey] = { ts: Date.now(), p: p };
      return p;
    };

    if (B.PointsLedger && typeof B.PointsLedger.syncRemoteBalance === 'function') {
      var origBal = B.PointsLedger.syncRemoteBalance;
      B.PointsLedger.syncRemoteBalance = function () {
        return withRoute('action=ann29_mall', origBal, this, arguments, false);
      };
    }

    if (B.PointsMall && typeof B.PointsMall.syncRemoteInventory === 'function') {
      var origInv = B.PointsMall.syncRemoteInventory;
      B.PointsMall.syncRemoteInventory = function () {
        return withRoute('action=ann29_mall', origInv, this, arguments, false);
      };
    }

    if (typeof B.GameBridge.syncRemoteBoard === 'function') {
      var origBoard = B.GameBridge.syncRemoteBoard;
      B.GameBridge.syncRemoteBoard = function () {
        return withRoute('action=ann29_board&prefix=GAME', origBoard, this, arguments, false);
      };
    }

    if (typeof B.GameBridge.syncRemotePlaytime === 'function') {
      var origGtime = B.GameBridge.syncRemotePlaytime;
      B.GameBridge.syncRemotePlaytime = function (sid) {
        var p = parseSid(sid);
        var qs = p ? buildQs({ action: 'ann29_student', classID: p.classID, studentID: p.studentID }) : '';
        return withRoute(qs, origGtime, this, arguments, false);
      };
    }

    if (B.Drill1204TimeBridge && typeof B.Drill1204TimeBridge.syncRemotePlaytime === 'function') {
      var origDtime = B.Drill1204TimeBridge.syncRemotePlaytime;
      B.Drill1204TimeBridge.syncRemotePlaytime = function (sid) {
        var p = parseSid(sid);
        var qs = p ? buildQs({ action: 'ann29_student', classID: p.classID, studentID: p.studentID }) : '';
        return withRoute(qs, origDtime, this, arguments, false);
      };
    }

    if (B.Bonus1204Tracker && typeof B.Bonus1204Tracker.syncRemoteBonus1204 === 'function') {
      var origB1204 = B.Bonus1204Tracker.syncRemoteBonus1204;
      B.Bonus1204Tracker.syncRemoteBonus1204 = function (sid) {
        var p = parseSid(sid);
        var qs = p ? buildQs({ action: 'ann29_student', classID: p.classID, studentID: p.studentID }) : '';
        return withRoute(qs, origB1204, this, arguments, false);
      };
    }
  }

  function hookAdaptive1204() {
    var A = root.MathCoreAdaptive1204;
    if (!A || typeof A.syncRemoteLeaderboards !== 'function' || A.__mpGasRouterHooked) return;
    A.__mpGasRouterHooked = true;
    var origLb = A.syncRemoteLeaderboards;
    A.syncRemoteLeaderboards = function () {
      return withRoute('action=ann29_board&prefix=DRILL1204', origLb, this, arguments, false);
    };
  }

  function hookVouchers() {
    var V = root.VoucherA13;
    if (!V || typeof V.syncRemoteVouchers !== 'function' || V.__mpGasRouterHooked) return;
    V.__mpGasRouterHooked = true;
    var origV = V.syncRemoteVouchers;
    V.syncRemoteVouchers = function () {
      return withRoute('action=ann29_vouchers', origV, this, arguments, false);
    };
  }

  function hookPersistence() {
    var PM = root.PersistenceModule;
    if (PM && !PM.__mpGasRouterHooked) {
      PM.__mpGasRouterHooked = true;
      if (typeof PM.syncAllProfilesFromSheet === 'function') {
        var origSyncAll = PM.syncAllProfilesFromSheet;
        var wrappedSyncAll = function () {
          return withRoute('action=ann29_profiles', origSyncAll, this, arguments, false);
        };
        PM.syncAllProfilesFromSheet = wrappedSyncAll;
        if (root.syncAllProfilesFromSheet === origSyncAll) {
          root.syncAllProfilesFromSheet = wrappedSyncAll;
        }
      }
      if (typeof PM.fetchStudentFromSheet === 'function') {
        var origFetchStu = PM.fetchStudentFromSheet;
        var wrappedFetchStu = function (classID, studentID) {
          var qs = (classID && studentID !== undefined && studentID !== null && String(studentID) !== '')
            ? buildQs({ action: 'ann29_profiles', classID: String(classID).trim().toUpperCase(), studentID: String(parseInt(studentID, 10) || studentID).trim() })
            : 'action=ann29_profiles';
          return withRoute(qs, origFetchStu, this, arguments, true);
        };
        PM.fetchStudentFromSheet = wrappedFetchStu;
        if (root.fetchStudentFromSheet === origFetchStu) {
          root.fetchStudentFromSheet = wrappedFetchStu;
        }
      }
    }
  }

  function hookAll() {
    installFetchInterceptor();
    hookBonusModule();
    hookAdaptive1204();
    hookVouchers();
    hookPersistence();
  }

  hookAll();
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', hookAll, true);
    setTimeout(hookAll, 150);
    setTimeout(hookAll, 800);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
