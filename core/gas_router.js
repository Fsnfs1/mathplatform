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

  var ROUTER_VERSION = '20261218a';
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
          '<button type="button" class="btn btn-sm btn-warning fw-bold" onclick="if(window.__MP_GAS_CLEAR_CACHE__)window.__MP_GAS_CLEAR_CACHE__();if(window.AppUI&&AppUI.openPointsApp)AppUI.openPointsApp();">🔄 立即重試同步</button>' +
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
    // On iOS Safari / WebKit, `cache: 'no-store'` or custom headers add Cache-Control/Pragma
    // that trigger a CORS OPTIONS preflight, which Google Apps Script rejects (405).
    // Also set credentials:'omit' so Safari ITP does not block 302 redirects to googleusercontent.com.
    var out = {};
    if (init && typeof init === 'object') {
      for (var k in init) {
        if (Object.prototype.hasOwnProperty.call(init, k)) {
          if (k === 'cache' || k === 'credentials' || k === 'signal' || k === 'headers') continue;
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

  function extractUrlStr(input) {
    if (typeof input === 'string') return input;
    if (input && typeof input.url === 'string') return input.url;
    if (input && typeof input.href === 'string') return input.href;
    return '';
  }

  function isGasGetRequest(input, init) {
    var urlStr = extractUrlStr(input);
    if (!urlStr || urlStr.indexOf('https://script.google.com/macros/') !== 0) return false;
    var m = (init && init.method)
      ? String(init.method).toUpperCase()
      : (input && input.method ? String(input.method).toUpperCase() : 'GET');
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
    var origFetch = (root.fetch.__mpOrigFetch && typeof root.fetch.__mpOrigFetch === 'function')
      ? root.fetch.__mpOrigFetch
      : root.fetch.bind(root);

    var wrappedFetch = function (input, init) {
      var gasUrl = getGasReaderUrl();
      var routeQs = _activeRouteQs;
      var shouldUnwrap = _unwrapRowsForNextFetch;

      if (isGasGetRequest(input, init)) {
        var rawUrl = extractUrlStr(input);
        var isSheetReader = !!(gasUrl && rawUrl.indexOf(gasUrl) === 0);
        var targetUrl = rawUrl;
        if (isSheetReader && routeQs && rawUrl.indexOf('action=') === -1) {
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

    var RECONCILE_1211_CUTOFF_MS = Date.parse('2026-12-11T23:59:59+08:00');
    var _syncedSids = {};

    function safeGetLocalJson(key, fallback) {
      try {
        if (typeof localStorage !== 'undefined') {
          var raw = localStorage.getItem(key);
          if (raw) return JSON.parse(raw);
        }
      } catch (e) {}
      return fallback;
    }

    function safeSetLocalJson(key, val) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(key, JSON.stringify(val));
        }
      } catch (e) {}
    }

    function getMacauDateStrNow() {
      return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    }

    function fetchProfilesRows() {
      var gasUrl = getGasReaderUrl();
      if (!gasUrl || typeof root.fetch !== 'function') return Promise.resolve([]);
      return root.fetch(appendQs(gasUrl, 'action=ann29_profiles'), { mode: 'cors', credentials: 'omit' })
        .then(function (r) { return r && r.ok ? r.json() : []; })
        .then(function (d) { return Array.isArray(d) ? d : ((d && (d.rows || d.data)) || []); })
        .catch(function () { return []; });
    }

    function seedCombinedRowsCache(combinedRows) {
      try {
        if (B && B.GameBridge && B.GameBridge._rowsCache && Array.isArray(combinedRows) && combinedRows.length) {
          B.GameBridge._rowsCache.ts = Date.now();
          B.GameBridge._rowsCache.p = Promise.resolve(combinedRows);
        }
      } catch (e) {}
    }

    // Prevent a fresh device (before first cloud sync) from overwriting real cloud points with C:0/C:1 from dailyLogin
    try {
      if (B.PointsLedger && typeof B.PointsLedger.pushBalance === 'function' && !B.PointsLedger.pushBalance.__mpGuarded) {
        var origPushBal = B.PointsLedger.pushBalance.bind(B.PointsLedger);
        var guardedPushBal = function (sid) {
          try {
            var normSid = String(sid || '').trim().toUpperCase();
            if (normSid && !_syncedSids[normSid]) {
              var ledger = B.PointsLedger.getLedger(normSid);
              var entries = (ledger && Array.isArray(ledger.entries)) ? ledger.entries : [];
              var hasSubstantive = entries.some(function (e) {
                return e && !e.revoked && e.sourceType !== 'dailyLogin';
              });
              var bal = B.PointsLedger.getBalance(normSid);
              if (!hasSubstantive && Number(bal.confirmed || 0) <= 1) {
                return;
              }
            }
          } catch (e) {}
          return origPushBal(sid);
        };
        guardedPushBal.__mpGuarded = true;
        B.PointsLedger.pushBalance = guardedPushBal;
      }
    } catch (e) {}

    // Protect PointsLedger.syncRemoteBalance against unconditional P1_RECONCILE_1211_LOCK short-circuiting:
    // keep pre-12/11 baseline locked, while allowing post-12/11 cloud points & A15 password-reset deductions to sync.
    try {
      if (B.PointsLedger && typeof B.PointsLedger.syncRemoteBalance === 'function') {
        var safeSyncRemoteBalance = function (sid) {
          var PL = B.PointsLedger;
          var fetchMallP = withRoute('action=ann29_mall', function () {
            return B.GameBridge._fetchSheetRows();
          }, B.GameBridge, [], false).catch(function () { return []; });
          var fetchProfP = fetchProfilesRows();
          return Promise.all([fetchMallP, fetchProfP]).then(function (pair) {
            var mallRows = Array.isArray(pair[0]) ? pair[0] : [];
            var profRows = Array.isArray(pair[1]) ? pair[1] : [];
            var rows = mallRows.concat(profRows);
            seedCombinedRowsCache(rows);
            var gmap = safeGetLocalJson('MP_V2_POINTS_GLOBAL_MAP', {});
            var zeroSpendTs = {};
            var pwdResetTs = {};
            rows.forEach(function (r) {
              var did = String((r && r.dateID) || '');
              var cid = String((r && r.classID) || '').trim().toUpperCase();
              var stu = String((r && r.studentID) || '').trim().replace(/^0+/, '');
              if (!cid || !stu) return;
              var k = cid + '_' + stu;
              var rowTs = (r && r.Timestamp) ? (Date.parse(r.Timestamp) || 0) : 0;
              if (did.indexOf('MALL_REDEEM|') === 0) {
                var pm = did.match(/\|P:(\d+)/), bm = did.match(/\|B:(\d+)/), tm = did.match(/\|T:(\d+)/);
                var ts = tm ? Number(tm[1]) : rowTs;
                if (bm && pm && (Number(bm[1]) - Number(pm[1])) <= 1) {
                  if (!zeroSpendTs[k]) zeroSpendTs[k] = [];
                  zeroSpendTs[k].push(ts);
                }
              } else if (did.indexOf('PWD_RESET_DONE|') === 0) {
                var rtm = did.match(/\|T:(\d+)/);
                var rts = rtm ? Number(rtm[1]) : rowTs;
                if (!zeroSpendTs[k]) zeroSpendTs[k] = [];
                zeroSpendTs[k].push(rts);
                if (!pwdResetTs[k]) pwdResetTs[k] = [];
                pwdResetTs[k].push(rts);
              } else if (did.indexOf('PWD|HASH:') === 0) {
                var ptm = did.match(/\|TS:(\d+)/);
                var pts = ptm ? Number(ptm[1]) : rowTs;
                if (pts >= 1797465600000) {
                  if (!zeroSpendTs[k]) zeroSpendTs[k] = [];
                  zeroSpendTs[k].push(pts);
                  if (!pwdResetTs[k]) pwdResetTs[k] = [];
                  pwdResetTs[k].push(pts);
                }
              }
            });
            var balRowsByKey = {};
            mallRows.forEach(function (r) {
              var did = String((r && r.dateID) || '');
              if (did.indexOf('POINTS_BAL|') !== 0) return;
              var cid = String((r && r.classID) || '').trim().toUpperCase();
              var stu = String((r && r.studentID) || '').trim().replace(/^0+/, '');
              if (!cid || !stu) return;
              var k = cid + '_' + stu;
              var cm = did.match(/\|C:(\d+)/), pm = did.match(/\|P:(\d+)/), tm = did.match(/\|T:(\d+)/);
              var rowTs = (r && r.Timestamp) ? (Date.parse(r.Timestamp) || 0) : 0;
              var ts = tm ? Number(tm[1]) : rowTs;
              var cVal = cm ? Number(cm[1]) : 0;
              var pVal = pm ? Number(pm[1]) : 0;
              if (!balRowsByKey[k]) balRowsByKey[k] = [];
              balRowsByKey[k].push({ confirmed: cVal, pending: pVal, ts: ts });
            });
            Object.keys(balRowsByKey).forEach(function (k) {
              var list = balRowsByKey[k].sort(function (a, b) { return a.ts - b.ts; });
              var zList = zeroSpendTs[k] || [];
              var pList = pwdResetTs[k] || [];
              var cloudCur = null;
              list.forEach(function (item) {
                // Ignore uncorroborated fresh-device C:0/C:1 overwrites when student already had a positive balance
                if (cloudCur && Number(cloudCur.confirmed || 0) >= 5 && item.confirmed <= 1 && item.pending === 0) {
                  var corroborated = zList.some(function (zt) { return Math.abs(item.ts - zt) <= 120000; }) ||
                    (item.confirmed === 0 && pList.some(function (pt) { return pt <= item.ts + 120000; }));
                  if (!corroborated) return;
                }
                if (!cloudCur || item.ts >= (cloudCur.ts || 0)) {
                  cloudCur = { confirmed: item.confirmed, pending: item.pending, ts: item.ts };
                }
              });
              if (cloudCur) {
                gmap[k] = cloudCur;
              }
            });
            safeSetLocalJson('MP_V2_POINTS_GLOBAL_MAP', gmap);

            var pwdSyncP = (sid && root.MathPwdResetA15 && typeof root.MathPwdResetA15.syncCloudPasswordResetDeductions === 'function')
              ? Promise.resolve(root.MathPwdResetA15.syncCloudPasswordResetDeductions(sid, true)).catch(function () { return null; })
              : Promise.resolve(null);

            return pwdSyncP.then(function () {
              if (sid) {
                var normSid = String(sid).trim().toUpperCase();
                var remoteInfo = gmap[normSid];
                if (remoteInfo) {
                  var localBal = PL.getBalance(sid);
                  var entries = (localBal && Array.isArray(localBal.entries)) ? localBal.entries : [];
                  var hasReconcileLock = entries.some(function (e) {
                    return e && e.id === 'P1_RECONCILE_1211_LOCK_' + normSid;
                  });
                  var remoteTs = Number(remoteInfo.ts || 0);
                  if (!hasReconcileLock || remoteTs > RECONCILE_1211_CUTOFF_MS) {
                    var latestLocalTs = entries.reduce(function (mx, e) {
                      return Math.max(mx, Number((e && e.ts) || 0));
                    }, 0);
                    var latestSubstantiveLocalTs = entries.reduce(function (mx, e) {
                      if (!e || e.sourceType === 'dailyLogin') return mx;
                      return Math.max(mx, Number(e.ts || 0));
                    }, 0);
                    var onlyDailyLoginNewer =
                      latestSubstantiveLocalTs < remoteTs - 2000;
                    if (
                      (remoteTs > latestLocalTs + 2000 || onlyDailyLoginNewer) &&
                      Number(remoteInfo.confirmed || 0) !== Number(localBal.confirmed || 0)
                    ) {
                      var ledger = PL.getLedger(sid);
                      var diff = Number(remoteInfo.confirmed || 0) - Number(localBal.confirmed || 0);
                      ledger.entries.push({
                        id: 'SYNC_' + Date.now(),
                        sid: sid,
                        sourceType: 'cloud_sync',
                        amount: diff,
                        status: 'confirmed',
                        dateStr: getMacauDateStrNow(),
                        ts: Math.max(remoteTs, Date.now()),
                        meta: { reason: '雲端積分同步對帳' },
                        revoked: false
                      });
                      safeSetLocalJson(PL._key(sid), ledger);
                    }
                  }
                  _syncedSids[normSid] = true;
                }
              }
              return sid ? PL.getBalance(sid) : gmap;
            });
          }).catch(function () {
            return sid ? PL.getBalance(sid) : {};
          });
        };

        // Use an accessor property so legacy app.html installReconcile1211SyncGuards()
        // cannot overwrite and disable cloud balance syncing.
        try {
          Object.defineProperty(B.PointsLedger, 'syncRemoteBalance', {
            configurable: true,
            enumerable: true,
            get: function () { return safeSyncRemoteBalance; },
            set: function () {}
          });
        } catch (defErr) {
          B.PointsLedger.syncRemoteBalance = safeSyncRemoteBalance;
        }
      }
    } catch (e) {}

    try {
      if (B.PointsMall && typeof B.PointsMall.syncRemoteInventory === 'function') {
        var origInv = B.PointsMall.syncRemoteInventory;
        B.PointsMall.syncRemoteInventory = function () {
          var invP = withRoute('action=ann29_mall', origInv, this, arguments, false);
          return Promise.resolve(invP).then(function (res) {
            return Promise.all([
              withRoute('action=ann29_mall', function () { return B.GameBridge._fetchSheetRows(); }, B.GameBridge, [], false).catch(function () { return []; }),
              fetchProfilesRows()
            ]).then(function (pair) {
              var merged = (Array.isArray(pair[0]) ? pair[0] : []).concat(Array.isArray(pair[1]) ? pair[1] : []);
              seedCombinedRowsCache(merged);
              return res;
            }).catch(function () { return res; });
          });
        };
      }
    } catch (e) {}

    // GameBridge is Object.freeze()'d in core/bonus.js, so delegate via Object.create()
    // with explicit property descriptors (required to shadow non-writable frozen methods
    // in strict mode) to route syncRemoteBoard -> ann29_board&prefix=GAME (78KB) and
    // syncRemotePlaytime -> ann29_student, avoiding _rowsCache pollution from ann29_mall.
    try {
      if (B.GameBridge && !B.GameBridge.__mpGameRouted) {
        var origGB = B.GameBridge;
        var props = {
          __mpGameRouted: { value: true, configurable: true, enumerable: false, writable: false }
        };
        if (typeof origGB.syncRemoteBoard === 'function') {
          props.syncRemoteBoard = {
            value: function () {
              return withRoute('action=ann29_board&prefix=GAME', origGB.syncRemoteBoard, origGB, arguments, false);
            },
            configurable: true,
            enumerable: true,
            writable: true
          };
        }
        if (typeof origGB.syncRemotePlaytime === 'function') {
          props.syncRemotePlaytime = {
            value: function (sid) {
              var p = parseSid(sid);
              var qs = p ? buildQs({ action: 'ann29_student', classID: p.classID, studentID: p.studentID }) : '';
              return withRoute(qs, origGB.syncRemotePlaytime, origGB, arguments, false);
            },
            configurable: true,
            enumerable: true,
            writable: true
          };
        }
        B.GameBridge = Object.create(origGB, props);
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

  root.__MP_GAS_CLEAR_CACHE__ = function () {
    _routeCache = {};
    clearBonusRowsCache();
  };

  hookAll();
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', hookAll, true);
    setTimeout(hookAll, 150);
    setTimeout(hookAll, 800);
    setTimeout(hookAll, 2500);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
