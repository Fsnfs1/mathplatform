import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LOGO_ASSET } from './manifest.js';

function createMarbleTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  // Deep royal slate-navy marble base
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#0b182e');
  grad.addColorStop(0.5, '#10203d');
  grad.addColorStop(1, '#081224');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle gold & ivory marble veins
  for (let i = 0; i < 24; i++) {
    ctx.beginPath();
    let x = Math.random() * size;
    let y = Math.random() * size;
    ctx.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      x += (Math.random() - 0.35) * 90;
      y += (Math.random() - 0.35) * 90;
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(250, 204, 21, 0.08)' : 'rgba(226, 232, 240, 0.05)';
    ctx.lineWidth = Math.random() * 2.2 + 0.5;
    ctx.stroke();
  }

  // Tile grid borders
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, size - 2, size - 2);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTextBannerTexture(title, subtitle) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#0a162c';
  ctx.fillRect(0, 0, c.width, c.height);

  const grad = ctx.createLinearGradient(0, 0, c.width, 0);
  grad.addColorStop(0, 'rgba(159, 18, 57, 0.15)');
  grad.addColorStop(0.5, 'rgba(159, 18, 57, 0.55)');
  grad.addColorStop(1, 'rgba(159, 18, 57, 0.15)');
  ctx.fillStyle = grad;
  ctx.fillRect(16, 16, c.width - 32, c.height - 32);

  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 5;
  ctx.strokeRect(16, 16, c.width - 32, c.height - 32);

  ctx.fillStyle = '#facc15';
  ctx.font = 'bold 56px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, c.width / 2, 102);

  ctx.fillStyle = '#fde68a';
  ctx.font = 'bold 30px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.fillText(subtitle, c.width / 2, 176);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function create29Sculpture(goldMat, glowGoldMat) {
  const group = new THREE.Group();

  // Build "2" using crisp geometric segments
  const g2 = new THREE.Group();
  const barW = 0.78;
  const thick = 0.22;
  const depth = 0.24;
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(barW, thick, depth), goldMat);
  topBar.position.set(0, 0.62, 0);
  const midBar = new THREE.Mesh(new THREE.BoxGeometry(barW, thick, depth), goldMat);
  midBar.position.set(0, 0, 0);
  const botBar = new THREE.Mesh(new THREE.BoxGeometry(barW, thick, depth), goldMat);
  botBar.position.set(0, -0.62, 0);
  const rightTop = new THREE.Mesh(new THREE.BoxGeometry(thick, 0.62, depth), goldMat);
  rightTop.position.set(barW / 2 - thick / 2, 0.31, 0);
  const leftBot = new THREE.Mesh(new THREE.BoxGeometry(thick, 0.62, depth), goldMat);
  leftBot.position.set(-barW / 2 + thick / 2, -0.31, 0);
  g2.add(topBar, midBar, botBar, rightTop, leftBot);
  g2.position.set(-0.58, 0, 0);

  // Build "9" using a torus loop + stem + base curve
  const g9 = new THREE.Group();
  const loop = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.115, 20, 48), goldMat);
  loop.position.set(0, 0.33, 0);
  const stem = new THREE.Mesh(new THREE.BoxGeometry(thick, 1.0, depth), goldMat);
  stem.position.set(0.32, -0.14, 0);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.66, thick, depth), goldMat);
  tail.position.set(0.08, -0.62, 0);
  g9.add(loop, stem, tail);
  g9.position.set(0.56, 0, 0);

  // Outer celebratory orbital rings
  const ring1 = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.035, 16, 80), glowGoldMat);
  ring1.rotation.x = Math.PI * 0.18;
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.025, 16, 80), glowGoldMat);
  ring2.rotation.y = Math.PI * 0.25;
  ring2.rotation.x = -Math.PI * 0.14;

  group.add(g2, g9, ring1, ring2);
  group.userData = { ring1, ring2 };
  return group;
}

export function createHallScene(container) {
  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#050d1d');
  scene.fog = new THREE.FogExp2('#050d1d', 0.017);

  // PMREM PBR environment reflection
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.65;

  const camera = new THREE.PerspectiveCamera(54, width / height, 0.1, 140);
  camera.position.set(0, 2.5, 13.8);

  // Post-processing (AAA Bloom)
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.36, 0.55, 0.84);
  const outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);

  // Lighting
  const hemi = new THREE.HemisphereLight('#dbeafe', '#1e1b4b', 0.72);
  scene.add(hemi);

  const mainDir = new THREE.DirectionalLight('#fffbeb', 1.45);
  mainDir.position.set(8, 16, 10);
  mainDir.castShadow = true;
  mainDir.shadow.mapSize.set(1024, 1024);
  mainDir.shadow.camera.near = 1;
  mainDir.shadow.camera.far = 45;
  mainDir.shadow.camera.left = -18;
  mainDir.shadow.camera.right = 18;
  mainDir.shadow.camera.top = 18;
  mainDir.shadow.camera.bottom = -18;
  scene.add(mainDir);

  const centerLight = new THREE.PointLight('#fbbf24', 18, 22, 1.5);
  centerLight.position.set(0, 5.2, -1.5);
  scene.add(centerLight);

  // Shared PBR Materials
  const goldMat = new THREE.MeshStandardMaterial({
    color: '#fbbf24',
    metalness: 0.88,
    roughness: 0.22,
  });
  const glowGoldMat = new THREE.MeshStandardMaterial({
    color: '#fde68a',
    emissive: '#f59e0b',
    emissiveIntensity: 1.45,
    metalness: 0.7,
    roughness: 0.2,
  });
  const crimsonMat = new THREE.MeshStandardMaterial({
    color: '#881337',
    metalness: 0.25,
    roughness: 0.55,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: '#0f1c36',
    metalness: 0.15,
    roughness: 0.7,
  });

  // Floor
  const marbleTex = createMarbleTexture();
  const floorMat = new THREE.MeshStandardMaterial({
    map: marbleTex,
    metalness: 0.22,
    roughness: 0.28,
  });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(24, 64), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Concentric Gold Floor Inlay Rings
  [4.5, 9.8, 15.6].forEach((rad) => {
    const inlay = new THREE.Mesh(new THREE.RingGeometry(rad - 0.06, rad + 0.06, 80), glowGoldMat);
    inlay.rotation.x = -Math.PI / 2;
    inlay.position.y = 0.008;
    scene.add(inlay);
  });

  // East & West Honor Gallery Walls
  const wallGeo = new THREE.BoxGeometry(0.45, 5.8, 22);
  const westWall = new THREE.Mesh(wallGeo, wallMat);
  westWall.position.set(-13.2, 2.9, -1);
  westWall.receiveShadow = true;
  const eastWall = new THREE.Mesh(wallGeo, wallMat);
  eastWall.position.set(13.2, 2.9, -1);
  eastWall.receiveShadow = true;
  scene.add(westWall, eastWall);

  // Gold wainscot trim along walls
  const trimGeo = new THREE.BoxGeometry(0.5, 0.12, 22);
  [-13.15, 13.15].forEach((x) => {
    const trim = new THREE.Mesh(trimGeo, goldMat);
    trim.position.set(x, 0.65, -1);
    scene.add(trim);
  });

  // North Wall & Hero Banner
  const northWall = new THREE.Mesh(new THREE.BoxGeometry(27, 6.4, 0.5), wallMat);
  northWall.position.set(0, 3.2, -14.2);
  northWall.receiveShadow = true;
  scene.add(northWall);

  const bannerTex = createTextBannerTexture('澳門新華學校 29 週年校慶', '數學互動挑戰區 · 榮譽殿堂');
  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(11.5, 2.4),
    new THREE.MeshBasicMaterial({ map: bannerTex })
  );
  banner.position.set(0, 4.7, -13.9);
  scene.add(banner);

  // School Logo Plaque on North Hero Wall
  const texLoader = new THREE.TextureLoader();
  texLoader.load(LOGO_ASSET.path, (logoTex) => {
    logoTex.colorSpace = THREE.SRGBColorSpace;
    const logoAspect = LOGO_ASSET.aspect || 3.83;
    const h = 1.05;
    const w = h * logoAspect;
    const plaque = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.35, h + 0.25, 0.12),
      new THREE.MeshStandardMaterial({ color: '#fffbeb', roughness: 0.35 })
    );
    plaque.position.set(0, 5.2, -11.95);
    const logoPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: logoTex, transparent: true })
    );
    logoPlane.position.set(0, 5.2, -11.88);
    scene.add(plaque, logoPlane);
  });

  // Architectural Columns around the Hall
  const colPositions = [
    [-11.8, -10.5], [11.8, -10.5],
    [-11.8, 0], [11.8, 0],
    [-11.8, 9.5], [11.8, 9.5],
    [-7.5, -13.3], [7.5, -13.3],
  ];
  colPositions.forEach(([cx, cz]) => {
    const colGroup = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.52, 0.45, 16), goldMat);
    base.position.y = 0.225;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.35, 5.4, 20), crimsonMat);
    shaft.position.y = 3.1;
    shaft.castShadow = true;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.38, 0.4, 16), goldMat);
    cap.position.y = 5.95;
    colGroup.add(base, shaft, cap);
    colGroup.position.set(cx, 0, cz);
    scene.add(colGroup);
  });

  // Central Monumental "29" Sculpture Pedestal
  const pedestalGroup = new THREE.Group();
  pedestalGroup.position.set(0, 0, -1.5);
  const pedBase = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.05, 0.65, 36), crimsonMat);
  pedBase.position.y = 0.325;
  pedBase.receiveShadow = true;
  const pedRim = new THREE.Mesh(new THREE.TorusGeometry(1.78, 0.06, 16, 48), goldMat);
  pedRim.rotation.x = Math.PI / 2;
  pedRim.position.y = 0.66;
  pedestalGroup.add(pedBase, pedRim);

  const sculpture29 = create29Sculpture(goldMat, glowGoldMat);
  sculpture29.position.set(0, 2.75, 0);
  pedestalGroup.add(sculpture29);
  scene.add(pedestalGroup);

  // Starfield Vault & Golden Dust Particles
  const starCount = 450;
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI * 0.45;
    const r = 28 + Math.random() * 14;
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = 6 + r * Math.cos(phi);
    starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta) - 2;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(
    starGeo,
    new THREE.PointsMaterial({ color: '#fde68a', size: 0.16, transparent: true, opacity: 0.85 })
  );
  scene.add(stars);

  const dustCount = 420;
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * 24;
    dustPos[i * 3 + 1] = Math.random() * 5.5 + 0.4;
    dustPos[i * 3 + 2] = (Math.random() - 0.5) * 24;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(
    dustGeo,
    new THREE.PointsMaterial({ color: '#facc15', size: 0.08, transparent: true, opacity: 0.55 })
  );
  scene.add(dust);

  let bloomEnabled = true;

  function setBloom(enabled) {
    bloomEnabled = !!enabled;
  }

  function render(elapsed) {
    sculpture29.rotation.y = elapsed * 0.35;
    sculpture29.position.y = 2.75 + Math.sin(elapsed * 1.4) * 0.12;
    sculpture29.userData.ring1.rotation.z = elapsed * 0.55;
    sculpture29.userData.ring2.rotation.z = -elapsed * 0.4;
    dust.rotation.y = elapsed * 0.03;

    if (bloomEnabled) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  function resize() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloomPass.setSize(w, h);
  }

  return { scene, camera, renderer, render, resize, setBloom, goldMat, glowGoldMat, crimsonMat, keyLight: mainDir, hemiLight: hemi };
}
