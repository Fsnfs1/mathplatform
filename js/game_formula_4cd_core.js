  let isPvpMode = false, pvpRole = null, pvpMyCode = '', pvpOppCode = '', pvpPaused = false;
  let pvpState = { scores: { host: 0, guest: 0 }, s2MaxAnchors: 3, s3MaxBosses: 2 };
  /* =========================================================================
     0. AUDIO SYNTH (Web Audio API, starts on first user gesture)
     ========================================================================= */
  let audioCtx = null;
  let muted = false;
  function initAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }
  function playTone(freq, type = 'sine', dur = 0.12, gainVal = 0.12, slideTo = null) {
    if (muted) return;
    initAudio();
    if (!audioCtx) return;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, audioCtx.currentTime + dur);
    g.gain.setValueAtTime(gainVal, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    osc.connect(g); g.connect(audioCtx.destination);
    osc.start(); osc.stop(audioCtx.currentTime + dur);
  }
  const SFX = {
    click: () => playTone(540, 'triangle', 0.055, 0.075, 620),
    match: (combo = 1) => {
      const boost = Math.min(1.45, 1 + combo * 0.045);
      playTone(587 * boost, 'sine', 0.12, 0.13, 880 * boost);
      setTimeout(() => playTone(880 * boost, 'triangle', 0.16, 0.11, 1175 * boost), 65);
    },
    merge: (combo = 1) => {
      const boost = Math.min(1.45, 1 + combo * 0.045);
      playTone(466 * boost, 'triangle', 0.11, 0.13, 698 * boost);
      setTimeout(() => playTone(698 * boost, 'sine', 0.18, 0.12, 1046 * boost), 75);
    },
    shield: (combo = 1) => {
      const boost = Math.min(1.35, 1 + combo * 0.04);
      playTone(150, 'sawtooth', 0.14, 0.12, 70);
      setTimeout(() => playTone(523 * boost, 'triangle', 0.14, 0.12, 1046 * boost), 60);
      setTimeout(() => playTone(784 * boost, 'sine', 0.18, 0.1, 1318 * boost), 120);
    },
    wrong: () => {
      playTone(195, 'sawtooth', 0.16, 0.12, 125);
      setTimeout(() => playTone(140, 'square', 0.18, 0.08, 98), 85);
    },
    nudge: () => {
      playTone(440, 'sine', 0.14, 0.06, 523);
      setTimeout(() => playTone(523, 'sine', 0.18, 0.05), 110);
    },
    win: () => [523, 659, 784, 1046, 1318].forEach((f, i) => setTimeout(() => playTone(f, 'triangle', 0.24, 0.12), i * 85))
  };

  /* =========================================================================
     0.5 THREE.JS 3D RAY-TRACING SHADER & 3D PARTICLE SYSTEM (Open-Source Inspired)
     ========================================================================= */
  const threeFX = {
    active: false, pulse: 0, errFlash: 0, warp: 0,
    targetColor: [0.22, 0.74, 0.97], curColor: [0.22, 0.74, 0.97]
  };

  function trigger3DPulse(kind = 'pos') {
    if (kind === 'pos') { threeFX.pulse = 1.0; threeFX.warp = Math.min(2.6, threeFX.warp + 0.95); }
    else if (kind === 'neg') { threeFX.errFlash = 1.0; }
    else if (kind === 'click') { threeFX.pulse = Math.max(threeFX.pulse, 0.35); }
  }

  function set3DStageTheme(stageNum) {
    const map = {
      1: [0.22, 0.74, 0.97], // Electric Cyan
      2: [0.75, 0.52, 0.99], // Neon Violet
      3: [0.98, 0.44, 0.52]  // Molten Crimson
    };
    threeFX.targetColor = map[stageNum] || map[1];
  }

  function initThreeScene() {
    if (!window.THREE) return;
    try {
      const canvas = document.getElementById('threeBgCanvas');
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(window.innerWidth, window.innerHeight);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 200);
      camera.position.z = 26;

      // 1) Real-Time GLSL 3D Raymarching / Ray-Traced Reflective Energy Core Backdrop
      const rayUniforms = {
        uTime: { value: 0 },
        uRes: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
        uAccent: { value: new THREE.Vector3(0.22, 0.74, 0.97) },
        uPulse: { value: 0 },
        uErr: { value: 0 }
      };
      const rayMat = new THREE.ShaderMaterial({
        uniforms: rayUniforms,
        depthWrite: false,
        vertexShader: `
          varying vec2 vUv;
          void main() { vUv = uv; gl_Position = vec4(position.xy, 0.999, 1.0); }
        `,
        fragmentShader: `
          precision mediump float;
          uniform float uTime, uPulse, uErr;
          uniform vec2 uRes;
          uniform vec3 uAccent;
          varying vec2 vUv;

          // Signed Distance Field for Ray-Traced Energy Sphere + Orbiting Torus
          float sdSphere(vec3 p, float r) { return length(p) - r; }
          float sdTorus(vec3 p, vec2 t) {
            vec2 q = vec2(length(p.xz) - t.x, p.y);
            return length(q) - t.y;
          }
          mat2 rot(float a) { float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }

          float mapScene(vec3 p) {
            vec3 q = p;
            q.xz *= rot(uTime * 0.25);
            q.xy *= rot(uTime * 0.18);
            float sphere = sdSphere(q, 1.05 + 0.12 * sin(uTime * 2.0) + uPulse * 0.28);
            float torus1 = sdTorus(q, vec2(1.95, 0.08 + uPulse * 0.04));
            vec3 q2 = q; q2.yz *= rot(1.57);
            float torus2 = sdTorus(q2, vec2(2.35, 0.06));
            return min(sphere, min(torus1, torus2));
          }

          vec3 calcNormal(vec3 p) {
            vec2 e = vec2(0.005, -0.005);
            return normalize(e.xyy*mapScene(p+e.xyy) + e.yyx*mapScene(p+e.yyx) + e.yxy*mapScene(p+e.yxy) + e.xxx*mapScene(p+e.xxx));
          }

          void main() {
            vec2 uv = (gl_FragCoord.xy - 0.5 * uRes.xy) / min(uRes.x, uRes.y);
            vec3 ro = vec3(0.0, 0.0, 5.4);
            vec3 rd = normalize(vec3(uv, -1.35));

            // Deep space gradient + volumetric horizon glow
            vec3 col = mix(vec3(0.02, 0.03, 0.09), vec3(0.05, 0.08, 0.18), 0.5 + 0.5 * uv.y);
            float radialGlow = exp(-length(uv) * 2.1);
            col += uAccent * radialGlow * (0.22 + uPulse * 0.32);

            // Raymarching loop (real-time 3D ray-traced lighting & Fresnel reflection)
            float t = 0.0;
            float glowAccum = 0.0;
            bool hit = false;
            for (int i = 0; i < 36; i++) {
              vec3 p = ro + rd * t;
              float d = mapScene(p);
              glowAccum += 0.014 / (abs(d) + 0.08);
              if (d < 0.008) { hit = true; break; }
              if (t > 12.0) break;
              t += d * 0.85;
            }
            if (hit) {
              vec3 p = ro + rd * t;
              vec3 n = calcNormal(p);
              vec3 lightDir = normalize(vec3(2.5, 3.0, 4.0));
              float diff = max(dot(n, lightDir), 0.0);
              float spec = pow(max(dot(reflect(-lightDir, n), -rd), 0.0), 28.0);
              float fresnel = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
              col += uAccent * (diff * 0.35 + fresnel * 0.85) + vec3(1.0, 0.95, 0.85) * spec * 0.7;
            }
            // Expanding ray-traced shockwave ring on hits
            float ringDist = abs(length(uv) - (1.05 - uPulse) * 1.15);
            float shockwave = exp(-ringDist * 26.0) * uPulse * 0.9;
            vec3 chroma = vec3(uAccent.r + 0.25 * sin(uTime * 1.7), uAccent.g, uAccent.b + 0.2 * cos(uTime * 1.3));
            col += chroma * glowAccum * (0.18 + uPulse * 0.24) + vec3(1.0, 0.9, 0.55) * shockwave;
            // Error crimson pulse
            col = mix(col, vec3(0.85, 0.08, 0.24), uErr * 0.42);
            gl_FragColor = vec4(col, 1.0);
          }
        `
      });
      const bgQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), rayMat);
      bgQuad.frustumCulled = false;
      scene.add(bgQuad);

      // 2) 3D GPU Particle Galaxy System (1,100 orbiting glowing particles)
      const pCount = 1600;
      const pGeo = new THREE.BufferGeometry();
      const positions = new Float32Array(pCount * 3);
      const colors = new Float32Array(pCount * 3);
      for (let i = 0; i < pCount; i++) {
        const radius = 6 + Math.random() * 34;
        const theta = Math.random() * Math.PI * 2;
        const phi = (Math.random() - 0.5) * Math.PI;
        positions[i * 3] = radius * Math.cos(theta) * Math.cos(phi);
        positions[i * 3 + 1] = radius * Math.sin(phi) * 0.7;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 48;
        const tint = Math.random();
        colors[i * 3] = tint > 0.5 ? 0.45 : 0.85;
        colors[i * 3 + 1] = tint > 0.5 ? 0.82 : 0.65;
        colors[i * 3 + 2] = 1.0;
      }
      pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      pGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const pMat = new THREE.PointsMaterial({
        size: 0.24, vertexColors: true, transparent: true, opacity: 0.82,
        blending: THREE.AdditiveBlending, depthWrite: false
      });
      const starField = new THREE.Points(pGeo, pMat);
      scene.add(starField);

      // 3) 3D Wireframe Crystal Icosahedron orbiting behind board
      const icoGeo = new THREE.IcosahedronGeometry(7.2, 1);
      const icoMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8, wireframe: true, transparent: true, opacity: 0.14
      });
      const icoMesh = new THREE.Mesh(icoGeo, icoMat);
      scene.add(icoMesh);

      // 4) 3D Perspective Neon Cyber-Grid Floor & Ceiling for dramatic depth
      const gridFloor = new THREE.GridHelper(110, 36, 0x38bdf8, 0x1e3a8a);
      gridFloor.position.y = -11.5;
      gridFloor.material.transparent = true;
      gridFloor.material.opacity = 0.28;
      scene.add(gridFloor);

      const gridCeil = new THREE.GridHelper(110, 36, 0xc084fc, 0x3b0764);
      gridCeil.position.y = 11.5;
      gridCeil.material.transparent = true;
      gridCeil.material.opacity = 0.16;
      scene.add(gridCeil);

      // Interactive 3D Parallax on pointer move
      let mouseX = 0, mouseY = 0;
      window.addEventListener('pointermove', e => {
        mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
        mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
      });

      threeFX.active = true;
      window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
        rayUniforms.uRes.value.set(window.innerWidth, window.innerHeight);
      });

      const clock = new THREE.Clock();
      function animate3D() {
        const dt = Math.min(0.05, clock.getDelta());
        rayUniforms.uTime.value += dt * (1 + threeFX.warp * 0.65);
        threeFX.pulse = Math.max(0, threeFX.pulse - dt * 2.2);
        threeFX.errFlash = Math.max(0, threeFX.errFlash - dt * 2.5);
        threeFX.warp = Math.max(0, threeFX.warp - dt * 1.6);

        for (let k = 0; k < 3; k++) {
          threeFX.curColor[k] += (threeFX.targetColor[k] - threeFX.curColor[k]) * 0.06;
        }
        rayUniforms.uAccent.value.set(...threeFX.curColor);
        rayUniforms.uPulse.value = threeFX.pulse;
        rayUniforms.uErr.value = threeFX.errFlash;

        // Move particles forward for 3D warp feel
        const posAttr = pGeo.attributes.position;
        const speedZ = 3.2 + threeFX.warp * 18.0;
        for (let i = 0; i < pCount; i++) {
          let z = posAttr.getZ(i) + speedZ * dt;
          if (z > 24) z = -24;
          posAttr.setZ(i, z);
        }
        posAttr.needsUpdate = true;
        starField.rotation.z += dt * (0.04 + threeFX.warp * 0.12);

        icoMesh.rotation.x += dt * (0.12 + threeFX.warp * 0.35);
        icoMesh.rotation.y += dt * (0.18 + threeFX.warp * 0.45);
        icoMat.color.setRGB(...threeFX.curColor);
        icoMat.opacity = 0.16 + threeFX.pulse * 0.28;

        // Scroll neon cyber-grids forward + smooth 3D parallax
        const gridStep = (rayUniforms.uTime.value * 2.4) % (110 / 36);
        gridFloor.position.z = gridStep;
        gridCeil.position.z = gridStep;
        camera.position.x += (mouseX * 2.4 - camera.position.x) * 0.045;
        camera.position.y += (-mouseY * 1.6 - camera.position.y) * 0.045;
        camera.lookAt(0, 0, 0);

        renderer.render(scene, camera);
        requestAnimationFrame(animate3D);
      }
      animate3D();
    } catch (e) { /* graceful fallback if WebGL unavailable */ }
  }

  /* =========================================================================
     0.6 ACTION & IDLE FEEDBACK ENGINE (Positive / Negative / Encouragement / Motivation)
     ========================================================================= */
  const PRAISE_LINES = [
    '⚡ 太俐落了！數學直覺滿分！',
    '🔥 漂亮！這一步抓得超準！',
    '🌟 精彩秒殺！思路非常清晰！',
    '💎 完美命中！繼續保持這股節奏！',
    '🚀 勢不可擋！你已經完全掌握規律！'
  ];
  const COMBO_LINES = [
    '🔥 連擊升溫！越算越順手！',
    '⚡ 雷霆連擊！全場能量飆升！',
    '👑 連擊大師！無人能擋的推導力！'
  ];
  const ENCOURAGE_LINES = [
    '💪 沒關係！踩過一次坑就永遠記住！',
    '🌱 差一點點！看清提示再試一次一定過！',
    '🧭 很接近了！換個角度觀察底數與指數！',
    '✨ 別氣餒！每個高手都是從排錯練出來的！'
  ];
  const IDLE_NUDGE_LINES = [
    '🌟 別急，先鎖定最有把握的算式，想好就出手！',
    '💡 思考中嗎？需要靈感可以點下方「提示」喔！',
    '🧭 試著先看底數大小或特殊值 0、1、2！'
  ];

  let calloutTimer = null;
  let feedbackTimer = null;
  let lastActionTime = performance.now();
  let idleStage = 0; // 0 = active, 1 = 8s gentle nudge, 2 = 16s hint glow

  function recordUserAction() {
    lastActionTime = performance.now();
    if (idleStage > 0) {
      idleStage = 0;
      const sf = document.getElementById('screenFeedback');
      if (sf && sf.classList.contains('fb-idle')) sf.className = '';
    }
  }

  function showCallout(text, kind = 'pos', duration = 1800) {
    const el = document.getElementById('fxCallout');
    if (!el) return;
    el.textContent = text;
    el.className = `show ${kind}`;
    clearTimeout(calloutTimer);
    calloutTimer = setTimeout(() => el.classList.remove('show'), duration);
  }

  function flashScreen(kind = 'pos', duration = 420) {
    const sf = document.getElementById('screenFeedback');
    if (!sf) return;
    sf.className = `fb-${kind}`;
    clearTimeout(feedbackTimer);
    if (kind !== 'idle') {
      feedbackTimer = setTimeout(() => { sf.className = ''; }, duration);
    }
  }

  function triggerPositiveFeedback(pts) {
    recordUserAction();
    trigger3DPulse('pos');
    flashScreen('pos', 360);
    const mult = getComboMult();
    let msg;
    if (state.combo >= 6) msg = `${COMBO_LINES[2]} (+${pts}・x${mult.toFixed(1)})`;
    else if (state.combo >= 3) msg = `${COMBO_LINES[1]} (+${pts}・x${mult.toFixed(1)})`;
    else msg = `${PRAISE_LINES[Math.floor(Math.random() * PRAISE_LINES.length)]} (+${pts})`;
    showCallout(msg, 'pos', 1750);
    const pop = document.createElement('div');
    pop.className = 'float-score';
    pop.textContent = `+${pts}` + (mult > 1 ? ` x${mult.toFixed(1)}` : '');
    pop.style.left = `${lastPtrX}px`;
    pop.style.top = `${Math.max(80, lastPtrY - 16)}px`;
    document.body.appendChild(pop);
    setTimeout(() => pop.remove(), 880);
  }

  function triggerNegativeFeedback() {
    recordUserAction();
    trigger3DPulse('neg');
    flashScreen('neg', 520);
    const shell = document.getElementById('appShell');
    if (shell) {
      shell.classList.remove('shell-recoil');
      void shell.offsetWidth;
      shell.classList.add('shell-recoil');
    }
    const enc = ENCOURAGE_LINES[Math.floor(Math.random() * ENCOURAGE_LINES.length)];
    showCallout(enc, 'neg', 2200);
  }

  // Idle monitor (treats waiting too long as an active game event!)
  setInterval(() => {
    if (document.getElementById('modalBackdrop').classList.contains('open')) return;
    const elapsed = (performance.now() - lastActionTime) / 1000;
    if (elapsed >= 8 && idleStage === 0) {
      idleStage = 1;
      SFX.nudge();
      flashScreen('idle');
      const line = IDLE_NUDGE_LINES[Math.floor(Math.random() * IDLE_NUDGE_LINES.length)];
      showCallout(line, 'idle', 2800);
    } else if (elapsed >= 16 && idleStage === 1) {
      idleStage = 2;
      SFX.nudge();
      showCallout('💡 超過 16 秒未出手！已為你閃爍提示按鈕，勇敢點下去！', 'idle', 3000);
      const hintBtn = document.querySelector('#controlsGrid .ctrl-btn');
      if (hintBtn) hintBtn.classList.add('hint-glow');
    }
  }, 1000);

  /* =========================================================================
     1. NATIVE MATHML RENDERER (Browser Standard Equivalent of Word OMML)
     ========================================================================= */
  function escXml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function tokenizeLatex(src) {
    const tokens = [];
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '\\') {
        if (i + 1 < src.length && /[;,:! ]/.test(src[i + 1])) {
          tokens.push({ type: 'space', val: src[i + 1] });
          i += 2; continue;
        }
        let j = i + 1;
        while (j < src.length && /[a-zA-Z]/.test(src[j])) j++;
        const cmd = src.slice(i + 1, j);
        if (cmd === 'text') {
          while (j < src.length && /\s/.test(src[j])) j++;
          if (src[j] === '{') {
            let depth = 0, k = j;
            while (k < src.length) {
              if (src[k] === '{') depth++;
              else if (src[k] === '}') { depth--; if (depth === 0) break; }
              k++;
            }
            tokens.push({ type: 'text', val: src.slice(j + 1, k) });
            i = k + 1; continue;
          }
        }
        tokens.push({ type: 'cmd', val: cmd });
        i = j; continue;
      }
      if (ch === '{' || ch === '}' || ch === '[' || ch === ']' || ch === '^' || ch === '_') {
        tokens.push({ type: 'sym', val: ch });
        i++; continue;
      }
      if (/[0-9]/.test(ch)) {
        let j = i;
        while (j < src.length && /[0-9.]/.test(src[j])) j++;
        tokens.push({ type: 'num', val: src.slice(i, j) });
        i = j; continue;
      }
      if (/[a-zA-Z]/.test(ch)) {
        tokens.push({ type: 'id', val: ch });
        i++; continue;
      }
      tokens.push({ type: 'op', val: ch });
      i++;
    }
    return tokens;
  }

  function parseMathML(tokens) {
    let pos = 0;

    function parseGroup() {
      if (pos >= tokens.length) return '<mrow></mrow>';
      if (tokens[pos].type === 'sym' && tokens[pos].val === '{') {
        pos++;
        const parts = [];
        while (pos < tokens.length && !(tokens[pos].type === 'sym' && tokens[pos].val === '}')) {
          parts.push(parseItem());
        }
        if (pos < tokens.length && tokens[pos].val === '}') pos++;
        return parts.length === 1 ? parts[0] : `<mrow>${parts.join('')}</mrow>`;
      }
      return parseAtom();
    }

    function parseBracketOpt() {
      if (pos < tokens.length && tokens[pos].type === 'sym' && tokens[pos].val === '[') {
        pos++;
        const parts = [];
        while (pos < tokens.length && !(tokens[pos].type === 'sym' && tokens[pos].val === ']')) {
          parts.push(parseItem());
        }
        if (pos < tokens.length && tokens[pos].val === ']') pos++;
        return parts.length === 1 ? parts[0] : `<mrow>${parts.join('')}</mrow>`;
      }
      return null;
    }

    function isCloseDelim(tok, closeCh) {
      if (!tok) return false;
      if ((tok.type === 'op' || tok.type === 'sym') && (tok.val === closeCh || (openIsInterval(closeCh) && (tok.val === ']' || tok.val === ')')))) return true;
      if (tok.type === 'cmd' && (tok.val === 'right' || tok.val === 'big') && pos + 1 < tokens.length && tokens[pos + 1].val === closeCh) return true;
      return false;
    }
    function openIsInterval(ch) { return ch === ')' || ch === ']'; }

    function parseDelimited(openCh, closeCh) {
      const inner = [];
      let actualClose = closeCh;
      while (pos < tokens.length && !isCloseDelim(tokens[pos], closeCh)) {
        inner.push(parseItem());
      }
      if (pos < tokens.length) {
        if (tokens[pos].type === 'cmd' && (tokens[pos].val === 'right' || tokens[pos].val === 'big')) {
          actualClose = tokens[pos + 1].val;
          pos += 2;
        } else {
          actualClose = tokens[pos].val;
          pos += 1;
        }
      }
      return `<mrow><mo stretchy="true">${escXml(openCh)}</mo>${inner.join('')}<mo stretchy="true">${escXml(actualClose)}</mo></mrow>`;
    }

    function parseAtom() {
      if (pos >= tokens.length) return '';
      const t = tokens[pos++];
      if (t.type === 'space') return '<mspace width="0.28em"/>';
      if (t.type === 'text') return `<mtext>${escXml(t.val)}</mtext>`;
      if (t.type === 'num') return `<mn>${escXml(t.val)}</mn>`;
      if (t.type === 'id') return `<mi>${escXml(t.val)}</mi>`;
      if (t.type === 'op') {
        if (t.val === '(') return parseDelimited('(', ')');
        return `<mo>${escXml(t.val)}</mo>`;
      }
      if (t.type === 'sym') {
        if (t.val === '{') {
          pos--;
          return parseGroup();
        }
        if (t.val === '[') return parseDelimited('[', ']');
        return `<mo>${escXml(t.val)}</mo>`;
      }
      if (t.type === 'cmd') {
        const c = t.val;
        if (c === 'frac') {
          const num = parseGroup();
          const den = parseGroup();
          return `<mfrac>${num}${den}</mfrac>`;
        }
        if (c === 'sqrt') {
          const opt = parseBracketOpt();
          const body = parseGroup();
          return opt ? `<mroot>${body}${opt}</mroot>` : `<msqrt>${body}</msqrt>`;
        }
        if (c === 'left') {
          if (pos < tokens.length) {
            const openCh = tokens[pos++].val;
            const inner = [];
            let closeCh = openCh === '(' ? ')' : (openCh === '[' ? ']' : openCh);
            while (pos < tokens.length) {
              if (tokens[pos].type === 'cmd' && tokens[pos].val === 'right') {
                pos++;
                if (pos < tokens.length) closeCh = tokens[pos++].val;
                break;
              }
              inner.push(parseItem());
            }
            return `<mrow><mo stretchy="true">${escXml(openCh)}</mo>${inner.join('')}<mo stretchy="true">${escXml(closeCh)}</mo></mrow>`;
          }
          return '';
        }
        if (c === 'big') {
          if (pos < tokens.length) {
            const d = tokens[pos++];
            if (d.val === '(') return parseDelimited('(', ')');
            if (d.val === '[') return parseDelimited('[', ']');
            return `<mo stretchy="true">${escXml(d.val)}</mo>`;
          }
          return '';
        }
        if (c === 'right') {
          if (pos < tokens.length) {
            const d = tokens[pos++];
            return `<mo stretchy="true">${escXml(d.val)}</mo>`;
          }
          return '';
        }
        if (c === 'mathbb') {
          const body = parseGroup();
          const bbMap = { N: 'ℕ', Z: 'ℤ', Q: 'ℚ', R: 'ℝ' };
          const plain = body.replace(/<[^>]+>/g, '').trim();
          return `<mi mathvariant="double-struck">${bbMap[plain] || escXml(plain)}</mi>`;
        }
        const fnMap = { log: 'log', lg: 'lg', ln: 'ln' };
        if (fnMap[c]) return `<mi mathvariant="normal">${fnMap[c]}</mi>`;
        const symMap = {
          pi: '<mi>π</mi>', cdot: '<mo>·</mo>', times: '<mo>×</mo>', pm: '<mo>±</mo>',
          ge: '<mo>≥</mo>', le: '<mo>≤</mo>', neq: '<mo>≠</mo>', ne: '<mo>≠</mo>',
          Rightarrow: '<mo>⇒</mo>', Leftrightarrow: '<mo>⇔</mo>', iff: '<mo>⇔</mo>',
          infty: '<mi>∞</mi>', approx: '<mo>≈</mo>',
          in: '<mo>∈</mo>', notin: '<mo>∉</mo>',
          subseteq: '<mo>⊆</mo>', subsetneqq: '<mo>⫋</mo>',
          cap: '<mo>∩</mo>', cup: '<mo>∪</mo>',
          varnothing: '<mi>∅</mi>', forall: '<mo>∀</mo>', exists: '<mo>∃</mo>',
          neg: '<mo>¬</mo>', Delta: '<mi>Δ</mi>', alpha: '<mi>α</mi>',
          complement: '<mo>∁</mo>', mid: '<mo>|</mo>', dots: '<mo>…</mo>'
        };
        if (symMap[c]) return symMap[c];
        return `<mi>${escXml(c)}</mi>`;
      }
      return '';
    }

    function parseItem() {
      let base = parseAtom();
      let sub = null, sup = null;
      while (pos < tokens.length && tokens[pos].type === 'sym' && (tokens[pos].val === '^' || tokens[pos].val === '_')) {
        const kind = tokens[pos++].val;
        const arg = parseGroup();
        if (kind === '_') sub = arg;
        else sup = arg;
      }
      if (sub && sup) return `<msubsup>${base}${sub}${sup}</msubsup>`;
      if (sub) return `<msub>${base}${sub}</msub>`;
      if (sup) return `<msup>${base}${sup}</msup>`;
      return base;
    }

    const out = [];
    while (pos < tokens.length) out.push(parseItem());
    return out.join('');
  }

  function renderMath(latex) {
    const inner = parseMathML(tokenizeLatex(latex));
    return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><mrow>${inner}</mrow></math>`;
  }

  function renderInlineText(str) {
    return String(str).replace(/\$([^$]+)\$/g, (_, tex) => renderMath(tex));
  }

  /* =========================================================================
     2. AUTHENTIC QUESTION POOLS (Grounded in 2627-4CD-T3 116 Atomic Steps)
     ========================================================================= */
  const SKILLS = [
    '集合與常用數集', '邏輯與量詞否定', '不等式與基本不等式',
    '二次方程與二次不等式', '函數性質與奇偶單調', '冪函數與根式指數冪', '指對函數與反函數'
  ];

  // Stage 1: 公式等值連連看（源自 4CD 高一文 100 題通用公式與符號母題，20 組池每局抽 8 組）
  const S1_PAIRS = [
    { ids: ['F001', 'F002'], val: 'N', a: '\\text{自然數集}', b: '\\mathbb{N}', skill: '集合與常用數集' },
    { ids: ['F003', 'F005'], val: 'Z', a: '\\text{整數集}', b: '\\mathbb{Z}', skill: '集合與常用數集' },
    { ids: ['F003b', 'F005b'], val: 'Q', a: '\\text{有理數集}', b: '\\mathbb{Q}', skill: '集合與常用數集' },
    { ids: ['F008'], val: '2^n', a: 'n\\text{元集合子集數}', b: '2^n', skill: '集合與常用數集' },
    { ids: ['F009'], val: '2^n-1', a: 'n\\text{元真子集數}', b: '2^n - 1', skill: '集合與常用數集' },
    { ids: ['F028'], val: 'diffsq', a: 'a^2 - b^2', b: '(a+b)(a-b)', skill: '不等式與基本不等式' },
    { ids: ['F033'], val: 'min2', a: 'x+\\frac{1}{x}\\;\\text{最小值}', b: '2', skill: '不等式與基本不等式' },
    { ids: ['F034'], val: 'delta', a: '\\text{判別式}\\;\\Delta', b: 'b^2 - 4ac', skill: '二次方程與二次不等式' },
    { ids: ['F036'], val: 'vieta_sum', a: 'x_1 + x_2', b: '-\\frac{b}{a}', skill: '二次方程與二次不等式' },
    { ids: ['F037'], val: 'vieta_prod', a: 'x_1 x_2', b: '\\frac{c}{a}', skill: '二次方程與二次不等式' },
    { ids: ['F057'], val: 'axis', a: '\\text{拋物線對稱軸}', b: 'x=-\\frac{b}{2a}', skill: '二次方程與二次不等式' },
    { ids: ['F049'], val: 'abs_a', a: '\\sqrt{a^2}', b: '|a|', skill: '冪函數與根式指數冪' },
    { ids: ['F070'], val: 'one_pow0', a: 'a^0\\;(a\\ne 0)', b: '1', skill: '冪函數與根式指數冪' },
    { ids: ['F072'], val: 'neg_pow', a: 'a^{-p}', b: '\\frac{1}{a^p}', skill: '冪函數與根式指數冪' },
    { ids: ['F074'], val: 'frac_pow', a: 'a^{\\frac{m}{n}}', b: '\\sqrt[n]{a^m}', skill: '冪函數與根式指數冪' },
    { ids: ['F075'], val: 'mul_pow', a: 'a^m \\cdot a^n', b: 'a^{m+n}', skill: '冪函數與根式指數冪' },
    { ids: ['F077'], val: 'pow_pow', a: '(a^m)^n', b: 'a^{mn}', skill: '冪函數與根式指數冪' },
    { ids: ['F086'], val: 'log1', a: '\\log_a 1', b: '0', skill: '指對函數與反函數' },
    { ids: ['F089'], val: 'log_mul', a: '\\log_a(MN)', b: '\\log_a M + \\log_a N', skill: '指對函數與反函數' },
    { ids: ['F093'], val: 'change_base', a: '\\log_a b', b: '\\frac{\\lg b}{\\lg a}', skill: '指對函數與反函數' },
    { ids: ['F094'], val: 'log_inv', a: '\\frac{1}{\\log_a b}', b: '\\log_b a', skill: '指對函數與反函數' },
    { ids: ['F092'], val: 'lg10', a: '\\lg 2 + \\lg 5', b: '\\lg 10', skill: '指對函數與反函數' }
  ];

  // Stage 2: 通用公式與規律滾動傳送帶（8 組核心錨點 × 3 連擊消除）
  const S2_ANCHORS = [
    {
      category: '大測一', skill: '集合與常用數集',
      anchorTex: '\\text{集合與空集規律}',
      tip: '選出 3 條「正確的集合與空集通用規律」！',
      targets: [
        { id: 'F004', tex: '0\\in\\mathbb{N}\\text{ 且 }0\\notin\\mathbb{N}^*', okMsg: '自然數集含 $0$，正整數集不含 $0$！' },
        { id: 'F014', tex: 'A \\cap \\varnothing = \\varnothing', okMsg: '任何集合與空集的交集都是空集！' },
        { id: 'F015', tex: 'A \\cup (\\complement_U A) = U', okMsg: '集合與補集之並等於全集 $U$！' }
      ],
      decoys: [
        { tex: 'A \\cup \\varnothing = \\varnothing', errMsg: '$A \\cup \\varnothing = A$，並集取大！' },
        { tex: '0 \\in \\mathbb{N}^*', errMsg: '正整數集 $\\mathbb{N}^*$ 不包含 $0$！' },
        { tex: 'A \\cap (\\complement_U A) = U', errMsg: '集合與補集的交集應為空集 $\\varnothing$！' },
        { tex: '\\varnothing \\in \\{0\\}', errMsg: '空集是子集 $\\varnothing \\subseteq \\{0\\}$，不是元素！' }
      ]
    },
    {
      category: '大測一', skill: '邏輯與量詞否定',
      anchorTex: '\\text{邏輯與量詞否定}',
      tip: '選出 3 條「正確的充分必要與否定規律」！',
      targets: [
        { id: 'F017', tex: 'p\\Rightarrow q:\\; p\\text{充分}', okMsg: '口訣：「尾充分、頭必要」！' },
        { id: 'F022', tex: '\\neg(\\forall x,p) \\iff \\exists x,\\neg p', okMsg: '全稱命題否定：改量詞，否結論！' },
        { id: 'F024', tex: '\\text{「}>\\text{」的否定是「}\\le\\text{」}', okMsg: '大於的否定必含等號，為 $\\le$！' }
      ],
      decoys: [
        { tex: 'p\\Rightarrow q:\\; p\\text{必要}', errMsg: '尾充分、頭必要，$p$ 是充分條件！' },
        { tex: '\\neg(\\forall x,p) \\iff \\forall x,\\neg p', errMsg: '忘記改量詞了！$\\forall$ 須改為 $\\exists$！' },
        { tex: '\\text{「}>\\text{」的否定是「}<\\text{」}', errMsg: '漏了等號！大於的否定是 $\\le$！' },
        { tex: '\\text{大範圍推小範圍}', errMsg: '錯！正確規律是「小範圍推大範圍」！' }
      ]
    },
    {
      category: '大測一', skill: '不等式與基本不等式',
      anchorTex: '\\text{基本不等式規律}',
      tip: '選出 3 條「正確的不等式與均值公式」（$a,b>0$）！',
      targets: [
        { id: 'F031', tex: '\\frac{a+b}{2} \\ge \\sqrt{ab}', okMsg: '算術平均數大於等於幾何平均數！' },
        { id: 'F032', tex: 'a+b\\ge 2\\sqrt{ab}\\;\\text{當}a=b\\text{取等}', okMsg: '一正、二定、三相等（$a=b$）！' },
        { id: 'F027', tex: 'a>b,\\;c<0 \\Rightarrow ac<bc', okMsg: '不等式兩邊同乘負數須反轉不等號！' }
      ],
      decoys: [
        { tex: '\\frac{a+b}{2} \\le \\sqrt{ab}', errMsg: '方向反了！算術平均 $\\ge$ 幾何平均！' },
        { tex: 'a>b,\\;c<0 \\Rightarrow ac>bc', errMsg: '乘以負數忘記變號了！' },
        { tex: 'a+b \\ge 2\\sqrt{ab}\\;\\text{當}ab=1\\text{取等}', errMsg: '取等充要條件是 $a=b$！' },
        { tex: '(a-b)^2 = a^2 - b^2', errMsg: '漏了交叉項 $-2ab$！' }
      ]
    },
    {
      category: '大測二', skill: '二次方程與二次不等式',
      anchorTex: '\\text{二次不等式口訣}',
      tip: '選出 3 條「正確的二次不等式與恆成立規律」（$x_1<x_2$）！',
      targets: [
        { id: 'F040', tex: '(x-x_1)(x-x_2)<0 \\Rightarrow (x_1,x_2)', okMsg: '首項為正：小於取中間！' },
        { id: 'F041', tex: '(x-x_1)(x-x_2)>0 \\Rightarrow \\text{取兩邊}', okMsg: '首項為正：大於取兩邊！' },
        { id: 'F043', tex: 'ax^2+bx+c>0\\text{恆成立}: a>0,\\Delta<0', okMsg: '開口向上且與 $x$ 軸無交點！' }
      ],
      decoys: [
        { tex: '(x-x_1)(x-x_2)<0 \\Rightarrow \\text{取兩邊}', errMsg: '背反了！小於取中間，大於取兩邊！' },
        { tex: 'ax^2+bx+c>0\\text{恆成立}: a>0,\\Delta>0', errMsg: '$\\Delta>0$ 會穿過 $x$ 軸，無法恆正！' },
        { tex: '(x-a)^2>0 \\Rightarrow x\\in\\mathbb{R}', errMsg: '須挖去 $x=a$，應為 $x\\ne a$！' },
        { tex: '\\Delta=0 \\Rightarrow \\text{無實根}', errMsg: '$\\Delta=0$ 有 1 個交點（兩等根）！' }
      ]
    },
    {
      category: '大測二', skill: '函數性質與奇偶單調',
      anchorTex: '\\text{定義域與奇偶單調}',
      tip: '選出 3 條「正確的函數定義域與奇偶性規律」！',
      targets: [
        { id: 'F047', tex: '\\sqrt{g(x)} \\Rightarrow g(x)\\ge 0', okMsg: '偶次根式被開方數非負！' },
        { id: 'F060', tex: 'f(-x)=f(x) \\Rightarrow \\text{偶函數}', okMsg: '偶函數圖像關於 $y$ 軸對稱！' },
        { id: 'F063', tex: '\\text{對稱區間單調性：奇同偶反}', okMsg: '奇函數單調性相同，偶函數相反！' }
      ],
      decoys: [
        { tex: '\\sqrt{g(x)} \\Rightarrow g(x)>0', errMsg: '偶次根式可等於 $0$，應為 $g(x)\\ge 0$！' },
        { tex: 'f(-x)=-f(x) \\Rightarrow \\text{偶函數}', errMsg: '負號提出來是奇函數，不是偶函數！' },
        { tex: '\\text{對稱區間單調性：奇反偶同}', errMsg: '記反了！正確口訣是「奇同偶反」！' },
        { tex: '\\text{多段增區間用}\\cup\\text{連接}', errMsg: '切忌用 $\\cup$，須用「和」或逗號分隔！' }
      ]
    },
    {
      category: '大測二', skill: '冪函數與根式指數冪',
      anchorTex: '\\text{冪函數與根式}',
      tip: '選出 3 條「正確的冪函數與根式性質」！',
      targets: [
        { id: 'F065', tex: 'y=x^\\alpha\\text{ 必過定點 }(1,1)', okMsg: '因為 $1^\\alpha=1$ 恆成立！' },
        { id: 'F066', tex: '\\alpha>0 \\Rightarrow (0,+\\infty)\\text{遞增}', okMsg: '指數大於 $0$，第一象限單調遞增！' },
        { id: 'F050', tex: '\\sqrt[3]{a^3} = a', okMsg: '奇次方根保留原符號！' }
      ],
      decoys: [
        { tex: 'y=x^\\alpha\\text{ 必過定點 }(0,1)', errMsg: '$(0,1)$ 是指數函數定點，冪函數過 $(1,1)$！' },
        { tex: '\\alpha<0 \\Rightarrow (0,+\\infty)\\text{遞增}', errMsg: '$\\alpha<0$ 在第一象限單調遞減！' },
        { tex: '\\sqrt[4]{a^4} = a', errMsg: '偶次方根須加絕對值 $|a|$！' },
        { tex: 'y=2x^3\\text{ 是標準冪函數}', errMsg: '冪函數係數必須為 $1$！' }
      ]
    },
    {
      category: '大測三', skill: '指對函數與反函數',
      anchorTex: '\\text{指數函數 }y=a^x',
      tip: '選出 3 條「正確的指數函數通用性質」（$a>0, a\\ne 1$）！',
      targets: [
        { id: 'F080', tex: '\\text{值域為 }(0,+\\infty)', okMsg: '指數函數值恆為正數！' },
        { id: 'F081', tex: '\\text{必過定點 }(0,1)', okMsg: '因 $a^0=1$，必過 $(0,1)$！' },
        { id: 'F082', tex: 'a>1\\text{遞增},\\;0<a<1\\text{遞減}', okMsg: '底數大於 $1$ 上升，在 $(0,1)$ 下降！' }
      ],
      decoys: [
        { tex: '\\text{必過定點 }(1,0)', errMsg: '$(1,0)$ 是對數函數的定點！' },
        { tex: '\\text{值域為 }\\mathbb{R}', errMsg: '指數函數恆大於 $0$，值域為 $(0,+\\infty)$！' },
        { tex: 'a>0\\text{遞增},\\;a<0\\text{遞減}', errMsg: '底數分界點是 $1$，不是 $0$！' },
        { tex: '\\text{底數可為 }a=1', errMsg: '規定底數 $a>0$ 且 $a\\ne 1$！' }
      ]
    },
    {
      category: '大測三', skill: '指對函數與反函數',
      anchorTex: '\\text{對數函數與反函數}',
      tip: '選出 3 條「正確的對數函數與反函數性質」！',
      targets: [
        { id: 'F095', tex: '\\text{定義域 }(0,+\\infty),\\text{值域 }\\mathbb{R}', okMsg: '與指數函數定義域、值域剛好互換！' },
        { id: 'F096', tex: 'y=\\log_a x\\text{ 必過 }(1,0)', okMsg: '因 $\\log_a 1=0$，必過 $(1,0)$！' },
        { id: 'F100', tex: '\\text{反函數圖像關於 }y=x\\text{ 對稱}', okMsg: '同底指對函數關於直線 $y=x$ 對稱！' }
      ],
      decoys: [
        { tex: 'y=\\log_a x\\text{ 必過 }(0,1)', errMsg: '真數不可為 $0$，定點是 $(1,0)$！' },
        { tex: '\\text{反函數關於 }y\\text{ 軸對稱}', errMsg: '互為反函數關於直線 $y=x$ 對稱！' },
        { tex: '\\log_a(M+N)=\\log_a M+\\log_a N', errMsg: '真數相乘才變對數相加！' },
        { tex: '\\text{真數可滿足 }N\\ge 0', errMsg: '零和負數沒有對數，須 $N>0$！' }
      ]
    }
  ];

  // Stage 3: 公式綜合決戰時刻（大測一、大測二、大測三共 3 大 BOSS × 3 步公式鏈）
  const S2_FINAL_BOSSES = [
    {
      name: '決戰 1・大測一：集合邏輯與均值堡壘', skill: '不等式與基本不等式',
      steps: [
        {
          id: 'F016', eq: 'A \\subseteq B',
          q: '第 1 步：若 $A \\subseteq B$，依「交取小，並取大」求 $A\\cap B$ 與 $A\\cup B$：',
          ok: { tex: 'A\\cap B=A,\\; A\\cup B=B', msg: '交取小得 $A$，並取大得 $B$！' },
          decoys: [
            { tex: 'A\\cap B=B,\\; A\\cup B=A', msg: '反了！交取小、並取大！' },
            { tex: 'A\\cap B=\\varnothing,\\; A\\cup B=B', msg: '$A$ 在 $B$ 內，交集是 $A$ 非空集！' },
            { tex: 'A\\cap B=A,\\; A\\cup B=\\varnothing', msg: '並集應為較大的集合 $B$！' },
            { tex: 'A\\cap B=U,\\; A\\cup B=A', msg: '應為交取小 $A$、並取大 $B$！' }
          ]
        },
        {
          id: 'F023', eq: '\\exists x\\in M,\\; p(x)',
          q: '第 2 步：寫出此存在量詞命題的標準否定式：',
          ok: { tex: '\\forall x\\in M,\\; \\neg p(x)', msg: '「改量詞，否結論」：$\\exists$ 改 $\\forall$，$p(x)$ 改 $\\neg p(x)$！' },
          decoys: [
            { tex: '\\forall x\\in M,\\; p(x)', msg: '忘了否定結論 $p(x)$！' },
            { tex: '\\exists x\\in M,\\; \\neg p(x)', msg: '忘了把存在量詞 $\\exists$ 改為 $\\forall$！' },
            { tex: '\\exists x\\notin M,\\; \\neg p(x)', msg: '範圍 $x\\in M$ 不改變！' },
            { tex: '\\forall x\\notin M,\\; p(x)', msg: '只改量詞與否結論，不改範圍！' }
          ]
        },
        {
          id: 'F031b', eq: 'a>0,\\; b>0',
          q: '第 3 步：選出基本不等式（均值不等式）與取等條件的完整公式：',
          ok: { tex: 'a+b\\ge 2\\sqrt{ab}\\;(a=b\\text{取等})', msg: '大測一核心堡壘突破！' },
          decoys: [
            { tex: 'a+b\\le 2\\sqrt{ab}\\;(a=b\\text{取等})', msg: '不等號方向反了，應為 $\\ge$！' },
            { tex: 'a+b\\ge \\sqrt{ab}\\;(a=b\\text{取等})', msg: '漏了係數 $2$！' },
            { tex: 'a+b\\ge 2\\sqrt{ab}\\;(ab=1\\text{取等})', msg: '取等充要條件是 $a=b$！' },
            { tex: 'ab\\ge 2\\sqrt{a+b}', msg: '左右兩邊公式寫混了！' }
          ]
        }
      ]
    },
    {
      name: '決戰 2・大測二：二次與函數性質核心', skill: '函數性質與奇偶單調',
      steps: [
        {
          id: 'F035', eq: 'ax^2+bx+c=0\\;(a\\ne 0,\\;\\Delta\\ge 0)',
          q: '第 1 步：選出正確的一元二次方程求根公式：',
          ok: { tex: 'x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}', msg: '分子 $-b\\pm\\sqrt{\\Delta}$，分母 $2a$！' },
          decoys: [
            { tex: 'x=\\frac{b\\pm\\sqrt{b^2-4ac}}{2a}', msg: '分子漏了負號 $-b$！' },
            { tex: 'x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{a}', msg: '分母漏了係數 $2$，應為 $2a$！' },
            { tex: 'x=\\frac{-b\\pm\\sqrt{b^2+4ac}}{2a}', msg: '判別式是 $b^2-4ac$，不是加號！' },
            { tex: 'x=-\\frac{b}{2a}', msg: '這是對稱軸公式，不是求根公式！' }
          ]
        },
        {
          id: 'F058', eq: 'y=ax^2+bx+c\\;(a>0)',
          q: '第 2 步：開口向上時，該二次函數的單調遞增區間是：',
          ok: { tex: '\\left[-\\frac{b}{2a},+\\infty\\right)', msg: '開口向上：對稱軸右側單調遞增！' },
          decoys: [
            { tex: '\\left(-\\infty,-\\frac{b}{2a}\\right]', msg: '對稱軸左側是遞減區間！' },
            { tex: '\\left[\\frac{b}{2a},+\\infty\\right)', msg: '對稱軸漏了負號，應為 $-\\frac{b}{2a}$！' },
            { tex: '[0,+\\infty)', msg: '只有當 $b=0$ 時對稱軸才是 $0$！' },
            { tex: '\\mathbb{R}', msg: '二次函數不是在全體實數上單調！' }
          ]
        },
        {
          id: 'F062', eq: 'f(-x)=-f(x),\\; x=0\\text{有定義}',
          q: '第 3 步：奇函數在 $x=0$ 處有定義，其函數值與圖像對稱性必為：',
          ok: { tex: 'f(0)=0,\\;\\text{關於原點對稱}', msg: '大測二核心完美攻破！' },
          decoys: [
            { tex: 'f(0)=1,\\;\\text{關於原點對稱}', msg: '由 $f(0)=-f(0)$ 得 $f(0)=0$！' },
            { tex: 'f(0)=0,\\;\\text{關於}y\\text{軸對稱}', msg: '關於 $y$ 軸對稱的是偶函數！' },
            { tex: 'f(0)=0,\\;\\text{關於}x\\text{軸對稱}', msg: '奇函數關於原點對稱！' },
            { tex: 'f(0)=-1,\\;\\text{關於}y\\text{軸對稱}', msg: '應為 $f(0)=0$ 且關於原點對稱！' }
          ]
        }
      ]
    },
    {
      name: '決戰 3・大測三：指對反函數終極聖殿', skill: '指對函數與反函數',
      steps: [
        {
          id: 'F083', eq: 'a^b = N\\;(a>0,a\\ne 1,N>0)',
          q: '第 1 步：依「底數不變，指數與真數互換」化為對數式：',
          ok: { tex: 'b = \\log_a N', msg: '底數 $a$ 不變，指數 $b$ 單獨出來！' },
          decoys: [
            { tex: 'N = \\log_a b', msg: '指數與真數位置放反了！' },
            { tex: 'b = \\log_N a', msg: '底數 $a$ 不能變！' },
            { tex: 'a = \\log_b N', msg: '底數必須保持是 $a$！' },
            { tex: 'b = \\frac{\\lg a}{\\lg N}', msg: '應為 $\\frac{\\lg N}{\\lg a} = \\log_a N$！' }
          ]
        },
        {
          id: 'F090', eq: '\\log_a\\frac{M}{N}\\;(M>0,N>0)',
          q: '第 2 步：展開「商的對數」通用運算公式：',
          ok: { tex: '\\log_a M - \\log_a N', msg: '口訣：「商的對數等於對數的差」！' },
          decoys: [
            { tex: '\\frac{\\log_a M}{\\log_a N}', msg: '對數不能直接分子分母拆開！' },
            { tex: '\\log_a M + \\log_a N', msg: '相加是積的對數 $\\log_a(MN)$！' },
            { tex: '\\log_a(M - N)', msg: '真數相除不是真數相減！' },
            { tex: '\\log_a N - \\log_a M', msg: '被減數與減數順序反了！' }
          ]
        },
        {
          id: 'F098', eq: '\\log_a b\\text{ 與 }y=a^x\\text{ 的反函數}',
          q: '第 3 步：選出「對數正負口訣」與 $y=a^x$ 的反函數：',
          ok: { tex: '\\text{同區間正異區間負},\\; y=\\log_a x', msg: '🏆 恭喜通關高一文公式過三關！已解鎖今日 1218 二刷資格！' },
          decoys: [
            { tex: '\\text{只要}b>1\\text{就為正},\\; y=\\log_a x', msg: '若 $0<a<1$ 且 $b>1$，對數為負！' },
            { tex: '\\text{同區間正異區間負},\\; y=a^{-x}', msg: '反函數是 $y=\\log_a x$！' },
            { tex: '\\text{同區間負異區間正},\\; y=\\log_a x', msg: '記反了！同大於 $1$ 或同在 $(0,1)$ 為正！' },
            { tex: '\\text{只要}a>1\\text{就為正},\\; y=x^a', msg: '正負看 $a,b$ 是否同區間，反函數是 $y=\\log_a x$！' }
          ]
        }
      ]
    }
  ];
