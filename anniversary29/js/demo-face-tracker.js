/* ==========================================================================
   Silent Front-Camera Largest-Person Face-Turn Tracker for DEMO Mode
   - Runs completely hidden in the background during DEMO mode (no UI/PiP)
   - Detects largest-area person in front of screen, tracks face inside it
   - Requires large head-turn threshold before triggering Hall rotation or
     switching to the next DEMO game, followed by a 15-second cooldown
   ========================================================================== */

const TASKS_VISION_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs';
const WASM_BASE_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const PERSON_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

let visionPipelinePromise = null;

async function loadVisionPipeline() {
  if (visionPipelinePromise) return visionPipelinePromise;
  visionPipelinePromise = (async () => {
    const vision = await import(TASKS_VISION_URL);
    const { FilesetResolver, ObjectDetector, FaceLandmarker } = vision;
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE_URL);

    let objectDetector = null;
    for (const delegate of ['GPU', 'CPU']) {
      try {
        objectDetector = await ObjectDetector.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: PERSON_MODEL_URL, delegate },
          runningMode: 'VIDEO',
          scoreThreshold: 0.35,
          categoryAllowlist: ['person'],
          maxResults: 6,
        });
        break;
      } catch (_) {
        objectDetector = null;
      }
    }

    let faceLandmarker = null;
    for (const delegate of ['GPU', 'CPU']) {
      try {
        faceLandmarker = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numFaces: 5,
          minFaceDetectionConfidence: 0.45,
          minFacePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
          outputFacialTransformationMatrixes: true,
          outputFaceBlendshapes: false,
        });
        break;
      } catch (_) {
        faceLandmarker = null;
      }
    }

    return { objectDetector, faceLandmarker };
  })().catch((err) => {
    visionPipelinePromise = null;
    throw err;
  });

  return visionPipelinePromise;
}

/**
 * Selects the largest 'person' bounding box meeting minimum frame area (>= 2%).
 */
export function selectLargestPerson(detections, vw, vh) {
  if (!Array.isArray(detections) || !detections.length || vw <= 0 || vh <= 0) {
    return null;
  }
  const minArea = 0.02 * vw * vh;
  let best = null;

  for (let i = 0; i < detections.length; i++) {
    const det = detections[i];
    if (!det) continue;

    if (Array.isArray(det.categories) && det.categories.length > 0) {
      const hasPerson = det.categories.some(
        (c) => String(c.categoryName || '').toLowerCase() === 'person'
      );
      if (!hasPerson) continue;
    }

    const bb = det.boundingBox || det;
    const originX = Number(bb.originX ?? bb.x ?? 0);
    const originY = Number(bb.originY ?? bb.y ?? 0);
    const width = Number(bb.width ?? 0);
    const height = Number(bb.height ?? 0);
    const area = width * height;

    if (width <= 0 || height <= 0 || area < minArea) continue;
    if (!best || area > best.area) {
      const score =
        Array.isArray(det.categories) && det.categories[0]
          ? Number(det.categories[0].score || 0)
          : Number(det.score || 1);
      best = { originX, originY, width, height, area, score };
    }
  }
  return best;
}

/**
 * Selects the face inside the largest detected person bounding box.
 * Falls back to the largest face in frame if no person box is available.
 */
export function selectFaceInLargestPerson(faceLandmarksList, largestPersonBbox, vw, vh) {
  if (!Array.isArray(faceLandmarksList) || !faceLandmarksList.length || vw <= 0 || vh <= 0) {
    return null;
  }

  const candidates = [];
  for (let i = 0; i < faceLandmarksList.length; i++) {
    const lm = faceLandmarksList[i];
    if (!Array.isArray(lm) || lm.length === 0) continue;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let j = 0; j < lm.length; j++) {
      const pt = lm[j];
      const px = pt.x * vw;
      const py = pt.y * vh;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }

    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const area = width * height;
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    candidates.push({ faceIdx: i, landmarks: lm, area, cx, cy });
  }

  if (!candidates.length) return null;

  if (largestPersonBbox) {
    const { originX, originY, width, height } = largestPersonBbox;
    const left = originX - width * 0.1;
    const right = originX + width * 1.1;
    const top = originY - height * 0.1;
    const upperBottom = originY + height * 0.7;
    const fullBottom = originY + height;

    const inUpper = candidates.filter(
      (c) => c.cx >= left && c.cx <= right && c.cy >= top && c.cy <= upperBottom
    );
    const pool = inUpper.length
      ? inUpper
      : candidates.filter(
          (c) => c.cx >= left && c.cx <= right && c.cy >= top && c.cy <= fullBottom
        );

    if (!pool.length) return null;
    pool.sort((a, b) => b.area - a.area);
    return pool[0];
  }

  const minFaceArea = 0.015 * vw * vh;
  const valid = candidates.filter((c) => c.area >= minFaceArea);
  if (!valid.length) return null;
  valid.sort((a, b) => b.area - a.area);
  return valid[0];
}

/**
 * Computes head yaw in degrees: negative = turn LEFT, positive = turn RIGHT.
 */
export function computeHeadYawDeg(landmarks, matrixData) {
  if (!Array.isArray(landmarks) || landmarks.length <= 454) return 0;
  const nose = landmarks[1];
  const leftCheek = landmarks[234];
  const rightCheek = landmarks[454];
  if (!nose || !leftCheek || !rightCheek) return 0;

  const leftDist = Math.abs(nose.x - leftCheek.x);
  const rightDist = Math.abs(rightCheek.x - nose.x);
  const geoYawDeg = ((rightDist - leftDist) / Math.max(1e-4, rightDist + leftDist)) * 55;

  let combined = geoYawDeg;
  const m = matrixData && matrixData.data ? matrixData.data : matrixData;
  if (m && m.length >= 11) {
    const matYawDeg = Math.abs((Math.atan2(m[8], m[10]) * 180) / Math.PI);
    const sign = Math.sign(geoYawDeg) || Math.sign(Math.atan2(m[8], m[10]));
    if (sign !== 0) {
      combined = sign * (0.65 * matYawDeg + 0.35 * Math.abs(geoYawDeg));
    }
  }

  return Math.max(-65, Math.min(65, combined));
}

export function createDemoFaceTracker(options = {}) {
  const {
    yawThresholdDeg = 24,
    holdConfirmMs = 280,
    hallFollowMs = 2600,
    cooldownMs = 15000,
    isGameDemoOpen = () => false,
    onHallFollowStart = () => {},
    onHallFollowUpdate = () => {},
    onHallFollowEnd = () => {},
    onCooldownEnd = () => {},
    onGameSwitch = () => {},
  } = options;

  let state = 'idle'; // 'idle' | 'armed' | 'following_hall' | 'cooldown'
  let cameraStatus = 'idle'; // 'idle' | 'starting' | 'active' | 'denied' | 'unavailable'
  let sessionId = 0;

  let videoEl = null;
  let stream = null;
  let loopTimer = null;
  let pipeline = null;

  let lastPersonBbox = null;
  let lastPersonAt = 0;
  let lastObjectDetectAt = 0;
  let lastVideoTime = -1;

  let smoothedYawDeg = 0;
  let hasSmoothedYaw = false;
  let baselineYawDeg = 0;
  let holdStartMs = null;
  let holdDir = null;
  let followUntil = 0;
  let followLostAt = null;
  let cooldownUntil = 0;
  let lastSampleNowMs = 0;

  let lastDirection = null;
  let triggerCount = 0;
  let largestPersonArea = 0;

  function ensureHiddenVideo() {
    if (videoEl) return videoEl;
    videoEl = document.createElement('video');
    videoEl.playsInline = true;
    videoEl.muted = true;
    videoEl.autoplay = true;
    videoEl.setAttribute('aria-hidden', 'true');
    Object.assign(videoEl.style, {
      position: 'fixed',
      left: '-9999px',
      top: '-9999px',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none',
    });
    document.body.appendChild(videoEl);
    return videoEl;
  }

  function resetTrackingInternals() {
    lastPersonBbox = null;
    lastPersonAt = 0;
    lastObjectDetectAt = 0;
    lastVideoTime = -1;
    smoothedYawDeg = 0;
    hasSmoothedYaw = false;
    baselineYawDeg = 0;
    holdStartMs = null;
    holdDir = null;
    followUntil = 0;
    followLostAt = null;
    cooldownUntil = 0;
    largestPersonArea = 0;
  }

  function processSample({ yawDeg = 0, hasFace = false, nowMs = performance.now() }) {
    lastSampleNowMs = nowMs;
    if (state === 'idle') return;

    if (state === 'cooldown') {
      if (nowMs >= cooldownUntil) {
        state = 'armed';
        baselineYawDeg = 0;
        holdStartMs = null;
        holdDir = null;
        onCooldownEnd();
      }
      return;
    }

    if (state === 'following_hall') {
      if (!hasFace) {
        if (followLostAt === null) followLostAt = nowMs;
      } else {
        followLostAt = null;
      }

      const lostTooLong = followLostAt !== null && nowMs - followLostAt > 800;
      if (nowMs >= followUntil || lostTooLong) {
        onHallFollowEnd();
        state = 'cooldown';
        cooldownUntil = nowMs + cooldownMs;
        holdStartMs = null;
        holdDir = null;
        followLostAt = null;
        return;
      }

      if (hasFace) {
        const effectiveYaw = yawDeg - baselineYawDeg;
        onHallFollowUpdate(effectiveYaw);
      }
      return;
    }

    // state === 'armed'
    if (!hasFace) {
      holdStartMs = null;
      holdDir = null;
      return;
    }

    const effectiveYaw = yawDeg - baselineYawDeg;
    if (Math.abs(effectiveYaw) < 10) {
      baselineYawDeg = baselineYawDeg * 0.92 + yawDeg * 0.08;
    }

    const exceeded =
      Math.abs(effectiveYaw) >= yawThresholdDeg ||
      Math.abs(yawDeg) >= yawThresholdDeg + 2;

    if (!exceeded) {
      holdStartMs = null;
      holdDir = null;
      return;
    }

    const dir = effectiveYaw < 0 ? 'left' : 'right';
    if (holdDir !== dir || holdStartMs === null) {
      holdDir = dir;
      holdStartMs = nowMs;
      return;
    }

    if (nowMs - holdStartMs < holdConfirmMs) {
      return;
    }

    // Threshold & hold duration satisfied
    lastDirection = dir;
    triggerCount++;
    holdStartMs = null;
    holdDir = null;

    if (isGameDemoOpen()) {
      state = 'cooldown';
      cooldownUntil = nowMs + cooldownMs;
      onGameSwitch(dir, effectiveYaw);
    } else {
      state = 'following_hall';
      followUntil = nowMs + hallFollowMs;
      followLostAt = null;
      onHallFollowStart(dir, effectiveYaw);
      onHallFollowUpdate(effectiveYaw);
    }
  }

  function runDetectionTick() {
    if (state === 'idle' || !videoEl || videoEl.readyState < 2 || !pipeline) return;

    const nowMs = performance.now();
    if (state === 'cooldown') {
      processSample({ yawDeg: smoothedYawDeg, hasFace: false, nowMs });
      return;
    }

    const vw = videoEl.videoWidth || 640;
    const vh = videoEl.videoHeight || 480;
    if (videoEl.currentTime === lastVideoTime) return;
    lastVideoTime = videoEl.currentTime;

    try {
      if (pipeline.objectDetector && nowMs - lastObjectDetectAt >= 200) {
        lastObjectDetectAt = nowMs;
        const objRes = pipeline.objectDetector.detectForVideo(videoEl, nowMs);
        const largest = selectLargestPerson(objRes && objRes.detections, vw, vh);
        if (largest) {
          lastPersonBbox = largest;
          lastPersonAt = nowMs;
          largestPersonArea = largest.area;
        } else if (nowMs - lastPersonAt > 600) {
          lastPersonBbox = null;
          largestPersonArea = 0;
        }
      }

      const activePerson =
        lastPersonBbox && nowMs - lastPersonAt <= 600 ? lastPersonBbox : null;

      let yawDeg = smoothedYawDeg;
      let hasFace = false;

      if (pipeline.faceLandmarker) {
        const faceRes = pipeline.faceLandmarker.detectForVideo(videoEl, nowMs);
        const selected = selectFaceInLargestPerson(
          faceRes && faceRes.faceLandmarks,
          activePerson,
          vw,
          vh
        );
        if (selected) {
          const matrices = faceRes && faceRes.facialTransformationMatrixes;
          const matData = matrices && matrices[selected.faceIdx];
          const rawYaw = computeHeadYawDeg(selected.landmarks, matData);
          if (!hasSmoothedYaw) {
            smoothedYawDeg = rawYaw;
            hasSmoothedYaw = true;
          } else {
            smoothedYawDeg = smoothedYawDeg * 0.65 + rawYaw * 0.35;
          }
          yawDeg = smoothedYawDeg;
          hasFace = true;
        }
      }

      processSample({ yawDeg, hasFace, nowMs });
    } catch (_) {
      // Fail silently on transient video/WASM frame errors
    }
  }

  async function start() {
    if (state !== 'idle') return;
    sessionId++;
    const mySession = sessionId;

    resetTrackingInternals();
    state = 'armed';
    lastSampleNowMs = performance.now();

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      cameraStatus = 'unavailable';
      return;
    }

    cameraStatus = 'starting';
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 15, max: 30 },
        },
        audio: false,
      });

      if (mySession !== sessionId || state === 'idle') {
        mediaStream.getTracks().forEach((t) => t.stop());
        return;
      }

      stream = mediaStream;
      const vid = ensureHiddenVideo();
      vid.srcObject = stream;
      await vid.play().catch(() => {});

      const loaded = await loadVisionPipeline();
      if (mySession !== sessionId || state === 'idle') return;

      pipeline = loaded;
      cameraStatus = 'active';
      if (loopTimer) clearInterval(loopTimer);
      loopTimer = setInterval(runDetectionTick, 80);
    } catch (err) {
      if (mySession !== sessionId) return;
      const name = err && err.name;
      cameraStatus =
        name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? 'denied'
          : 'unavailable';
    }
  }

  function stop() {
    sessionId++;
    if (state === 'following_hall') {
      try {
        onHallFollowEnd();
      } catch (_) {}
    }
    state = 'idle';
    cameraStatus = 'idle';

    if (loopTimer) {
      clearInterval(loopTimer);
      loopTimer = null;
    }
    if (stream) {
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch (_) {}
      stream = null;
    }
    if (videoEl) {
      try {
        videoEl.pause();
        videoEl.srcObject = null;
      } catch (_) {}
    }
    resetTrackingInternals();
  }

  /**
   * Test/automation hook supporting either direct { yawDeg, hasFace, nowMs }
   * or synthetic multi-person { persons, faces, vw, vh, nowMs }.
   */
  function simulateFaceSample(sample = {}) {
    const nowMs = Number(sample.nowMs ?? performance.now());
    if (Array.isArray(sample.persons) || Array.isArray(sample.faces)) {
      const vw = Number(sample.vw ?? 640);
      const vh = Number(sample.vh ?? 480);
      const largest = selectLargestPerson(sample.persons || [], vw, vh);
      largestPersonArea = largest ? largest.area : 0;

      let chosenFace = null;
      if (Array.isArray(sample.faces) && sample.faces.length > 0) {
        if (Array.isArray(sample.faces[0])) {
          chosenFace = selectFaceInLargestPerson(sample.faces, largest, vw, vh);
        } else {
          // Synthetic face box objects: { cx, cy, area, yawDeg }
          const pool = largest
            ? sample.faces.filter((f) => {
                const left = largest.originX - largest.width * 0.1;
                const right = largest.originX + largest.width * 1.1;
                const top = largest.originY - largest.height * 0.1;
                const bottom = largest.originY + largest.height;
                return f.cx >= left && f.cx <= right && f.cy >= top && f.cy <= bottom;
              })
            : sample.faces.filter((f) => Number(f.area || 0) >= 0.015 * vw * vh);
          if (pool.length) {
            pool.sort((a, b) => Number(b.area || 0) - Number(a.area || 0));
            chosenFace = pool[0];
          }
        }
      }

      if (!chosenFace) {
        processSample({ yawDeg: 0, hasFace: false, nowMs });
        return getState();
      }

      const yaw =
        typeof chosenFace.yawDeg === 'number'
          ? chosenFace.yawDeg
          : computeHeadYawDeg(chosenFace.landmarks, chosenFace.matrixData);
      smoothedYawDeg = yaw;
      processSample({ yawDeg: yaw, hasFace: true, nowMs });
      return getState();
    }

    const yawDeg = Number(sample.yawDeg ?? 0);
    const hasFace = Boolean(sample.hasFace);
    smoothedYawDeg = hasFace ? yawDeg : smoothedYawDeg;
    processSample({ yawDeg, hasFace, nowMs });
    return getState();
  }

  function getState() {
    const refNow = Math.max(lastSampleNowMs, performance.now());
    const cooldownRemainingMs =
      state === 'cooldown' ? Math.max(0, Math.round(cooldownUntil - refNow)) : 0;
    return {
      state,
      cameraStatus,
      yawDeg: Number(smoothedYawDeg.toFixed(2)),
      baselineYawDeg: Number(baselineYawDeg.toFixed(2)),
      cooldownRemainingMs,
      lastDirection,
      triggerCount,
      largestPersonArea: Math.round(largestPersonArea),
    };
  }

  return {
    start,
    stop,
    processSample,
    simulateFaceSample,
    getState,
  };
}
