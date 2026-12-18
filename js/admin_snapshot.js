/**
 * js/admin_snapshot.js
 * Cloud Token Verification Guard for admin_dashboard.html (工序 2)
 * Closes the legacy frontend sessionStorage WHITELIST bypass by verifying
 * MP_V2_TEACHER_SESSION (or AUTH_GATE_TOKEN.token) against MathPlatform_Auth_V1
 * (`action: 'verify_token'`) before allowing the dashboard to render.
 */
(function (root) {
  'use strict';
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (window.__MP_ADMIN_CLOUD_GUARD_INSTALLED__) return;
  window.__MP_ADMIN_CLOUD_GUARD_INSTALLED__ = true;

  var TEACHER_SESSION_KEY = 'MP_V2_TEACHER_SESSION';
  var GATE_TOKEN_KEY = 'AUTH_GATE_TOKEN';
  var ALLOWED_ROLES = { teacher: true, class_rep: true };

  // Immediately conceal document until cloud token verification completes
  try {
    if (document.documentElement) {
      document.documentElement.style.visibility = 'hidden';
    }
  } catch (_) {}

  function resolveGasAuthUrl() {
    try {
      if (root.MathCoreConfig && root.MathCoreConfig.api && root.MathCoreConfig.api.gasAuthUrl) {
        return root.MathCoreConfig.api.gasAuthUrl;
      }
      if (root.MATH_PLATFORM_CONFIG && root.MATH_PLATFORM_CONFIG.api && root.MATH_PLATFORM_CONFIG.api.gasAuthUrl) {
        return root.MATH_PLATFORM_CONFIG.api.gasAuthUrl;
      }
    } catch (_) {}
    return '';
  }

  function readCandidateSession() {
    var sess = null;
    try {
      var rawT = localStorage.getItem(TEACHER_SESSION_KEY);
      if (rawT) sess = JSON.parse(rawT);
    } catch (_) {}
    if (sess && sess.token) return sess;

    try {
      var rawG = sessionStorage.getItem(GATE_TOKEN_KEY);
      if (rawG) {
        var parsed = JSON.parse(rawG);
        if (parsed && parsed.token) return parsed;
      }
    } catch (_) {}
    return null;
  }

  function kickToAuthGate(reason) {
    try { sessionStorage.removeItem(GATE_TOKEN_KEY); } catch (_) {}
    try { localStorage.removeItem(TEACHER_SESSION_KEY); } catch (_) {}
    try {
      if (document.documentElement) {
        document.documentElement.style.display = 'none';
      }
    } catch (_) {}
    try {
      var page = encodeURIComponent((location.pathname.split('/').pop()) || 'admin_dashboard.html');
      var suffix = reason ? ('&reason=' + encodeURIComponent(reason)) : '';
      location.replace('auth_gate.html?redirect=' + page + suffix);
    } catch (_) {}
  }

  function revealDashboard(sess, serverRes) {
    window.__CLOUD_VERIFIED_ADMIN__ = {
      verified: true,
      role: (serverRes && serverRes.role) || (sess && sess.role) || 'teacher',
      name: (serverRes && serverRes.name) || (sess && sess.name) || '任課教師',
      verifiedAt: Date.now()
    };
    try {
      if (document.documentElement) {
        document.documentElement.style.visibility = '';
        document.documentElement.style.display = '';
      }
    } catch (_) {}
    var bindLogout = function () {
      var btn = document.getElementById('btnLogoutAuthGate');
      if (btn && !btn.__cloudLogoutBound) {
        btn.__cloudLogoutBound = true;
        btn.addEventListener('click', function () {
          try { localStorage.removeItem(TEACHER_SESSION_KEY); } catch (_) {}
          try { sessionStorage.removeItem(GATE_TOKEN_KEY); } catch (_) {}
        }, true);
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bindLogout);
    } else {
      bindLogout();
    }
  }

  async function verifyViaCloud(token) {
    if (typeof root.__MP_ADMIN_VERIFY_FN__ === 'function') {
      return await root.__MP_ADMIN_VERIFY_FN__(token);
    }
    if (root.MathCoreAuth && typeof root.MathCoreAuth.verifyTokenServer === 'function') {
      return await root.MathCoreAuth.verifyTokenServer(token);
    }
    var url = resolveGasAuthUrl();
    if (!url) {
      await new Promise(function (resolve) {
        var s = document.createElement('script');
        s.src = 'core/config.js';
        s.onload = resolve;
        s.onerror = resolve;
        (document.head || document.documentElement).appendChild(s);
      });
      url = resolveGasAuthUrl();
    }
    if (!url || typeof fetch !== 'function') {
      throw new Error('GAS_AUTH_URL_MISSING');
    }
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (_) {} }, 8000) : null;
    try {
      var resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'verify_token', token: String(token) }),
        signal: ctrl ? ctrl.signal : undefined
      });
      if (!resp || !resp.ok) return { ok: false, valid: false };
      return await resp.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function runGuard() {
    var sess = readCandidateSession();
    var token = sess && typeof sess.token === 'string' ? sess.token.trim() : '';

    // Reject missing token or known client-side fake prefixes immediately
    if (!token || /^tk_/i.test(token) || /^REP_/i.test(token)) {
      kickToAuthGate('missing_or_invalid_token');
      return;
    }

    try {
      var res = await verifyViaCloud(token);
      var valid = Boolean(res && res.ok === true && res.valid === true);
      var role = String((res && res.role) || (sess && sess.role) || '').trim().toLowerCase();
      if (!valid || !ALLOWED_ROLES[role]) {
        kickToAuthGate('cloud_token_rejected');
        return;
      }
      revealDashboard(sess, res);
    } catch (_) {
      // Fail-closed for admin dashboard: cloud verification is mandatory
      kickToAuthGate('cloud_verify_failed');
    }
  }

  runGuard();
})(typeof globalThis !== 'undefined' ? globalThis : window);
