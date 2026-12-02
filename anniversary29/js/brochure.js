import * as THREE from 'three';
import { BROCHURE_PAGES } from './manifest.js';

export function buildBrochurePodium(scene, goldMat, crimsonMat, maxAnisotropy = 4) {
  const group = new THREE.Group();
  group.position.set(0, 0, 5.2);

  // Podium Pedestal
  const base = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 1.8), crimsonMat);
  base.position.y = 0.11;
  base.receiveShadow = true;

  const column = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.92, 1.1), new THREE.MeshStandardMaterial({
    color: '#0f1c36',
    metalness: 0.35,
    roughness: 0.4,
  }));
  column.position.y = 0.68;
  column.castShadow = true;

  const topTrim = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.08, 1.35), goldMat);
  topTrim.position.y = 1.16;
  group.add(base, column, topTrim);

  // Tilted Lectern Book Display (adapts to wide 2.13:1 brochure pages 1-6 and 1.43:1 page 7)
  const lecternGroup = new THREE.Group();
  lecternGroup.position.set(0, 1.72, 0.05);
  lecternGroup.rotation.x = -0.38;

  const backing = new THREE.Mesh(new THREE.BoxGeometry(3.25, 1.65, 0.08), goldMat);
  backing.castShadow = true;

  const pageMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.45,
    metalness: 0.05,
  });
  const pageMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.05, 1.44), pageMat);
  pageMesh.position.z = 0.052;
  pageMesh.userData = {
    kind: 'brochure',
    tooltip: '📖 點擊翻閱 2026–2027 招生章程（7 頁完整版）',
  };

  lecternGroup.add(backing, pageMesh);
  group.add(lecternGroup);

  // Floating Podium Label
  const lblCanvas = document.createElement('canvas');
  lblCanvas.width = 512;
  lblCanvas.height = 96;
  const ctx = lblCanvas.getContext('2d');
  ctx.fillStyle = '#071426';
  ctx.fillRect(0, 0, 512, 96);
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 504, 88);
  ctx.fillStyle = '#fde68a';
  ctx.font = 'bold 28px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('2026–2027 招生章程互動展台', 256, 48);

  const lblTex = new THREE.CanvasTexture(lblCanvas);
  lblTex.colorSpace = THREE.SRGBColorSpace;
  const frontPlaque = new THREE.Mesh(
    new THREE.PlaneGeometry(2.1, 0.39),
    new THREE.MeshBasicMaterial({ map: lblTex })
  );
  frontPlaque.position.set(0, 0.72, 0.56);
  group.add(frontPlaque);

  scene.add(group);

  // Texture cache & page turn animation state
  const texLoader = new THREE.TextureLoader();
  const texCache = new Map();
  let currentPageIdx = 0;
  let flipTimer = 0;

  function loadPageTexture(idx, cb) {
    if (texCache.has(idx)) {
      cb(texCache.get(idx));
      return;
    }
    const page = BROCHURE_PAGES[idx];
    texLoader.load(page.thumb, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAnisotropy;
      texCache.set(idx, tex);
      cb(tex);
    });
  }

  function applyPage(idx, animate = true) {
    currentPageIdx = (idx + BROCHURE_PAGES.length) % BROCHURE_PAGES.length;
    const page = BROCHURE_PAGES[currentPageIdx];
    if (animate) flipTimer = 1.0;

    // Adjust geometry aspect ratio cleanly
    const targetH = 1.44;
    const targetW = Math.min(3.12, targetH * (page.aspect || 2.13));
    const finalH = targetW / (page.aspect || 2.13);
    pageMesh.scale.set(targetW / 3.05, finalH / 1.44, 1);

    loadPageTexture(currentPageIdx, (tex) => {
      pageMat.map = tex;
      pageMat.needsUpdate = true;
    });

    // Preload neighbor page
    const nextIdx = (currentPageIdx + 1) % BROCHURE_PAGES.length;
    loadPageTexture(nextIdx, () => {});
    return currentPageIdx;
  }

  applyPage(0, false);

  function update(dt) {
    if (flipTimer > 0) {
      flipTimer = Math.max(0, flipTimer - dt * 3.2);
      const wave = Math.sin(flipTimer * Math.PI);
      lecternGroup.rotation.y = wave * 0.24;
      lecternGroup.position.y = 1.72 + wave * 0.08;
    } else {
      lecternGroup.rotation.y = 0;
      lecternGroup.position.y = 1.72;
    }
  }

  return {
    group,
    interactables: [pageMesh],
    getCurrentIndex: () => currentPageIdx,
    nextPage: () => applyPage(currentPageIdx + 1, true),
    prevPage: () => applyPage(currentPageIdx - 1, true),
    setPage: (i) => applyPage(i, true),
    update,
  };
}
