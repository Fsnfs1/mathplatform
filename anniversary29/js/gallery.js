import * as THREE from 'three';
import { AWARD_GALLERY } from './manifest.js';

function createPlaqueTexture(title, catYear) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 110;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 4;
  ctx.strokeRect(3, 3, c.width - 6, c.height - 6);

  ctx.fillStyle = '#facc15';
  ctx.font = 'bold 22px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(catYear, c.width / 2, 32);

  ctx.fillStyle = '#fffbeb';
  ctx.font = 'bold 21px "PingFang TC", "Microsoft JhengHei", sans-serif';
  const shortTitle = title.length > 21 ? title.slice(0, 20) + '…' : title;
  ctx.fillText(shortTitle, c.width / 2, 74);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildHonorGallery(scene, goldMat, maxAnisotropy = 4) {
  const galleryGroup = new THREE.Group();
  const interactables = [];
  const texLoader = new THREE.TextureLoader();

  const matBoardMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.7 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: '#fde68a',
    emissive: '#f59e0b',
    emissiveIntensity: 1.2,
  });

  AWARD_GALLERY.forEach((item, idx) => {
    const isWest = idx < 8;
    const slot = idx % 8;
    const zPos = 8.4 - slot * 2.4;
    const xPos = isWest ? -12.88 : 12.88;
    const rotY = isWest ? Math.PI / 2 : -Math.PI / 2;

    // Fit frame gracefully while strictly preserving original aspect ratio
    const aspect = item.aspect || 1.5;
    let photoW, photoH;
    if (aspect >= 1) {
      photoW = 1.82;
      photoH = photoW / aspect;
    } else {
      photoH = 1.72;
      photoW = photoH * aspect;
    }

    const frameGroup = new THREE.Group();
    frameGroup.position.set(xPos, 2.55, zPos);
    frameGroup.rotation.y = rotY;

    // Outer gold frame box
    const outerFrame = new THREE.Mesh(
      new THREE.BoxGeometry(photoW + 0.22, photoH + 0.22, 0.08),
      goldMat
    );
    outerFrame.castShadow = true;

    // Inner mat board
    const matBoard = new THREE.Mesh(
      new THREE.BoxGeometry(photoW + 0.08, photoH + 0.08, 0.09),
      matBoardMat
    );

    // Photo surface (Lazy loaded thumbnail)
    const photoMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.45,
      metalness: 0.05,
    });
    const photoMesh = new THREE.Mesh(new THREE.PlaneGeometry(photoW, photoH), photoMat);
    photoMesh.position.z = 0.052;
    photoMesh.userData = {
      kind: 'award',
      index: idx,
      tooltip: `🏆 ${item.title}（點擊放大）`,
      baseScale: 1,
    };
    interactables.push(photoMesh);

    // Staggered async lazy texture load
    setTimeout(() => {
      texLoader.load(item.thumb, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAnisotropy;
        photoMat.color.set('#ffffff');
        photoMat.map = tex;
        photoMat.needsUpdate = true;
      });
    }, idx * 45);

    // Top warm gallery spotlight bar
    const sconce = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.06, 0.14), lampMat);
    sconce.position.set(0, photoH / 2 + 0.26, 0.12);

    // Bottom plaque
    const plaqueTex = createPlaqueTexture(item.title, `${item.category} · ${item.year}`);
    const plaque = new THREE.Mesh(
      new THREE.PlaneGeometry(1.55, 0.34),
      new THREE.MeshBasicMaterial({ map: plaqueTex })
    );
    plaque.position.set(0, -photoH / 2 - 0.32, 0.03);

    frameGroup.add(outerFrame, matBoard, photoMesh, sconce, plaque);
    galleryGroup.add(frameGroup);
  });

  // Add 2 gallery wing header signs
  const westSign = createWingHeader('榮譽長廊 · IMMC & OMC 國際大獎', goldMat);
  westSign.position.set(-12.75, 4.75, 0);
  westSign.rotation.y = Math.PI / 2;

  const eastSign = createWingHeader('榮譽長廊 · 港澳盃・迎春杯・優秀科組', goldMat);
  eastSign.position.set(12.75, 4.75, 0);
  eastSign.rotation.y = -Math.PI / 2;

  galleryGroup.add(westSign, eastSign);
  scene.add(galleryGroup);

  return { galleryGroup, interactables };
}

function createWingHeader(text, goldMat) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 140;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#09152b';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, c.width - 12, c.height - 12);
  ctx.fillStyle = '#fde68a';
  ctx.font = 'bold 44px "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, c.width / 2, c.height / 2);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const g = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.92, 0.08), goldMat);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 0.82), new THREE.MeshBasicMaterial({ map: tex }));
  face.position.z = 0.045;
  g.add(frame, face);
  return g;
}
