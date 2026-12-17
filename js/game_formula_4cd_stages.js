  /* =========================================================================
     3. GLOBAL STATE & LOCALSTORAGE PERSISTENCE
     ========================================================================= */
  const STORAGE_KEY = 'formula_4cd_100_3stage_v1';
  const SESSION_LIMIT_SEC = 600; // 10 minutes
  const HINT_COST = 80;
  const PAUSE_COST = 50;
  const SLOW_COST = 50;
  const SPEEDUP_BONUS = 60;
  const SKIP_BASE_COST = 100; // A = 100; S1未過跳S2扣A(100), 跳S3扣A*5(500)
  const state = {
    stage: 1,
    score: 0,
    rawScore: 0,
    hits: 0,
    misses: 0,
    hintCount: 0,
    hintPenalty: 0,
    speedAdjustPoints: 0,
    skipPenalty: 0,
    timeLeftSec: SESSION_LIMIT_SEC,
    sessionOver: false,
    sessionReported: false,
    sessionTimerId: null,
    combo: 0,
    comboTimer: 0,
    comboMaxTime: 12000,
    mastered: new Set(),
    skillStats: Object.fromEntries(SKILLS.map(s => [s, { ok: 0, err: 0 }])),
    stageCleared: { 1: false, 2: false, 3: false },
    stageUnlocked: { 1: true, 2: false, 3: false }
  };

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.mastered)) parsed.mastered.forEach(id => state.mastered.add(id));
        if (parsed.skillStats) {
          for (const k of SKILLS) {
            if (parsed.skillStats[k]) state.skillStats[k] = parsed.skillStats[k];
          }
        }
      }
    } catch (e) { /* sandbox-safe ignore */ }
  }
  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        mastered: Array.from(state.mastered),
        skillStats: state.skillStats
      }));
    } catch (e) { /* sandbox-safe ignore */ }
  }
  loadProgress();

  function markMastered(ids, skill) {
    const arr = Array.isArray(ids) ? ids : [ids];
    arr.forEach(id => state.mastered.add(id));
    if (skill && state.skillStats[skill]) state.skillStats[skill].ok++;
    saveProgress();
    document.getElementById('dexCount').textContent = state.mastered.size;
  }
  function markError(skill) {
    if (skill && state.skillStats[skill]) state.skillStats[skill].err++;
    saveProgress();
  }

  function getComboMult() {
    if (state.combo >= 10) return 2.0;
    if (state.combo >= 6) return 1.5;
    if (state.combo >= 3) return 1.2;
    return 1.0;
  }
  function computeCompositeMetrics() {
    const totalClicks = state.hits + state.misses;
    const accRate = totalClicks === 0 ? 1 : state.hits / totalClicks;
    const errRate = totalClicks === 0 ? 0 : state.misses / totalClicks;
    const elapsedSec = SESSION_LIMIT_SEC - state.timeLeftSec;
    // Time efficiency factor: 1.25x at start down to 0.85x near 10:00
    const timeFactor = Math.max(0.85, 1.25 - (elapsedSec / SESSION_LIMIT_SEC) * 0.4);
    // Accuracy & error modifier: reward high accuracy, penalize high error rate
    const accFactor = Math.max(0.45, 0.55 + accRate * 0.65 - errRate * 0.35);
    const timeBonus = state.hits > 0 ? Math.round(state.timeLeftSec * 1.5 * accRate) : 0;
    const compositeScore = Math.max(0, Math.round(state.rawScore * accFactor * timeFactor) + timeBonus - state.hintPenalty - state.skipPenalty + state.speedAdjustPoints);
    let grade = 'C 達標';
    if (accRate >= 0.9 && compositeScore >= 4500) grade = 'S 傳奇大師';
    else if (accRate >= 0.8 && compositeScore >= 3000) grade = 'A 優秀尖兵';
    else if (accRate >= 0.65 && compositeScore >= 1600) grade = 'B 穩健表現';
    return { totalClicks, accRate, errRate, elapsedSec, timeFactor, accFactor, timeBonus, compositeScore, grade };
  }

  function addScore(base) {
    if (state.sessionOver) return;
    state.hits++;
    state.combo++;
    state.comboTimer = state.comboMaxTime;
    const mult = getComboMult();
    const m = computeCompositeMetrics();
    const stepRaw = Math.round(base * mult);
    state.rawScore += stepRaw;
    const prevScore = state.score;
    state.score = computeCompositeMetrics().compositeScore;
    const delta = Math.max(10, state.score - prevScore);
    updateHUD();
    triggerPositiveFeedback(delta);
  }
  function resetCombo() {
    if (state.sessionOver) return;
    state.misses++;
    state.combo = 0;
    state.comboTimer = 0;
    state.score = computeCompositeMetrics().compositeScore;
    updateHUD();
    triggerNegativeFeedback();
  }

  function chargeHintCost() {
    if (state.sessionOver) return false;
    state.hintCount++;
    state.hintPenalty += HINT_COST;
    state.score = computeCompositeMetrics().compositeScore;
    updateHUD();
    showCallout(`💡 使用提示，扣除 ${HINT_COST} 積分！`, 'idle', 1800);
    const pop = document.createElement('div');
    pop.className = 'float-score';
    pop.style.color = '#fda4af';
    pop.textContent = `-${HINT_COST} ⭐`;
    pop.style.left = `${lastPtrX}px`;
    pop.style.top = `${Math.max(80, lastPtrY - 16)}px`;
    document.body.appendChild(pop);
    setTimeout(() => pop.remove(), 880);
    return true;
  }

  function applySpeedPoints(delta, calloutText, kind) {
    if (state.sessionOver) return;
    state.speedAdjustPoints += delta;
    state.score = computeCompositeMetrics().compositeScore;
    updateHUD();
    showCallout(calloutText, kind, 1750);
    const pop = document.createElement('div');
    pop.className = 'float-score';
    pop.style.color = delta >= 0 ? '#fde047' : '#fda4af';
    pop.textContent = `${delta >= 0 ? '+' : ''}${delta} ⭐`;
    pop.style.left = `${lastPtrX}px`;
    pop.style.top = `${Math.max(80, lastPtrY - 16)}px`;
    document.body.appendChild(pop);
    setTimeout(() => pop.remove(), 880);
  }

  function formatMMSS(sec) {
    const s = Math.max(0, Math.floor(sec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function updateTimerHUD() {
    const pill = document.getElementById('timerPill');
    if (!pill) return;
    pill.textContent = `⏱ ${formatMMSS(state.timeLeftSec)}`;
    pill.className = 'metric-pill timer' +
      (state.timeLeftSec <= 60 ? ' danger' : (state.timeLeftSec <= 120 ? ' warn' : ''));
  }

  function startSessionTimer() {
    if (state.sessionTimerId) clearInterval(state.sessionTimerId);
    state.sessionOver = false;
    updateTimerHUD();
    state.sessionTimerId = setInterval(() => {
      if (state.sessionOver || pvpPaused || isPvpMode) return;
      state.timeLeftSec = Math.max(0, state.timeLeftSec - 1);
      updateTimerHUD();
      if (state.timeLeftSec === 0) {
        state.sessionOver = true;
        clearInterval(state.sessionTimerId);
        state.sessionTimerId = null;
        clearTimers();
        SFX.wrong();
        openSummaryModal(true);
      }
    }, 1000);
  }

  function resetFullSession() {
    state.score = 0;
    state.rawScore = 0;
    state.hits = 0;
    state.misses = 0;
    state.hintCount = 0;
    state.hintPenalty = 0;
    state.speedAdjustPoints = 0;
    state.skipPenalty = 0;
    state.combo = 0;
    state.comboTimer = 0;
    state.timeLeftSec = SESSION_LIMIT_SEC;
    state.sessionReported = false;
    state.stageCleared = { 1: false, 2: false, 3: false };
    state.stageUnlocked = { 1: true, 2: false, 3: false };
    startSessionTimer();
    updateHUD();
    switchStage(1);
  }

  /* =========================================================================
     4. TRANSPARENT CANVAS FX LAYER (Lightning, Particles, Shockwaves)
     ========================================================================= */
  const fxCanvas = document.getElementById('fxCanvas');
  const fxCtx = fxCanvas.getContext('2d');
  const particles = [];
  const bolts = [];
  const rings = [];

  function fitAllTileMath() {
    document.querySelectorAll('.tile-math-wrap').forEach(span => {
      span.style.transform = '';
      const parent = span.parentElement;
      if (!parent) return;
      const availW = parent.clientWidth - 16;
      const availH = parent.clientHeight - 16;
      const sw = span.scrollWidth;
      const sh = span.scrollHeight;
      if (availW > 0 && sw > 0) {
        const scaleW = availW / sw;
        const scaleH = (availH > 0 && sh > 0) ? (availH / sh) : 1;
        const scale = Math.min(1, scaleW, scaleH);
        if (scale < 1) span.style.transform = `scale(${Math.max(0.52, scale).toFixed(3)})`;
      }
    });
  }

  function resizeCanvas() {
    const frame = document.getElementById('boardFrame');
    const rect = frame.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    fxCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
    fxCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
    fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fitAllTileMath();
  }
  function getTileCenter(el) {
    const f = document.getElementById('boardFrame').getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { x: r.left - f.left + r.width / 2, y: r.top - f.top + r.height / 2 };
  }
  function spawnBurst(x, y, color = '#38bdf8', count = 18) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 1.6 + Math.random() * 4.2;
      particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, color, r: 2 + Math.random() * 3 });
    }
    rings.push({ x, y, r: 8, maxR: 54, life: 1, color });
  }
  function spawnLightning(p1, p2, color = '#38bdf8') {
    const pts = [p1];
    const segs = 6;
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      pts.push({
        x: p1.x + (p2.x - p1.x) * t + (Math.random() - 0.5) * 22,
        y: p1.y + (p2.y - p1.y) * t + (Math.random() - 0.5) * 22
      });
    }
    pts.push(p2);
    bolts.push({ pts, life: 1, color });
    spawnBurst(p1.x, p1.y, color, 12);
    spawnBurst(p2.x, p2.y, color, 12);
  }

  let lastFrame = performance.now();
  function fxLoop(now) {
    const dt = Math.min(50, now - lastFrame);
    lastFrame = now;
    if (state.comboTimer > 0) {
      state.comboTimer = Math.max(0, state.comboTimer - dt);
      if (state.comboTimer === 0) { state.combo = 0; updateHUD(); }
      document.getElementById('comboBar').style.width = `${(state.comboTimer / state.comboMaxTime) * 100}%`;
    }

    const rect = document.getElementById('boardFrame').getBoundingClientRect();
    fxCtx.clearRect(0, 0, rect.width, rect.height);

    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i];
      b.life -= dt / 340;
      if (b.life <= 0) { bolts.splice(i, 1); continue; }
      fxCtx.save();
      fxCtx.globalAlpha = b.life;
      fxCtx.strokeStyle = b.color;
      fxCtx.lineWidth = 4;
      fxCtx.shadowColor = b.color;
      fxCtx.shadowBlur = 14;
      fxCtx.beginPath();
      b.pts.forEach((p, idx) => idx === 0 ? fxCtx.moveTo(p.x, p.y) : fxCtx.lineTo(p.x, p.y));
      fxCtx.stroke();
      fxCtx.strokeStyle = '#ffffff';
      fxCtx.lineWidth = 1.6;
      fxCtx.stroke();
      fxCtx.restore();
    }

    for (let i = rings.length - 1; i >= 0; i--) {
      const rg = rings[i];
      rg.life -= dt / 360;
      rg.r += (rg.maxR - rg.r) * 0.14;
      if (rg.life <= 0) { rings.splice(i, 1); continue; }
      fxCtx.save();
      fxCtx.globalAlpha = rg.life * 0.7;
      fxCtx.strokeStyle = rg.color;
      fxCtx.lineWidth = 2.5;
      fxCtx.beginPath();
      fxCtx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
      fxCtx.stroke();
      fxCtx.restore();
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt / 460;
      p.x += p.vx; p.y += p.vy; p.vy += 0.08;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      fxCtx.save();
      fxCtx.globalAlpha = p.life;
      fxCtx.fillStyle = p.color;
      fxCtx.beginPath();
      fxCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      fxCtx.fill();
      fxCtx.restore();
    }
    requestAnimationFrame(fxLoop);
  }

  /* =========================================================================
     5. HUD & DIAGNOSTIC TOAST HELPERS
     ========================================================================= */
  let toastTimer = null;
  function showDiag(msg, isGood = false) {
    const el = document.getElementById('diagToast');
    el.innerHTML = renderInlineText(msg);
    el.className = 'diag-toast show' + (isGood ? ' good' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }
  function setMission(htmlStr) {
    document.getElementById('missionText').innerHTML = renderInlineText(htmlStr);
  }
  function setProgress(label, current, total) {
    document.getElementById('stageProgressLabel').textContent = `${label} ${current}/${total}`;
    const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
    document.getElementById('stageProgressBar').style.width = `${pct}%`;
  }
  function updateHUD() {
    document.getElementById('comboPill').textContent = `🔥 x${getComboMult().toFixed(1)}`;
    document.getElementById('scorePill').textContent = `⭐ ${state.score}`;
    document.getElementById('dexCount').textContent = state.mastered.size;
  }
  function setControls(btns) {
    const grid = document.getElementById('controlsGrid');
    grid.innerHTML = '';
    btns.forEach(b => {
      const el = document.createElement('button');
      el.className = 'ctrl-btn' + (b.primary ? ' primary' : '');
      el.innerHTML = b.label;
      el.addEventListener('click', b.onClick);
      grid.appendChild(el);
    });
  }

  /* =========================================================================
     6. STAGE 1: 等值連連看 (4x4, True Equivalence Direct Match, Max 2 pairs/val)
     ========================================================================= */
  const s1 = { tiles: [], selectedIdx: null, matchedPairs: 0, totalPairs: 8 };

  function startStage1() {
    clearTimers();
    const shuffled = [...S1_PAIRS].sort(() => Math.random() - 0.5);
    // Cap same value to at most 2 pairs on the 4x4 board (anti-guessing guard)
    const valCounts = {};
    const chosen = [];
    for (const p of shuffled) {
      if (chosen.length >= 8) break;
      valCounts[p.val] = (valCounts[p.val] || 0) + 1;
      if (valCounts[p.val] <= 2) chosen.push(p);
    }
    s1.totalPairs = chosen.length;
    s1.matchedPairs = 0;
    s1.selectedIdx = null;

    const rawTiles = [];
    chosen.forEach((p, pairIdx) => {
      rawTiles.push({ uid: `${pairIdx}a`, val: p.val, tex: p.a, ids: p.ids, skill: p.skill, matched: false });
      rawTiles.push({ uid: `${pairIdx}b`, val: p.val, tex: p.b, ids: p.ids, skill: p.skill, matched: false });
    });
    s1.tiles = rawTiles.sort(() => Math.random() - 0.5);

    setMission('⚡ 點選兩個數值相等的方塊配對消除');
    setProgress('Stage 1 配對', 0, s1.totalPairs);
    setControls([
      { label: '💡 提示 (-80⭐)', onClick: s1Hint },
      { label: '🔀 洗牌重排', onClick: () => { SFX.click(); s1.tiles.sort(() => Math.random() - 0.5); s1.selectedIdx = null; renderStage1(); } },
      { label: '🔄 重開本關', onClick: () => { SFX.click(); startStage1(); } },
      { label: '下一關 S2 ▶', primary: true, onClick: () => switchStage(2) }
    ]);
    renderStage1();
  }

  function renderStage1() {
    const board = document.getElementById('gridBoard');
    board.className = 'grid-board grid-4x4';
    board.innerHTML = '';
    s1.tiles.forEach((t, idx) => {
      const div = document.createElement('button');
      div.className = 'tile' + (t.matched ? ' matched' : '') + (s1.selectedIdx === idx ? ' selected' : '');
      div.dataset.idx = idx;
      div.innerHTML = `<span class="tile-tag">${idx + 1}</span><span class="tile-math-wrap">${renderMath(t.tex)}</span>`;
      if (!t.matched) div.addEventListener('click', () => onS1Click(idx, div));
      board.appendChild(div);
    });
    requestAnimationFrame(fitAllTileMath);
  }

  function onS1Click(idx, el) {
    if (state.sessionOver || pvpPaused) return;
    if (isPvpMode) {
      SFX.click();
      if (s1.tiles[idx] && s1.tiles[idx].matched) return;
      if (s1.selectedIdx === null) { s1.selectedIdx = idx; renderStage1(); return; }
      if (s1.selectedIdx === idx) { s1.selectedIdx = null; renderStage1(); return; }
      const prevIdx = s1.selectedIdx;
      s1.selectedIdx = null;
      renderStage1();
      const t1 = s1.tiles[prevIdx], t2 = s1.tiles[idx];
      if (!t1 || !t2) return;
      if (t1.val === t2.val) {
        send1204Action('D1204_S1_CLAIM', { idx1: prevIdx, idx2: idx });
      } else {
        send1204Action('D1204_WRONG', { stage: 1, idx1: prevIdx, idx2: idx });
      }
      return;
    }
    SFX.click();
    if (s1.selectedIdx === null) {
      s1.selectedIdx = idx;
      renderStage1();
      return;
    }
    if (s1.selectedIdx === idx) {
      s1.selectedIdx = null;
      renderStage1();
      return;
    }
    const prevIdx = s1.selectedIdx;
    const t1 = s1.tiles[prevIdx];
    const t2 = s1.tiles[idx];
    const board = document.getElementById('gridBoard');
    const el1 = board.children[prevIdx];
    const el2 = board.children[idx];

    if (t1.val === t2.val) {
      SFX.match(state.combo + 1);
      spawnLightning(getTileCenter(el1), getTileCenter(el2), '#38bdf8');
      t1.matched = true; t2.matched = true;
      s1.selectedIdx = null;
      s1.matchedPairs++;
      addScore(120);
      markMastered([...t1.ids, ...t2.ids], t1.skill);
      showDiag(`⚡ 等值消除！兩者皆 = ${t1.val}`, true);
      setProgress('Stage 1 配對', s1.matchedPairs, s1.totalPairs);
      renderStage1();
      if (s1.matchedPairs >= s1.totalPairs) {
        state.stageCleared[1] = true;
        state.stageUnlocked[2] = true;
        updateStageTabLocks();
        SFX.win();
        showDiag('🎉 S1 通關！免費解鎖並自動進入 S2…', true);
        setTimeout(() => { if (state.stage === 1) switchStage(2, true); }, 1350);
      }
    } else {
      SFX.wrong();
      resetCombo();
      markError(t1.skill);
      s1.selectedIdx = null;
      el1.classList.remove('selected');
      el1.classList.add('wrong-shake');
      el2.classList.add('wrong-shake');
      // Anti-guessing educational feedback: flash both actual values
      el1.insertAdjacentHTML('beforeend', `<span class="tile-val-badge">= ${t1.val}</span>`);
      el2.insertAdjacentHTML('beforeend', `<span class="tile-val-badge">= ${t2.val}</span>`);
      showDiag(`❌ 不相等！左邊 = ${t1.val}，右邊 = ${t2.val}`);
      setTimeout(() => { if (state.stage === 1) renderStage1(); }, 900);
    }
  }

  function s1Hint() {
    if (state.sessionOver) return;
    SFX.click();
    const board = document.getElementById('gridBoard');
    for (let i = 0; i < s1.tiles.length; i++) {
      if (s1.tiles[i].matched) continue;
      for (let j = i + 1; j < s1.tiles.length; j++) {
        if (!s1.tiles[j].matched && s1.tiles[i].val === s1.tiles[j].val) {
          chargeHintCost();
          board.children[i].classList.add('hint-glow');
          board.children[j].classList.add('hint-glow');
          showDiag(`💡 提示（-${HINT_COST}⭐）：這兩個方塊都等於 ${s1.tiles[i].val}`, true);
          return;
        }
      }
    }
  }

  /* =========================================================================
     7. STAGE 2: 概念與化簡滾動消除 (2-Lane Conveyor + Locked Bottom Anchor)
     ========================================================================= */
  const s2 = {
    anchorIdx: 0, hitsOnAnchor: 0, doneSteps: 0, totalSteps: 0,
    paused: false, pauseRemain: 0, pauseTimerId: null,
    speedMult: 1.0, items: [], rafId: null, lastTs: 0
  };

  function stopS2PauseTimer() {
    if (s2.pauseTimerId) { clearInterval(s2.pauseTimerId); s2.pauseTimerId = null; }
    s2.paused = false;
    s2.pauseRemain = 0;
  }

  function triggerS2Pause5s() {
    if (state.sessionOver || state.stage !== 2) return;
    if (s2.paused) {
      SFX.click();
      stopS2PauseTimer();
      showDiag('▶ 已提前恢復滾動！', true);
      renderS2Controls();
      return;
    }
    SFX.click();
    s2.paused = true;
    s2.pauseRemain = 5;
    applySpeedPoints(-PAUSE_COST, `⏸ 暫停滾動 5 秒（扣除 ${PAUSE_COST} 積分）`, 'idle');
    renderS2Controls();
    s2.pauseTimerId = setInterval(() => {
      if (state.stage !== 2 || state.sessionOver) { stopS2PauseTimer(); return; }
      s2.pauseRemain--;
      if (s2.pauseRemain <= 0) {
        stopS2PauseTimer();
        showDiag('▶ 5 秒暫停結束，自動恢復滾動！', true);
      }
      renderS2Controls();
    }, 1000);
  }

  function triggerS2SpeedUp() {
    if (state.sessionOver || state.stage !== 2) return;
    if (s2.speedMult >= 4.0) {
      SFX.click();
      showDiag('⚡ 已達最高 4.0x 極速！', true);
      return;
    }
    SFX.merge(state.combo + 1);
    trigger3DPulse('pos');
    s2.speedMult = Math.round((s2.speedMult + 0.5) * 10) / 10;
    applySpeedPoints(SPEEDUP_BONUS, `⚡ 加速至 ${s2.speedMult.toFixed(1)}x！勇氣獎勵 +${SPEEDUP_BONUS} 積分！`, 'pos');
    updateS2MissionLine();
    renderS2Controls();
  }

  function triggerS2SlowDown() {
    if (state.sessionOver || state.stage !== 2) return;
    if (s2.speedMult <= 0.5) {
      SFX.click();
      showDiag('🐢 已達最低 0.5x 速度！');
      return;
    }
    SFX.click();
    s2.speedMult = Math.round((s2.speedMult - 0.5) * 10) / 10;
    applySpeedPoints(-SLOW_COST, `🐢 減速至 ${s2.speedMult.toFixed(1)}x（扣除 ${SLOW_COST} 積分）`, 'idle');
    updateS2MissionLine();
    renderS2Controls();
  }

  function updateS2MissionLine() {
    const grp = S2_ANCHORS[s2.anchorIdx];
    if (!grp) return;
    setMission(`💡 點擊滾動方塊與下方目標配對（第 ${s2.anchorIdx + 1}/${S2_ANCHORS.length} 組・${grp.category}篇・目前倍速 <strong>${s2.speedMult.toFixed(1)}x</strong>）`);
  }

  function startStage2() {
    clearTimers();
    s2.anchorIdx = 0;
    s2.hitsOnAnchor = 0;
    s2.doneSteps = 0;
    s2.totalSteps = S2_ANCHORS.reduce((acc, a) => acc + a.targets.length, 0);
    s2.speedMult = 1.0;
    stopS2PauseTimer();
    loadS2Anchor();
    renderS2Controls();
  }

  function renderS2Controls() {
    setControls([
      { label: s2.paused ? `⏸ 暫停中 ${s2.pauseRemain}s` : `⏸ 暫停5s (-${PAUSE_COST}⭐)`, onClick: triggerS2Pause5s },
      { label: `🐢 減速 (-${SLOW_COST}⭐)`, onClick: triggerS2SlowDown },
      { label: `⚡ 加速+0.5x (+${SPEEDUP_BONUS}⭐)`, primary: true, onClick: triggerS2SpeedUp },
      { label: `💡 提示 (-${HINT_COST}⭐)`, onClick: s2Highlight }
    ]);
  }

  function loadS2Anchor() {
    if (s2.rafId) { cancelAnimationFrame(s2.rafId); s2.rafId = null; }
    const grp = S2_ANCHORS[s2.anchorIdx];
    s2.hitsOnAnchor = 0;

    const banner = document.getElementById('topMissionBanner');
    banner.innerHTML = renderInlineText(`✨ ${grp.tip}`);
    banner.classList.add('visible', 's3-theme');
    updateS2MissionLine();
    setProgress('Stage 2 滾動消除', s2.doneSteps, s2.totalSteps);

    const board = document.getElementById('gridBoard');
    board.className = 's3-arena';
    board.innerHTML = `
      <div class="s3-lanes">
        <div class="s3-lane" id="s2Lane0"><span class="s3-lane-dir">上排傳送帶 ➔ ➔</span></div>
        <div class="s3-lane" id="s2Lane1"><span class="s3-lane-dir">下排傳送帶 ➔ ➔</span></div>
      </div>
      <div class="s3-dock-wrap">
        <div class="s3-anchor-card" id="s2AnchorCard">
          <div class="s3-anchor-label">🎯 目前鎖定目標（同類 3 連擊 <span id="s2HitText">0/3</span>）</div>
          <div class="s3-anchor-math">${renderMath(grp.anchorTex)}</div>
          <div class="s3-pips" id="s2Pips">
            <span class="s3-pip"></span><span class="s3-pip"></span><span class="s3-pip"></span>
          </div>
        </div>
      </div>
    `;

    const mixed = [
      ...grp.targets.map(t => ({ ...t, isTarget: true, gone: false })),
      ...grp.decoys.map(d => ({ ...d, isTarget: false, gone: false }))
    ].sort(() => Math.random() - 0.5);

    s2.items = [];
    const laneEls = [document.getElementById('s2Lane0'), document.getElementById('s2Lane1')];
    const spacing = 236;
    const laneCounts = [0, 0];

    mixed.forEach((item, idx) => {
      const laneIdx = idx % 2;
      const slotInLane = laneCounts[laneIdx]++;
      const el = document.createElement('button');
      el.className = 's3-card';
      el.innerHTML = renderMath(item.tex);
      const startX = -160 + slotInLane * spacing + (laneIdx === 1 ? 105 : 0);
      const obj = {
        ...item, lane: laneIdx, el, x: startX,
        speed: laneIdx === 0 ? 42 : 34
      };
      el.style.left = `${obj.x}px`;
      el.addEventListener('click', () => onS2CardClick(obj));
      laneEls[laneIdx].appendChild(el);
      s2.items.push(obj);
    });

    resizeCanvas();
    s2.lastTs = performance.now();
    s2.rafId = requestAnimationFrame(tickS2Conveyor);
  }

  function tickS2Conveyor(now) {
    if (state.stage !== 2) { s2.rafId = null; return; }
    const dt = Math.min(50, now - s2.lastTs) / 1000;
    s2.lastTs = now;
    if (!s2.paused && !pvpPaused) {
      const lane0 = document.getElementById('s2Lane0');
      const laneW = lane0 ? lane0.clientWidth : 520;
      const wrapSpan = Math.max(laneW + 240, 4 * 236);
      for (const it of s2.items) {
        if (it.gone) continue;
        it.x += it.speed * s2.speedMult * dt;
        if (it.x > laneW + 24) it.x -= wrapSpan;
        it.el.style.left = `${it.x}px`;
      }
    }
    s2.rafId = requestAnimationFrame(tickS2Conveyor);
  }

  function onS2CardClick(obj) {
    if (obj.gone || state.stage !== 2 || state.sessionOver || pvpPaused) return;
    if (isPvpMode) {
      send1204Action('D1204_S2_CLAIM', { anchorIdx: s2.anchorIdx, itemIdx: obj._pvpIdx });
      return;
    }
    const grp = S2_ANCHORS[s2.anchorIdx];
    const anchorEl = document.getElementById('s2AnchorCard');

    if (obj.isTarget) {
      SFX.merge(state.combo + 1);
      obj.gone = true;
      obj.el.classList.add('hit-gone');
      if (anchorEl) {
        spawnLightning(getTileCenter(obj.el), getTileCenter(anchorEl), '#c084fc');
        anchorEl.classList.remove('chain-pop');
        void anchorEl.offsetWidth;
        anchorEl.classList.add('chain-pop');
      }
      addScore(160);
      markMastered(obj.id, grp.skill);
      s2.hitsOnAnchor++;
      s2.doneSteps++;
      setProgress('Stage 2 滾動消除', s2.doneSteps, s2.totalSteps);

      const hitText = document.getElementById('s2HitText');
      if (hitText) hitText.textContent = `${s2.hitsOnAnchor}/3`;
      const pips = document.querySelectorAll('#s2Pips .s3-pip');
      pips.forEach((p, i) => p.classList.toggle('filled', i < s2.hitsOnAnchor));
      showDiag(`✨ 命中 (${s2.hitsOnAnchor}/3)！${obj.okMsg}`, true);

      if (s2.hitsOnAnchor >= grp.targets.length) {
        setTimeout(() => {
          if (state.stage !== 2) return;
          s2.anchorIdx++;
          if (s2.anchorIdx >= S2_ANCHORS.length) {
            state.stageCleared[2] = true;
            state.stageUnlocked[3] = true;
            updateStageTabLocks();
            SFX.win();
            showDiag('🎉 S2 全破！免費解鎖並自動進入 S3 決戰時刻…', true);
            setTimeout(() => { if (state.stage === 2) switchStage(3, true); }, 1350);
          } else {
            loadS2Anchor();
          }
        }, 680);
      }
    } else {
      SFX.wrong();
      resetCombo();
      markError(grp.skill);
      obj.el.classList.remove('wrong-shake');
      void obj.el.offsetWidth;
      obj.el.classList.add('wrong-shake');
      showDiag(`❌ 配對錯誤！${obj.errMsg}`);
    }
  }

  function s2Highlight() {
    if (state.sessionOver) return;
    SFX.click();
    const candidate = s2.items.find(it => it.isTarget && !it.gone);
    if (candidate) {
      chargeHintCost();
      candidate.el.classList.add('hint-glow');
      showDiag(`💡 提示（-${HINT_COST}⭐）：已高亮一個正確的滾動候選方塊！`, true);
    }
  }

  /* =========================================================================
     9. STAGE 2 決戰時刻 (Static 3x2 Full-Options Grid + Bottom Collapsing Core)
     ========================================================================= */
  const s3 = {
    bossIdx: 0, stepIdx: 0, doneSteps: 0, totalSteps: 0,
    items: [], locked: false
  };

  function startFinalShowdown() {
    clearTimers();
    s3.bossIdx = 0;
    s3.stepIdx = 0;
    s3.doneSteps = 0;
    s3.totalSteps = S2_FINAL_BOSSES.reduce((acc, b) => acc + b.steps.length, 0);
    s3.locked = false;
    loadFinalStep();
    renderFinalControls();
  }

  function renderFinalControls() {
    setControls([
      { label: '💡 提示 (-80⭐)', primary: true, onClick: finalHighlight },
      { label: '⏭ 換下道決戰題', onClick: () => { SFX.click(); s3.bossIdx = (s3.bossIdx + 1) % S2_FINAL_BOSSES.length; s3.stepIdx = 0; loadFinalStep(); } },
      { label: '🔄 重開決戰', onClick: () => { SFX.click(); startFinalShowdown(); } },
      { label: '◀ 回 S2 滾動', onClick: () => switchStage(2) }
    ]);
  }

  function loadFinalStep() {
    s3.locked = false;
    const boss = S2_FINAL_BOSSES[s3.bossIdx];
    const step = boss.steps[s3.stepIdx];

    const banner = document.getElementById('topMissionBanner');
    banner.innerHTML = renderInlineText(`🔥 ${step.q}`);
    banner.classList.remove('s3-theme');
    banner.classList.add('visible', 'boss-theme');
    setMission(`👾 ${boss.name}（直接點選或按數字鍵 1–6 快速作答）`);
    setProgress('決戰時刻進度', s3.doneSteps, s3.totalSteps);

    const pipsHtml = boss.steps.map((_, i) =>
      `<span class="s3-pip ${i < s3.stepIdx ? 'filled' : ''}"></span>`
    ).join('');

    const board = document.getElementById('gridBoard');
    board.className = 's3-arena';
    board.innerHTML = `
      <div class="final-choices-grid" id="finalChoicesGrid"></div>
      <div class="s3-dock-wrap">
        <div class="s3-anchor-card boss-anchor" id="fAnchorCard">
          <div class="s3-anchor-label">👾 決戰母題即時進度（${s3.stepIdx}/${boss.steps.length} 步）</div>
          <div class="s3-anchor-math">${renderMath(step.eq)}</div>
          <div class="s3-pips">${pipsHtml}</div>
        </div>
      </div>
    `;

    const mixed = [
      { ...step.ok, isTarget: true },
      ...step.decoys.map(d => ({ ...d, isTarget: false }))
    ].sort(() => Math.random() - 0.5);

    const gridEl = document.getElementById('finalChoicesGrid');
    s3.items = [];
    mixed.forEach((item, idx) => {
      const el = document.createElement('button');
      el.className = 'final-choice-card';
      el.innerHTML = `<span class="final-key-tag">${idx + 1}</span><span class="tile-math-wrap">${renderMath(item.tex)}</span>`;
      const obj = { ...item, el, idx };
      el.addEventListener('click', () => onFinalCardClick(obj));
      gridEl.appendChild(el);
      s3.items.push(obj);
    });

    resizeCanvas();
  }

  function onFinalCardClick(obj) {
    if (s3.locked || state.stage !== 3 || state.sessionOver || pvpPaused) return;
    if (isPvpMode) {
      send1204Action('D1204_S3_CLAIM', { bossIdx: s3.bossIdx, stepIdx: s3.stepIdx, choiceIdx: obj._pvpIdx });
      return;
    }
    const boss = S2_FINAL_BOSSES[s3.bossIdx];
    const step = boss.steps[s3.stepIdx];
    const anchorEl = document.getElementById('fAnchorCard');

    if (obj.isTarget) {
      s3.locked = true;
      SFX.shield(state.combo + 1);
      obj.el.classList.add('hit-gone');
      if (anchorEl) {
        spawnLightning(getTileCenter(obj.el), getTileCenter(anchorEl), '#fb7185');
        anchorEl.classList.remove('chain-pop');
        void anchorEl.offsetWidth;
        anchorEl.classList.add('chain-pop');
      }
      addScore(200);
      markMastered(step.id, boss.skill);
      s3.doneSteps++;
      setProgress('決戰時刻進度', s3.doneSteps, s3.totalSteps);
      showDiag(`💥 推導命中！${obj.msg}`, true);

      setTimeout(() => {
        if (state.stage !== 3) return;
        s3.stepIdx++;
        if (s3.stepIdx >= boss.steps.length) {
          s3.bossIdx++;
          s3.stepIdx = 0;
        }
        if (s3.bossIdx >= S2_FINAL_BOSSES.length) {
          state.stageCleared[3] = true;
          SFX.win();
          openSummaryModal();
        } else {
          loadFinalStep();
        }
      }, 420);
    } else {
      SFX.wrong();
      resetCombo();
      markError(boss.skill);
      obj.el.classList.remove('wrong-shake');
      void obj.el.offsetWidth;
      obj.el.classList.add('wrong-shake');
      showDiag(`❌ ${obj.msg}`);
    }
  }

  function finalHighlight() {
    if (state.sessionOver) return;
    SFX.click();
    const candidate = s3.items.find(it => it.isTarget);
    if (candidate) {
      chargeHintCost();
      candidate.el.classList.add('hint-glow');
      showDiag(`💡 提示（-${HINT_COST}⭐）：已高亮正確的下一步推導！`, true);
    }
  }
