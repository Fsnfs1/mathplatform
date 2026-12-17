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

  var ROUTER_VERSION = '20261217f';
  var _lastGasError = '';

  function ensureVersionBadge() {
    if (typeof document === 'undefined') return null;
    try {
      var badge = document.getElementById('mpGasVersionBadge');
      if (badge) return badge;
      var screen = document.getElementById('screen-points');
      if (!screen) return null;
      var h = screen.querySelector('h4, h5');
      badge = document.createElement('span');
      badge.id = 'mpGasVersionBadge';
      badge.className = 'badge bg-info-subtle text-dark border border-info-subtle ms-2';
      badge.style.fontSize = '11px';
      badge.style.verticalAlign = 'middle';
      badge.textContent = 'GAS v' + ROUTER_VERSION + ' · 待同步';
      if (h) {
        h.appendChild(badge);
      } else {
        var card = screen.querySelector('.card') || screen;
        card.insertBefore(badge, card.firstChild);
      }
      return badge;
    } catch (e) {
      return null;
    }
  }

  function setVersionBadge(state, text) {
    var b = ensureVersionBadge();
    if (!b) return;
    if (state === 'loading') {
      b.className = 'badge bg-warning-subtle text-dark border border-warning-subtle ms-2';
    } else if (state === 'ok') {
      b.className = 'badge bg-success-subtle text-success border border-success-subtle ms-2';
    } else if (state === 'err') {
      b.className = 'badge bg-danger-subtle text-danger border border-danger-subtle ms-2';
    } else {
      b.className = 'badge bg-info-subtle text-dark border border-info-subtle ms-2';
    }
    b.textContent = 'GAS v' + ROUTER_VERSION + ' · ' + text;
  }

  function updateGasDiagBanner(ok, detail, testUrl) {
    if (typeof document === 'undefined') return;
    try {
      var screen = document.getElementById('screen-points');
      if (!screen) return;
      var box = document.getElementById('mpGasDiagBanner');
      if (ok) {
        _lastGasError = '';
        setVersionBadge('ok', detail || '已同步');
        if (box) box.remove();
        return;
      }
      setVersionBadge('err', '同步失敗');
      _lastGasError = String(detail || 'UNKNOWN_ERR');
      if (!box) {
        box = document.createElement('div');
        box.id = 'mpGasDiagBanner';
        box.className = 'alert alert-warning py-2 px-3 small mb-3';
        var recentBox = document.getElementById('pointsMallRecentBox');
        if (recentBox && recentBox.parentNode) {
          recentBox.parentNode.insertBefore(box, recentBox);
        } else {
          var card = screen.querySelector('.card') || screen;
          card.appendChild(box);
        }
      }
      var safeDetail = _lastGasError.replace(/[<>&"]/g, '');
      var safeHref = testUrl ? String(testUrl).replace(/"/g, '&quot;') : '';
      box.innerHTML =
        '<div class="fw-bold mb-1">⚠️ 雲端 GAS 同步暫時失敗（v' + ROUTER_VERSION + '）</div>' +
        '<div class="mb-1" style="word-break:break-all;">診斷訊息：<code>' + safeDetail + '</code></div>' +
        '<div class="d-flex flex-wrap gap-2 align-items-center">' +
          '<button type="button" class="btn btn-sm btn-warning fw-bold" onclick="if(window.AppUI&&AppUI.openPointsApp)AppUI.openPointsApp();">🔄 立即重試同步</button>' +
          (safeHref ? '<a class="btn btn-sm btn-outline-dark" target="_blank" rel="noopener" href="' + safeHref + '">🔍 直接測試雲端接口</a>' : '') +
        '</div>';
    } catch (e) {}
  }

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

  function sanitizeGasFetchInit(init) {
    // On iOS Safari / WebKit, `cache: 'no-store'` adds Cache-Control/Pragma headers
    // that trigger a CORS OPTIONS preflight, which Google Apps Script rejects (405).
    // Also set credentials:'omit' so Safari ITP does not block 302 redirects to googleusercontent.com.
    var out = {};
    if (init && typeof init === 'object') {
      for (var k in init) {
        if (Object.prototype.hasOwnProperty.call(init, k)) {
          if (k === 'cache' || k === 'credentials') continue;
          out[k] = init[k];
        }
      }
    }
    var method = String(out.method || 'GET').toUpperCase();
    out.method = method;
    if (!out.mode) out.mode = 'cors';
    out.redirect = 'follow';
    out.credentials = 'omit';
    return out;
  }

  function isGasGetRequest(urlStr, init) {
    if (typeof urlStr !== 'string') return false;
    if (urlStr.indexOf('https://script.google.com/macros/') !== 0) return false;
    var m = (init && init.method) ? String(init.method).toUpperCase() : 'GET';
    return m === 'GET';
  }

  function installFetchInterceptor() {
    if (typeof root.fetch !== 'function' || root.fetch.__mpGasRouterWrapped) return;
    var origFetch = root.fetch.bind(root);
    var wrappedFetch = function (input, init) {
      var gasUrl = getGasReaderUrl();
      var routeQs = _activeRouteQs;
      var shouldUnwrap = _unwrapRowsForNextFetch;
      if (isGasGetRequest(input, init)) {
        var targetUrl = input;
        if (gasUrl && routeQs && input.indexOf(gasUrl) === 0 && input.indexOf('action=') === -1) {
          targetUrl = appendQs(targetUrl, routeQs);
        }
        if (targetUrl.indexOf('_t=') === -1) {
          targetUrl = appendQs(targetUrl, '_t=' + Date.now());
        }
        var safeInit = sanitizeGasFetchInit(init);
        var p = origFetch(targetUrl, safeInit);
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
      var fullUrl = appendQs(appendQs(gasUrl, qs), '_t=' + Date.now());
      var xhrFallback = function (url) {
        return new Promise(function (resolve, reject) {
          if (typeof XMLHttpRequest === 'undefined') return reject(new Error('NO_XHR'));
          try {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', url, true);
            xhr.withCredentials = false;
            xhr.timeout = 18000;
            xhr.onload = function () {
              if (xhr.status >= 200 && xhr.status < 300) {
                try { resolve(JSON.parse(xhr.responseText || '[]')); }
                catch (e) { reject(e); }
              } else {
                reject(new Error('XHR_HTTP_' + xhr.status));
              }
            };
            xhr.onerror = function () { reject(new Error('XHR_ERR')); };
            xhr.ontimeout = function () { reject(new Error('XHR_TIMEOUT')); };
            xhr.send();
          } catch (e) {
            reject(e);
          }
        });
      };
      var fetchWithTimeout = function (url) {
        var opts = { method: 'GET', mode: 'cors', redirect: 'follow', credentials: 'omit' };
        var timer = null;
        if (typeof AbortController === 'function') {
          var ctrl = new AbortController();
          opts.signal = ctrl.signal;
          timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 18000);
        }
        return root.fetch(url, opts)
          .then(function (r) {
            if (timer) clearTimeout(timer);
            if (!r || !r.ok) throw new Error('HTTP_' + (r ? r.status : 0));
            return r.json();
          })
          .catch(function (fetchErr) {
            if (timer) clearTimeout(timer);
            var fMsg = (fetchErr && (fetchErr.message || String(fetchErr))) || 'FETCH_ERR';
            return xhrFallback(url).catch(function (xhrErr) {
              var xMsg = (xhrErr && (xhrErr.message || String(xhrErr))) || 'XHR_ERR';
              throw new Error('fetch=' + fMsg + ' | xhr=' + xMsg);
            });
          });
      };
      setVersionBadge('loading', '同步中...');
      var p = fetchWithTimeout(fullUrl)
        .then(function (json) {
          var arr = Array.isArray(json) ? json : (json && (json.data || json.rows)) || [];
          if (arr.length) {
            updateGasDiagBanner(true, '✅ 已同步 ' + arr.length + ' 筆');
          } else {
            if (_routeCache[cacheKey] && _routeCache[cacheKey].p === p) {
              delete _routeCache[cacheKey];
            }
            updateGasDiagBanner(false, 'EMPTY_ROWS (0筆, route=' + (qs || 'all') + ')', fullUrl);
          }
          return arr;
        })
        .catch(function (err) {
          if (_routeCache[cacheKey] && _routeCache[cacheKey].p === p) {
            delete _routeCache[cacheKey];
          }
          updateGasDiagBanner(false, (err && err.message) || String(err || 'NET_ERR'), fullUrl);
          return [];
        });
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
    ensureVersionBadge();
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
