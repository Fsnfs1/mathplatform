import * as THREE from 'three';
import { AWARD_GALLERY, BROCHURE_PAGES } from './manifest.js';
import { createHallScene } from './scene.js';
import { buildHonorGallery } from './gallery.js';
import { buildBrochurePodium } from './brochure.js';
import { buildMathArcade, getAllowedGameIdsForHero } from './arcade.js?v=20261204c';
import { setupControls } from './controls.js?v=20261204b';
import { initHeroBoard } from './hero-board.js?v=20261204c';
import { initAttractDemo } from './attract-demo.js?v=20261204c';
import { createFourSeasonsSystem } from './seasons.js?v=20261204a';

const container = document.getElementById('webgl-container');
const loadingScreen = document.getElementById('loading-screen');
const loadingBar = document.getElementById('loading-bar');
const tooltip = document.getElementById('hover-tooltip');
const brochureBar = document.getElementById('brochure-bar');
const brochureLabel = document.getElementById('brochure-page-label');

// Build 3D Hall
loadingBar.style.width = '45%';
const hall = createHallScene(container);
const maxAniso = hall.renderer.capabilities.getMaxAnisotropy();

loadingBar.style.width = '70%';
const gallery = buildHonorGallery(hall.scene, hall.goldMat, Math.min(8, maxAniso));
const brochure = buildBrochurePodium(hall.scene, hall.goldMat, hall.crimsonMat, Math.min(8, maxAniso));
const arcade = buildMathArcade(hall.scene, hall.goldMat, hall.crimsonMat);

function getInteractables() {
  return [
    ...gallery.interactables,
    ...brochure.interactables,
    ...arcade.getActiveInteractables(),
  ];
}

const nav = setupControls(hall.camera, hall.renderer.domElement);

loadingBar.style.width = '100%';
window.__HALL_READY = true;
setTimeout(() => {
  loadingScreen.classList.add('fade-out');
}, 420);

// UI State & Modals
const lbModal = document.getElementById('lightbox-modal');
const lbHeader = document.getElementById('lb-header-title');
const lbImg = document.getElementById('lb-img');
const lbBadge = document.getElementById('lb-badge');
const lbTitle = document.getElementById('lb-title');
const lbDesc = document.getElementById('lb-desc');
const lbCounter = document.getElementById('lb-counter');

const gmModal = document.getElementById('game-modal');
const gmTitle = document.getElementById('gm-title');
const gmIframe = document.getElementById('game-iframe');
const gmNewTab = document.getElementById('gm-newtab');

const helpModal = document.getElementById('help-modal');
const heroModal = document.getElementById('hero-modal');

let attract = null;
function syncArcadeForHero(hero) {
  if (attract && attract.isDemoActive()) {
    return { count: arcade.getActiveInteractables().length, ids: arcade.getActiveInteractables().map((m) => m.userData.game.id) };
  }
  const allowed = getAllowedGameIdsForHero(hero);
  const res = arcade.applyGameFilter(allowed);
  const pill = document.querySelector('.nav-pill[data-zone="arcade"]');
  if (pill) pill.textContent = `🎮 數學挑戰區 (${res.count}款)`;
  return res;
}

const heroBoard = initHeroBoard({
  onConfirm: (saved) => syncArcadeForHero(saved),
  onClose: (saved) => syncArcadeForHero(saved),
});
syncArcadeForHero(heroBoard?.getChallenger());

const seasons = createFourSeasonsSystem(hall.scene, {
  keyLight: hall.keyLight,
  hemiLight: hall.hemiLight,
});
const btnSeason = document.getElementById('btn-season');
if (btnSeason) {
  const syncSeasonBtn = (s, isAuto) => {
    btnSeason.textContent = `${s.label}${isAuto ? ' (自動)' : ''}`;
  };
  seasons.onChange(syncSeasonBtn);
  btnSeason.addEventListener('click', () => seasons.cycleNext());
}

const btnSwitchPlayer = document.getElementById('btn-switch-player');
if (btnSwitchPlayer) {
  btnSwitchPlayer.addEventListener('click', () => heroBoard?.open());
}

// Auto-open Challenger & Hero Board popup on first visit or via 29annu.html entry
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get('entry') === '29annu' || !heroBoard?.getChallenger()) {
  setTimeout(() => {
    if (!attract.isDemoActive()) heroBoard?.open();
  }, 550);
}

let lbMode = 'award'; // 'award' | 'brochure'
let lbIndex = 0;

function anyModalOpen() {
  return (
    lbModal.classList.contains('open') ||
    gmModal.classList.contains('open') ||
    helpModal.classList.contains('open') ||
    (heroModal && heroModal.classList.contains('open'))
  );
}

function renderLightbox() {
  if (lbMode === 'award') {
    const item = AWARD_GALLERY[lbIndex];
    lbHeader.textContent = '🏆 澳門新華學校 · 3D 榮譽長廊高清賞析';
    lbImg.src = item.full;
    lbBadge.textContent = `${item.category} · ${item.year}`;
    lbTitle.textContent = item.title;
    lbDesc.textContent = item.description;
    lbCounter.textContent = `${lbIndex + 1} / ${AWARD_GALLERY.length}`;
  } else {
    const page = BROCHURE_PAGES[lbIndex];
    lbHeader.textContent = '📖 2026–2027 學年招生章程（高清閱讀）';
    lbImg.src = page.full;
    lbBadge.textContent = `招生章程第 ${page.page} 頁`;
    lbTitle.textContent = page.title;
    lbDesc.textContent = '點擊左右按鈕可翻閱全部 7 頁完整招生資訊，亦可返回 3D 展台互動。';
    lbCounter.textContent = `${lbIndex + 1} / ${BROCHURE_PAGES.length}`;
  }
}

function openAwardLightbox(idx) {
  lbMode = 'award';
  lbIndex = (idx + AWARD_GALLERY.length) % AWARD_GALLERY.length;
  renderLightbox();
  lbModal.classList.add('open');
}

function openBrochureLightbox(idx) {
  lbMode = 'brochure';
  lbIndex = (idx + BROCHURE_PAGES.length) % BROCHURE_PAGES.length;
  renderLightbox();
  lbModal.classList.add('open');
}

let isDemoGameOpen = false;
function openGameModal(cfg) {
  isDemoGameOpen = !!(cfg && cfg.isDemo);
  gmIframe.style.pointerEvents = isDemoGameOpen ? 'none' : 'auto';
  gmTitle.textContent = `🎮 ${cfg.title}（${cfg.subtitle}）`;
  let targetUrl = cfg.url || '';
  if (!isDemoGameOpen && targetUrl && !targetUrl.includes('promptNet=')) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    targetUrl += sep + 'promptNet=1&source=anniversary29&v=20261205c';
  }
  gmIframe.src = targetUrl;
  gmNewTab.href = targetUrl;
  gmModal.classList.add('open');
}

function closeGameModal() {
  const wasDemo = isDemoGameOpen;
  isDemoGameOpen = false;
  gmIframe.style.pointerEvents = 'auto';
  gmModal.classList.remove('open');
  gmIframe.src = 'about:blank';
  if (!wasDemo && heroBoard) heroBoard.refresh();
}

document.getElementById('lb-close').addEventListener('click', () => lbModal.classList.remove('open'));
document.getElementById('lb-prev').addEventListener('click', () => {
  const len = lbMode === 'award' ? AWARD_GALLERY.length : BROCHURE_PAGES.length;
  lbIndex = (lbIndex - 1 + len) % len;
  if (lbMode === 'brochure') {
    brochure.setPage(lbIndex);
    updateBrochureLabel();
  }
  renderLightbox();
});
document.getElementById('lb-next').addEventListener('click', () => {
  const len = lbMode === 'award' ? AWARD_GALLERY.length : BROCHURE_PAGES.length;
  lbIndex = (lbIndex + 1) % len;
  if (lbMode === 'brochure') {
    brochure.setPage(lbIndex);
    updateBrochureLabel();
  }
  renderLightbox();
});

document.getElementById('gm-close').addEventListener('click', closeGameModal);
document.getElementById('btn-help').addEventListener('click', () => helpModal.classList.add('open'));
document.getElementById('help-close').addEventListener('click', () => helpModal.classList.remove('open'));

[lbModal, gmModal, helpModal].forEach((m) => {
  m.addEventListener('click', (e) => {
    if (e.target === m) {
      if (m === gmModal) closeGameModal();
      else m.classList.remove('open');
    }
  });
});

// Quality Toggle (Bloom ON/OFF)
let bloomOn = true;
const btnQuality = document.getElementById('btn-quality');
btnQuality.addEventListener('click', () => {
  bloomOn = !bloomOn;
  hall.setBloom(bloomOn);
  btnQuality.classList.toggle('active', bloomOn);
  btnQuality.textContent = bloomOn ? '✨ AAA 泛光：開' : '⚡ 流暢模式：開';
});

// Brochure HUD controls
function updateBrochureLabel() {
  brochureLabel.textContent = `招生章程 ${brochure.getCurrentIndex() + 1} / ${BROCHURE_PAGES.length}`;
}
document.getElementById('btn-brochure-prev').addEventListener('click', () => {
  brochure.prevPage();
  updateBrochureLabel();
});
document.getElementById('btn-brochure-next').addEventListener('click', () => {
  brochure.nextPage();
  updateBrochureLabel();
});
document.getElementById('btn-brochure-zoom').addEventListener('click', () => {
  openBrochureLightbox(brochure.getCurrentIndex());
});

// Bottom Teleport Pills
const navPills = document.querySelectorAll('.nav-pill');
navPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const zone = pill.getAttribute('data-zone');
    navPills.forEach((p) => p.classList.toggle('active', p === pill));
    brochureBar.classList.toggle('hidden', zone !== 'brochure');
    nav.teleportTo(zone);
  });
});

// Raycaster Hover & Click
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let hoveredObj = null;
let pointerDownPos = { x: 0, y: 0 };

const canvasEl = hall.renderer.domElement;

canvasEl.addEventListener('pointermove', (e) => {
  if (anyModalOpen()) {
    tooltip.style.display = 'none';
    return;
  }
  const rect = canvasEl.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, hall.camera);
  const hits = raycaster.intersectObjects(getInteractables(), false);

  if (hits.length > 0 && hits[0].distance < 26) {
    hoveredObj = hits[0].object;
    canvasEl.style.cursor = 'pointer';
    tooltip.textContent = hoveredObj.userData.tooltip || '點擊互動';
    tooltip.style.left = `${e.clientX}px`;
    tooltip.style.top = `${e.clientY}px`;
    tooltip.style.display = 'block';
  } else {
    hoveredObj = null;
    canvasEl.style.cursor = 'grab';
    tooltip.style.display = 'none';
  }
});

canvasEl.addEventListener('pointerdown', (e) => {
  pointerDownPos = { x: e.clientX, y: e.clientY };
});

canvasEl.addEventListener('pointerup', (e) => {
  if (anyModalOpen()) return;
  const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  if (dist > 8) return; // Ignore drag

  const rect = canvasEl.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, hall.camera);
  const hits = raycaster.intersectObjects(getInteractables(), false);

  if (hits.length === 0 || hits[0].distance >= 26) return;
  const obj = hits[0].object;
  const ud = obj.userData || {};

  if (ud.kind === 'award') {
    openAwardLightbox(ud.index);
  } else if (ud.kind === 'brochure') {
    brochureBar.classList.remove('hidden');
    openBrochureLightbox(brochure.getCurrentIndex());
  } else if (ud.kind === 'game') {
    openGameModal(ud.game);
  }
});

window.addEventListener('resize', () => hall.resize());

attract = initAttractDemo({
  nav,
  heroBoard,
  arcade,
  openGameModal,
  closeGameModal,
  isManualGameOpen: () => gmModal.classList.contains('open') && !isDemoGameOpen,
  onDemoStateChange: (isDemo) => {
    if (isDemo) {
      arcade.applyGameFilter(null);
      const pill = document.querySelector('.nav-pill[data-zone="arcade"]');
      if (pill) pill.textContent = '🎮 數學挑戰區 (5款)';
    } else {
      syncArcadeForHero(heroBoard?.getChallenger());
    }
  },
});

// Expose clean debug hooks for automated browser inspection
window.__HALL_APP = {
  teleportTo: (zone) => {
    const btn = document.querySelector(`.nav-pill[data-zone="${zone}"]`);
    if (btn) btn.click();
  },
  openAward: openAwardLightbox,
  openBrochure: openBrochureLightbox,
  nextBrochurePage: () => {
    const idx = brochure.nextPage();
    updateBrochureLabel();
    return idx;
  },
  openGame: (idx) => {
    const active = arcade.getActiveInteractables();
    const target = active[idx];
    if (target && target.userData && target.userData.game) {
      openGameModal(target.userData.game);
    }
  },
  getVisibleGameIds: () => arcade.getActiveInteractables().map((m) => m.userData.game.id),
  syncArcadeForHero,
  startDemo: () => attract.startDemo(),
  launchDemoGame: () => attract.launchDemoGame(),
  exitDemo: () => attract.exitDemoToLogin(),
  isDemoActive: () => attract.isDemoActive(),
  getMidiStatus: () => attract.getMidiStatus(),
  getLookAzimuth: () => nav.getLookAzimuth(),
  getFaceTrackerState: () => attract.getFaceTrackerState(),
  simulateFaceSample: (s) => attract.simulateFaceSample(s),
  setSeason: (idx) => seasons.setSeason(idx, true),
  getSeason: () => seasons.getCurrent(),
  getCounts: () => ({
    awards: gallery.interactables.length,
    brochurePages: BROCHURE_PAGES.length,
    games: arcade.getActiveInteractables().length,
  }),
};

// Render Loop
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const elapsed = clock.elapsedTime;
  nav.update(dt, anyModalOpen());
  brochure.update(dt);
  seasons.update(dt, elapsed);
  hall.render(elapsed);
}
animate();
