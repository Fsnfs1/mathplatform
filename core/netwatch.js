/**
 * core/netwatch.js
 * Dual-Layer Network Region Monitor (F19, Edge Cases E4, E5).
 * - Layer 1: Probes Google connectivity (`networkProbeTimeoutMs` = 3500ms, injectable `probeFn`).
 *   - `navigator.onLine === false` -> `'RED'` (`🔴`, `offline`)
 *   - Online + Google probe ok -> `'GREEN'` (`🟢`, `online_macau`)
 *   - Online + Google probe fail/timeout -> `'YELLOW'` (`🟡`, `restricted_mainland`)
 * - Layer 2 (optional when `requireMacauGeo: true`): Calls IP geo check (`country === 'MO'`).
 *   - If geo check returns non-MO (`country !== 'MO'`), downgrades to `'YELLOW'`.
 *   - If geo service errors or times out, falls back to Layer 1 result (Edge Case E5).
 * - Tracks state transitions `{ from, to, ts, reason }` in storage.
 * - Periodic check every 30s (`start()`, `stop()`, `probeNow()`) + browser `online`/`offline` listeners.
 * - `onChange(listener)` callback registration; triggers auto-flush callbacks when transitioning to `'GREEN'`.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'), require('./storage.js'));
  } else {
    root.MathCoreNetwatch = factory(root.MathCoreConfig, root.MathCoreStorage);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function (CONFIG, STORAGE) {
  'use strict';

  const PROBE_TIMEOUT_MS =
    (CONFIG && CONFIG.sync && CONFIG.sync.networkProbeTimeoutMs) || 3500;
  const INTERVAL_MS =
    (CONFIG && CONFIG.sync && CONFIG.sync.netwatchIntervalMs) || 30 * 1000;
  const TRANSITIONS_KEY =
    (STORAGE && STORAGE.storageKeys && STORAGE.storageKeys.netwatchTransitionsKey) ||
    'MP_V2_NETWATCH_TRANSITIONS';

  const LABELS = {
    GREEN: '🟢',
    YELLOW: '🟡',
    RED: '🔴',
  };

  const REGIONS = {
    GREEN: 'online_macau',
    YELLOW: 'restricted_mainland',
    RED: 'offline',
  };

  let currentState = {
    status: 'GREEN',
    label: LABELS.GREEN,
    region: REGIONS.GREEN,
    isMacau: true,
    lastCheckedTs: 0,
    reason: 'init',
    transitions: [],
  };

  let timerId = null;
  let customProbeFn = null;
  let customGeoProbeFn = null;
  let customNavigatorOnlineFn = null;
  let requireMacauGeoDefault = false;
  const changeListeners = new Set();
  const greenFlushListeners = new Set();
  let browserListenersBound = false;

  function loadTransitions() {
    if (!STORAGE || typeof STORAGE.getItem !== 'function') {
      return currentState.transitions;
    }
    const list = STORAGE.getItem(TRANSITIONS_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function saveTransition(transition) {
    const list = loadTransitions();
    list.push(transition);
    // Keep last 200 transitions to prevent unbounded growth
    while (list.length > 200) {
      list.shift();
    }
    currentState.transitions = list;
    if (STORAGE && typeof STORAGE.setItem === 'function') {
      STORAGE.setItem(TRANSITIONS_KEY, list);
    }
  }

  function isBrowserOnline() {
    if (typeof customNavigatorOnlineFn === 'function') {
      return Boolean(customNavigatorOnlineFn());
    }
    if (
      typeof globalThis !== 'undefined' &&
      globalThis.navigator &&
      typeof globalThis.navigator.onLine === 'boolean'
    ) {
      return globalThis.navigator.onLine;
    }
    return true;
  }

  function withTimeout(promise, timeoutMs, timeoutErrorMsg) {
    return new Promise(function (resolve, reject) {
      let settled = false;
      const timer = setTimeout(function () {
        if (!settled) {
          settled = true;
          reject(new Error(timeoutErrorMsg || 'Probe timeout'));
        }
      }, timeoutMs);

      Promise.resolve(promise)
        .then(function (val) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(val);
          }
        })
        .catch(function (err) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(err);
          }
        });
    });
  }

  async function defaultGoogleProbe(timeoutMs) {
    if (typeof fetch !== 'function' && typeof Image === 'undefined') {
      return true;
    }
    const ts = Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    const fastUrls = [
      'https://connectivitycheck.gstatic.com/generate_204?_t=' + ts,
      'https://www.google.com/generate_204?_t=' + ts,
      'https://docs.google.com/generate_204?_t=' + ts,
    ];

    return new Promise(function (resolve) {
      let settled = false;
      let failCount = 0;
      const controllers = [];
      let totalProbes = 0;

      const timer = setTimeout(function () {
        if (!settled) {
          settled = true;
          controllers.forEach(function (c) {
            try { c.abort(); } catch (_) {}
          });
          resolve(false);
        }
      }, timeoutMs);

      function onSuccess() {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          controllers.forEach(function (c) {
            try { c.abort(); } catch (_) {}
          });
          resolve(true);
        }
      }

      function onFailure() {
        failCount++;
        if (!settled && failCount >= totalProbes) {
          settled = true;
          clearTimeout(timer);
          resolve(false);
        }
      }

      if (typeof Image !== 'undefined') {
        totalProbes++;
        try {
          const img = new Image();
          img.onload = onSuccess;
          img.onerror = onFailure;
          img.src = 'https://www.google.com/favicon.ico?_t=' + ts;
        } catch (e) {
          onFailure();
        }
      }

      if (typeof fetch === 'function') {
        fastUrls.forEach(function (url) {
          totalProbes++;
          const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          if (ctrl) controllers.push(ctrl);
          fetch(url, {
            method: 'GET',
            mode: 'no-cors',
            cache: 'no-store',
            signal: ctrl ? ctrl.signal : undefined,
          })
            .then(onSuccess)
            .catch(onFailure);
        });
      }

      if (totalProbes === 0) {
        clearTimeout(timer);
        resolve(true);
      }
    });
  }

  async function defaultGeoProbe(timeoutMs) {
    if (typeof fetch !== 'function') {
      throw new Error('fetch unavailable for geo probe');
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(function () {
      if (controller) controller.abort();
    }, timeoutMs);
    try {
      const resp = await fetch('https://ipapi.co/json/', {
        method: 'GET',
        cache: 'no-store',
        signal: controller ? controller.signal : undefined,
      });
      clearTimeout(timer);
      if (!resp || !resp.ok) {
        throw new Error('Geo HTTP ' + (resp ? resp.status : 'err'));
      }
      return await resp.json();
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
  }

  function applyState(nextStatus, reason, isMacau) {
    const prevStatus = currentState.status;
    const now = Date.now();
    const transitions = loadTransitions();

    if (prevStatus !== nextStatus || currentState.lastCheckedTs === 0) {
      if (currentState.lastCheckedTs !== 0 && prevStatus !== nextStatus) {
        saveTransition({
          from: prevStatus,
          to: nextStatus,
          ts: now,
          reason: reason || '',
        });
      } else {
        currentState.transitions = transitions;
      }
    } else {
      currentState.transitions = transitions;
    }

    currentState = {
      status: nextStatus,
      label: LABELS[nextStatus] || LABELS.RED,
      region: REGIONS[nextStatus] || REGIONS.RED,
      isMacau: Boolean(isMacau),
      lastCheckedTs: now,
      reason: reason || '',
      transitions: currentState.transitions,
    };

    if (prevStatus !== nextStatus) {
      changeListeners.forEach(function (fn) {
        try {
          fn(getState(), prevStatus);
        } catch (e) {
          // ignore listener errors
        }
      });

      if (nextStatus === 'GREEN') {
        greenFlushListeners.forEach(function (fn) {
          try {
            fn(getState(), prevStatus);
          } catch (e) {
            // ignore
          }
        });
      }
    }

    return getState();
  }

  /**
   * Executes dual-layer network probe immediately.
   * @param {Object} [options]
   * @param {boolean} [options.requireMacauGeo] - Enable Layer 2 Macau IP check
   * @param {Function} [options.probeFn] - Optional override for Layer 1 Google probe
   * @param {Function} [options.geoProbeFn] - Optional override for Layer 2 Geo probe
   * @param {number} [options.timeoutMs] - Probe timeout in ms (default 3500ms)
   */
  async function probeNow(options) {
    const opts = options || {};
    const timeoutMs = opts.timeoutMs || PROBE_TIMEOUT_MS;
    const requireGeo =
      opts.requireMacauGeo !== undefined ? Boolean(opts.requireMacauGeo) : requireMacauGeoDefault;

    if (!isBrowserOnline()) {
      return applyState('RED', 'navigator_offline', false);
    }

    const layer1Fn = opts.probeFn || customProbeFn || defaultGoogleProbe;
    let layer1Ok = false;
    let layer1Reason = 'google_probe_ok';

    try {
      const res = await withTimeout(layer1Fn(timeoutMs), timeoutMs, 'google_probe_timeout');
      if (res === false || (res && typeof res === 'object' && res.ok === false)) {
        layer1Ok = false;
        layer1Reason = (res && res.reason) || 'google_probe_failed';
      } else {
        layer1Ok = true;
      }
    } catch (err) {
      layer1Ok = false;
      layer1Reason = err && err.message ? err.message : 'google_probe_error';
    }

    if (!layer1Ok) {
      return applyState('YELLOW', layer1Reason, false);
    }

    // Layer 1 succeeded -> candidate GREEN
    if (!requireGeo) {
      return applyState('GREEN', 'layer1_google_ok', true);
    }

    // Layer 2: Optional Macau IP geo check (Edge Case E5: fallback to Layer 1 on error/timeout)
    const layer2Fn = opts.geoProbeFn || customGeoProbeFn || defaultGeoProbe;
    try {
      const geoData = await withTimeout(layer2Fn(timeoutMs), timeoutMs, 'geo_probe_timeout');
      if (geoData && typeof geoData === 'object') {
        const country = String(
          geoData.country || geoData.country_code || geoData.countryCode || ''
        )
          .trim()
          .toUpperCase();
        if (country && country !== 'MO' && country !== 'MACAU' && country !== 'MACAO') {
          return applyState('YELLOW', 'geo_non_macau:' + country, false);
        }
        return applyState('GREEN', 'layer2_macau_verified', true);
      }
      return applyState('GREEN', 'layer2_empty_fallback_layer1', true);
    } catch (geoErr) {
      // Edge Case E5: Third-party IP geo failure/timeout falls back to Layer 1 result (GREEN)
      return applyState('GREEN', 'layer2_fallback_layer1:' + (geoErr.message || 'err'), true);
    }
  }

  function getState() {
    return Object.assign({}, currentState, {
      transitions: loadTransitions().slice(),
    });
  }

  function setStateForTest(status, reason) {
    const norm = String(status || 'GREEN').toUpperCase();
    return applyState(norm, reason || 'manual_set', norm === 'GREEN');
  }

  function configure(options) {
    const opts = options || {};
    if (opts.probeFn !== undefined) customProbeFn = opts.probeFn;
    if (opts.geoProbeFn !== undefined) customGeoProbeFn = opts.geoProbeFn;
    if (opts.navigatorOnlineFn !== undefined) customNavigatorOnlineFn = opts.navigatorOnlineFn;
    if (opts.requireMacauGeo !== undefined) requireMacauGeoDefault = Boolean(opts.requireMacauGeo);
  }

  function onChange(listener) {
    if (typeof listener !== 'function') return function () {};
    changeListeners.add(listener);
    return function unsubscribe() {
      changeListeners.delete(listener);
    };
  }

  function onGreenFlush(listener) {
    if (typeof listener !== 'function') return function () {};
    greenFlushListeners.add(listener);
    return function unsubscribe() {
      greenFlushListeners.delete(listener);
    };
  }

  function handleBrowserOnline() {
    probeNow();
  }

  function handleBrowserOffline() {
    applyState('RED', 'window_offline_event', false);
  }

  function start(options) {
    if (options) configure(options);
    stop();
    const interval = (options && options.intervalMs) || INTERVAL_MS;
    if (
      !browserListenersBound &&
      typeof globalThis !== 'undefined' &&
      typeof globalThis.addEventListener === 'function'
    ) {
      globalThis.addEventListener('online', handleBrowserOnline);
      globalThis.addEventListener('offline', handleBrowserOffline);
      browserListenersBound = true;
    }
    probeNow(options);
    timerId = setInterval(function () {
      probeNow(options);
    }, interval);
    if (timerId && typeof timerId.unref === 'function') {
      timerId.unref();
    }
    return timerId;
  }

  function stop() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    if (
      browserListenersBound &&
      typeof globalThis !== 'undefined' &&
      typeof globalThis.removeEventListener === 'function'
    ) {
      globalThis.removeEventListener('online', handleBrowserOnline);
      globalThis.removeEventListener('offline', handleBrowserOffline);
      browserListenersBound = false;
    }
  }

  function resetForTest() {
    stop();
    customProbeFn = null;
    customGeoProbeFn = null;
    customNavigatorOnlineFn = null;
    requireMacauGeoDefault = false;
    changeListeners.clear();
    greenFlushListeners.clear();
    if (STORAGE && typeof STORAGE.removeItem === 'function') {
      STORAGE.removeItem(TRANSITIONS_KEY);
    }
    currentState = {
      status: 'GREEN',
      label: LABELS.GREEN,
      region: REGIONS.GREEN,
      isMacau: true,
      lastCheckedTs: 0,
      reason: 'reset',
      transitions: [],
    };
  }

  return {
    LABELS: LABELS,
    REGIONS: REGIONS,
    start: start,
    stop: stop,
    probeNow: probeNow,
    getState: getState,
    onChange: onChange,
    onGreenFlush: onGreenFlush,
    configure: configure,
    setStateForTest: setStateForTest,
    resetForTest: resetForTest,
  };
});

/* === MathPlatform Module Gate (A2 / A3 / A4 / A5 / A12 / A13 + A13 Independent Google Probe) === */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__MP_MODULE_GATE_INSTALLED__) return;
  window.__MP_MODULE_GATE_INSTALLED__ = true;

  var A4_EXAM_DISABLED = true;
  var A13_PROBE_TIMEOUT_MS = 3500;
  var A13_PROBE_INTERVAL_MS = 30000;

  var a13GoogleState = {
    checked: false,
    ok: false,
    checking: false,
    lastCheckedTs: 0,
    reason: 'init'
  };
  var a13ProbeInFlight = null;

  function injectGateStyles() {
    if (document.getElementById('mp-module-gate-style')) return;
    var style = document.createElement('style');
    style.id = 'mp-module-gate-style';
    style.textContent =
      '.hub-card.is-disabled{opacity:.62;cursor:not-allowed;background:#f8fafc;border-color:#cbd5e1;}' +
      '.hub-card.is-disabled:hover{transform:none;box-shadow:none;border-color:#cbd5e1;}' +
      '.mp-mod-badge{display:inline-block;margin-top:8px;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:600;}' +
      '.mp-mod-badge.closed{background:#fee2e2;color:#b91c1c;}' +
      '.mp-mod-badge.network-off{background:#fef3c7;color:#92400e;}' +
      '.mp-mod-badge.checking{background:#e0f2fe;color:#0369a1;}';
    (document.head || document.documentElement).appendChild(style);
  }

  function isSessionOfflinePassObj(s) {
    if (!s || typeof s !== 'object') return false;
    if (s.isOfflinePass === true) return true;
    if (s.authMethod === 'offline_teacher_signed_pass') return true;
    if (typeof s.token === 'string' && s.token.indexOf('offline_mp1_') === 0) return true;
    return false;
  }

  function isOfflinePassSession() {
    try {
      if (window.MathCoreAuth && typeof window.MathCoreAuth.getSession === 'function') {
        if (isSessionOfflinePassObj(window.MathCoreAuth.getSession())) return true;
      }
    } catch (_) {}
    try {
      if (window.MathCoreStorage && typeof window.MathCoreStorage.getItem === 'function') {
        if (isSessionOfflinePassObj(window.MathCoreStorage.getItem('MP_V2_SESSION', null))) return true;
      }
    } catch (_) {}
    try {
      var rawL = window.localStorage && window.localStorage.getItem('MP_V2_SESSION');
      if (rawL && isSessionOfflinePassObj(JSON.parse(rawL))) return true;
    } catch (_) {}
    try {
      var rawS = window.sessionStorage && window.sessionStorage.getItem('MP_V2_SESSION');
      if (rawS && isSessionOfflinePassObj(JSON.parse(rawS))) return true;
    } catch (_) {}
    return false;
  }

  function isTopBarGreen() {
    var el = document.getElementById('netStatusBadge');
    if (!el) return false;
    return String(el.textContent || '').indexOf('🟢') !== -1;
  }

  function isNavigatorOnline() {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
        return navigator.onLine;
      }
    } catch (_) {}
    return true;
  }

  /**
   * Independent Google Cloud connectivity probe specifically for A13 (non-offline login).
   * Verifies real reachability to Google endpoints and synchronizes Netwatch / top status bar.
   */
  function runIndependentGoogleProbe(timeoutMs) {
    if (a13ProbeInFlight) return a13ProbeInFlight;
    var ms = timeoutMs || A13_PROBE_TIMEOUT_MS;
    a13GoogleState.checking = true;
    applyUI();

    var finish = function (ok, reason) {
      a13GoogleState.checked = true;
      a13GoogleState.ok = Boolean(ok);
      a13GoogleState.checking = false;
      a13GoogleState.lastCheckedTs = Date.now();
      a13GoogleState.reason = reason || (ok ? 'google_cloud_ok' : 'google_cloud_unreachable');
      a13ProbeInFlight = null;

      try {
        if (window.MathCoreNetwatch && typeof window.MathCoreNetwatch.setStateForTest === 'function') {
          if (!isNavigatorOnline()) {
            window.MathCoreNetwatch.setStateForTest('RED', 'a13_probe_offline');
          } else if (ok) {
            window.MathCoreNetwatch.setStateForTest('GREEN', 'a13_google_probe_ok');
          } else {
            window.MathCoreNetwatch.setStateForTest('YELLOW', 'a13_google_probe_failed');
          }
        }
      } catch (_) {}

      // Fallback direct badge sync if Netwatch listener hasn't updated text yet
      try {
        var badgeEl = document.getElementById('netStatusBadge');
        if (badgeEl) {
          if (!isNavigatorOnline()) {
            badgeEl.textContent = '🔴 離線模式 (答題已暫存瀏覽器)';
          } else if (ok) {
            badgeEl.textContent = '🟢 澳門/非大陸網絡';
          } else {
            badgeEl.textContent = '🟡 受限網絡 (已暫存瀏覽器，回澳自動補交)';
          }
        }
      } catch (_) {}

      applyUI();
      return {
        ok: a13GoogleState.ok,
        topBarGreen: isTopBarGreen(),
        reason: a13GoogleState.reason
      };
    };

    if (!isNavigatorOnline()) {
      return Promise.resolve(finish(false, 'navigator_offline'));
    }

    // Allow custom test hook if injected
    if (typeof window.__MP_A13_GOOGLE_PROBE_FN__ === 'function') {
      a13ProbeInFlight = Promise.resolve()
        .then(function () { return window.__MP_A13_GOOGLE_PROBE_FN__(ms); })
        .then(function (res) { return finish(Boolean(res), res ? 'custom_probe_ok' : 'custom_probe_fail'); })
        .catch(function () { return finish(false, 'custom_probe_error'); });
      return a13ProbeInFlight;
    }

    a13ProbeInFlight = new Promise(function (resolve) {
      var settled = false;
      var failCount = 0;
      var totalProbes = 0;
      var controllers = [];
      var ts = Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      var urls = [
        'https://connectivitycheck.gstatic.com/generate_204?_a13=' + ts,
        'https://www.google.com/generate_204?_a13=' + ts,
        'https://docs.google.com/generate_204?_a13=' + ts,
        'https://script.google.com/favicon.ico?_a13=' + ts
      ];

      var timer = setTimeout(function () {
        if (!settled) {
          settled = true;
          controllers.forEach(function (c) { try { c.abort(); } catch (_) {} });
          resolve(finish(false, 'google_probe_timeout'));
        }
      }, ms);

      function onOk() {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          controllers.forEach(function (c) { try { c.abort(); } catch (_) {} });
          resolve(finish(true, 'google_cloud_ok'));
        }
      }

      function onFail() {
        failCount++;
        if (!settled && failCount >= totalProbes) {
          settled = true;
          clearTimeout(timer);
          resolve(finish(false, 'google_probe_all_failed'));
        }
      }

      if (typeof Image !== 'undefined') {
        totalProbes++;
        try {
          var img = new Image();
          img.onload = onOk;
          img.onerror = onFail;
          img.src = 'https://www.google.com/favicon.ico?_a13=' + ts;
        } catch (_) {
          onFail();
        }
      }

      if (typeof fetch === 'function') {
        urls.forEach(function (url) {
          totalProbes++;
          var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          if (ctrl) controllers.push(ctrl);
          fetch(url, {
            method: 'GET',
            mode: 'no-cors',
            cache: 'no-store',
            signal: ctrl ? ctrl.signal : undefined
          })
            .then(onOk)
            .catch(onFail);
        });
      }

      if (totalProbes === 0) {
        clearTimeout(timer);
        resolve(finish(false, 'no_probe_transport'));
      }
    });

    return a13ProbeInFlight;
  }

  function getAccessState() {
    var netState = (window.MathCoreNetwatch && typeof window.MathCoreNetwatch.getState === 'function')
      ? window.MathCoreNetwatch.getState()
      : { status: 'GREEN', region: 'online_macau', isMacau: true };
    var offlinePass = isOfflinePassSession();
    var nonMacauNet =
      !isNavigatorOnline() ||
      netState.status === 'YELLOW' ||
      netState.status === 'RED' ||
      netState.region === 'restricted_mainland' ||
      netState.region === 'offline' ||
      netState.isMacau === false;
    var macauOnline = !offlinePass && !nonMacauNet;

    // A13 requires: NOT offline login + independent Google Cloud probe OK + top status bar GREEN
    var topGreen = isTopBarGreen();
    var a13GoogleReady = !offlinePass && !nonMacauNet && topGreen && (!a13GoogleState.checked || a13GoogleState.ok);
    var a13Closed = offlinePass || !a13GoogleReady;

    var a13Reason = offlinePass
      ? '目前使用離線臨時金鑰登入，A13 積分中心 & 商城已關閉。'
      : '目前未能連通 Google 雲端（上方狀態欄非綠色澳門網絡），A13 積分中心 & 商城已關閉，需連通 Google 雲端後方可進入。';

    return {
      macauOnline: macauOnline,
      offlinePass: offlinePass,
      nonMacauNet: nonMacauNet,
      topBarGreen: topGreen,
      a13Checking: a13GoogleState.checking,

      a2Closed: macauOnline,
      a2Reason: '目前處於澳門網絡，A2 純本地離線練習已關閉，請使用 A3 聯網自適應刷題。',

      a3Closed: offlinePass || nonMacauNet,
      a3Reason: offlinePass
        ? '目前使用臨時非對稱加密金鑰（離線通行證）登入，A3 聯網自適應刷題已關閉，請改用 A2 純本地離線練習。'
        : '目前無法連接澳門網絡（受限／離線狀態），A3 聯網自適應刷題已關閉，請改用 A2 純本地離線練習。',

      a4Closed: A4_EXAM_DISABLED,
      a4Reason: 'A4 限時測驗／考試模塊目前已關閉，暫不開放作答。',

      a5Closed: offlinePass,
      a5Reason: '目前使用離線臨時金鑰登入，A5 錯題回顧 & A7 求助已關閉。',

      a12Closed: offlinePass,
      a12Reason: '目前使用離線臨時金鑰登入，A12 題庫網絡擂台賽已關閉。',

      a13Closed: a13Closed,
      a13Reason: a13Reason
    };
  }

  function notifyClosed(msg) {
    if (window.MathCoreUI && typeof window.MathCoreUI.showToast === 'function') {
      try { window.MathCoreUI.showToast(msg, 'warning'); return; } catch (_) {}
    }
    try { window.alert(msg); } catch (_) {}
  }

  function ensureCardBadge(card, badgeClass, text, closed, reason) {
    card.classList.toggle('is-disabled', closed);
    card.setAttribute('aria-disabled', closed ? 'true' : 'false');
    card.title = closed ? reason : '';
    var badge = card.querySelector('.mp-mod-badge');
    if (closed || text) {
      if (!badge) {
        badge = document.createElement('div');
        card.appendChild(badge);
      }
      badge.className = 'mp-mod-badge ' + badgeClass;
      badge.textContent = text;
    } else if (badge) {
      badge.remove();
    }
  }

  function updateSelectorBtn(btn, closed, normalText, closedText, reason) {
    btn.disabled = closed;
    btn.setAttribute('aria-disabled', closed ? 'true' : 'false');
    btn.title = closed ? reason : '';
    btn.textContent = closed ? closedText : normalText;
  }

  function applyUI() {
    if (!document.body) return;
    injectGateStyles();
    var access = getAccessState();

    // A2 Hub Card
    document.querySelectorAll('.hub-card[onclick*="openPracticeSelector(\'practice\')"]').forEach(function (card) {
      ensureCardBadge(card, 'network-off', access.a2Closed ? '🔒 澳門網絡已關閉（受限網絡專用）' : '', access.a2Closed, access.a2Reason);
    });
    // A3 Hub Card
    document.querySelectorAll('.hub-card[onclick*="openPracticeSelector(\'drill\')"]').forEach(function (card) {
      var label = access.offlinePass ? '🔒 離線登入已關閉' : '🔒 非澳門網絡已關閉';
      ensureCardBadge(card, 'network-off', access.a3Closed ? label : '', access.a3Closed, access.a3Reason);
    });
    // A4 Hub Card
    document.querySelectorAll('.hub-card[onclick*="openPracticeSelector(\'exam\')"]').forEach(function (card) {
      ensureCardBadge(card, 'closed', access.a4Closed ? '🔒 已關閉（暫停開放）' : '', access.a4Closed, access.a4Reason);
    });
    // A5 Hub Card
    document.querySelectorAll('.hub-card[onclick*="openReviewApp"]').forEach(function (card) {
      ensureCardBadge(card, 'network-off', access.a5Closed ? '🔒 離線登入已關閉' : '', access.a5Closed, access.a5Reason);
    });
    // A13 Hub Card
    document.querySelectorAll('.hub-card[onclick*="openPointsApp"]').forEach(function (card) {
      if (access.offlinePass) {
        ensureCardBadge(card, 'network-off', '🔒 離線登入已關閉', true, access.a13Reason);
      } else if (access.a13Checking) {
        ensureCardBadge(card, 'checking', '⏳ 檢測 Google 雲端連通性…', true, '正在檢測 Google 雲端連通性，請稍候…');
      } else if (access.a13Closed) {
        ensureCardBadge(card, 'network-off', '🔒 未連通 Google 雲端（已關閉）', true, access.a13Reason);
      } else {
        ensureCardBadge(card, '', '', false, '');
      }
    });
    // A12 Hub Card & Arena Switch
    document.querySelectorAll('.hub-card[onclick*="openArenaLobby"]').forEach(function (card) {
      ensureCardBadge(card, 'network-off', access.a12Closed ? '🔒 離線登入已關閉' : '', access.a12Closed, access.a12Reason);
    });
    var arenaSwitch = document.getElementById('arenaAllowSwitch');
    if (arenaSwitch) {
      arenaSwitch.disabled = access.a12Closed;
      if (access.a12Closed && arenaSwitch.checked) arenaSwitch.checked = false;
      arenaSwitch.title = access.a12Closed ? access.a12Reason : '';
    }

    // Top bar points quick badge visual hint
    var ptsBadge = document.getElementById('pointsQuickBadge');
    if (ptsBadge) {
      ptsBadge.style.opacity = access.a13Closed ? '0.55' : '1';
      ptsBadge.title = access.a13Closed ? access.a13Reason : '點擊開啟 A13 積分中心 & 商城';
    }

    // Practice Selector Mode Switch Buttons
    document.querySelectorAll('.btn-group button[onclick*="openPracticeSelector(\'practice\')"]').forEach(function (btn) {
      updateSelectorBtn(btn, access.a2Closed, '📴 離線練習', '🔒 離線練習（已關閉）', access.a2Reason);
    });
    document.querySelectorAll('.btn-group button[onclick*="openPracticeSelector(\'drill\')"]').forEach(function (btn) {
      updateSelectorBtn(btn, access.a3Closed, '🚀 聯網自適應', '🔒 聯網自適應（已關閉）', access.a3Reason);
    });
    document.querySelectorAll('.btn-group button[onclick*="openPracticeSelector(\'exam\')"]').forEach(function (btn) {
      updateSelectorBtn(btn, access.a4Closed, '🛡️ 限時測驗', '🔒 限時測驗（已關閉）', access.a4Reason);
    });
  }

  function wrapAppUI() {
    if (!window.AppUI) return;

    // Wrap A2 / A3 / A4 selector
    if (typeof window.AppUI.openPracticeSelector === 'function' && !window.AppUI.openPracticeSelector.__mpGateWrapped) {
      var origOpen = window.AppUI.openPracticeSelector;
      var wrappedOpen = function (mode) {
        applyUI();
        var access = getAccessState();
        if (mode === 'exam' && access.a4Closed) { notifyClosed(access.a4Reason); return; }
        if (mode === 'practice' && access.a2Closed) { notifyClosed(access.a2Reason); return; }
        if (mode === 'drill' && access.a3Closed) { notifyClosed(access.a3Reason); return; }
        return origOpen.apply(this, arguments);
      };
      wrappedOpen.__mpGateWrapped = true;
      window.AppUI.openPracticeSelector = wrappedOpen;
    }

    // Wrap breakpoint resume
    if (typeof window.AppUI.resumeSavedQuiz === 'function' && !window.AppUI.resumeSavedQuiz.__mpGateWrapped) {
      var origResume = window.AppUI.resumeSavedQuiz;
      var wrappedResume = function () {
        try {
          var saved = (window.MathCoreStorage && typeof window.MathCoreStorage.loadActiveQuizState === 'function')
            ? window.MathCoreStorage.loadActiveQuizState()
            : null;
          if (saved) {
            var m = saved.mode || (String(saved.examId || '').match(/^(practice|drill|exam)_/) || [])[1] || '';
            var access = getAccessState();
            if (m === 'exam' && access.a4Closed) { notifyClosed(access.a4Reason); return; }
            if (m === 'practice' && access.a2Closed) { notifyClosed(access.a2Reason); return; }
            if (m === 'drill' && access.a3Closed) { notifyClosed(access.a3Reason); return; }
          }
        } catch (_) {}
        return origResume.apply(this, arguments);
      };
      wrappedResume.__mpGateWrapped = true;
      window.AppUI.resumeSavedQuiz = wrappedResume;
    }

    // Wrap A5 (Review & Help)
    if (typeof window.AppUI.openReviewApp === 'function' && !window.AppUI.openReviewApp.__mpGateWrapped) {
      var origReview = window.AppUI.openReviewApp;
      var wrappedReview = function () {
        applyUI();
        var access = getAccessState();
        if (access.a5Closed) { notifyClosed(access.a5Reason); return; }
        return origReview.apply(this, arguments);
      };
      wrappedReview.__mpGateWrapped = true;
      window.AppUI.openReviewApp = wrappedReview;
    }

    // Wrap A12 (Arena Lobby & Toggle)
    if (typeof window.AppUI.openArenaLobby === 'function' && !window.AppUI.openArenaLobby.__mpGateWrapped) {
      var origArena = window.AppUI.openArenaLobby;
      var wrappedArena = function () {
        applyUI();
        var access = getAccessState();
        if (access.a12Closed) { notifyClosed(access.a12Reason); return; }
        return origArena.apply(this, arguments);
      };
      wrappedArena.__mpGateWrapped = true;
      window.AppUI.openArenaLobby = wrappedArena;
    }

    if (typeof window.AppUI.toggleArenaAllow === 'function' && !window.AppUI.toggleArenaAllow.__mpGateWrapped) {
      var origToggleArena = window.AppUI.toggleArenaAllow;
      var wrappedToggleArena = function (checked) {
        applyUI();
        var access = getAccessState();
        if (access.a12Closed) {
          var sw = document.getElementById('arenaAllowSwitch');
          if (sw) sw.checked = false;
          notifyClosed(access.a12Reason);
          return;
        }
        return origToggleArena.apply(this, arguments);
      };
      wrappedToggleArena.__mpGateWrapped = true;
      window.AppUI.toggleArenaAllow = wrappedToggleArena;
    }

    // Wrap A13 (Points & Mall) with independent Google Cloud connectivity check
    if (typeof window.AppUI.openPointsApp === 'function' && !window.AppUI.openPointsApp.__mpGateWrapped) {
      var origPoints = window.AppUI.openPointsApp;
      var wrappedPoints = function () {
        var self = this;
        var args = arguments;
        applyUI();
        var access = getAccessState();
        if (access.offlinePass) {
          notifyClosed(access.a13Reason);
          return;
        }
        // Independent live Google Cloud connectivity probe before admitting to A13
        runIndependentGoogleProbe(A13_PROBE_TIMEOUT_MS).then(function (res) {
          if (res && res.ok && isTopBarGreen() && !isOfflinePassSession()) {
            origPoints.apply(self, args);
          } else {
            notifyClosed(getAccessState().a13Reason);
          }
        });
      };
      wrappedPoints.__mpGateWrapped = true;
      window.AppUI.openPointsApp = wrappedPoints;
    }
  }

  function scheduleA13BackgroundProbe() {
    if (isOfflinePassSession()) return;
    runIndependentGoogleProbe(A13_PROBE_TIMEOUT_MS);
  }

  function boot() {
    wrapAppUI();
    applyUI();
    scheduleA13BackgroundProbe();

    if (window.MathCoreNetwatch && typeof window.MathCoreNetwatch.onChange === 'function') {
      window.MathCoreNetwatch.onChange(function () { applyUI(); });
    }
    window.addEventListener('storage', applyUI);
    window.addEventListener('online', function () {
      applyUI();
      scheduleA13BackgroundProbe();
    });
    window.addEventListener('offline', function () {
      a13GoogleState.checked = true;
      a13GoogleState.ok = false;
      a13GoogleState.reason = 'window_offline';
      applyUI();
    });

    setInterval(function () {
      wrapAppUI();
      applyUI();
    }, 1000);

    setInterval(function () {
      scheduleA13BackgroundProbe();
    }, A13_PROBE_INTERVAL_MS);
  }

  // Expose helper for diagnostics / testing
  window.MathPlatformModuleGate = {
    getAccessState: getAccessState,
    probeGoogleCloudForA13: runIndependentGoogleProbe,
    applyUI: applyUI
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
