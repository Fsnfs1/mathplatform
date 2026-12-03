/* ==========================================================================
   10 秒無操作自動漫遊與紅軍將領數學遊戲隨機演示（Attract / Demo Mode）
   - 依逐字稿字數動態延時：每 15 字至少 30 秒（calcMonologueDurationMs >= 30000）
   - 紅軍將領獨白搭配 face-logo 卡通人臉頭像與逐字打字機呈現
   - 內建 Web Audio API《紅軍長征路》進行曲背景 MIDI 音效（啟動演示即播、移動鼠標即停）
   ========================================================================== */

import { RED_ARMY_GENERALS } from './roster.js';

const IDLE_MS = 10000;

export const FACE_LOGOS = [
  'fcyym2016072905p24_b.jpg',
  'fcyym2016072905p25_b.jpg',
  'fcyym2016072905p26_b.jpg',
  'fcyym2016072905p28_b.jpg',
  'fcyym2016072905p29_b.jpg',
];

function getFaceUrl(filename) {
  return new URL('../face-logo/' + filename, import.meta.url).href;
}

export function calcMonologueDurationMs(text) {
  const cleanCount = String(text || '').replace(/\s+/g, '').length;
  return Math.max(30000, cleanCount * 2000);
}

const ZONE_SCRIPT = [
  {
    zone: 'hall',
    text: (g) => `吾乃${g}，今賀新華廿九校慶，願數理薪火永傳！`,
  },
  {
    zone: 'gallery',
    text: (g) => `${g}觀榮譽長廊，讚新華學子屢奪國際奧數殊榮！`,
  },
  {
    zone: 'brochure',
    text: (g) => `${g}閱招生章程，欣見新華廿九載育才碩果滿枝！`,
  },
  {
    zone: 'arcade',
    text: (g) => `${g}赴數學挑戰區，以長征勇氣與諸君共試算力！`,
  },
];

const DEMO_GAMES = [
  {
    idx: 0,
    title: '《新華 29 載 · 幾何測繪師》',
    text: (g) => `${g}演練幾何測繪，巧取正弦餘弦共克數理難關！`,
  },
  {
    idx: 1,
    title: '《新華 29 週年 · 祈福金星爭奪戰》',
    text: (g) => `${g}對弈祈福金星，巧算餘數搶佔制勝星陣！`,
  },
  {
    idx: 2,
    title: '《新華 29 週年 · 數韻禮柱疊環》',
    text: (g) => `${g}挑戰數韻禮柱，運籌奇偶平衡勝似長征！`,
  },
];

/* ================= 紅軍長征路背景 MIDI 合成音效（移植並增強自速算長征路.html） ================= */
export const LongMarchMidiBGM = {
  ctx: null,
  master: null,
  bgmBus: null,
  noiseBuf: null,
  timer: null,
  playing: false,
  step: 0,
  next: 0,

  unlock() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (!this.ctx) {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.42;
        this.master.connect(this.ctx.destination);

        this.bgmBus = this.ctx.createGain();
        this.bgmBus.gain.value = 0.65;
        this.bgmBus.connect(this.master);

        const len = this.ctx.sampleRate;
        const buf = this.ctx.createBuffer(1, len, len);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        this.noiseBuf = buf;
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    } catch (_) {
      return false;
    }
  },

  tone(freq, dur, type = 'square', vol = 0.1, delay = 0) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.bgmBus);
    osc.start(t);
    osc.stop(t + dur + 0.04);
  },

  noise(dur, vol, freq, delay, filterType) {
    if (!this.ctx || !this.noiseBuf || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    const fl = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    src.buffer = this.noiseBuf;
    fl.type = filterType;
    fl.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(fl);
    fl.connect(g);
    g.connect(this.bgmBus);
    src.start(t, Math.random() * 0.4);
    src.stop(t + dur + 0.04);
  },

  scheduleNote(s, delay) {
    if (delay < 0) return;
    const prog = [
      [48, 52, 55],
      [53, 57, 60],
      [55, 59, 62],
      [48, 52, 55],
    ];
    const ch = prog[Math.floor(s / 8) % 4];
    const i = s % 8;
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    // March bass
    if (i % 2 === 0) this.tone(hz((i % 4 === 0 ? ch[0] : ch[2]) - 12), 0.18, 'triangle', 0.14, delay);
    // Snare & hi-hat march rhythm
    if (i === 2 || i === 6) this.noise(0.09, 0.08, 2200, delay, 'bandpass');
    if (i % 2 === 1) this.noise(0.03, 0.025, 6800, delay, 'highpass');
    // Long March heroic melody line
    const MEL = [
      72, 0, 72, 76, 79, 0, 76, 72,
      74, 0, 74, 77, 81, 79, 77, 74,
      72, 0, 76, 79, 84, 0, 83, 81,
      79, 77, 76, 74, 72, 0, 0, 0,
    ];
    const mn = MEL[s % 32];
    if (mn) this.tone(hz(mn), 0.17, 'square', 0.035, delay);
  },

  start() {
    this.unlock();
    this.playing = true;
    if (this.timer) return;
    this.step = 0;
    this.next = this.ctx ? this.ctx.currentTime + 0.08 : 0;
    this.timer = setInterval(() => {
      if (!this.playing) return;
      if (!this.ctx) this.unlock();
      if (!this.ctx || this.ctx.state !== 'running') return;
      const spb = 60 / 124 / 2;
      if (this.next < this.ctx.currentTime - 0.25) this.next = this.ctx.currentTime + 0.05;
      while (this.next < this.ctx.currentTime + 0.16) {
        this.scheduleNote(this.step, this.next - this.ctx.currentTime);
        this.next += spb;
        this.step++;
      }
    }, 45);
  },

  stop() {
    this.playing = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },
};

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
  let typeTimer = null;
  let currentGeneral = RED_ARMY_GENERALS[0];
  let currentFace = FACE_LOGOS[0];
  let stepIdx = 0;
  let gameCursor = Math.floor(Math.random() * DEMO_GAMES.length);

  function pickGeneralAndFace() {
    const pool = RED_ARMY_GENERALS.filter((g) => g !== currentGeneral);
    currentGeneral = pool[Math.floor(Math.random() * pool.length)] || RED_ARMY_GENERALS[0];
    const idx = RED_ARMY_GENERALS.indexOf(currentGeneral);
    currentFace = FACE_LOGOS[(idx >= 0 ? idx : Math.floor(Math.random() * FACE_LOGOS.length)) % FACE_LOGOS.length];
    return { general: currentGeneral, face: currentFace };
  }

  function clearTypeTimer() {
    if (typeTimer) {
      clearInterval(typeTimer);
      typeTimer = null;
    }
  }

  function showBanner(title, fullLine, durMs) {
    if (!banner) return;
    clearTypeTimer();
    const faceUrl = getFaceUrl(currentFace);
    const secLabel = Math.round(durMs / 1000);
    banner.innerHTML = `
      <img class="demo-avatar" src="${faceUrl}" alt="紅軍將領卡通頭像">
      <div class="demo-copy">
        <strong>${title}</strong>
        <span class="demo-monologue"></span>
        <small>🎵 紅軍長征路背景 MIDI 演奏中 · 本幕賞析 ${secLabel} 秒 · 移動鼠標即可返回登錄界面</small>
        <div class="demo-progress-track"><div class="demo-progress-bar"></div></div>
      </div>
    `;
    banner.classList.remove('hidden');

    const monoEl = banner.querySelector('.demo-monologue');
    const barEl = banner.querySelector('.demo-progress-bar');
    if (barEl) {
      barEl.style.transition = 'none';
      barEl.style.width = '0%';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          barEl.style.transition = `width ${durMs}ms linear`;
          barEl.style.width = '100%';
        });
      });
    }

    // Typewriter reveal (~180ms/char so monologue unfolds cleanly and stays readable)
    const chars = Array.from(fullLine);
    let shown = 0;
    if (monoEl) {
      monoEl.textContent = chars[0] || '';
      shown = 1;
      typeTimer = setInterval(() => {
        if (!demoActive || shown >= chars.length) {
          clearTypeTimer();
          return;
        }
        shown++;
        monoEl.textContent = chars.slice(0, shown).join('');
      }, 170);
    }
  }

  function hideBanner() {
    clearTypeTimer();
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
      const monologue = st.text(currentGeneral);
      const durMs = calcMonologueDurationMs(monologue);
      showBanner(`🚩 紅軍將領・${currentGeneral} 蒞臨參觀`, monologue, durMs);
      stepTimer = setTimeout(runNextDemoStep, durMs);
      return;
    }

    // Launch a random math game in ?demo=1 mode with full reading-speed duration
    const dg = DEMO_GAMES[gameCursor % DEMO_GAMES.length];
    gameCursor++;
    const monologue = dg.text(currentGeneral);
    const durMs = calcMonologueDurationMs(monologue);

    const target = arcade.interactables[dg.idx];
    if (target && target.userData && target.userData.game) {
      const baseGame = target.userData.game;
      const demoUrl = baseGame.url + (baseGame.url.includes('?') ? '&' : '?') + 'demo=1';
      openGameModal(Object.assign({}, baseGame, { url: demoUrl, isDemo: true }));
      showBanner(`🎮 紅軍將領・${currentGeneral} 正在演示 ${dg.title}`, monologue, durMs);
    }

    stepTimer = setTimeout(() => {
      if (!demoActive) return;
      closeGameModal();
      pickGeneralAndFace();
      stepIdx = 0;
      runNextDemoStep();
    }, durMs);
  }

  function startDemo() {
    if (demoActive) return;
    if (isManualGameOpen()) return;
    demoActive = true;
    demoEnteredAt = performance.now();
    if (heroModal) heroModal.classList.remove('open');
    LongMarchMidiBGM.start();
    pickGeneralAndFace();
    stepIdx = 0;
    runNextDemoStep();
  }

  function exitDemoToLogin() {
    if (!demoActive) return;
    demoActive = false;
    LongMarchMidiBGM.stop();
    clearStepTimer();
    hideBanner();
    closeGameModal();
    lastActivityAt = performance.now();
    if (heroBoard) heroBoard.open();
  }

  function onUserActivity() {
    LongMarchMidiBGM.unlock();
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
    getMidiStatus: () => ({ playing: LongMarchMidiBGM.playing, ctxState: LongMarchMidiBGM.ctx ? LongMarchMidiBGM.ctx.state : 'uninit' }),
    destroy: () => {
      clearInterval(idleInterval);
      clearStepTimer();
      clearTypeTimer();
      LongMarchMidiBGM.stop();
    },
  };
}
