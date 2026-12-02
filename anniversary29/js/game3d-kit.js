import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
import { RoomEnvironment } from 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/environments/RoomEnvironment.js';
import { PHOTO_FX_POOL } from './manifest.js';
import { createLongMarch3D } from './longmarch-pip.js';

const COPY_BANK = {
  steady: [
    '精準測繪！展現新華學子「學會求知」精神！',
    '步步為營！新華 29 載 × 長征勝利 90 週年，思維代代傳承！',
    '漂亮的一步！邏輯如幾何般清晰，紅旗穩步向前！',
    '思維敏捷！向港澳盃、迎春杯獲獎師兄姐看齊！',
    '穩中求勝！展現新華「自立・自強」長征毅力！',
  ],
  combo: [
    '🔥 勢如破竹！如 IMMC 2026 國際特等獎般耀眼！',
    '⚡ 絕妙算力！突破難關，邁向長征會寧會師！',
    '🏆 滿堂喝采！延續 OMC 2026 勇奪四十四獎的榮耀！',
    '✨ 數理之光！獻禮新華 29 週年校慶暨長征勝利 90 週年！',
    '🌟 卓越非凡！「堅毅・奮發・創新・卓越」最佳寫照！',
  ],
  milestone: [
    '🚀 突破關卡！點燃新華 29 週年 × 長征 90 週年榮譽火炬！',
    '🎯 決勝時刻！像數學科組一樣沉著應戰、再創佳績！',
    '🏛️ 邁向巔峰！全向空間建構，見證 29 載育才輝煌！',
  ],
  encourage: [
    '別灰心！「堅毅・奮發」是新華人的長征底色，調整節奏再來！',
    '差一點就成功！學會思考與探索，下一題更精準！',
    '數學之路如長征般貴在堅持，新華 29 週年與你同行！',
    '小失誤不影響大局，保持專注、反敗為勝！',
  ],
  win: [
    '🎉 賀新華 29 週年暨長征勝利 90 週年！你以卓越實力書寫會師新篇章！',
  ],
  lose: [
    '📖 感謝參與新華 29 週年 × 長征 90 週年挑戰！每一次思考都是向勝利前行！',
  ],
};

function resolveAssetUrl(relPath) {
  return new URL('../' + relPath, import.meta.url).href;
}

class ShuffleBag {
  constructor(items) {
    this.all = items.slice();
    this.bag = [];
  }
  _refill(pool) {
    const arr = pool.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  next(tag = 'any') {
    if (tag === 'any') {
      if (this.bag.length === 0) this.bag = this._refill(this.all);
      return this.bag.pop();
    }
    const filtered = this.all.filter((x) => x.poolTag === tag);
    const src = filtered.length ? filtered : this.all;
    return src[Math.floor(Math.random() * src.length)];
  }
}

export function createGame3DStage(containerEl, opts = {}) {
  if (!containerEl) return null;
  const gameType = opts.gameType || 'trig';
  const isMobile = !!opts.mobile;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: !isMobile, powerPreference: 'high-performance' });
  } catch (e) {
    console.warn('WebGL unavailable, skipping 3D layer:', e);
    return null;
  }

  const initW = containerEl.clientWidth || 640;
  const initH = containerEl.clientHeight || 480;
  renderer.setSize(initW, initH);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  containerEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#061022');
  scene.fog = new THREE.FogExp2('#061022', 0.032);

  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.65;
  } catch (_) {}

  const camera = new THREE.PerspectiveCamera(46, initW / Math.max(1, initH), 0.1, 80);
  camera.position.set(0, 1.8, 9.2);
  camera.lookAt(0, 0.2, 0);

  // Dynamic Lighting
  const hemi = new THREE.HemisphereLight('#dbeafe', '#1e1b4b', 0.85);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight('#fffbeb', 1.45);
  keyLight.position.set(5, 8, 7);
  scene.add(keyLight);

  const moodLight = new THREE.PointLight('#facc15', 14, 24, 1.4);
  moodLight.position.set(0, 3.8, 3.2);
  scene.add(moodLight);

  const rimLight = new THREE.PointLight('#be123c', 10, 22, 1.5);
  rimLight.position.set(-4.5, 2.5, -3);
  scene.add(rimLight);

  // Subtle Reflective Stage Floor
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(14, 48),
    new THREE.MeshStandardMaterial({ color: '#09162e', metalness: 0.45, roughness: 0.28 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -4.2;
  scene.add(floor);

  const goldMat = new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.86, roughness: 0.22 });
  const glowGoldMat = new THREE.MeshStandardMaterial({
    color: '#fde68a',
    emissive: '#f59e0b',
    emissiveIntensity: 1.25,
    metalness: 0.7,
    roughness: 0.2,
  });

  const floorRing = new THREE.Mesh(new THREE.RingGeometry(4.4, 4.48, 64), glowGoldMat);
  floorRing.rotation.x = -Math.PI / 2;
  floorRing.position.y = -4.18;
  scene.add(floorRing);

  // Background Star Dust
  const dustCount = isMobile ? 70 : 140;
  const dustGeo = new THREE.BufferGeometry();
  const dustArr = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustArr[i * 3] = (Math.random() - 0.5) * 18;
    dustArr[i * 3 + 1] = (Math.random() - 0.3) * 10;
    dustArr[i * 3 + 2] = -2 - Math.random() * 10;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustArr, 3));
  const dustPts = new THREE.Points(
    dustGeo,
    new THREE.PointsMaterial({ color: '#fde68a', size: 0.09, transparent: true, opacity: 0.6 })
  );
  scene.add(dustPts);

  // Texture Cache & Shuffle Bag
  const texLoader = new THREE.TextureLoader();
  const texCache = new Map();
  const bag = new ShuffleBag(PHOTO_FX_POOL);

  function getTexture(item, cb) {
    if (!item) return;
    const url = resolveAssetUrl(item.thumb);
    if (texCache.has(url)) {
      cb(texCache.get(url));
      return;
    }
    texLoader.load(url, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      texCache.set(url, tex);
      cb(tex);
    });
  }

  // 1. Ambient Orbiting Photo Halo (6 semi-transparent gilded frames in deep background)
  const haloGroup = new THREE.Group();
  haloGroup.position.set(0, 1.35, -4.6);
  scene.add(haloGroup);

  const haloFrames = [];
  const haloCount = 6;
  for (let i = 0; i < haloCount; i++) {
    const item = bag.next('any');
    const aspect = Math.min(2.15, Math.max(0.7, item.aspect || 1.5));
    const fh = 1.05;
    const fw = fh * aspect;
    const fg = new THREE.Group();
    const angle = (i / haloCount) * Math.PI * 2;
    const rad = 7.4;
    fg.position.set(Math.cos(angle) * rad, Math.sin(i * 1.3) * 0.55, Math.sin(angle) * rad * 0.55);

    const mat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), mat);
    const border = new THREE.Mesh(
      new THREE.BoxGeometry(fw + 0.08, fh + 0.08, 0.02),
      new THREE.MeshBasicMaterial({ color: '#facc15', transparent: true, opacity: 0.25 })
    );
    border.position.z = -0.02;
    fg.add(border, plane);
    haloGroup.add(fg);
    haloFrames.push({ fg, plane, mat });

    getTexture(item, (tex) => {
      mat.map = tex;
      mat.needsUpdate = true;
    });
  }

  let nextHaloSwapAt = 12;
  let haloSwapCursor = 0;

  // 2. Rear Milestone Spotlight Screen
  const screenGroup = new THREE.Group();
  screenGroup.position.set(0, 1.15, -5.8);
  const screenBack = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.35, 0.08), goldMat);
  const screenMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22 });
  const screenFace = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 2.15), screenMat);
  screenFace.position.z = 0.05;
  screenGroup.add(screenBack, screenFace);
  scene.add(screenGroup);

  function setMilestonePhoto(tag = 'any') {
    const item = bag.next(tag);
    getTexture(item, (tex) => {
      screenMat.map = tex;
      screenMat.opacity = 0.36;
      screenMat.needsUpdate = true;
    });
  }
  setMilestonePhoto('brochure');

  // 3. 3D Photo Fly-By Billboard + Non-blocking Toast Overlay
  const flyGroup = new THREE.Group();
  flyGroup.visible = false;
  const flyBorder = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.35, 0.05), glowGoldMat);
  const flyMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95 });
  const flyPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.16, 1.22), flyMat);
  flyPlane.position.z = 0.035;
  flyGroup.add(flyBorder, flyPlane);
  scene.add(flyGroup);

  // Mount toast & Long March PiP onto pipParent so z-index sits cleanly above #main-canvas without overlapping
  const pipParent = containerEl.parentElement || containerEl;
  const toastEl = document.createElement('div');
  toastEl.style.cssText = [
    'position:absolute',
    isMobile ? 'bottom:10px;right:10px;max-width:210px;' : 'bottom:10px;right:10px;max-width:260px;',
    'z-index:28',
    'display:flex',
    'align-items:center',
    'gap:8px',
    'padding:6px 10px',
    'border-radius:12px',
    'background:rgba(7,20,38,0.92)',
    'border:1.5px solid rgba(250,204,21,0.78)',
    'box-shadow:0 8px 24px rgba(0,0,0,0.58)',
    'color:#FFFBEB',
    'pointer-events:none',
    'opacity:0',
    'transform:translateY(-8px) scale(0.95)',
    'transition:opacity 0.28s ease, transform 0.28s ease',
  ].join(';');
  const toastImg = document.createElement('img');
  toastImg.style.cssText = 'height:40px;width:58px;object-fit:cover;border-radius:6px;border:1px solid #FACC15;flex-shrink:0;';
  const toastTextWrap = document.createElement('div');
  toastTextWrap.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0;';
  const toastTag = document.createElement('span');
  toastTag.style.cssText = 'font-size:0.66rem;font-weight:800;color:#FACC15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
  const toastMsg = document.createElement('span');
  toastMsg.style.cssText = 'font-size:0.74rem;font-weight:700;color:#FDE68A;line-height:1.25;';
  toastTextWrap.append(toastTag, toastMsg);
  toastEl.append(toastImg, toastTextWrap);
  pipParent.appendChild(toastEl);

  const longMarch = createLongMarch3D(scene, pipParent, { gameType, mobile: isMobile });
  window.__LONGMARCH = longMarch;

  let lastEncourageAt = -99999;
  let flyAnim = null;
  let toastTimer = null;

  function triggerEncourage(mood = 'steady', force = false) {
    const now = performance.now();
    if (!force && now - lastEncourageAt < 4500) return;
    lastEncourageAt = now;

    toastEl.style.bottom = isMobile ? '30px' : '38px';
    toastEl.style.maxWidth = isMobile ? '215px' : '275px';

    const poolTag = mood === 'encourage' ? 'brochure' : mood === 'combo' ? 'award' : 'any';
    const item = bag.next(poolTag);
    const lines = COPY_BANK[mood] || COPY_BANK.steady;
    const line = lines[Math.floor(Math.random() * lines.length)];

    // Update 2D non-blocking corner toast
    toastImg.src = resolveAssetUrl(item.thumb);
    toastTag.textContent = `${item.category}`;
    toastMsg.textContent = line;
    toastEl.style.opacity = '1';
    toastEl.style.transform = 'translateY(0) scale(1)';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.style.opacity = '0';
      toastEl.style.transform = 'translateY(-8px) scale(0.95)';
    }, 1850);

    // Trigger 3D flying photo billboard in upper background
    const aspect = Math.min(2.1, Math.max(0.75, item.aspect || 1.5));
    const h = 1.2;
    const w = h * aspect;
    flyPlane.scale.set(w / 2.16, h / 1.22, 1);
    flyBorder.scale.set((w + 0.14) / 2.3, (h + 0.14) / 1.35, 1);
    getTexture(item, (tex) => {
      flyMat.map = tex;
      flyMat.needsUpdate = true;
    });
    const side = Math.random() > 0.5 ? 1 : -1;
    flyAnim = { t: 0, side };
    flyGroup.visible = true;
  }

  // 4. 3D Particle Bursts
  const bursts = [];
  const burstGeo = new THREE.OctahedronGeometry(0.08, 0);
  function spawnBurst(x, y, z, colorHex = '#facc15', count = 16) {
    const n = isMobile ? Math.ceil(count * 0.6) : count;
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(
        burstGeo,
        new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 })
      );
      m.position.set(x, y, z);
      scene.add(m);
      bursts.push({
        mesh: m,
        vx: (Math.random() - 0.5) * 6,
        vy: Math.random() * 4.5 + 1.2,
        vz: (Math.random() - 0.5) * 4,
        life: 1.0,
      });
    }
  }

  let shakeAmp = 0;
  let targetMoodColor = new THREE.Color('#facc15');
  function shake(amp = 0.18) {
    shakeAmp = Math.max(shakeAmp, amp);
  }
  function setIntensity(level = 1, aiTurn = false) {
    if (aiTurn) targetMoodColor.set('#a855f7');
    else if (level >= 3) targetMoodColor.set('#fb7185');
    else targetMoodColor.set('#facc15');
  }

  // =========================================================================
  // Specialized 3D Game Visualizers
  // =========================================================================
  const gameGroup = new THREE.Group();
  scene.add(gameGroup);

  // --- A. Trig 3D Prism Visualizer (`328`) ---
  const trigGroup = new THREE.Group();
  if (gameType === 'trig') gameGroup.add(trigGroup);

  function buildCylinderBetween(p1, p2, radius, mat) {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = Math.max(0.01, dir.length());
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 12), mat);
    cyl.position.copy(p1).add(p2).multiplyScalar(0.5);
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    return cyl;
  }

  function screenToWorldZ0(x, y, width, height) {
    camera.updateMatrixWorld();
    const ndc = new THREE.Vector3((x / width) * 2 - 1, -(y / height) * 2 + 1, 0.5);
    ndc.unproject(camera);
    const dir = ndc.sub(camera.position).normalize();
    const t = Math.abs(dir.z) > 1e-5 ? -camera.position.z / dir.z : 9.2;
    return camera.position.clone().add(dir.multiplyScalar(t));
  }

  function syncTrig3D(state) {
    if (gameType !== 'trig' || !state) return;
    while (trigGroup.children.length) trigGroup.remove(trigGroup.children[0]);

    const { pA, pD, pRef, pOther, width, height, level, phase, flashEdge } = state;
    if (!pA || !pD || !pRef || !width || !height) return;

    // Keep camera locked for 1:1 pixel alignment with 2D labels & hitboxes
    camera.position.set(0, 1.8, 9.2);
    camera.lookAt(0, 0.2, 0);

    const to3D = (pt) => screenToWorldZ0(pt.x, pt.y, width, height);

    const vA = to3D(pA);
    const vD = to3D(pD);
    const vRef = to3D(pRef);
    const vBaseLeft = pOther ? to3D(pOther) : vD;

    const edgeMatMain = new THREE.MeshStandardMaterial({
      color: '#fde68a',
      emissive: '#f59e0b',
      emissiveIntensity: 0.45,
      metalness: 0.7,
      roughness: 0.25,
    });
    const edgeMatAlt = new THREE.MeshStandardMaterial({
      color: '#34d399',
      emissive: '#10b981',
      emissiveIntensity: 0.65,
      metalness: 0.6,
      roughness: 0.25,
    });
    const flashMat = new THREE.MeshBasicMaterial({
      color: flashEdge && flashEdge.color ? flashEdge.color : '#10b981',
    });

    // Main Triangle Outline
    trigGroup.add(buildCylinderBetween(vA, vRef, 0.045, flashEdge && flashEdge.id === 'hyp' ? flashMat : edgeMatMain));
    trigGroup.add(buildCylinderBetween(vA, vBaseLeft, 0.045, (!pOther && flashEdge && flashEdge.id === 'opp') ? flashMat : edgeMatMain));
    trigGroup.add(buildCylinderBetween(vBaseLeft, vRef, 0.045, (!pOther && flashEdge && flashEdge.id === 'adj') ? flashMat : edgeMatMain));

    // Altitude Beam in hard mode
    if (pOther && phase !== 'DRAWING_PHASE') {
      trigGroup.add(buildCylinderBetween(vA, vD, 0.048, flashEdge && flashEdge.id === 'opp' ? flashMat : edgeMatAlt));
      if (flashEdge && flashEdge.id === 'adj') {
        trigGroup.add(buildCylinderBetween(vD, vRef, 0.052, flashMat));
      }
    }

    // Glowing Vertex Gems
    [vA, vD, vRef, pOther ? vBaseLeft : null].filter(Boolean).forEach((v, idx) => {
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(idx === 0 && phase === 'DRAWING_PHASE' ? 0.22 : 0.14, 0),
        idx === 0 && phase === 'DRAWING_PHASE' ? glowGoldMat : goldMat
      );
      gem.position.copy(v);
      trigGroup.add(gem);
    });

    setIntensity(level || 1, false);
  }

  // --- B. Bash 3D Star Constellation (`2`) ---
  const MAX_STARS = 310;
  let starInstanced = null;
  let starCoords = [];
  let currentBashRemaining = 0;

  if (gameType === 'bash') {
    const starGeo = new THREE.OctahedronGeometry(0.14, 0);
    const starMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      metalness: 0.78,
      roughness: 0.2,
      emissive: '#92400e',
      emissiveIntensity: 0.35,
    });
    starInstanced = new THREE.InstancedMesh(starGeo, starMat, MAX_STARS);
    starInstanced.count = 0;
    gameGroup.add(starInstanced);
  }

  function syncBash3D(state) {
    if (gameType !== 'bash' || !starInstanced || !state) return;
    const { totalItems, remainingItems, isReset } = state;

    if (isReset || starCoords.length !== totalItems) {
      starCoords = [];
      const dummyColor = new THREE.Color();
      for (let i = 0; i < Math.min(totalItems, MAX_STARS); i++) {
        // Arrange in an elegant 3D elliptical spiral constellation
        const t = i / Math.max(1, totalItems);
        const ang = i * 2.39996; // Golden angle
        const r = Math.sqrt(t) * 3.85;
        const x = Math.cos(ang) * r * 1.25;
        const y = Math.sin(ang) * r * 0.78 + 0.15;
        const z = Math.sin(i * 0.5) * 1.1 - 0.5;
        starCoords.push({ x, y, z, phase: Math.random() * Math.PI * 2 });
        if (i % 4 === 0) dummyColor.set('#fb7185');
        else dummyColor.set('#facc15');
        starInstanced.setColorAt(i, dummyColor);
      }
      if (starInstanced.instanceColor) starInstanced.instanceColor.needsUpdate = true;
    }

    const prevRem = currentBashRemaining;
    currentBashRemaining = Math.max(0, Math.min(remainingItems, starCoords.length));
    starInstanced.count = currentBashRemaining;

    if (!isReset && prevRem > currentBashRemaining) {
      const removed = Math.min(10, prevRem - currentBashRemaining);
      for (let k = 0; k < removed; k++) {
        const idx = currentBashRemaining + k;
        if (starCoords[idx]) {
          spawnBurst(starCoords[idx].x, starCoords[idx].y, starCoords[idx].z, state.lastByAI ? '#a855f7' : '#facc15', 6);
        }
      }
      if (state.lastByAI) shake(0.16);
    }

    setIntensity(currentBashRemaining <= 50 ? 3 : 1, !!state.aiTurn);
  }

  // --- C. Rings Nim 3D Ceremonial Pillars (`4`) ---
  const ringsGroup = new THREE.Group();
  let pillarPrevCounts = [];
  let pillarFlags = [];
  if (gameType === 'rings') gameGroup.add(ringsGroup);

  function syncRings3D(state) {
    if (gameType !== 'rings' || !state) return;
    const { numPillars, columns, selectedCol, aiTurn, metrics } = state;
    if (!Array.isArray(columns) || !numPillars) return;

    while (ringsGroup.children.length) ringsGroup.remove(ringsGroup.children[0]);

    camera.position.set(0, 1.8, 9.2);
    camera.lookAt(0, 0.2, 0);

    const hasMetrics = metrics && metrics.W > 0 && metrics.H > 0;
    const span = 7.4;
    const stepX = numPillars > 1 ? span / (numPillars - 1) : 0;
    const startX = -span / 2;

    const leftWorld = hasMetrics ? screenToWorldZ0(metrics.platformLeft, metrics.groundY, metrics.W, metrics.H) : new THREE.Vector3(-span / 2 - 0.7, -1.65, 0);
    const rightWorld = hasMetrics ? screenToWorldZ0(metrics.platformLeft + metrics.platformW, metrics.groundY, metrics.W, metrics.H) : new THREE.Vector3(span / 2 + 0.7, -1.65, 0);
    const pedW = Math.max(2.0, Math.abs(rightWorld.x - leftWorld.x));
    const pedCenterX = (leftWorld.x + rightWorld.x) / 2;
    const pedTopY = leftWorld.y;

    // Marble & gold pedestal aligned with 2D groundY
    const ped = new THREE.Mesh(
      new THREE.BoxGeometry(pedW, 0.24, 1.45),
      new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.35, roughness: 0.4 })
    );
    ped.position.set(pedCenterX, pedTopY - 0.14, 0);
    const pedRim = new THREE.Mesh(new THREE.BoxGeometry(pedW + 0.06, 0.05, 1.5), goldMat);
    pedRim.position.set(pedCenterX, pedTopY, 0);
    ringsGroup.add(ped, pedRim);

    const ringColors = ['#facc15', '#fb7185', '#f59e0b', '#34d399', '#fde68a', '#f43f5e', '#38bdf8'];

    for (let i = 0; i < numPillars; i++) {
      const px2D = hasMetrics ? (metrics.padX + i * metrics.spacingX) : 0;
      const topWorld = hasMetrics ? screenToWorldZ0(px2D, metrics.pillarTopY, metrics.W, metrics.H) : new THREE.Vector3(startX + i * stepX, 1.45, 0);
      const botWorld = hasMetrics ? screenToWorldZ0(px2D, metrics.groundY, metrics.W, metrics.H) : new THREE.Vector3(startX + i * stepX, -1.6, 0);
      const px = botWorld.x;
      const pHeight = Math.max(0.8, topWorld.y - botWorld.y);
      const isSel = i === selectedCol;

      const pMat = isSel ? glowGoldMat : goldMat;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, pHeight, 16), pMat);
      pillar.position.set(px, botWorld.y + pHeight / 2, 0);
      ringsGroup.add(pillar);

      if (isSel) {
        const halo = new THREE.Mesh(
          new THREE.RingGeometry(0.36, 0.46, 28),
          new THREE.MeshBasicMaterial({ color: '#facc15', side: THREE.DoubleSide })
        );
        halo.rotation.x = -Math.PI / 2;
        halo.position.set(px, botWorld.y + 0.03, 0);
        ringsGroup.add(halo);
      }

      // 3D Torus Rings aligned to 2D ring positions
      const count = columns[i] || 0;
      const ringStepWorld = hasMetrics ? Math.abs(screenToWorldZ0(px2D, metrics.groundY - metrics.ringStepY, metrics.W, metrics.H).y - botWorld.y) : 0.34;
      const ringRad = hasMetrics ? Math.max(0.16, Math.min(0.38, (metrics.ringW / metrics.W) * 4.2)) : 0.34;
      for (let r = 0; r < count; r++) {
        const ry2D = hasMetrics ? (metrics.groundY - (metrics.ringH * 0.5 + 8) - r * metrics.ringStepY) : 0;
        const rWorldY = hasMetrics ? screenToWorldZ0(px2D, ry2D, metrics.W, metrics.H).y : (botWorld.y + 0.2 + r * ringStepWorld);
        const torus = new THREE.Mesh(
          new THREE.TorusGeometry(ringRad, ringRad * 0.28, 14, 32),
          new THREE.MeshStandardMaterial({
            color: ringColors[(i + r) % ringColors.length],
            metalness: 0.65,
            roughness: 0.25,
          })
        );
        torus.rotation.x = Math.PI / 2;
        torus.position.set(px, rWorldY, 0);
        ringsGroup.add(torus);
      }

      // If pillar just got cleared, remember flag & spawn celebration
      if (pillarPrevCounts[i] > 0 && count === 0) {
        spawnBurst(px, -0.5, 0, aiTurn ? '#a855f7' : '#facc15', 18);
        if (!pillarFlags[i]) {
          pillarFlags[i] = bag.next('award');
        }
        triggerEncourage(aiTurn ? 'milestone' : 'combo', false);
      }
      if (count > 0 && pillarCountsResetCheck(columns, i)) {
        pillarFlags[i] = null;
      }

      // Show floating 3D Honor Flag on cleared pillars
      if (count === 0 && pillarFlags[i]) {
        const flagItem = pillarFlags[i];
        const fMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 });
        const flagMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.58), fMat);
        flagMesh.position.set(px, 1.85, 0);
        const fBorder = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.64, 0.03), glowGoldMat);
        fBorder.position.set(px, 1.85, -0.02);
        ringsGroup.add(fBorder, flagMesh);
        getTexture(flagItem, (tex) => {
          fMat.map = tex;
          fMat.needsUpdate = true;
        });
      }
    }

    pillarPrevCounts = columns.slice();
    setIntensity(columns.reduce((a, b) => a + b, 0) <= 6 ? 3 : 1, !!aiTurn);
  }

  function pillarCountsResetCheck(cols, idx) {
    return cols[idx] === idx + 1;
  }

  // Resize observer
  function resize() {
    const w = containerEl.clientWidth || window.innerWidth;
    const h = containerEl.clientHeight || window.innerHeight;
    if (w <= 0 || h <= 0) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  // Animation loop
  const clock = new THREE.Clock();
  const dummy = new THREE.Object3D();
  let rafId = null;

  function animate() {
    rafId = requestAnimationFrame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    const t = clock.elapsedTime;

    // Gentle mood light lerp
    moodLight.color.lerp(targetMoodColor, dt * 3.5);

    // Camera subtle breathing + shake (keep X/Y locked in trig & rings for 1:1 2D overlay alignment)
    let sx = 0, sy = 0;
    if (shakeAmp > 0.002) {
      sx = (Math.random() - 0.5) * shakeAmp;
      sy = (Math.random() - 0.5) * shakeAmp;
      shakeAmp *= Math.pow(0.05, dt);
    }
    if (gameType === 'bash') {
      camera.position.x = Math.sin(t * 0.35) * 0.25 + sx;
      camera.position.y = 1.8 + Math.cos(t * 0.28) * 0.1 + sy;
    } else {
      camera.position.x = sx;
      camera.position.y = 1.8 + sy;
    }
    camera.lookAt(0, 0.2, 0);

    // Orbit ambient photo halo (45s per rev) & swap 1 photo every 12s
    haloGroup.rotation.y = t * ((Math.PI * 2) / 45);
    haloFrames.forEach((hf) => {
      hf.fg.lookAt(camera.position);
    });
    if (t > nextHaloSwapAt) {
      nextHaloSwapAt = t + 12;
      const hf = haloFrames[haloSwapCursor % haloFrames.length];
      haloSwapCursor++;
      const nextItem = bag.next('any');
      getTexture(nextItem, (tex) => {
        hf.mat.map = tex;
        hf.mat.needsUpdate = true;
      });
    }

    // Fly-by billboard animation (1.8s)
    if (flyAnim) {
      flyAnim.t += dt;
      const p = flyAnim.t / 1.85;
      if (p >= 1) {
        flyAnim = null;
        flyGroup.visible = false;
      } else {
        const ease = Math.sin(p * Math.PI);
        flyGroup.position.set(flyAnim.side * (3.6 - p * 1.4), 2.15 + Math.sin(p * Math.PI) * 0.35, -1.2 + p * 1.6);
        flyGroup.rotation.y = -flyAnim.side * 0.22 * (1 - p);
        flyMat.opacity = ease;
      }
    }

    // Star constellation gentle float (Bash)
    if (gameType === 'bash' && starInstanced && starInstanced.count > 0) {
      for (let i = 0; i < starInstanced.count; i++) {
        const sc = starCoords[i];
        dummy.position.set(sc.x, sc.y + Math.sin(t * 1.8 + sc.phase) * 0.06, sc.z);
        dummy.rotation.set(t * 0.6 + sc.phase, t * 0.9, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        starInstanced.setMatrixAt(i, dummy.matrix);
      }
      starInstanced.instanceMatrix.needsUpdate = true;
      starInstanced.rotation.y = Math.sin(t * 0.25) * 0.14;
    }

    // Keep trigGroup axis-aligned to match 2D labels & hitboxes
    if (gameType === 'trig') {
      trigGroup.rotation.y = 0;
    }

    // Particles
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.life -= dt * 1.3;
      if (b.life <= 0) {
        scene.remove(b.mesh);
        bursts.splice(i, 1);
        continue;
      }
      b.mesh.position.x += b.vx * dt;
      b.mesh.position.y += b.vy * dt;
      b.mesh.position.z += b.vz * dt;
      b.vy -= 9.5 * dt;
      b.mesh.rotation.x += dt * 4;
      b.mesh.scale.setScalar(Math.max(0.01, b.life));
      b.mesh.material.opacity = b.life;
    }

    dustPts.rotation.y = t * 0.025;
    if (longMarch) longMarch.update(dt);
    renderer.render(scene, camera);
  }
  animate();

  return {
    resize,
    triggerEncourage,
    setMilestonePhoto,
    spawnBurst,
    shake,
    setIntensity,
    syncTrig3D,
    syncBash3D,
    syncRings3D,
    marchEvent: (evt, customLi, label) => (longMarch ? longMarch.onGameEvent(evt, customLi, label) : null),
    resetMarch: () => (longMarch ? longMarch.resetMatch() : null),
    longMarch,
    destroy: () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (longMarch) longMarch.destroy();
      renderer.dispose();
    },
  };
}
