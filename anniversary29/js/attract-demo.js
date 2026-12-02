/* ==========================================================================
   10 秒無操作自動漫遊與紅軍將領數學遊戲隨機演示（Attract / Demo Mode）
   - 畫面暫停 10 秒無鼠標／鍵盤操作 -> 自動隨機挑選紅軍長征將領蒞臨新華 29 週年展廳
   - 自動於展廳四區漫步並隨機開啟三款數學遊戲（?demo=1）示範挑戰，搭配專屬文案
   - 一旦偵測到鼠標移動／點擊／鍵盤操作，立即結束演示並自動返回登錄界面（#hero-modal）
   ========================================================================== */

import { RED_ARMY_GENERALS } from './roster.js';

const IDLE_MS = 10000;

const ZONE_SCRIPT = [
  {
    zone: 'hall',
    text: (g) => `🎖️ 紅軍將領・${g} 蒞臨澳門新華學校 29 週年校慶 3D 展廳，感受「堅毅・奮發・創新・卓越」的育人風采！`,
    dur: 4200,
  },
  {
    zone: 'gallery',
    text: (g) => `🏆 紅軍將領・${g} 漫步榮譽長廊，讚嘆新華師生於 IMMC、OMC、港澳盃與迎春杯屢創佳績！`,
    dur: 4500,
  },
  {
    zone: 'brochure',
    text: (g) => `📖 紅軍將領・${g} 駐足翻閱 2026–2027 學年招生章程，欣見新華 29 載薪火相傳、桃李芬芳！`,
    dur: 4200,
  },
  {
    zone: 'arcade',
    text: (g) => `🎮 紅軍將領・${g} 來到數學挑戰區，準備以長征精神挑戰新華校慶三項數學競技！`,
    dur: 3800,
  },
];

const DEMO_GAMES = [
  {
    idx: 0,
    title: '《新華 29 載 · 幾何測繪師》',
    text: (g) => `📐 紅軍將領・${g} 正在示範《幾何測繪師》，精準建構直角三角比，紅旗穩步邁向會寧！`,
  },
  {
    idx: 1,
    title: '《新華 29 週年 · 祈福金星爭奪戰》',
    text: (g) => `🌟 紅軍將領・${g} 正在對決《祈福金星爭奪戰》，運用 M+1 同餘妙算搶佔必勝節點！`,
  },
  {
    idx: 2,
    title: '《新華 29 週年 · 數韻禮柱疊環》',
    text: (g) => `🏛️ 紅軍將領・${g} 正在挑戰《數韻禮柱疊環》，運籌 Sprague-Grundy 奇偶平衡！`,
  },
];

export function initAttractDemo({
  nav,
  heroBoard,
  arcade,
  openGameModal,
  closeGameModal,
  isManualGameOpen,
}) {
  const banner = document.getElementById('demo-banner');
  const heroModal = document.getElementById('hero-modal');

  let lastActivityAt = performance.now();
  let demoActive = false;
  let demoEnteredAt = 0;
  let stepTimer = null;
  let currentGeneral = RED_ARMY_GENERALS[0];
  let stepIdx = 0;
  let gameCursor = Math.floor(Math.random() * DEMO_GAMES.length);

  function pickGeneral() {
    const pool = RED_ARMY_GENERALS.filter((g) => g !== currentGeneral);
    currentGeneral = pool[Math.floor(Math.random() * pool.length)] || RED_ARMY_GENERALS[0];
    return currentGeneral;
  }

  function showBanner(title, line) {
    if (!banner) return;
    banner.innerHTML = `<strong>${title}</strong><span>${line}</span><small>✨ 自動演示模式（紀念長征勝利 90 週年 × 新華 29 週年）· 移動鼠標即可返回登錄界面</small>`;
    banner.classList.remove('hidden');
  }

  function hideBanner() {
    if (!banner) return;
    banner.classList.add('hidden');
  }

  function clearStepTimer() {
    if (stepTimer) {
      clearTimeout(stepTimer);
      stepTimer = null;
    }
  }

  function runNextDemoStep() {
    if (!demoActive) return;
    clearStepTimer();

    if (stepIdx < ZONE_SCRIPT.length) {
      closeGameModal();
      const st = ZONE_SCRIPT[stepIdx];
      stepIdx++;
      nav.teleportTo(st.zone);
      document.querySelectorAll('.nav-pill').forEach((p) => {
        p.classList.toggle('active', p.getAttribute('data-zone') === st.zone);
      });
      showBanner(`🚩 紅軍將領・${currentGeneral} 蒞臨參觀`, st.text(currentGeneral));
      stepTimer = setTimeout(runNextDemoStep, st.dur);
      return;
    }

    // Launch a random math game in ?demo=1 mode
    const dg = DEMO_GAMES[gameCursor % DEMO_GAMES.length];
    gameCursor++;
    const target = arcade.interactables[dg.idx];
    if (target && target.userData && target.userData.game) {
      const baseGame = target.userData.game;
      const demoUrl = baseGame.url + (baseGame.url.includes('?') ? '&' : '?') + 'demo=1';
      openGameModal(Object.assign({}, baseGame, { url: demoUrl, isDemo: true }));
      showBanner(`🎮 紅軍將領・${currentGeneral} 正在演示 ${dg.title}`, dg.text(currentGeneral));
    }

    // After 8.5s of game demo, return to hall with a new general
    stepTimer = setTimeout(() => {
      if (!demoActive) return;
      closeGameModal();
      pickGeneral();
      stepIdx = 0;
      runNextDemoStep();
    }, 8500);
  }

  function startDemo() {
    if (demoActive) return;
    if (isManualGameOpen()) return;
    demoActive = true;
    demoEnteredAt = performance.now();
    if (heroModal) heroModal.classList.remove('open');
    pickGeneral();
    stepIdx = 0;
    runNextDemoStep();
  }

  function exitDemoToLogin() {
    if (!demoActive) return;
    demoActive = false;
    clearStepTimer();
    hideBanner();
    closeGameModal();
    lastActivityAt = performance.now();
    if (heroBoard) heroBoard.open();
  }

  function onUserActivity() {
    if (demoActive) {
      if (performance.now() - demoEnteredAt < 350) return;
      exitDemoToLogin();
      return;
    }
    lastActivityAt = performance.now();
  }

  ['mousemove', 'pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((evt) => {
    window.addEventListener(evt, onUserActivity, { passive: true });
  });

  const idleInterval = setInterval(() => {
    if (demoActive) return;
    if (isManualGameOpen()) {
      lastActivityAt = performance.now();
      return;
    }
    if (performance.now() - lastActivityAt >= IDLE_MS) {
      startDemo();
    }
  }, 1000);

  return {
    startDemo,
    exitDemoToLogin,
    isDemoActive: () => demoActive,
    destroy: () => {
      clearInterval(idleInterval);
      clearStepTimer();
    },
  };
}
