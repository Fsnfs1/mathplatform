/* ==========================================================================
   新華學校 29 週年校慶 × 中國工農紅軍長征勝利會師 90 週年（1936–2026）
   無邊框 3D 懸浮背景長征動畫 × 單行精簡狀態條
   - 無框化：作為 Three.js 背景的一部分懸浮於前景幾何/星陣/禮柱後方，不遮擋主畫面
   - 嚴格聯動：僅隨實戰答對/必勝妙手前進；答錯/失誤/敗北退後或原地踏步
   ========================================================================== */

import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

const STORAGE_KEY = 'sunwah29_longmarch_v1';
export const LONG_MARCH_GOAL = 25000;

export const LONG_MARCH_STOPS = [
  {
    short: '瑞金',
    name: '瑞金・于都出發',
    rank: '初出瑞金・新華啟程',
    biome: 'hills',
    fact: '1934 年 10 月，中央紅軍從江西瑞金、于都出發，踏上二萬五千里長征路。',
  },
  {
    short: '湘江',
    name: '血戰湘江',
    rank: '湘江突圍・堅毅先鋒',
    biome: 'river',
    water: '#4f7fa8',
    fact: '1934 年 11 月底至 12 月初，紅軍血戰湘江，突破第四道封鎖線。',
  },
  {
    short: '遵義',
    name: '遵義會議',
    rank: '遵義轉折・智算明燈',
    biome: 'karst',
    fact: '1935 年 1 月，遵義會議在貴州遵義召開，成為生死攸關的歷史轉折點。',
  },
  {
    short: '赤水',
    name: '四渡赤水',
    rank: '赤水奇兵・運籌帷幄',
    biome: 'river',
    water: '#9c4a3a',
    fact: '1935 年 1 月至 3 月，紅軍四渡赤水河，機動靈活擺脫敵軍圍追堵截。',
  },
  {
    short: '金沙江',
    name: '巧渡金沙江',
    rank: '金沙巧渡・思維破局',
    biome: 'river',
    water: '#b08a3e',
    fact: '1935 年 5 月初，紅軍巧渡金沙江，勝利跳出數十萬敵軍包圍圈。',
  },
  {
    short: '大渡河',
    name: '強渡大渡河',
    rank: '大渡勇士・奮發圖強',
    biome: 'river',
    water: '#3f6f6a',
    rapids: true,
    fact: '1935 年 5 月，十七位勇士在安順場冒險強渡大渡河。',
  },
  {
    short: '瀘定橋',
    name: '飛奪瀘定橋',
    rank: '瀘定飛將・勇攀高峰',
    biome: 'bridge',
    water: '#3f6a72',
    fact: '1935 年 5 月 29 日，二十二位勇士攀著十三根鐵索奪下瀘定橋。',
  },
  {
    short: '雪山',
    name: '翻越夾金山',
    rank: '雪山凌雲・傲雪數理',
    biome: 'snow',
    fact: '1935 年 6 月，紅軍翻越長征途中的第一座大雪山——夾金山。',
  },
  {
    short: '草地',
    name: '走過草地',
    rank: '草地鐵軍・百折不撓',
    biome: 'marsh',
    fact: '1935 年 8 月，紅軍以堅毅精神走過荒無人煙、遍地沼澤的松潘草地。',
  },
  {
    short: '臘子口',
    name: '突破臘子口',
    rank: '臘子天險・勢如破竹',
    biome: 'gorge',
    fact: '1935 年 9 月，紅軍奇兵突破天險臘子口，打開北上通道。',
  },
  {
    short: '吳起鎮',
    name: '到達吳起鎮',
    rank: '吳起凱歌・榮耀新華',
    biome: 'loess',
    fact: '1935 年 10 月，中央紅軍勝利到達陝北吳起鎮，行程二萬五千里。',
  },
  {
    short: '會寧',
    name: '會寧會師',
    rank: '🏆 會寧會師・長征90載榮譽元帥',
    biome: 'loess',
    fact: '1936 年 10 月，紅軍三大主力在甘肅會寧會師；1936—2026 正逢勝利 90 週年，並賀澳門新華學校 29 週年校慶！',
  },
];

const BIOMES = {
  hills: { sky: ['rgba(244,174,106,0.22)', 'rgba(255,228,188,0.08)'], sun: '#ff6a3d', far: 'rgba(181,144,121,0.72)', farAmp: 46, farFreq: 0.005, mid: 'rgba(127,154,92,0.86)', midAmp: 30, midFreq: 0.011, ground: '#7c5d3a', top: '#658a40', tuft: '#4b7336', flower: true },
  karst: { sky: ['rgba(234,182,135,0.22)', 'rgba(253,230,196,0.08)'], sun: '#ff7a4a', far: 'rgba(147,168,154,0.72)', farAmp: 74, farFreq: 0.007, karst: true, mid: 'rgba(95,138,102,0.88)', midAmp: 46, midFreq: 0.014, ground: '#6d5e3e', top: '#598245', tuft: '#46733d' },
  river: { sky: ['rgba(242,192,138,0.22)', 'rgba(255,240,214,0.08)'], sun: '#ff7040', far: 'rgba(159,169,176,0.72)', farAmp: 42, farFreq: 0.005, mid: 'rgba(111,138,122,0.86)', midAmp: 26, midFreq: 0.012, ground: '#7c694c', top: '#6e844e', tuft: '#54733c', water: '#4f7fa8' },
  bridge: { sky: ['rgba(232,185,140,0.24)', 'rgba(251,230,200,0.08)'], sun: '#ff6a3d', far: 'rgba(127,140,152,0.75)', farAmp: 82, farFreq: 0.006, mid: 'rgba(86,102,94,0.88)', midAmp: 54, midFreq: 0.011, ground: '#5e442f', top: '#524230', tuft: '#445230', water: '#3f6a72', bridge: true },
  snow: { sky: ['rgba(198,217,238,0.24)', 'rgba(244,248,255,0.1)'], sun: '#ffe1c2', far: 'rgba(217,228,239,0.78)', farAmp: 88, farFreq: 0.006, snowcap: true, mid: 'rgba(179,195,212,0.88)', midAmp: 54, midFreq: 0.012, ground: '#dce6f2', top: '#ffffff', tuft: '#b8c8da', snowfall: true },
  marsh: { sky: ['rgba(212,211,182,0.2)', 'rgba(242,239,220,0.08)'], sun: '#ffcf9a', far: 'rgba(169,173,146,0.68)', farAmp: 20, farFreq: 0.004, mid: 'rgba(143,154,106,0.84)', midAmp: 14, midFreq: 0.01, ground: '#626a3f', top: '#748048', tuft: '#526230', marsh: true, fog: true },
  gorge: { sky: ['rgba(217,167,122,0.22)', 'rgba(246,220,188,0.08)'], sun: '#ff7a4a', far: 'rgba(122,98,83,0.76)', farAmp: 108, farFreq: 0.008, mid: 'rgba(79,63,56,0.9)', midAmp: 78, midFreq: 0.014, ground: '#554234', top: '#60513a', tuft: '#45542c' },
  loess: { sky: ['rgba(246,182,114,0.24)', 'rgba(255,233,199,0.08)'], sun: '#ff5a2e', far: 'rgba(217,164,98,0.74)', farAmp: 44, farFreq: 0.005, terrace: true, mid: 'rgba(192,134,72,0.88)', midAmp: 32, midFreq: 0.01, ground: '#aa7e4a', top: '#be9154', tuft: '#92703a', caves: true },
};

const DELTA_MAP = {
  steady: 2300,
  combo: 3400,
  milestone: 2800,
  win: 6000,
  hold: 0,
  wrong: -1500,
  encourage: -1500,
  lose: -3000,
};

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function hexA(h, a) {
  const n = parseInt(h.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}
function ridge(x, seed, freq, amp) {
  return amp * (0.55 * Math.sin(x * freq + seed) + 0.3 * Math.sin(x * freq * 2.3 + seed * 1.7) + 0.15 * Math.sin(x * freq * 5.1 + seed * 3.1));
}
export function stopDist(i) {
  return Math.round((i * LONG_MARCH_GOAL) / (LONG_MARCH_STOPS.length - 1));
}
export function segOf(d) {
  return clamp(Math.floor(d / (LONG_MARCH_GOAL / (LONG_MARCH_STOPS.length - 1)) + 1e-6), 0, LONG_MARCH_STOPS.length - 1);
}
function fmtLi(n) {
  return Math.max(0, Math.round(n)).toLocaleString('en-US');
}

function loadCareer() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        bestSeg: clamp(Number(raw.bestSeg) || 0, 0, LONG_MARCH_STOPS.length - 1),
        reunions: Math.max(0, Number(raw.reunions) || 0),
      };
    }
  } catch (_) {}
  return { bestSeg: 0, reunions: 0 };
}

function saveCareer(career) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      bestSeg: career.bestSeg,
      reunions: career.reunions,
    }));
  } catch (_) {}
}

function injectStyles() {
  if (document.getElementById('sunwah-longmarch-pip-css')) return;
  const style = document.createElement('style');
  style.id = 'sunwah-longmarch-pip-css';
  style.textContent = `
    .lm-strip-root {
      position: absolute;
      left: 10px;
      right: 10px;
      bottom: 6px;
      z-index: 12;
      font-family: "Noto Sans TC", "Microsoft JhengHei", sans-serif;
      color: #fff3dc;
      user-select: none;
      pointer-events: none;
      display: flex;
      justify-content: flex-start;
      align-items: center;
    }
    .lm-strip-bar {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 26px;
      padding: 0 10px;
      border-radius: 999px;
      background: rgba(15, 10, 14, 0.56);
      border: 1px solid rgba(255, 209, 102, 0.36);
      backdrop-filter: blur(5px);
      max-width: 100%;
      overflow: hidden;
    }
    .lm-strip-tag {
      font-size: 10.5px;
      font-weight: 800;
      color: #ffd166;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .lm-strip-rank {
      font-size: 10.5px;
      font-weight: 800;
      color: #ffe8c2;
      background: rgba(215, 38, 61, 0.42);
      border: 1px solid rgba(255, 209, 102, 0.4);
      border-radius: 999px;
      padding: 1px 7px;
      white-space: nowrap;
      max-width: 180px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lm-strip-track {
      position: relative;
      width: 108px;
      height: 5px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.16);
      flex-shrink: 0;
    }
    .lm-strip-fill {
      position: absolute;
      left: 0; top: 0; bottom: 0;
      width: 0%;
      border-radius: 999px;
      background: linear-gradient(90deg, #d7263d, #ff8a3d, #ffd166);
      box-shadow: 0 0 8px rgba(255, 209, 102, 0.55);
      transition: width 0.25s ease-out;
    }
    .lm-strip-dots i {
      position: absolute;
      top: 50%;
      width: 3px;
      height: 3px;
      border-radius: 50%;
      background: rgba(255, 236, 196, 0.55);
      transform: translate(-50%, -50%);
    }
    .lm-strip-pin {
      position: absolute;
      top: 50%;
      left: 0%;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: #ffd166;
      border: 1.5px solid #d7263d;
      transform: translate(-50%, -50%);
      box-shadow: 0 0 6px rgba(255, 209, 102, 0.9);
    }
    .lm-strip-dist {
      font-size: 10.5px;
      font-weight: 800;
      color: #fde68a;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .lm-strip-btn {
      pointer-events: auto;
      background: rgba(255, 209, 102, 0.14);
      color: #ffd166;
      border: 1px solid rgba(255, 209, 102, 0.45);
      border-radius: 999px;
      padding: 1px 7px;
      font-size: 10px;
      font-weight: 800;
      cursor: pointer;
      line-height: 1.4;
      flex-shrink: 0;
      transition: background 0.15s;
    }
    .lm-strip-btn:hover { background: rgba(255, 209, 102, 0.3); color: #fff; }
    .lm-strip-btn.active { background: #d7263d; color: #fff; border-color: #ffd166; }

    /* Compact Floating 12-Rank Popover (only when user clicks 段位) */
    .lm-ladder-pop {
      position: absolute;
      left: 0;
      bottom: 32px;
      width: 280px;
      max-width: calc(100vw - 24px);
      max-height: 220px;
      overflow-y: auto;
      background: rgba(18, 8, 8, 0.94);
      border: 1.5px solid rgba(255, 209, 102, 0.7);
      border-radius: 12px;
      padding: 8px 10px;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.65);
      backdrop-filter: blur(8px);
      display: none;
      pointer-events: auto;
      z-index: 30;
    }
    .lm-ladder-pop.on { display: block; }
    .lm-ladder-pop h4 {
      margin: 0 0 6px;
      font-size: 11px;
      color: #ffd166;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .lm-ladder-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      padding: 3.5px 6px;
      margin-bottom: 3px;
      border-radius: 6px;
      font-size: 10.5px;
      border: 1px solid rgba(255, 209, 102, 0.16);
      background: rgba(255, 255, 255, 0.04);
      color: #cbb090;
    }
    .lm-ladder-item.reached {
      color: #fff3dc;
      border-color: rgba(255, 209, 102, 0.4);
      background: rgba(215, 38, 61, 0.22);
    }
    .lm-ladder-item.current {
      border-color: #ffd166;
      background: linear-gradient(90deg, rgba(215, 38, 61, 0.48), rgba(255, 209, 102, 0.2));
      color: #ffd166;
      font-weight: 800;
    }

    @media (max-width: 720px), (max-height: 460px) {
      .lm-strip-root { left: 6px; right: 6px; bottom: 4px; }
      .lm-strip-bar { height: 22px; padding: 0 7px; gap: 5px; }
      .lm-strip-tag { display: none; }
      .lm-strip-track { width: 64px; }
      .lm-strip-rank { max-width: 120px; font-size: 10px; }
      .lm-strip-dist { font-size: 10px; }
    }
  `;
  document.head.appendChild(style);
}

export function createLongMarch3D(scene, parentEl, opts = {}) {
  if (!scene || !parentEl) return null;
  injectStyles();

  const isMobile = !!opts.mobile || window.innerWidth < 520 || window.innerHeight < 440;
  const career = loadCareer();

  const state = {
    dist: 0,
    distShow: 0,
    bestSeg: career.bestSeg,
    reunions: career.reunions,
    ladderOpen: false,
    t: 0,
    prevSeg: 0,
    fade: 0,
    factText: '',
    factTimer: 0,
    destroyed: false,
    runningT: 0,
    drawAccum: 0,
    soldier: {
      walk: 0,
      speed: 0,
      back: false,
      dizzy: 0,
      happyT: 0,
      cheerT: 0,
      aura: 0,
      blink: 2,
      flagBig: 0,
    },
    parts: [],
    texts: [],
    flakes: Array.from({ length: 42 }, () => ({
      x: Math.random() * 1024,
      y: Math.random() * 240,
      s: 1.4 + Math.random() * 2.2,
      v: 26 + Math.random() * 34,
      w: Math.random() * 6,
    })),
  };

  // --- 1. Offscreen Transparent Canvas & Three.js Floating Diorama Mesh ---
  const W = 1024;
  const H = 240;
  const GROUND = 204;
  const SOLDIER_X = 220;
  const PX_PER_LI = 5800 / LONG_MARCH_GOAL;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Precompute soft elliptical alpha edge mask so there is zero hard rectangular border
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = W;
  maskCanvas.height = H;
  const mctx = maskCanvas.getContext('2d');
  const hx = mctx.createLinearGradient(0, 0, W, 0);
  hx.addColorStop(0, 'rgba(0,0,0,0)');
  hx.addColorStop(0.08, 'rgba(0,0,0,0.9)');
  hx.addColorStop(0.5, 'rgba(0,0,0,1)');
  hx.addColorStop(0.92, 'rgba(0,0,0,0.9)');
  hx.addColorStop(1, 'rgba(0,0,0,0)');
  mctx.fillStyle = hx;
  mctx.fillRect(0, 0, W, H);
  mctx.globalCompositeOperation = 'destination-in';
  const vy = mctx.createLinearGradient(0, 0, 0, H);
  vy.addColorStop(0, 'rgba(0,0,0,0)');
  vy.addColorStop(0.18, 'rgba(0,0,0,0.92)');
  vy.addColorStop(0.86, 'rgba(0,0,0,0.96)');
  vy.addColorStop(1, 'rgba(0,0,0,0)');
  mctx.fillStyle = vy;
  mctx.fillRect(0, 0, W, H);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;

  const dioramaGroup = new THREE.Group();
  // Float in the Three.js background behind foreground z=0 game meshes, well clear of floor y=-4.2
  dioramaGroup.position.set(0, -2.35, -2.55);
  const planeGeo = new THREE.PlaneGeometry(13.0, 3.05);
  const planeMat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const dioramaMesh = new THREE.Mesh(planeGeo, planeMat);
  dioramaMesh.renderOrder = -1;
  dioramaGroup.add(dioramaMesh);
  scene.add(dioramaGroup);

  // --- 2. Ultra-Slim Non-Blocking Bottom Status Strip (~26px) ---
  const root = document.createElement('div');
  root.className = 'lm-strip-root';
  root.id = 'longmarch-pip';

  const bar = document.createElement('div');
  bar.className = 'lm-strip-bar';

  const tagEl = document.createElement('span');
  tagEl.className = 'lm-strip-tag';
  tagEl.textContent = '★ 新華29週年×長征90週年';

  const rankEl = document.createElement('span');
  rankEl.className = 'lm-strip-rank';

  const track = document.createElement('div');
  track.className = 'lm-strip-track';
  const fill = document.createElement('div');
  fill.className = 'lm-strip-fill';
  const dots = document.createElement('div');
  dots.className = 'lm-strip-dots';
  dots.innerHTML = LONG_MARCH_STOPS.map((_, i) => `<i style="left:${(i / (LONG_MARCH_STOPS.length - 1)) * 100}%"></i>`).join('');
  const pin = document.createElement('div');
  pin.className = 'lm-strip-pin';
  track.append(fill, dots, pin);

  const distEl = document.createElement('span');
  distEl.className = 'lm-strip-dist';

  const btnLadder = document.createElement('button');
  btnLadder.type = 'button';
  btnLadder.className = 'lm-strip-btn';
  btnLadder.textContent = '段位';

  const btnReset = document.createElement('button');
  btnReset.type = 'button';
  btnReset.className = 'lm-strip-btn';
  btnReset.textContent = '再踏長征';
  btnReset.style.display = 'none';

  bar.append(tagEl, rankEl, track, distEl, btnLadder, btnReset);

  const ladder = document.createElement('div');
  ladder.className = 'lm-ladder-pop';

  root.append(ladder, bar);
  parentEl.appendChild(root);

  function renderLadder() {
    const seg = segOf(state.dist);
    const badge = state.reunions > 0 ? `會師 ${state.reunions} 次` : `本局第 ${seg + 1}/12 站`;
    ladder.innerHTML = `<h4><span>★ 長征勝利90週年・十二段位</span><span>${badge}</span></h4>` +
      LONG_MARCH_STOPS.map((st, i) => {
        const cls = i === seg ? 'current' : (i <= seg || i <= state.bestSeg ? 'reached' : '');
        const icon = i === seg ? '🚩' : (i <= seg ? '★' : i <= state.bestSeg ? '☆' : '🔒');
        return `<div class="lm-ladder-item ${cls}"><span>${icon} ${st.rank}</span><span>${st.short} · ${fmtLi(stopDist(i))}里</span></div>`;
      }).join('');
  }

  function updateUI() {
    const seg = segOf(state.distShow);
    const stop = LONG_MARCH_STOPS[seg];
    const pct = clamp(state.distShow / LONG_MARCH_GOAL, 0, 1) * 100;
    fill.style.width = pct.toFixed(2) + '%';
    pin.style.left = pct.toFixed(2) + '%';
    rankEl.textContent = stop.rank;
    distEl.textContent = `${fmtLi(state.distShow)} / 25,000 里`;
    btnReset.style.display = state.dist >= LONG_MARCH_GOAL ? 'inline-block' : 'none';
    if (state.ladderOpen) renderLadder();
  }

  btnLadder.addEventListener('click', (e) => {
    e.stopPropagation();
    state.ladderOpen = !state.ladderOpen;
    btnLadder.classList.toggle('active', state.ladderOpen);
    ladder.classList.toggle('on', state.ladderOpen);
    if (state.ladderOpen) renderLadder();
  });

  btnReset.addEventListener('click', (e) => {
    e.stopPropagation();
    resetMatch();
  });

  function showBanner(msg, dur = 3.2) {
    state.factText = msg;
    state.factTimer = dur;
  }

  function burst(x, y, color, count, spd) {
    for (let i = 0; i < count && state.parts.length < 75; i++) {
      const a = Math.random() * 6.283;
      const s = spd * (0.3 + Math.random() * 0.7);
      state.parts.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 45,
        life: 0,
        max: 0.55 + Math.random() * 0.5,
        size: 3 + Math.random() * 4,
        color,
      });
    }
  }

  function floatText(x, y, text, color) {
    state.texts.push({ x, y, text, color, t: 0, dur: 1.35 });
  }

  /* ---------- Canvas Diorama Drawing (No Box Frame) ---------- */
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }
  function starPath(x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r2 = i % 2 ? r * 0.42 : r;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      ctx.lineTo(x + Math.cos(a) * r2, y + Math.sin(a) * r2);
    }
    ctx.closePath();
  }
  function farH(B, wx) {
    let h = B.karst
      ? B.farAmp * Math.pow(Math.abs(Math.sin(wx * B.farFreq + 1.3)), 0.5) * (0.75 + 0.25 * Math.sin(wx * 0.004)) + 8
      : B.farAmp * 0.7 + ridge(wx, 1.1, B.farFreq, B.farAmp * 0.6);
    if (B.terrace) h = Math.round(h / 14) * 14;
    return Math.max(8, h);
  }
  function midH(B, wx) {
    let h = B.karst
      ? B.midAmp * Math.pow(Math.abs(Math.sin(wx * B.midFreq + 0.4)), 0.6) + 6
      : B.midAmp * 0.7 + ridge(wx, 2.7, B.midFreq, B.midAmp * 0.6);
    if (B.terrace) h = Math.round(h / 10) * 10;
    return Math.max(6, h);
  }
  function ridgePath(off, base, fn) {
    ctx.beginPath();
    ctx.moveTo(0, GROUND + 18);
    for (let sx = 0; sx <= W; sx += 16) ctx.lineTo(sx, base - fn(sx + off));
    ctx.lineTo(W, GROUND + 18);
    ctx.closePath();
  }

  function drawBiome(cam, B, stop, t) {
    // Subtle horizon sky wash (stays mostly transparent so dark 3D stage & photos shine through)
    const sg = ctx.createLinearGradient(0, 10, 0, GROUND);
    sg.addColorStop(0, 'rgba(0,0,0,0)');
    sg.addColorStop(0.55, B.sky[0]);
    sg.addColorStop(1, B.sky[1]);
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, W, GROUND + 20);

    // Distant Sun
    ctx.fillStyle = hexA(B.sun, 0.28);
    ctx.beginPath();
    ctx.arc(820, 62, 42, 0, 7);
    ctx.fill();
    ctx.fillStyle = hexA(B.sun, 0.75);
    ctx.beginPath();
    ctx.arc(820, 62, 22, 0, 7);
    ctx.fill();

    // Far mountains
    ridgePath(cam * 0.16, 152, (wx) => farH(B, wx));
    ctx.fillStyle = B.far;
    ctx.fill();
    if (B.snowcap) {
      ctx.save();
      ridgePath(cam * 0.16, 152, (wx) => farH(B, wx));
      ctx.clip();
      ctx.fillStyle = 'rgba(255,255,255,0.82)';
      ctx.fillRect(0, 0, W, 152 - B.farAmp * 0.62);
      ctx.restore();
    }

    // Mid mountains
    ridgePath(cam * 0.4, 184, (wx) => midH(B, wx));
    ctx.fillStyle = B.mid;
    ctx.fill();
    if (B.caves) {
      const P = 180;
      const off = (cam * 0.4) % P;
      ctx.fillStyle = 'rgba(65,36,18,0.55)';
      for (let sx = -off; sx < W + P; sx += P) {
        const y = 184 - midH(B, sx + cam * 0.4) + 12;
        if (y < 180) {
          ctx.beginPath();
          ctx.moveTo(sx - 8, y + 14);
          ctx.lineTo(sx - 8, y + 6);
          ctx.arc(sx, y + 6, 8, Math.PI, 0);
          ctx.lineTo(sx + 8, y + 14);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    const wc = stop.water || B.water;
    if (wc) {
      const wy0 = B.bridge ? 168 : 182;
      const wg = ctx.createLinearGradient(0, wy0, 0, H);
      wg.addColorStop(0, hexA(wc, 0.78));
      wg.addColorStop(1, hexA(wc, 0.92));
      ctx.fillStyle = wg;
      ctx.fillRect(0, wy0, W, H - wy0);
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 2;
      for (let r = 0; r < (B.bridge ? 4 : 2); r++) {
        const y = wy0 + 8 + r * 11;
        const off = (cam * 0.6 + t * (stop.rapids ? 90 : 32)) % 52;
        ctx.beginPath();
        for (let sx = -off; sx < W; sx += 52) {
          ctx.moveTo(sx, y);
          ctx.quadraticCurveTo(sx + 10, y - 3, sx + 20, y);
        }
        ctx.stroke();
      }
    }

    if (B.bridge) {
      const P = 300;
      const offp = cam % P;
      ctx.fillStyle = '#5a3a22';
      ctx.fillRect(0, GROUND - 4, W, 11);
      for (let sx = -offp; sx < W + P; sx += P) {
        const xa = sx;
        const xb = xa + P;
        for (const [yTop, sag] of [[146, 18], [162, 14]]) {
          ctx.strokeStyle = '#262626';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(xa, yTop);
          ctx.quadraticCurveTo((xa + xb) / 2, yTop + sag * 2, xb, yTop);
          ctx.stroke();
        }
        ctx.fillStyle = '#3a2a1e';
        ctx.fillRect(xa - 4, 140, 8, GROUND - 140);
      }
      return;
    }

    // Ground path
    const gg = ctx.createLinearGradient(0, GROUND, 0, H);
    gg.addColorStop(0, B.top);
    gg.addColorStop(0.18, B.ground);
    gg.addColorStop(1, 'rgba(20,12,8,0.15)');
    ctx.fillStyle = gg;
    ctx.fillRect(0, GROUND, W, H - GROUND);

    const S = 64;
    const off = cam % S;
    ctx.strokeStyle = B.tuft;
    ctx.lineWidth = 2.4;
    for (let sx = -off; sx < W + S; sx += S) {
      const k = Math.floor((sx + cam) / S);
      const x = sx + ((k * 31) % 21);
      ctx.beginPath();
      ctx.moveTo(x, GROUND + 4);
      ctx.lineTo(x - 4, GROUND - 8);
      ctx.moveTo(x, GROUND + 4);
      ctx.lineTo(x + 4, GROUND - 8);
      ctx.stroke();
      if (B.flower && k % 2 === 0) {
        ctx.fillStyle = '#e0303a';
        ctx.beginPath();
        ctx.arc(x, GROUND - 8, 3, 0, 7);
        ctx.fill();
      }
    }
  }

  function drawSign(x, label, t, idx) {
    ctx.fillStyle = '#6b4423';
    ctx.fillRect(x - 3, GROUND - 72, 6, 75);
    ctx.font = '900 18px "Noto Sans TC", sans-serif';
    const w = ctx.measureText(label).width + 22;
    rr(x - w / 2, GROUND - 96, w, 28, 6);
    ctx.fillStyle = '#fff3d6';
    ctx.fill();
    ctx.strokeStyle = '#b3261e';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#7a1410';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, GROUND - 82);
    ctx.fillStyle = '#d7263d';
    ctx.beginPath();
    ctx.moveTo(x + 2, GROUND - 122);
    ctx.lineTo(x + 24, GROUND - 116 + Math.sin(t * 6 + idx) * 3);
    ctx.lineTo(x + 2, GROUND - 108);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#6b4423';
    ctx.fillRect(x, GROUND - 124, 3, 28);
  }

  function drawGate(x, t) {
    ctx.strokeStyle = '#2a120a';
    ctx.lineWidth = 2.5;
    for (const dx of [-52, 52]) {
      ctx.fillStyle = '#9a2a1e';
      ctx.fillRect(x + dx - 6, GROUND - 138, 12, 142);
      ctx.strokeRect(x + dx - 6, GROUND - 138, 12, 142);
    }
    rr(x - 74, GROUND - 158, 148, 36, 8);
    ctx.fillStyle = '#d7263d';
    ctx.fill();
    ctx.stroke();
    ctx.font = '900 22px "Noto Sans TC", sans-serif';
    ctx.fillStyle = '#ffd166';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('勝利會師', x, GROUND - 140);
    for (const dx of [-52, 52]) {
      ctx.fillStyle = '#d7263d';
      ctx.beginPath();
      ctx.moveTo(x + dx, GROUND - 186);
      ctx.lineTo(x + dx + 28, GROUND - 178 + Math.sin(t * 6 + dx) * 4);
      ctx.lineTo(x + dx, GROUND - 166);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawSoldier(m, t) {
    const sp = Math.min(1.5, m.speed);
    const activeJog = m.running || sp > 0.05;
    const legA = activeJog && !m.back ? Math.sin(m.walk) * (0.34 + 0.2 * Math.min(1, sp)) : 0;
    const bob = activeJog && !m.back ? Math.abs(Math.sin(m.walk)) * 4.5 : Math.sin(t * 2.4) * 1.4;
    const jump = m.cheerT > 0 ? Math.abs(Math.sin(m.cheerT * 6)) * 20 : 0;
    const s = 0.5;
    const x = SOLDIER_X;
    const y = GROUND + 2;

    if (m.aura > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.75, m.aura);
      const gr = ctx.createRadialGradient(x, y - 55, 6, x, y - 55, 72);
      gr.addColorStop(0, 'rgba(255,209,102,0.9)');
      gr.addColorStop(1, 'rgba(255,209,102,0)');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(x, y - 55, 72, 0, 7);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse(0, 2, 22, 5, 0, 0, 7);
    ctx.fill();

    ctx.translate(0, -bob - jump);
    ctx.scale(s, s);
    ctx.rotate(m.back ? -0.16 : activeJog ? 0.14 : 0);

    const OUT = '#2a120a';
    const SK = '#ffd9b5';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 4;

    // Red Banner Flag
    const big = 1 + Math.min(0.45, m.flagBig * 0.35);
    const Lf = 88 * big;
    const Hf = 50 * big;
    const px = 40;
    const py = -256;
    const wave = (u) => Math.sin(t * 10 - u * 5.2) * 8 * u;
    ctx.fillStyle = '#e0242f';
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let u = 0; u <= 1.001; u += 0.2) ctx.lineTo(px - u * Lf, py + wave(u));
    for (let u = 1; u >= -0.001; u -= 0.2) ctx.lineTo(px - u * Lf, py + Hf + wave(u));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffd23a';
    starPath(px - 0.24 * Lf, py + Hf * 0.42 + wave(0.24), 9 * big);
    ctx.fill();

    // Flag Pole
    ctx.strokeStyle = '#7a4e26';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(30, -34);
    ctx.lineTo(px, py - 4);
    ctx.stroke();

    // Back leg
    ctx.save();
    ctx.translate(-5, -62);
    ctx.rotate(-legA);
    ctx.fillStyle = '#56657a';
    rr(-7, -2, 14, 56, 5);
    ctx.fill();
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();

    // Backpack + Uniform
    ctx.fillStyle = '#7a6646';
    rr(-42, -120, 20, 50, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#73859c';
    rr(-22, -122, 44, 62, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#7a4e2a';
    ctx.fillRect(-23, -78, 46, 8);

    // Front leg
    ctx.save();
    ctx.translate(6, -62);
    ctx.rotate(legA);
    ctx.fillStyle = '#6d7d92';
    rr(-7, -2, 14, 56, 5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Head + Red Star Cap
    ctx.fillStyle = SK;
    ctx.beginPath();
    ctx.arc(4, -146, 28, 0, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#7f93a9';
    rr(-28, -194, 66, 26, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#2b2b2b';
    ctx.beginPath();
    ctx.moveTo(20, -162);
    ctx.lineTo(46, -155);
    ctx.lineTo(22, -156);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#e0242f';
    starPath(22, -168, 8);
    ctx.fill();

    // Eyes
    ctx.fillStyle = '#2a1408';
    const ry = m.blink < 0 ? 1.2 : 4.5;
    ctx.beginPath();
    ctx.ellipse(6, -145, 3.5, ry, 0, 0, 7);
    ctx.ellipse(22, -145, 3.5, ry, 0, 0, 7);
    ctx.fill();

    ctx.restore();

    if (m.dizzy > 0) {
      ctx.font = '900 22px sans-serif';
      ctx.fillStyle = '#ffd166';
      ctx.textAlign = 'center';
      ctx.fillText('★ 受阻! ★', x + Math.sin(t * 14) * 6, y - 115);
    }
  }

  function redrawCanvas(dt) {
    const seg = segOf(state.distShow);
    const stop = LONG_MARCH_STOPS[seg];
    const B = BIOMES[stop.biome];
    const cam = state.distShow * PX_PER_LI;

    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);

    drawBiome(cam, B, stop, state.t);

    for (let i = 0; i < LONG_MARCH_STOPS.length; i++) {
      const sx = SOLDIER_X + (stopDist(i) * PX_PER_LI - cam);
      if (sx < -100 || sx > W + 100) continue;
      if (i === LONG_MARCH_STOPS.length - 1) drawGate(sx, state.t);
      else drawSign(sx, LONG_MARCH_STOPS[i].short, state.t, i);
    }

    drawSoldier(state.soldier, state.t);

    if (B.snowfall) {
      ctx.fillStyle = 'rgba(255,255,255,0.86)';
      for (const f of state.flakes) {
        f.y += f.v * dt;
        f.x -= (25 + state.soldier.speed * 110) * dt;
        f.w += dt * 2;
        if (f.y > H) { f.y = -4; f.x = Math.random() * W; }
        if (f.x < 0) f.x += W;
        ctx.beginPath();
        ctx.arc(f.x + Math.sin(f.w) * 4, f.y, f.s, 0, 7);
        ctx.fill();
      }
    }

    if (B.fog) {
      const fg = ctx.createLinearGradient(0, 148, 0, GROUND);
      fg.addColorStop(0, 'rgba(255,255,255,0)');
      fg.addColorStop(0.6, 'rgba(255,255,255,0.28)');
      fg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(0, 148, W, GROUND - 148);
    }

    // Floating milestone / station banner inside 3D diorama
    if (state.factTimer > 0 && state.factText) {
      ctx.save();
      ctx.globalAlpha = clamp(state.factTimer * 1.4, 0, 1);
      ctx.font = '800 18px "Noto Sans TC", sans-serif';
      const tw = Math.min(620, ctx.measureText(state.factText).width + 36);
      rr((W - tw) / 2, 18, tw, 36, 18);
      ctx.fillStyle = 'rgba(24, 9, 8, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.72)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#ffe8b8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(state.factText, W / 2, 36);
      ctx.restore();
    }

    // Particles
    for (let i = state.parts.length - 1; i >= 0; i--) {
      const p = state.parts[i];
      p.life += dt;
      if (p.life >= p.max) { state.parts.splice(i, 1); continue; }
      p.vy += 200 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = 1 - p.life / p.max;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, 7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Floating +Li / -Li text
    for (let i = state.texts.length - 1; i >= 0; i--) {
      const tx = state.texts[i];
      tx.t += dt;
      if (tx.t >= tx.dur) { state.texts.splice(i, 1); continue; }
      const k = tx.t / tx.dur;
      ctx.save();
      ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      ctx.font = '900 24px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#2a120a';
      ctx.strokeText(tx.text, tx.x, tx.y - k * 46);
      ctx.fillStyle = tx.color;
      ctx.fillText(tx.text, tx.x, tx.y - k * 46);
      ctx.restore();
    }

    // Apply soft outer fade mask so the diorama has zero rectangular frame edges
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(maskCanvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    texture.needsUpdate = true;
  }

  function update(dt) {
    if (state.destroyed) return;
    const cdt = Math.min(0.05, dt || 0.016);
    state.t += cdt;
    if (state.factTimer > 0) state.factTimer -= cdt;

    const before = state.distShow;
    state.distShow += (state.dist - state.distShow) * (1 - Math.exp(-cdt * 4.5));
    if (Math.abs(state.dist - state.distShow) < 0.8) state.distShow = state.dist;

    const v = cdt > 0 ? ((state.distShow - before) * PX_PER_LI) / cdt : 0;
    const m = state.soldier;
    m.speed = Math.max(0, v) / 140;
    m.back = v < -6;
    if (state.runningT > 0) state.runningT -= cdt;
    m.running = state.runningT > 0 || m.speed > 0.05;
    m.walk += cdt * (m.running && !m.back ? 10 + 8 * Math.min(1.4, m.speed) : 0);
    m.dizzy = Math.max(0, m.dizzy - cdt);
    m.happyT = Math.max(0, m.happyT - cdt);
    m.cheerT = Math.max(0, m.cheerT - cdt);
    m.aura = Math.max(0, m.aura - cdt);
    m.flagBig = Math.max(0, m.flagBig - cdt);
    m.blink -= cdt;
    if (m.blink < -0.14) m.blink = 2 + Math.random() * 2.5;

    // Gentle 3D parallax float in background
    dioramaGroup.position.y = -2.35 + Math.sin(state.t * 0.7) * 0.04;

    state.drawAccum += cdt;
    const interval = m.running || state.parts.length || state.texts.length || m.cheerT > 0 ? 1 / 45 : 1 / 24;
    if (state.drawAccum >= interval) {
      redrawCanvas(state.drawAccum);
      state.drawAccum = 0;
      updateUI();
    }
  }

  function resetMatch() {
    state.dist = 0;
    state.distShow = 0;
    state.prevSeg = 0;
    state.runningT = 0;
    state.parts.length = 0;
    state.texts.length = 0;
    state.soldier.dizzy = 0;
    state.soldier.cheerT = 0;
    state.soldier.aura = 0;
    showBanner('🚩 瑞金出發！每場對局須以實力邁向會寧會師（25,000 里）', 2.8);
    updateUI();
  }

  function onGameEvent(eventType = 'steady', customLi = null, label = '') {
    const delta = typeof customLi === 'number' ? customLi : (DELTA_MAP[eventType] ?? 0);

    if (delta === 0) {
      // Hold position (e.g. player in forced-loss Bash/SG position)
      state.soldier.happyT = 0.4;
      floatText(SOLDIER_X + 75, GROUND - 84, label || '蓄力待發 · +0 里', '#cbd5e1');
      updateUI();
      return;
    }

    if (state.dist >= LONG_MARCH_GOAL && delta > 0) {
      state.soldier.cheerT = 1.6;
      state.soldier.aura = 1.5;
      burst(SOLDIER_X + 40, GROUND - 80, '#ffd166', 18, 130);
      updateUI();
      return;
    }

    const beforeSeg = segOf(state.dist);
    const nextDist = clamp(state.dist + delta, 0, LONG_MARCH_GOAL);
    const actualDelta = Math.round(nextDist - state.dist);
    state.dist = nextDist;
    const afterSeg = segOf(state.dist);

    if (actualDelta > 0) {
      state.runningT = 2.0;
      state.soldier.happyT = 1.2;
      state.soldier.flagBig = eventType === 'win' || eventType === 'milestone' ? 2.0 : 1.0;
      if (eventType === 'win' || eventType === 'combo' || eventType === 'milestone') {
        state.soldier.aura = 1.8;
        burst(SOLDIER_X + 35, GROUND - 65, '#ffd166', 22, 150);
      }
      const tag = label ? `${label} ` : '';
      floatText(SOLDIER_X + 86, GROUND - 90, `${tag}+${fmtLi(actualDelta)} 里`, eventType === 'win' ? '#7ee08a' : '#ffd166');
    } else if (actualDelta < 0 || delta < 0) {
      state.runningT = 0;
      state.soldier.dizzy = 1.6;
      burst(SOLDIER_X + 20, GROUND - 65, '#ef4444', 12, 110);
      const tag = label || '受阻後退';
      floatText(SOLDIER_X + 86, GROUND - 90, actualDelta < 0 ? `${tag} ${fmtLi(actualDelta)} 里` : `${tag}（停步！）`, '#ff6b7d');
    }

    if (afterSeg > state.bestSeg) {
      state.bestSeg = afterSeg;
    }

    if (state.dist >= LONG_MARCH_GOAL && beforeSeg < LONG_MARCH_STOPS.length - 1) {
      state.reunions += 1;
      state.soldier.cheerT = 3.2;
      state.soldier.aura = 3.2;
      burst(W * 0.45, 70, '#ffd166', 32, 190);
      burst(W * 0.65, 65, '#ff4a4a', 26, 170);
      showBanner('🎉 勝利會師！完成二萬五千里長征 · 獻禮長征90週年 × 新華29週年', 4.8);
    } else if (afterSeg > beforeSeg) {
      const s = LONG_MARCH_STOPS[afterSeg];
      showBanner(`🚩 晉升「${s.rank}」· 到達 ${s.name}`, 3.8);
      burst(SOLDIER_X + 40, GROUND - 75, '#ffd166', 18, 140);
    }

    saveCareer(careerFromState());
    updateUI();
  }

  function careerFromState() {
    return { bestSeg: state.bestSeg, reunions: state.reunions };
  }

  redrawCanvas(0.016);
  updateUI();

  return {
    update,
    onGameEvent,
    resetMatch,
    getState: () => ({
      dist: Math.round(state.dist),
      seg: segOf(state.dist),
      rank: LONG_MARCH_STOPS[segOf(state.dist)].rank,
      stop: LONG_MARCH_STOPS[segOf(state.dist)].name,
      reunions: state.reunions,
      collapsed: true, // Frameless 3D mode never puts an expanded box over the bottom-left
    }),
    destroy: () => {
      state.destroyed = true;
      scene.remove(dioramaGroup);
      planeGeo.dispose();
      planeMat.dispose();
      texture.dispose();
      root.remove();
    },
  };
}
