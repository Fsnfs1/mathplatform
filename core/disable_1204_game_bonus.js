/**
 * core/disable_1204_game_bonus.js
 * Removes the deprecated "1204 play games to earn quiz bonus points" UI and
 * prevents any new 1204 game quiz-bonus accumulation across app.html and games.
 */
(function () {
  'use strict';

  function injectStyle() {
    try {
      if (!document.head || document.getElementById('mp-hide-1204-game-bonus')) return;
      const st = document.createElement('style');
      st.id = 'mp-hide-1204-game-bonus';
      st.textContent = '#game1204BonusBanner { display: none !important; }';
      document.head.appendChild(st);
    } catch (e) {}
  }

  function clean1204GameBonusUI() {
    try {
      // 1. A11: Hide & clear the "1204 大測三過三關加分激勵" banner
      const gBanner = document.getElementById('game1204BonusBanner');
      if (gBanner) {
        if (gBanner.innerHTML !== '') gBanner.innerHTML = '';
        if (!gBanner.classList.contains('d-none')) gBanner.classList.add('d-none');
      }

      // 2. A11: Remove "（可累計小測加分）" from game card descriptions
      const cardsRow = document.getElementById('gameCardsRow');
      if (cardsRow) {
        const nodes = cardsRow.querySelectorAll('.small.text-muted');
        nodes.forEach(function (el) {
          if (el.textContent && el.textContent.indexOf('（可累計小測加分）') !== -1) {
            el.textContent = el.textContent.replace(/（可累計小測加分）/g, '');
          }
        });
      }

      // 3. Game summary modals (1204-4cd / 1204-5bc / formula-4cd-3stage): remove 1204 game quiz bonus row
      const modalCard = document.getElementById('modalCard');
      if (modalCard) {
        const rows = modalCard.querySelectorAll('.sb-row');
        rows.forEach(function (row) {
          if (row.textContent && row.textContent.indexOf('1204 小測遊戲加分') !== -1) {
            row.remove();
          }
        });
      }

      // 4. A6 scoreDetailBox: remove "再拿 X 分+1" prompt from historical settled 1204 game bonus box
      const scoreBox = document.getElementById('scoreDetailBox');
      if (scoreBox) {
        const cols = scoreBox.querySelectorAll('.col-6, .col-md-3');
        cols.forEach(function (col) {
          if (col.textContent && col.textContent.indexOf('1204 遊戲加分') !== -1) {
            const sub = col.querySelectorAll('.small.text-muted');
            sub.forEach(function (s) {
              if (s.textContent && s.textContent.indexOf('再拿') !== -1) {
                s.textContent = s.textContent.replace(/（再拿[^）]*）/g, '（已停用新增）');
              }
            });
          }
        });
      }
    } catch (e) {}
  }

  injectStyle();

  let scheduled = false;
  function scheduleClean() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      clean1204GameBonusUI();
    });
  }

  function startObserver() {
    injectStyle();
    clean1204GameBonusUI();
    if (typeof MutationObserver === 'function' && document.body) {
      const obs = new MutationObserver(scheduleClean);
      obs.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver);
  } else {
    startObserver();
  }
  window.addEventListener('load', clean1204GameBonusUI);
})();
