import * as THREE from 'three';

const CONSOLES = [
  {
    id: 'trig-ratio',
    x: -6.8,
    title: '新華 29 載 · 幾何測繪師',
    subtitle: '三角比極速挑戰 (328)',
    desc: '30秒極速繪製高線與選邊建構三角比',
    accent: '#facc15',
    url: '../games/328.HTML',
  },
  {
    id: 'bash-nim',
    x: -3.4,
    title: '新華 29 週年 · 祈福金星',
    subtitle: '高級巴什博弈 (Bash Game)',
    desc: '250+ 祈福星燈與完美同餘 AI 導師對決',
    accent: '#fb7185',
    url: '../games/2.HTML',
  },
  {
    id: 'ring-nim',
    x: 0,
    title: '新華 29 週年 · 數韻禮柱',
    subtitle: '高級套圈博弈 (Sprague-Grundy)',
    desc: '漢白玉禮柱與奇偶 XOR 策略挑戰',
    accent: '#34d399',
    url: '../games/4.html',
  },
  {
    id: 'drill3-4cd',
    x: 3.4,
    title: '新華 29 週年 · 指對秘境',
    subtitle: '高一大測三過三關 (4CD)',
    desc: '116 道指對數原子題連連看與傳送帶決戰',
    accent: '#38bdf8',
    url: '../games/1204-4cd.html',
  },
  {
    id: 'drill3-5bc',
    x: 6.8,
    title: '新華 29 週年 · 數列排陣',
    subtitle: '高二文大測三過三關 (5BC)',
    desc: '數列排列歸納三關修復與極限剝殼挑戰',
    accent: '#c084fc',
    url: '../games/1204-5bc.html',
  },
];

export const ALL_GAME_IDS = CONSOLES.map((c) => c.id);

export function getAllowedGameIdsForHero(hero) {
  if (!hero || hero.type === 'general' || hero.classID === '長征將領') {
    return [...ALL_GAME_IDS];
  }
  const cls = String(hero.classID || '').trim();
  if (/^(初一|初二)/.test(cls)) {
    return ['bash-nim', 'ring-nim'];
  }
  if (/^初三/.test(cls)) {
    return ['trig-ratio', 'bash-nim', 'ring-nim'];
  }
  if (/^高一/.test(cls)) {
    return ['trig-ratio', 'bash-nim', 'ring-nim', 'drill3-4cd'];
  }
  return [...ALL_GAME_IDS];
}

function createScreenTexture(cfg) {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 420;
  const ctx = c.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 640, 420);
  grad.addColorStop(0, '#0b1830');
  grad.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 640, 420);

  // Subtle blueprint grid
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x < 640; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 420); ctx.stroke(); }
  for (let y = 0; y < 420; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(640, y); ctx.stroke(); }

  ctx.strokeStyle = cfg.accent;
  ctx.lineWidth = 6;
  ctx.strokeRect(14, 14, 612, 392);

  // Top badge
  ctx.fillStyle = 'rgba(159, 18, 57, 0.85)';
  ctx.fillRect(140, 34, 360, 42);
  ctx.fillStyle = '#fde68a';
  ctx.font = 'bold 21px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('A11 校慶互動數學關卡', 320, 55);

  // Title
  ctx.fillStyle = cfg.accent;
  ctx.font = 'bold 40px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.fillText(cfg.title, 320, 142);

  ctx.fillStyle = '#fffbeb';
  ctx.font = 'bold 26px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.fillText(cfg.subtitle, 320, 204);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '22px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.fillText(cfg.desc, 320, 258);

  // Play CTA button
  ctx.fillStyle = '#be123c';
  ctx.fillRect(180, 306, 280, 62);
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 3;
  ctx.strokeRect(180, 306, 280, 62);
  ctx.fillStyle = '#fffbeb';
  ctx.font = 'bold 28px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.fillText('▶ 點擊立即挑戰', 320, 337);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildMathArcade(scene, goldMat, crimsonMat) {
  const arcadeGroup = new THREE.Group();
  const interactables = [];
  const units = [];

  const bodyMat = new THREE.MeshStandardMaterial({
    color: '#0f1c36',
    metalness: 0.45,
    roughness: 0.35,
  });

  CONSOLES.forEach((cfg) => {
    const unit = new THREE.Group();
    unit.position.set(cfg.x, 0, -10.4);

    // Base plinth
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.25, 1.35), crimsonMat);
    plinth.position.y = 0.125;
    plinth.receiveShadow = true;

    // Cabinet body
    const cabinet = new THREE.Mesh(new THREE.BoxGeometry(2.45, 2.35, 0.95), bodyMat);
    cabinet.position.y = 1.42;
    cabinet.castShadow = true;

    // Gold trim frame around screen
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(2.38, 1.62, 0.1), goldMat);
    bezel.position.set(0, 1.82, 0.46);

    // Interactive Screen
    const scrTex = createScreenTexture(cfg);
    const scrMat = new THREE.MeshBasicMaterial({ map: scrTex });
    const scrMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.44), scrMat);
    scrMesh.position.set(0, 1.82, 0.52);
    scrMesh.userData = {
      kind: 'game',
      game: cfg,
      tooltip: `🎮 點擊進入《${cfg.title}》`,
    };
    interactables.push(scrMesh);

    // Glowing marquee crown
    const marqueeMat = new THREE.MeshStandardMaterial({
      color: cfg.accent,
      emissive: cfg.accent,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    });
    const marquee = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.14, 0.25), marqueeMat);
    marquee.position.set(0, 2.75, 0.38);

    unit.add(plinth, cabinet, bezel, scrMesh, marquee);
    arcadeGroup.add(unit);
    units.push({ cfg, unit, scrMesh });
  });

  let activeInteractables = [...interactables];

  function applyGameFilter(allowedIds) {
    const allowedSet = Array.isArray(allowedIds) && allowedIds.length > 0
      ? new Set(allowedIds)
      : new Set(ALL_GAME_IDS);
    const visUnits = [];
    units.forEach((u) => {
      const isVis = allowedSet.has(u.cfg.id);
      u.unit.visible = isVis;
      u.scrMesh.visible = isVis;
      if (isVis) visUnits.push(u);
    });
    visUnits.forEach((u, visIdx) => {
      u.unit.position.x = (visIdx - (visUnits.length - 1) / 2) * 3.4;
    });
    activeInteractables = visUnits.map((u) => u.scrMesh);
    return {
      count: visUnits.length,
      ids: visUnits.map((u) => u.cfg.id),
    };
  }

  scene.add(arcadeGroup);
  return {
    arcadeGroup,
    interactables,
    getActiveInteractables: () => activeInteractables,
    applyGameFilter,
  };
}
