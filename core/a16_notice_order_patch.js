/**
 * core/a16_notice_order_patch.js
 * 1) Purges stale disabled notices (e.g. 大測2 Nmwhy6ise) from localStorage['MP_V2_NOTICES']
 *    and normalizes window.MP_NOTICES even when js/notices.js is HTTP-cached.
 * 2) Enforces strict popup order after login: complete all system notices (#modalNotice)
 *    first, then display the A16 Mathematical Modeling login notice (#a16LoginNotice).
 */
(function (root) {
  'use strict';

  const DISABLED_IDS = {
    Nmwhy6ise: true,
    Nmwvve35c: true,
    Nexam1210t3: true,
    Npvp20261205: true,
  };
  const ONCE_ONLY_IDS = {
    N1208mallrules: true,
    Nvoucher_qr_20261216: true,
  };
  const SESS_NOTICE_DISMISSED = 'MP_A16_NOTICE_DISMISSED_V1';

  function sanitizeNotices() {
    try {
      const cloudMap = {};
      if (Array.isArray(root.MP_NOTICES)) {
        root.MP_NOTICES.forEach(function (n) {
          if (!n || !n.id) return;
          if (DISABLED_IDS[n.id]) {
            n.enabled = false;
            n.updatedAt = Math.max(Number(n.updatedAt || 0), 1797600000000);
          }
          if (ONCE_ONLY_IDS[n.id]) {
            n.everyLogin = false;
          }
          cloudMap[n.id] = n;
        });
      }
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('MP_V2_NOTICES');
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) {
            const cleaned = arr.filter(function (n) {
              if (!n || !n.id) return false;
              if (DISABLED_IDS[n.id]) return false;
              const cloud = cloudMap[n.id];
              if (cloud && cloud.enabled === false) return false;
              if (cloud && Number(n.updatedAt || 0) <= Number(cloud.updatedAt || 0)) return false;
              return true;
            });
            if (cleaned.length !== arr.length) {
              localStorage.setItem('MP_V2_NOTICES', JSON.stringify(cleaned));
            }
          }
        }
      }
    } catch (_) {}
  }

  sanitizeNotices();

  if (typeof document === 'undefined') return;

  function injectGuardCss() {
    if (document.getElementById('a16-notice-order-css')) return;
    const st = document.createElement('style');
    st.id = 'a16-notice-order-css';
    st.textContent =
      'body:has(#modalNotice.show) #a16LoginNotice,' +
      'body:has(#modalConsent.show) #a16LoginNotice{display:none!important;}';
    (document.head || document.documentElement).appendChild(st);
  }

  function isModalVisible(id) {
    const el = document.getElementById(id);
    if (!el) return false;
    return el.classList.contains('show') && el.style.display !== 'none';
  }

  function isBlockingModalOpen() {
    return isModalVisible('modalNotice') || isModalVisible('modalConsent');
  }

  let deferredA16 = false;
  let wasBlockingOpen = false;
  let releaseTimer = null;

  function tryShowDeferredA16() {
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(function () {
      if (isBlockingModalOpen()) return;
      if (document.getElementById('a16ModalOverlay') || document.getElementById('a16LoginNotice')) return;
      try {
        if (sessionStorage.getItem(SESS_NOTICE_DISMISSED) === '1') return;
      } catch (_) {}
      if (root.MathModelingA16 && typeof root.MathModelingA16.showLoginNotice === 'function') {
        deferredA16 = false;
        root.MathModelingA16.showLoginNotice();
      }
    }, 180);
  }

  function reconcileOrder() {
    const blocking = isBlockingModalOpen();
    const a16Notice = document.getElementById('a16LoginNotice');

    if (blocking) {
      wasBlockingOpen = true;
      if (a16Notice) {
        a16Notice.remove();
        deferredA16 = true;
      }
      return;
    }

    if (wasBlockingOpen) {
      wasBlockingOpen = false;
      if (deferredA16) {
        tryShowDeferredA16();
      } else {
        // Even if A16 timer hasn't fired yet or fired earlier, check once notices finish
        tryShowDeferredA16();
      }
    }
  }

  function initPatch() {
    sanitizeNotices();
    injectGuardCss();
    reconcileOrder();

    const target = document.body || document.documentElement;
    if (target && typeof MutationObserver === 'function') {
      const obs = new MutationObserver(function () {
        reconcileOrder();
      });
      obs.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
      });
    }

    // Wrap AppUI.ackNotice as a deterministic trigger after the last notice is dismissed
    if (root.AppUI && typeof root.AppUI.ackNotice === 'function' && !root.AppUI.__a16OrderWrapped) {
      root.AppUI.__a16OrderWrapped = true;
      const origAck = root.AppUI.ackNotice;
      root.AppUI.ackNotice = function () {
        const ret = origAck.apply(this, arguments);
        setTimeout(reconcileOrder, 50);
        return ret;
      };
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPatch);
  } else {
    initPatch();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
