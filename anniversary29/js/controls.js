import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const ZONES = {
  hall: {
    pos: new THREE.Vector3(0, 2.5, 13.8),
    target: new THREE.Vector3(0, 1.9, -1.5),
  },
  gallery: {
    pos: new THREE.Vector3(0, 2.45, 2.2),
    target: new THREE.Vector3(-12.6, 2.55, 0),
  },
  brochure: {
    pos: new THREE.Vector3(0, 2.35, 8.25),
    target: new THREE.Vector3(0, 1.55, 5.2),
  },
  arcade: {
    pos: new THREE.Vector3(0, 2.45, -2.2),
    target: new THREE.Vector3(0, 1.8, -10.4),
  },
};

export function setupControls(camera, domElement) {
  const orbit = new OrbitControls(camera, domElement);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.065;
  orbit.maxPolarAngle = Math.PI * 0.495;
  orbit.minPolarAngle = 0.22;
  orbit.minDistance = 1.8;
  orbit.maxDistance = 21;
  orbit.target.copy(ZONES.hall.target);
  orbit.update();

  const keys = new Set();
  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  let transition = null;

  function teleportTo(zoneKey) {
    const z = ZONES[zoneKey];
    if (!z) return;
    transition = {
      startPos: camera.position.clone(),
      endPos: z.pos.clone(),
      startTarget: orbit.target.clone(),
      endTarget: z.target.clone(),
      progress: 0,
    };
  }

  function focusAt(worldPos, offset = new THREE.Vector3(0, 0.2, 3.6)) {
    transition = {
      startPos: camera.position.clone(),
      endPos: worldPos.clone().add(offset),
      startTarget: orbit.target.clone(),
      endTarget: worldPos.clone(),
      progress: 0,
    };
  }

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const moveDelta = new THREE.Vector3();

  function update(dt, modalOpen = false) {
    if (transition) {
      transition.progress = Math.min(1, transition.progress + dt * 1.45);
      // Cubic ease out
      const t = 1 - Math.pow(1 - transition.progress, 3);
      camera.position.lerpVectors(transition.startPos, transition.endPos, t);
      orbit.target.lerpVectors(transition.startTarget, transition.endTarget, t);
      if (transition.progress >= 1) transition = null;
    } else if (!modalOpen && keys.size > 0) {
      camera.getWorldDirection(forward);
      forward.y = 0;
      if (forward.lengthSq() > 0) forward.normalize();
      right.crossVectors(forward, camera.up).normalize();

      moveDelta.set(0, 0, 0);
      if (keys.has('KeyW') || keys.has('ArrowUp')) moveDelta.add(forward);
      if (keys.has('KeyS') || keys.has('ArrowDown')) moveDelta.sub(forward);
      if (keys.has('KeyD') || keys.has('ArrowRight')) moveDelta.add(right);
      if (keys.has('KeyA') || keys.has('ArrowLeft')) moveDelta.sub(right);

      if (moveDelta.lengthSq() > 0) {
        moveDelta.normalize().multiplyScalar(dt * 6.5);
        camera.position.add(moveDelta);
        orbit.target.add(moveDelta);
        // Clamp within hall bounds
        camera.position.x = THREE.MathUtils.clamp(camera.position.x, -11.4, 11.4);
        camera.position.z = THREE.MathUtils.clamp(camera.position.z, -12.2, 16.5);
      }
    }

    orbit.update();
  }

  return { orbit, teleportTo, focusAt, update };
}
