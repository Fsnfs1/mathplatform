/**
 * core/gas_router.js
 * Lightweight GAS Snapshot+Delta Route Dispatcher, iOS Safari Fetch/XHR Hardening,
 * & Per-Route Cache (20s TTL).
 * Handles frozen `MathCoreBonus.GameBridge` cleanly by intercepting `window.fetch`
 * directly with CORS-safe headers (`credentials:'omit'`, no `cache:'no-store'`),
 * 18s timeout, automatic `XMLHttpRequest` fallback, and live A13 status diagnostics.
 */
(function (root) {
  'use strict';

  if (root.__MP_GAS_ROUTER_INSTALLED__) return;
  root.__MP_GAS_ROUTER_INSTALLED__ = true;

  var ROUTER_VERSION = '20261217g';
  var CACHE_TTL_MS = 20000;
  var _routeCache = {};
  var _activeRouteQs = '';
  var _unwrapRowsForNextFetch = false;
  var _bonusHooked = false;
  var _adaptiveHooked = false;
  var _vouchersHooked = false;
  var _persistenceHooked = false;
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
          if (k === 'cache' || k === 'credentials' || k === 'signal') continue;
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

  function xhrGetJson(url) {
    return new Promise(function (resolve, reject) {
      if (typeof XMLHttpRequest === 'undefined') return reject(new Error('NO_XHR'));
      try {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.withCredentials = false;
        xhr.timeout = 18000;
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 300) {
            var rawText = xhr.responseText || '[]';
            try {
              var parsed = JSON.parse(rawText);
              resolve({ data: parsed, rawText: rawText, status: xhr.status });
            } catch (e) {
              reject(new Error('XHR_JSON_ERR'));
            }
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
  }

  function makeFakeResponse(data, rawText, status, shouldUnwrap) {
    var payload = data;
    if (shouldUnwrap) {
      if (Array.isArray(data)) payload = data;
      else if (data && Array.isArray(data.rows)) payload = data.rows;
      else if (data && Array.isArray(data.data)) payload = data.data;
    }
    return {
      ok: true,
      status: status || 200,
      json: function () { return Promise.resolve(payload); },
      text: function () { return Promise.resolve(rawText || JSON.stringify(payload)); },
      clone: function () { return makeFakeResponse(data, rawText, status, shouldUnwrap); }
    };
  }

  function installFetchInterceptor() {
    if (typeof root.fetch !== 'function' || root.fetch.__mpGasRouterWrapped) return;
    var origFetch = root.fetch.bind(root);

    var wrappedFetch = function (input, init) {
      var gasUrl = getGasReaderUrl();
      var routeQs = _activeRouteQs;
      var shouldUnwrap = _unwrapRowsForNextFetch;

      if (isGasGetRequest(input, init)) {
        var isSheetReader = !!(gasUrl && input.indexOf(gasUrl) === 0);
        var targetUrl = input;
        if (isSheetReader && routeQs && input.indexOf('action=') === -1) {
          targetUrl = appendQs(targetUrl, routeQs);
        }

        // Per-route cache for sheet reader requests (20s TTL, never caches failures/empty)
        var cacheKey = '';
        if (isSheetReader) {
          var qIdx = targetUrl.indexOf('?');
          cacheKey = (qIdx >= 0 ? targetUrl.slice(qIdx + 1) : '__ALL__').replace(/(&|^)_t=\d+/g, '');
          var hit = _routeCache[cacheKey];
          if (hit && hit.p && Date.now() - hit.ts < CACHE_TTL_MS) {
            return hit.p.then(function (resObj) {
              return makeFakeResponse(resObj.data, resObj.rawText, resObj.status, shouldUnwrap);
            });
          }
          setVersionBadge('loading', '同步中...');
        }

        var finalUrl = targetUrl.indexOf('_t=') === -1 ? appendQs(targetUrl, '_t=' + Date.now()) : targetUrl;
        var safeInit = sanitizeGasFetchInit(init);

        var runFetchWithFallback = function () {
          var opts = {};
          for (var k in safeInit) {
            if (Object.prototype.hasOwnProperty.call(safeInit, k)) opts[k] = safeInit[k];
          }
          var timer = null;
          if (typeof AbortController === 'function') {
            var ctrl = new AbortController();
            opts.signal = ctrl.signal;
            timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 18000);
          }
          return origFetch(finalUrl, opts)
            .then(function (resp) {
              if (timer) clearTimeout(timer);
              if (!resp || !resp.ok) throw new Error('HTTP_' + (resp ? resp.status : 0));
              return resp.text().then(function (rawText) {
                var parsed;
                try { parsed = JSON.parse(rawText || '[]'); }
                catch (e) { throw new Error('JSON_PARSE_ERR'); }
                return { data: parsed, rawText: rawText, status: resp.status };
              });
            })
            .catch(function (fetchErr) {
              if (timer) clearTimeout(timer);
              var fMsg = (fetchErr && (fetchErr.message || String(fetchErr))) || 'FETCH_ERR';
              return xhrGetJson(finalUrl).catch(function (xhrErr) {
                var xMsg = (xhrErr && (xhrErr.message || String(xhrErr))) || 'XHR_ERR';
                throw new Error('fetch=' + fMsg + ' | xhr=' + xMsg);
              });
            });
        };

        var sharedP = runFetchWithFallback()
          .then(function (resObj) {
            if (isSheetReader) {
              var d = resObj.data;
              var arr = Array.isArray(d) ? d : (d && (d.rows || d.data)) || [];
              if (arr.length) {
                updateGasDiagBanner(true, '✅ 已同步 ' + arr.length + ' 筆');
              } else {
                if (_routeCache[cacheKey] && _routeCache[cacheKey].p === sharedP) {
                  delete _routeCache[cacheKey];
                }
                updateGasDiagBanner(false, 'EMPTY_ROWS (0筆, route=' + (cacheKey || 'all') + ')', finalUrl);
              }
            }
            return resObj;
          })
          .catch(function (err) {
            if (isSheetReader) {
              if (_routeCache[cacheKey] && _routeCache[cacheKey].p === sharedP) {
                delete _routeCache[cacheKey];
              }
              updateGasDiagBanner(false, (err && err.message) || String(err || 'NET_ERR'), finalUrl);
            }
            throw err;
          });

        if (isSheetReader && cacheKey) {
          _routeCache[cacheKey] = { ts: Date.now(), p: sharedP };
        }

        return sharedP.then(function (resObj) {
          return makeFakeResponse(resObj.data, resObj.rawText, resObj.status, shouldUnwrap);
        });
      }

      return origFetch(input, init);
    };

    wrappedFetch.__mpGasRouterWrapped = true;
    root.fetch = wrappedFetch;
  }

  function clearBonusRowsCache() {
    try {
      var B = root.MathCoreBonus;
      if (B && B.GameBridge && B.GameBridge._rowsCache) {
        B.GameBridge._rowsCache.ts = 0;
        B.GameBridge._rowsCache.p = null;
      }
    } catch (e) {}
  }

  function withRoute(qs, fn, ctx, args, unwrapRows) {
    var prevQs = _activeRouteQs;
    var prevUnwrap = _unwrapRowsForNextFetch;
    _activeRouteQs = qs || '';
    _unwrapRowsForNextFetch = !!unwrapRows;
    // Clear GameBridge's internal single-key _rowsCache so distinct routes
    // (ann29_mall vs ann29_vouchers vs ann29_student) always use our per-route cache.
    clearBonusRowsCache();
    try {
      return fn.apply(ctx, args);
    } finally {
      _activeRouteQs = prevQs;
      _unwrapRowsForNextFetch = prevUnwrap;
    }
  }

  function hookBonusModule() {
    var B = root.MathCoreBonus;
    if (!B || _bonusHooked) return;
    _bonusHooked = true;

    try {
      if (B.PointsLedger && typeof B.PointsLedger.syncRemoteBalance === 'function') {
        var origBal = B.PointsLedger.syncRemoteBalance;
        B.PointsLedger.syncRemoteBalance = function () {
          return withRoute('action=ann29_mall', origBal, this, arguments, false);
        };
      }
    } catch (e) {}

    try {
      if (B.PointsMall && typeof B.PointsMall.syncRemoteInventory === 'function') {
        var origInv = B.PointsMall.syncRemoteInventory;
        B.PointsMall.syncRemoteInventory = function () {
          return withRoute('action=ann29_mall', origInv, this, arguments, false);
        };
      }
    } catch (e) {}

    try {
      if (B.Drill1204TimeBridge && typeof B.Drill1204TimeBridge.syncRemotePlaytime === 'function') {
        var origDtime = B.Drill1204TimeBridge.syncRemotePlaytime;
        B.Drill1204TimeBridge.syncRemotePlaytime = function (sid) {
          var p = parseSid(sid);
          var qs = p ? buildQs({ action: 'ann29_student', classID: p.classID, studentID: p.studentID }) : '';
          return withRoute(qs, origDtime, this, arguments, false);
        };
      }
    } catch (e) {}

    try {
      if (B.Bonus1204Tracker && typeof B.Bonus1204Tracker.syncRemoteBonus1204 === 'function') {
        var origB1204 = B.Bonus1204Tracker.syncRemoteBonus1204;
        B.Bonus1204Tracker.syncRemoteBonus1204 = function (sid) {
          var p = parseSid(sid);
          var qs = p ? buildQs({ action: 'ann29_student', classID: p.classID, studentID: p.studentID }) : '';
          return withRoute(qs, origB1204, this, arguments, false);
        };
      }
    } catch (e) {}
  }

  function hookAdaptive1204() {
    var A = root.MathCoreAdaptive1204;
    if (!A || typeof A.syncRemoteLeaderboards !== 'function' || _adaptiveHooked) return;
    _adaptiveHooked = true;
    try {
      var origLb = A.syncRemoteLeaderboards;
      A.syncRemoteLeaderboards = function () {
        return withRoute('action=ann29_board&prefix=DRILL1204', origLb, this, arguments, false);
      };
    } catch (e) {}
  }

  function hookVouchers() {
    var V = root.VoucherA13;
    if (!V || typeof V.syncRemoteVouchers !== 'function' || _vouchersHooked) return;
    _vouchersHooked = true;
    try {
      var origV = V.syncRemoteVouchers;
      V.syncRemoteVouchers = function () {
        return withRoute('action=ann29_vouchers', origV, this, arguments, false);
      };
    } catch (e) {}
  }

  function hookPersistence() {
    var PM = root.PersistenceModule;
    if (!PM || _persistenceHooked) return;
    _persistenceHooked = true;
    try {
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
    } catch (e) {}
    try {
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
    } catch (e) {}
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
    setTimeout(hookAll, 2500);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
