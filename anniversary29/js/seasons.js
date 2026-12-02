/* ==========================================================================
   3D 虛擬校史館 · 高密度 3D 粒子、光影與四季變化系統（春／夏／秋／冬）
   - 春：繁花花瓣飄落伴隨微風細雨
   - 夏：風和日麗 ＋ 陽光海灘金色光束與躍動海風光塵
   - 秋：金黃與楓紅落葉伴隨中等秋風送爽
   - 冬：雙層飄飄白雪緩慢下落與清冽雪光
   ========================================================================== */

import * as THREE from 'three';

export const SEASONS = [
  {
    id: 'spring',
    label: '🌸 春・繁花細雨',
    bg: new THREE.Color('#13172b'),
    fog: new THREE.Color('#1a1b33'),
    fogDensity: 0.014,
    keyColor: new THREE.Color('#ffe4ec'),
    keyInt: 1.45,
    hemiSky: new THREE.Color('#fbcfe8'),
    hemiGround: new THREE.Color('#1e293b'),
    windX: 0.9,
    windZ: 0.35,
  },
  {
    id: 'summer',
    label: '☀️ 夏・陽光海灘',
    bg: new THREE.Color('#0a2540'),
    fog: new THREE.Color('#0c3052'),
    fogDensity: 0.011,
    keyColor: new THREE.Color('#fffbeb'),
    keyInt: 1.95,
    hemiSky: new THREE.Color('#bae6fd'),
    hemiGround: new THREE.Color('#3b2f1e'),
    windX: 0.45,
    windZ: 0.15,
  },
  {
    id: 'autumn',
    label: '🍁 秋・金葉送爽',
    bg: new THREE.Color('#1c120d'),
    fog: new THREE.Color('#24160e'),
    fogDensity: 0.014,
    keyColor: new THREE.Color('#fde68a'),
    keyInt: 1.6,
    hemiSky: new THREE.Color('#fdba74'),
    hemiGround: new THREE.Color('#27170d'),
    windX: 2.35,
    windZ: 0.75,
  },
  {
    id: 'winter',
    label: '❄️ 冬・飄雪迎慶',
    bg: new THREE.Color('#091628'),
    fog: new THREE.Color('#0e2038'),
    fogDensity: 0.016,
    keyColor: new THREE.Color('#e0f2fe'),
    keyInt: 1.5,
    hemiSky: new THREE.Color('#dbeafe'),
    hemiGround: new THREE.Color('#1e293b'),
    windX: 0.35,
    windZ: 0.2,
  },
];

function createSoftDotTexture(colorHex) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.35, colorHex);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createFourSeasonsSystem(scene, lights = {}) {
  const group = new THREE.Group();
  scene.add(group);

  let autoCycle = true;
  let seasonIdx = 0;
  let seasonTimer = 0;
  const SEASON_DURATION = 18;

  const dummy = new THREE.Object3D();

  // 1. SPRING: 3D Sakura Petals (InstancedMesh) + Gentle Breeze Rain (LineSegments)
  const petalCount = 320;
  const petalGeo = new THREE.PlaneGeometry(0.16, 0.11);
  const petalMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
  });
  const petalMesh = new THREE.InstancedMesh(petalGeo, petalMat, petalCount);
  const petalColors = [new THREE.Color('#fda4af'), new THREE.Color('#fbcfe8'), new THREE.Color('#fff1f2'), new THREE.Color('#f472b6')];
  const petals = [];
  for (let i = 0; i < petalCount; i++) {
    petals.push({
      x: (Math.random() - 0.5) * 32,
      y: Math.random() * 11,
      z: (Math.random() - 0.5) * 32,
      vy: 0.65 + Math.random() * 0.65,
      rx: Math.random() * 6,
      ry: Math.random() * 6,
      rz: Math.random() * 6,
      vr: 1.2 + Math.random() * 2.0,
      phase: Math.random() * 6.28,
    });
    petalMesh.setColorAt(i, petalColors[i % petalColors.length]);
  }
  petalMesh.instanceColor.needsUpdate = true;

  const rainCount = 260;
  const rainPos = new Float32Array(rainCount * 6);
  const rainDrops = [];
  for (let i = 0; i < rainCount; i++) {
    const x = (Math.random() - 0.5) * 32;
    const y = Math.random() * 11;
    const z = (Math.random() - 0.5) * 32;
    rainDrops.push({ x, y, z, v: 6.5 + Math.random() * 3.5 });
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({ color: '#bae6fd', transparent: true, opacity: 0.34 });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  const springGroup = new THREE.Group();
  springGroup.add(petalMesh, rainLines);
  group.add(springGroup);

  // 2. SUMMER: Golden Sunbeams + Shimmering Beach Sun-Dust + Coastal Horizon Glow
  const summerGroup = new THREE.Group();
  const beamMat = new THREE.MeshBasicMaterial({
    color: '#fde047',
    transparent: true,
    opacity: 0.085,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const beams = [];
  for (let i = 0; i < 4; i++) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(2.8, 12.5, 24, 1, true), beamMat);
    cone.position.set(-7 + i * 4.8, 5.2, -3 + (i % 2) * 4);
    cone.rotation.z = -0.22;
    summerGroup.add(cone);
    beams.push(cone);
  }
  const beachGlow = new THREE.Mesh(
    new THREE.RingGeometry(8.5, 16.5, 64),
    new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  beachGlow.rotation.x = -Math.PI / 2;
  beachGlow.position.y = 0.04;
  summerGroup.add(beachGlow);

  const sunCount = 420;
  const sunArr = new Float32Array(sunCount * 3);
  for (let i = 0; i < sunCount; i++) {
    sunArr[i * 3] = (Math.random() - 0.5) * 32;
    sunArr[i * 3 + 1] = 0.4 + Math.random() * 10;
    sunArr[i * 3 + 2] = (Math.random() - 0.5) * 32;
  }
  const sunGeo = new THREE.BufferGeometry();
  sunGeo.setAttribute('position', new THREE.BufferAttribute(sunArr, 3));
  const sunPts = new THREE.Points(
    sunGeo,
    new THREE.PointsMaterial({
      map: createSoftDotTexture('#fde047'),
      size: 0.24,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  summerGroup.add(sunPts);
  group.add(summerGroup);

  // 3. AUTUMN: Golden & Maple Leaves with Medium Autumn Breeze
  const leafCount = 340;
  const leafGeo = new THREE.PlaneGeometry(0.24, 0.17);
  const leafMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.92,
  });
  const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, leafCount);
  const leafColors = [new THREE.Color('#f59e0b'), new THREE.Color('#fbbf24'), new THREE.Color('#ea580c'), new THREE.Color('#dc2626')];
  const leaves = [];
  for (let i = 0; i < leafCount; i++) {
    leaves.push({
      x: (Math.random() - 0.5) * 34,
      y: Math.random() * 11,
      z: (Math.random() - 0.5) * 34,
      vy: 0.75 + Math.random() * 0.7,
      rx: Math.random() * 6,
      ry: Math.random() * 6,
      rz: Math.random() * 6,
      vr: 1.8 + Math.random() * 2.4,
      phase: Math.random() * 6.28,
    });
    leafMesh.setColorAt(i, leafColors[i % leafColors.length]);
  }
  leafMesh.instanceColor.needsUpdate = true;
  const autumnGroup = new THREE.Group();
  autumnGroup.add(leafMesh);
  group.add(autumnGroup);

  // 4. WINTER: Slow-Falling Soft Snowflakes
  const snowCount = 560;
  const snowArr = new Float32Array(snowCount * 3);
  const snowMeta = [];
  for (let i = 0; i < snowCount; i++) {
    snowArr[i * 3] = (Math.random() - 0.5) * 34;
    snowArr[i * 3 + 1] = Math.random() * 11.5;
    snowArr[i * 3 + 2] = (Math.random() - 0.5) * 34;
    snowMeta.push({ vy: 0.42 + Math.random() * 0.52, phase: Math.random() * 6.28 });
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowArr, 3));
  const snowPts = new THREE.Points(
    snowGeo,
    new THREE.PointsMaterial({
      map: createSoftDotTexture('#e0f2fe'),
      size: 0.22,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const winterGroup = new THREE.Group();
  winterGroup.add(snowPts);
  group.add(winterGroup);

  const seasonGroups = [springGroup, summerGroup, autumnGroup, winterGroup];

  function applyVisibility() {
    seasonGroups.forEach((sg, i) => {
      sg.visible = i === seasonIdx;
    });
  }
  applyVisibility();

  let onSeasonChangeCb = null;

  function setSeason(idx, disableAuto = false) {
    seasonIdx = ((idx % SEASONS.length) + SEASONS.length) % SEASONS.length;
    if (disableAuto) autoCycle = false;
    seasonTimer = 0;
    applyVisibility();
    if (onSeasonChangeCb) onSeasonChangeCb(SEASONS[seasonIdx], autoCycle);
  }

  function cycleNext() {
    if (autoCycle) {
      autoCycle = false;
      setSeason((seasonIdx + 1) % SEASONS.length, true);
    } else if (seasonIdx === SEASONS.length - 1) {
      autoCycle = true;
      setSeason(0, false);
    } else {
      setSeason(seasonIdx + 1, true);
    }
  }

  function update(dt, elapsed) {
    if (autoCycle) {
      seasonTimer += dt;
      if (seasonTimer >= SEASON_DURATION) {
        setSeason((seasonIdx + 1) % SEASONS.length, false);
      }
    }

    const cfg = SEASONS[seasonIdx];
    if (scene.background && scene.background.isColor) scene.background.lerp(cfg.bg, dt * 1.4);
    if (scene.fog) {
      scene.fog.color.lerp(cfg.fog, dt * 1.4);
      scene.fog.density += (cfg.fogDensity - scene.fog.density) * Math.min(1, dt * 1.4);
    }
    if (lights.keyLight) {
      lights.keyLight.color.lerp(cfg.keyColor, dt * 1.6);
      lights.keyLight.intensity += (cfg.keyInt - lights.keyLight.intensity) * Math.min(1, dt * 1.6);
    }
    if (lights.hemiLight) {
      lights.hemiLight.color.lerp(cfg.hemiSky, dt * 1.6);
      lights.hemiLight.groundColor.lerp(cfg.hemiGround, dt * 1.6);
    }

    if (seasonIdx === 0) {
      for (let i = 0; i < petalCount; i++) {
        const p = petals[i];
        p.y -= p.vy * dt;
        p.x += (cfg.windX + Math.sin(elapsed * 1.5 + p.phase) * 0.45) * dt;
        p.z += (cfg.windZ + Math.cos(elapsed * 1.2 + p.phase) * 0.3) * dt;
        p.rx += p.vr * dt;
        p.ry += p.vr * 0.7 * dt;
        if (p.y < 0.05) { p.y = 10.8; p.x = (Math.random() - 0.5) * 32; p.z = (Math.random() - 0.5) * 32; }
        if (p.x > 16) p.x = -16;
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(p.rx, p.ry, p.rz);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        petalMesh.setMatrixAt(i, dummy.matrix);
      }
      petalMesh.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < rainCount; i++) {
        const d = rainDrops[i];
        d.y -= d.v * dt;
        d.x += cfg.windX * 1.6 * dt;
        if (d.y < 0) { d.y = 10.8; d.x = (Math.random() - 0.5) * 32; }
        const k = i * 6;
        rainPos[k] = d.x; rainPos[k + 1] = d.y; rainPos[k + 2] = d.z;
        rainPos[k + 3] = d.x - 0.08; rainPos[k + 4] = d.y + 0.42; rainPos[k + 5] = d.z - 0.03;
      }
      rainGeo.attributes.position.needsUpdate = true;
    } else if (seasonIdx === 1) {
      beams.forEach((b, i) => {
        b.rotation.z = -0.22 + Math.sin(elapsed * 0.45 + i) * 0.05;
      });
      beachGlow.material.opacity = 0.12 + Math.sin(elapsed * 1.6) * 0.04;
      sunPts.rotation.y = elapsed * 0.04;
      sunPts.position.y = Math.sin(elapsed * 0.9) * 0.25;
    } else if (seasonIdx === 2) {
      for (let i = 0; i < leafCount; i++) {
        const l = leaves[i];
        l.y -= l.vy * dt;
        l.x += (cfg.windX + Math.sin(elapsed * 2.2 + l.phase) * 0.8) * dt;
        l.z += (cfg.windZ + Math.cos(elapsed * 1.7 + l.phase) * 0.45) * dt;
        l.rx += l.vr * dt;
        l.ry += l.vr * 0.85 * dt;
        l.rz += l.vr * 0.5 * dt;
        if (l.y < 0.05) { l.y = 10.8; l.x = -16 + Math.random() * 24; l.z = (Math.random() - 0.5) * 32; }
        if (l.x > 17) l.x = -17;
        dummy.position.set(l.x, l.y, l.z);
        dummy.rotation.set(l.rx, l.ry, l.rz);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        leafMesh.setMatrixAt(i, dummy.matrix);
      }
      leafMesh.instanceMatrix.needsUpdate = true;
    } else if (seasonIdx === 3) {
      const pos = snowGeo.attributes.position.array;
      for (let i = 0; i < snowCount; i++) {
        const m = snowMeta[i];
        pos[i * 3 + 1] -= m.vy * dt;
        pos[i * 3] += (cfg.windX + Math.sin(elapsed * 1.1 + m.phase) * 0.32) * dt;
        pos[i * 3 + 2] += Math.cos(elapsed * 0.9 + m.phase) * 0.2 * dt;
        if (pos[i * 3 + 1] < 0.05) {
          pos[i * 3 + 1] = 11.2;
          pos[i * 3] = (Math.random() - 0.5) * 34;
          pos[i * 3 + 2] = (Math.random() - 0.5) * 34;
        }
      }
      snowGeo.attributes.position.needsUpdate = true;
    }
  }

  return {
    update,
    setSeason,
    cycleNext,
    getCurrent: () => ({ season: SEASONS[seasonIdx], autoCycle }),
    onChange: (cb) => { onSeasonChangeCb = cb; },
  };
}
