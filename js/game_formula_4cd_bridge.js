  /* =========================================================================
     10. STAGE SWITCHER, KEYBOARD & MODAL (Pokedex + 7-Skill Radar)
     ========================================================================= */
  function clearTimers() {
    if (s2.rafId) { cancelAnimationFrame(s2.rafId); s2.rafId = null; }
    stopS2PauseTimer();
  }

  function updateStageTabLocks() {
    document.querySelectorAll('.stage-tab').forEach(b => {
      const s = Number(b.dataset.stage);
      if (s === 1) {
        b.textContent = state.stageCleared[1] ? 'S1 連連看 ✓' : 'S1 連連看';
        b.title = '第 1 關：等值連連看';
      } else if (s === 2) {
        const open = state.stageUnlocked[2] || state.stageCleared[1];
        b.textContent = state.stageCleared[2] ? 'S2 滾動消除 ✓' : (open ? 'S2 滾動消除' : 'S2 滾動消除 🔒');
        b.title = open ? '第 2 關：滾動消除' : `未通關 S1 越級進入扣 ${SKIP_BASE_COST} 分`;
      } else if (s === 3) {
        const open = state.stageUnlocked[3] || (state.stageCleared[1] && state.stageCleared[2]);
        const pen = !state.stageCleared[1] ? SKIP_BASE_COST * 5 : SKIP_BASE_COST;
        b.textContent = state.stageCleared[3] ? '🔥 S3 決戰時刻 ✓' : (open ? '🔥 S3 決戰時刻' : '🔥 S3 決戰時刻 🔒');
        b.title = open ? '第 3 關：最終決戰時刻' : `未依序通關越級直闖扣 ${pen} 分`;
      }
    });
  }

  function switchStage(num, isAutoAdvance = false) {
    initAudio();
    if (!isAutoAdvance && num > 1) {
      let penalty = 0;
      let reason = '';
      if (num === 2 && !state.stageCleared[1] && !state.stageUnlocked[2]) {
        penalty = SKIP_BASE_COST; // A = 100
        reason = `⚠️ 越級跳關 S2！S1 尚未通關，扣除 ${penalty} 積分！`;
        state.stageUnlocked[2] = true;
      } else if (num === 3 && !state.stageUnlocked[3]) {
        if (!state.stageCleared[1]) {
          penalty = SKIP_BASE_COST * 5; // A * 5 = 500
          reason = `🚨 跨級直闖 S3 決戰！S1 尚未通關，重扣 ${penalty} 積分 (A×5)！`;
        } else if (!state.stageCleared[2]) {
          penalty = SKIP_BASE_COST; // A = 100
          reason = `⚠️ 越級跳關 S3 決戰！S2 尚未通關，扣除 ${penalty} 積分！`;
        }
        state.stageUnlocked[3] = true;
      }
      if (penalty > 0) {
        state.skipPenalty += penalty;
        state.score = computeCompositeMetrics().compositeScore;
        updateHUD();
        SFX.wrong();
        trigger3DPulse('neg');
        flashScreen('neg', 620);
        showCallout(reason, 'neg', 2600);
        const pop = document.createElement('div');
        pop.className = 'float-score';
        pop.style.color = '#fb7185';
        pop.textContent = `-${penalty} ⭐ 越級`;
        pop.style.left = `${lastPtrX}px`;
        pop.style.top = `${Math.max(80, lastPtrY - 10)}px`;
        document.body.appendChild(pop);
        setTimeout(() => pop.remove(), 950);
      } else {
        SFX.click();
      }
    } else {
      SFX.click();
    }

    state.stage = num;
    recordUserAction();
    trigger3DPulse('click');
    set3DStageTheme(num);
    const colors = { 1: '#38bdf8', 2: '#c084fc', 3: '#fb7185' };
    document.documentElement.style.setProperty('--accent', colors[num]);
    document.querySelectorAll('.stage-tab').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.stage) === num);
    });
    updateStageTabLocks();
    const topBanner = document.getElementById('topMissionBanner');
    if (num === 1) topBanner.classList.remove('visible', 's3-theme', 'boss-theme');
    const bf = document.getElementById('boardFrame');
    if (bf) bf.classList.toggle('wide-mode', num === 2 || num === 3);
    if (num === 1) startStage1();
    if (num === 2) startStage2();
    if (num === 3) startFinalShowdown();
    requestAnimationFrame(resizeCanvas);
  }

  function buildRadarSVG() {
    const cx = 140, cy = 125, R = 82;
    const n = SKILLS.length;
    const pts = SKILLS.map((sk, i) => {
      const st = state.skillStats[sk];
      const tot = st.ok + st.err;
      const ratio = tot === 0 ? 0.35 : Math.max(0.2, st.ok / tot);
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      return {
        x: cx + Math.cos(ang) * R * ratio,
        y: cy + Math.sin(ang) * R * ratio,
        lx: cx + Math.cos(ang) * (R + 28),
        ly: cy + Math.sin(ang) * (R + 18),
        label: sk.slice(0, 4),
        pct: tot === 0 ? '待測' : `${Math.round((st.ok / tot) * 100)}%`
      };
    });
    const gridPolys = [0.33, 0.66, 1].map(f => {
      const p = SKILLS.map((_, i) => {
        const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
        return `${cx + Math.cos(ang) * R * f},${cy + Math.sin(ang) * R * f}`;
      }).join(' ');
      return `<polygon points="${p}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="1"/>`;
    }).join('');
    const dataPoly = pts.map(p => `${p.x},${p.y}`).join(' ');
    const labels = pts.map(p =>
      `<text x="${p.lx}" y="${p.ly}" fill="#cbd5e1" font-size="10" font-weight="700" text-anchor="middle">${p.label}(${p.pct})</text>`
    ).join('');
    return `<svg viewBox="0 0 280 250" width="280" height="250">${gridPolys}<polygon points="${dataPoly}" fill="rgba(56,189,248,0.28)" stroke="#38bdf8" stroke-width="2"/>${labels}</svg>`;
  }

  function openPokedexModal(view = 'stage') {
    const card = document.getElementById('modalCard');
    const stageSummary = [
      { name: 'Stage 1 公式等值連連看', total: 22, prefix: ['F001','F002','F003','F005','F008','F009','F028','F033','F034','F036','F037','F049','F057','F070','F072','F074','F075','F077','F086','F089','F092','F093','F094'] },
      { name: 'Stage 2 規律滾動傳送帶', total: 24, prefix: ['F004','F014','F015','F017','F022','F024','F027','F031','F032','F040','F041','F043','F047','F050','F060','F063','F065','F066','F080','F081','F082','F095','F096','F100'] },
      { name: 'Stage 3 三大主題決戰 BOSS', total: 9, prefix: ['F016','F023','F031b','F035','F058','F062','F083','F090','F098'] }
    ];

    let bodyHtml = '';
    if (view === 'stage') {
      bodyHtml = `<div class="dex-grid" style="grid-template-columns:repeat(auto-fill,minmax(145px,1fr));">` +
        stageSummary.map((st, i) => {
          const hit = Array.from(state.mastered).filter(id => st.prefix.some(p => id === p || id.startsWith(p))).length;
          return `<div class="dex-item ${hit > 0 ? 'done' : ''}">
            <strong>${st.name}</strong>
            <span style="color:#94a3b8">已攻克 ${hit} / ${st.total} 步</span>
          </div>`;
        }).join('') + `</div>`;
    } else {
      bodyHtml = `<div class="dex-grid" style="grid-template-columns:repeat(auto-fill,minmax(145px,1fr));">` + SKILLS.map(sk => {
        const st = state.skillStats[sk];
        const tot = st.ok + st.err;
        const pct = tot === 0 ? '尚未練習' : `正確率 ${Math.round((st.ok / tot) * 100)}%（${st.ok}/${tot}）`;
        return `<div class="dex-item ${st.ok > 0 ? 'done' : ''}">
          <strong>${sk}</strong>
          <span style="color:#94a3b8">${pct}</span>
        </div>`;
      }).join('') + `</div>`;
    }

    card.innerHTML = `
      <div class="modal-header">
        <h3 class="modal-title">📘 高一文公式過三關圖鑑（已攻克 ${state.mastered.size} / 55 核心節點）</h3>
        <button class="icon-btn" id="closeModalBtn">✕ 關閉</button>
      </div>
      <div class="view-switch">
        <button class="icon-btn" id="viewStageBtn" style="${view==='stage'?'border-color:#38bdf8;color:#38bdf8':''}">按 3 關卡檢視</button>
        <button class="icon-btn" id="viewExamBtn" style="${view==='exam'?'border-color:#38bdf8;color:#38bdf8':''}">按 7 大技能檢視</button>
        <button class="icon-btn" id="resetDexBtn" style="margin-left:auto;color:#fda4af">清除紀錄</button>
      </div>
      ${bodyHtml}
      <div class="radar-wrap">
        <div style="font-size:13px;font-weight:700;color:#cbd5e1">七大技能維度即時雷達</div>
        ${buildRadarSVG()}
      </div>
    `;
    document.getElementById('modalBackdrop').classList.add('open');
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('viewStageBtn').addEventListener('click', () => openPokedexModal('stage'));
    document.getElementById('viewExamBtn').addEventListener('click', () => openPokedexModal('exam'));
    document.getElementById('resetDexBtn').addEventListener('click', () => {
      state.mastered.clear();
      SKILLS.forEach(s => state.skillStats[s] = { ok: 0, err: 0 });
      saveProgress();
      updateHUD();
      openPokedexModal(view);
    });
  }

  function getAnnivChallenger() {
    try {
      const c = JSON.parse(localStorage.getItem('SUNWAH29_CHALLENGER_V1') || 'null');
      if (c && c.classID && (c.displayName || c.name)) return c;
    } catch (e) {}
    return null;
  }

  function notifyFormula4CDGameCleared(scoreVal) {
    try {
      const d = new Date(Date.now() + 8 * 3600 * 1000);
      const ymd = d.toISOString().slice(0, 10);
      const now = Date.now();
      let sid = '';
      try {
        const s = JSON.parse(localStorage.getItem('MP_V2_SESSION') || 'null');
        if (s && s.classID && s.studentID) sid = s.classID + '_' + s.studentID;
      } catch (e) {}
      localStorage.setItem('MP_V2_FORMULA_4CD_GAME_UNLOCK_' + ymd, String(now));
      if (sid) localStorage.setItem('MP_V2_FORMULA_4CD_GAME_UNLOCK_' + ymd + '_' + sid, String(now));
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'MP_FORMULA_4CD_GAME_CLEARED',
          gameId: 'formula-4cd-3stage',
          score: Number(scoreVal || 0),
          ts: now
        }, '*');
      }
    } catch (e) {}
  }

  function report1204Session(reason, isWin) {
    const isDemo = new URLSearchParams(window.location.search).get('demo') === '1';
    if (isDemo || state.sessionReported) return null;
    state.sessionReported = true;
    const m = computeCompositeMetrics();
    if (isWin || state.stageCleared[1] || state.stageCleared[2] || state.stageCleared[3] || m.compositeScore >= 200 || state.hits >= 6) {
      notifyFormula4CDGameCleared(m.compositeScore);
    }
    try {
      const c = getAnnivChallenger();
      if (window.GameBridge) {
        const stu = c
          ? { classID: c.classID, studentID: String(c.studentID || '1'), name: c.displayName || c.name }
          : window.GameBridge.getCurrentStudent();
        return window.GameBridge.report({
          gameId: 'formula-4cd-3stage',
          score: m.compositeScore,
          win: Boolean(isWin),
          durationMs: Math.max(1000, m.elapsedSec * 1000),
          recordZeroScore: true,
          reason: reason || 'end',
          student: c ? stu : undefined,
          skipDurationRecord: window.parent !== window,
        });
      }
    } catch (e) {}
    return null;
  }

  window.__flush1204GameScore = function (reason) {
    return report1204Session(reason || 'exit', false);
  };
  window.addEventListener('message', e => {
    if (e.data && e.data.type === 'MATH_GAME_FLUSH_SCORE') {
      report1204Session('exit', false);
    }
  });
  window.addEventListener('pagehide', () => {
    report1204Session('pagehide', false);
  });

  function openSummaryModal(isTimeout = false) {
    state.sessionOver = true;
    if (state.sessionTimerId) { clearInterval(state.sessionTimerId); state.sessionTimerId = null; }
    const m = computeCompositeMetrics();
    const isDemo = new URLSearchParams(window.location.search).get('demo') === '1';
    let bonus1204Html = '';
    if (!isDemo) {
      const rep = report1204Session(isTimeout ? 'timeout' : 'clear', !isTimeout && m.compositeScore > 0);
      const b1204 = rep && rep.bonus1204;
      if (b1204 && b1204.game) {
        bonus1204Html = `<div class="sb-row"><span>🎁 1204 小測遊戲加分</span><strong style="color:#fbbf24">已獲 +${b1204.game.bonusEarned} 分（再拿 ${b1204.game.remainingForNext} 分再+1）</strong></div>`;
      }
    } else if (window.parent && window.parent !== window) {
      try { window.parent.postMessage({ type: 'anniversary29_demo_game_end', gameId: 'formula-4cd-3stage' }, '*'); } catch (e) {}
    }
    const card = document.getElementById('modalCard');
    card.innerHTML = `
      <div class="modal-header">
        <h3 class="modal-title">${isTimeout ? '⏱ 10 分鐘挑戰時間到！綜合評定戰報' : '🏆 全部通關！綜合評定戰報'}</h3>
        <button class="icon-btn" id="closeModalBtn">✕ 關閉</button>
      </div>
      <div class="score-breakdown">
        <div class="sb-row"><span>✅ 正確點擊率</span><strong>${Math.round(m.accRate * 100)}%（${state.hits} 次）</strong></div>
        <div class="sb-row"><span>❌ 錯誤率</span><strong>${Math.round(m.errRate * 100)}%（${state.misses} 次）</strong></div>
        <div class="sb-row"><span>⏱ 實際用時</span><strong>${formatMMSS(m.elapsedSec)} / 10:00</strong></div>
        <div class="sb-row"><span>⚡ 時間效率倍率</span><strong>×${m.timeFactor.toFixed(2)}（剩餘獎勵 +${m.timeBonus}）</strong></div>
        <div class="sb-row"><span>🎯 精準係數</span><strong>×${m.accFactor.toFixed(2)}</strong></div>
        <div class="sb-row"><span>💡 使用提示扣分</span><strong style="color:#fda4af">-${state.hintPenalty} 分（${state.hintCount} 次）</strong></div>
        <div class="sb-row"><span>🚧 越級跳關扣分</span><strong style="color:#fb7185">-${state.skipPenalty} 分</strong></div>
        <div class="sb-row"><span>🏅 綜合評等</span><strong style="color:#38bdf8">${m.grade}</strong></div>
        ${bonus1204Html}
        <div class="sb-row"><span>🔓 1218 公式 100 刷題間隔</span><strong style="color:#4ade80">${(state.stageCleared[1] || state.stageCleared[2] || state.stageCleared[3] || m.compositeScore >= 200 || state.hits >= 6) ? '已解鎖今日下一輪自適應刷題！' : '完成至少 1 關即可解鎖下一輪'}</strong></div>
        <div class="sb-total"><span>⭐ 綜合評定總積分</span><span>${m.compositeScore} 分</span></div>
      </div>
      <div class="radar-wrap">${buildRadarSVG()}</div>
      <button class="ctrl-btn primary" id="replayAllBtn">🔄 開啟新一局 10 分鐘挑戰（從 S1 開始）</button>
    `;
    document.getElementById('modalBackdrop').classList.add('open');
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('replayAllBtn').addEventListener('click', () => { closeModal(); resetFullSession(); });
  }

  function closeModal() {
    document.getElementById('modalBackdrop').classList.remove('open');
  }

  /* =========================================================================
     11. GLOBAL EVENT BINDINGS & INIT
     ========================================================================= */
  document.getElementById('stageTabs').addEventListener('click', e => {
    if (isPvpMode) return;
    const btn = e.target.closest('.stage-tab');
    if (btn) switchStage(Number(btn.dataset.stage));
  });
  document.getElementById('dexBtn').addEventListener('click', () => { SFX.click(); openPokedexModal('stage'); });
  document.getElementById('muteBtn').addEventListener('click', () => {
    muted = !muted;
    document.getElementById('muteBtn').textContent = muted ? '🔇' : '🔊';
  });
  document.getElementById('modalBackdrop').addEventListener('click', e => {
    if (e.target.id === 'modalBackdrop') closeModal();
  });

  window.addEventListener('keydown', e => {
    if (document.getElementById('modalBackdrop').classList.contains('open')) {
      if (e.key === 'Escape') closeModal();
      return;
    }
    if (e.code === 'Space' && state.stage === 2) {
      e.preventDefault();
      triggerS2Pause5s();
    } else if (state.stage === 3 && ['1','2','3','4','5','6'].includes(e.key)) {
      const idx = Number(e.key) - 1;
      if (s3.items[idx]) onFinalCardClick(s3.items[idx]);
    }
  });

  window.addEventListener('resize', resizeCanvas);
  let lastPtrX = window.innerWidth / 2, lastPtrY = window.innerHeight / 2;
  document.addEventListener('pointerdown', e => {
    lastPtrX = e.clientX; lastPtrY = e.clientY;
    recordUserAction(); trigger3DPulse('click');
  });
  document.addEventListener('keydown', () => recordUserAction());

  function startDemoAutoPlay() {
    let tick = 0;
    let s2Hits = 0;
    let s3Hits = 0;
    let s2Advancing = false;
    let s3Finishing = false;
    showDiag('🤖 紅軍將領 DEMO 自動挑戰模式啟動！正在演練三關闖關…', true);
    const botTimer = setInterval(() => {
      if (state.sessionOver) {
        clearInterval(botTimer);
        return;
      }
      const mb = document.getElementById('modalBackdrop');
      if (mb && mb.classList.contains('open')) return;
      tick++;

      if (state.stage === 1) {
        if (s1.matchedPairs >= s1.totalPairs) return;
        const board = document.getElementById('gridBoard');
        if (!board) return;
        if (s1.selectedIdx === null) {
          for (let i = 0; i < s1.tiles.length; i++) {
            if (s1.tiles[i].matched) continue;
            const hasPair = s1.tiles.some((t, j) => j !== i && !t.matched && t.val === s1.tiles[i].val);
            if (hasPair && board.children[i]) {
              board.children[i].classList.add('hint-glow');
              onS1Click(i, board.children[i]);
              break;
            }
          }
        } else {
          const t1 = s1.tiles[s1.selectedIdx];
          if (!t1) { s1.selectedIdx = null; return; }
          const j = s1.tiles.findIndex((t, idx) => idx !== s1.selectedIdx && !t.matched && t.val === t1.val);
          if (j >= 0 && board.children[j]) {
            board.children[j].classList.add('hint-glow');
            onS1Click(j, board.children[j]);
          }
        }
      } else if (state.stage === 2) {
        if (s2Advancing || tick % 2 !== 0) return;
        if (s2Hits >= 6) {
          s2Advancing = true;
          state.stageCleared[2] = true;
          state.stageUnlocked[3] = true;
          updateStageTabLocks();
          showDiag('🎉 DEMO 演示 S2 完成！進入 S3 決戰時刻…', true);
          setTimeout(() => { if (state.stage === 2 && !state.sessionOver) switchStage(3, true); }, 850);
          return;
        }
        const lane0 = document.getElementById('s2Lane0');
        const laneW = lane0 ? lane0.clientWidth : 520;
        const target = s2.items.find((it) => it.isTarget && !it.gone && it.x >= 0 && it.x <= laneW - 50)
          || s2.items.find((it) => it.isTarget && !it.gone);
        if (target) {
          target.el.classList.add('hint-glow');
          onS2CardClick(target);
          s2Hits++;
        }
      } else if (state.stage === 3) {
        if (s3Finishing || s3.locked || tick % 2 !== 0) return;
        if (s3Hits >= 5) {
          s3Finishing = true;
          state.stageCleared[3] = true;
          setTimeout(() => { if (!state.sessionOver) openSummaryModal(false); }, 650);
          return;
        }
        const target = s3.items.find((it) => it.isTarget);
        if (target) {
          target.el.classList.add('hint-glow');
          onFinalCardClick(target);
          s3Hits++;
        }
      }
    }, 680);
  }

  function send1204Action(type, payload) {
    if (!isPvpMode || state.sessionOver) return;
    if (pvpRole === 'host') {
      processHost1204Action('host', type, payload);
    } else {
      window.MathNetPVP.send(type, payload);
    }
  }

  function sync1204PvpHud(statusText) {
    if (!isPvpMode || !window.MathNetPVP) return;
    const oppRole = pvpRole === 'host' ? 'guest' : 'host';
    const mySc = (pvpState.scores && pvpState.scores[pvpRole]) || 0;
    const oppSc = (pvpState.scores && pvpState.scores[oppRole]) || 0;
    state.score = mySc;
    const sp = document.getElementById('scorePill');
    if (sp) sp.textContent = `⭐ ${mySc}`;
    window.MathNetPVP.updateHud({
      myScore: mySc,
      oppScore: oppSc,
      statusText: statusText || `S${state.stage} 過三關競速`,
    });
  }

  function hostStart1204S1() {
    const shuffled = [...S1_PAIRS].sort(() => Math.random() - 0.5);
    const valCounts = {}, chosen = [];
    for (const p of shuffled) {
      if (chosen.length >= 8) break;
      valCounts[p.val] = (valCounts[p.val] || 0) + 1;
      if (valCounts[p.val] <= 2) chosen.push(p);
    }
    const rawTiles = [];
    chosen.forEach((p, pairIdx) => {
      rawTiles.push({ uid: `${pairIdx}a`, val: p.val, tex: p.a, ids: p.ids, skill: p.skill, matched: false, claimedBy: null });
      rawTiles.push({ uid: `${pairIdx}b`, val: p.val, tex: p.b, ids: p.ids, skill: p.skill, matched: false, claimedBy: null });
    });
    const tiles = rawTiles.sort(() => Math.random() - 0.5);
    const pkt = { tiles, scores: { ...pvpState.scores } };
    window.MathNetPVP.send('D1204_S1_INIT', pkt);
    load1204PvpS1(pkt);
  }

  function load1204PvpS1(pkt) {
    if (!isPvpMode) return;
    clearTimers();
    state.stage = 1;
    state.sessionOver = false;
    pvpState.scores = pkt.scores || pvpState.scores;
    document.documentElement.style.setProperty('--accent', '#38bdf8');
    document.querySelectorAll('.stage-tab').forEach(b => b.classList.toggle('active', Number(b.dataset.stage) === 1));
    document.getElementById('topMissionBanner').classList.remove('visible', 's3-theme', 'boss-theme');
    const bf = document.getElementById('boardFrame'); if (bf) bf.classList.remove('wide-mode');

    s1.tiles = (pkt.tiles || []).map(t => ({ ...t }));
    s1.totalPairs = Math.floor(s1.tiles.length / 2);
    s1.matchedPairs = 0;
    s1.selectedIdx = null;
    setMission('⚔️ S1 匿名對戰：搶先配對兩個等值方塊即得分！');
    setProgress('Stage 1 搶答', 0, s1.totalPairs);
    setControls([{ label: '⚔️ S1 搶答競速中（同題同步）', primary: true, onClick: () => {} }]);
    renderStage1();
    sync1204PvpHud('⚡ S1 消消樂搶答');
  }

  function hostStart1204S2(anchorIdx) {
    const grp = S2_ANCHORS[anchorIdx];
    const combined = [
      ...grp.targets.map(t => ({ ...t, isTarget: true })),
      ...grp.decoys.map(d => ({ ...d, isTarget: false }))
    ];
    const order = combined.map((_, i) => i).sort(() => Math.random() - 0.5);
    const pkt = { anchorIdx, totalAnchors: pvpState.s2MaxAnchors, order, scores: { ...pvpState.scores } };
    window.MathNetPVP.send('D1204_S2_INIT', pkt);
    load1204PvpS2(pkt);
  }

  function load1204PvpS2(pkt) {
    if (!isPvpMode) return;
    clearTimers();
    state.stage = 2;
    pvpState.scores = pkt.scores || pvpState.scores;
    document.documentElement.style.setProperty('--accent', '#c084fc');
    document.querySelectorAll('.stage-tab').forEach(b => b.classList.toggle('active', Number(b.dataset.stage) === 2));
    const bf = document.getElementById('boardFrame'); if (bf) bf.classList.add('wide-mode');

    s2.anchorIdx = pkt.anchorIdx;
    s2.hitsOnAnchor = 0;
    s2.paused = false;
    s2.speedMult = 1.0;
    const grp = S2_ANCHORS[s2.anchorIdx];
    const banner = document.getElementById('topMissionBanner');
    banner.innerHTML = renderInlineText(`✨ ${grp.tip}`);
    banner.classList.add('visible', 's3-theme');
    setMission(`⚔️ S2 滾動搶答（第 ${s2.anchorIdx + 1}/${pkt.totalAnchors} 組・誰先點中目標誰得分！）`);
    setProgress('Stage 2 進度', s2.anchorIdx, pkt.totalAnchors);
    setControls([{ label: '⚔️ S2 傳送帶同步競速中', primary: true, onClick: () => {} }]);

    const board = document.getElementById('gridBoard');
    board.className = 's3-arena';
    board.innerHTML = `
      <div class="s3-lanes">
        <div class="s3-lane" id="s2Lane0"><span class="s3-lane-dir">上排傳送帶 ➔ ➔</span></div>
        <div class="s3-lane" id="s2Lane1"><span class="s3-lane-dir">下排傳送帶 ➔ ➔</span></div>
      </div>
      <div class="s3-dock-wrap">
        <div class="s3-anchor-card" id="s2AnchorCard">
          <div class="s3-anchor-label">🎯 目前鎖定目標（搶答 <span id="s2HitText">0/3</span>）</div>
          <div class="s3-anchor-math">${renderMath(grp.anchorTex)}</div>
          <div class="s3-pips" id="s2Pips"><span class="s3-pip"></span><span class="s3-pip"></span><span class="s3-pip"></span></div>
        </div>
      </div>`;

    const combined = [
      ...grp.targets.map(t => ({ ...t, isTarget: true, gone: false })),
      ...grp.decoys.map(d => ({ ...d, isTarget: false, gone: false }))
    ];
    const ordered = (pkt.order || combined.map((_, i) => i)).map(i => combined[i]);
    s2.items = [];
    const laneEls = [document.getElementById('s2Lane0'), document.getElementById('s2Lane1')];
    const spacing = 236, laneCounts = [0, 0];
    ordered.forEach((item, idx) => {
      const laneIdx = idx % 2;
      const slotInLane = laneCounts[laneIdx]++;
      const el = document.createElement('button');
      el.className = 's3-card';
      el.innerHTML = renderMath(item.tex);
      const startX = -160 + slotInLane * spacing + (laneIdx === 1 ? 105 : 0);
      const obj = { ...item, _pvpIdx: idx, lane: laneIdx, el, x: startX, speed: laneIdx === 0 ? 42 : 34 };
      el.style.left = `${obj.x}px`;
      el.addEventListener('click', () => onS2CardClick(obj));
      laneEls[laneIdx].appendChild(el);
      s2.items.push(obj);
    });
    resizeCanvas();
    s2.lastTs = performance.now();
    s2.rafId = requestAnimationFrame(tickS2Conveyor);
    sync1204PvpHud('⚡ S2 滾動傳送帶');
  }

  function hostStart1204S3(bossIdx, stepIdx) {
    const boss = S2_FINAL_BOSSES[bossIdx];
    const step = boss.steps[stepIdx];
    const totalChoices = 1 + step.decoys.length;
    const order = Array.from({ length: totalChoices }, (_, i) => i).sort(() => Math.random() - 0.5);
    const pkt = { bossIdx, stepIdx, totalBosses: pvpState.s3MaxBosses, order, scores: { ...pvpState.scores } };
    window.MathNetPVP.send('D1204_S3_INIT', pkt);
    load1204PvpS3(pkt);
  }

  function load1204PvpS3(pkt) {
    if (!isPvpMode) return;
    clearTimers();
    state.stage = 3;
    pvpState.scores = pkt.scores || pvpState.scores;
    document.documentElement.style.setProperty('--accent', '#fb7185');
    document.querySelectorAll('.stage-tab').forEach(b => b.classList.toggle('active', Number(b.dataset.stage) === 3));
    const bf = document.getElementById('boardFrame'); if (bf) bf.classList.add('wide-mode');

    s3.bossIdx = pkt.bossIdx;
    s3.stepIdx = pkt.stepIdx;
    s3.locked = false;
    const boss = S2_FINAL_BOSSES[s3.bossIdx];
    const step = boss.steps[s3.stepIdx];
    const banner = document.getElementById('topMissionBanner');
    banner.innerHTML = renderInlineText(`🔥 ${step.q}`);
    banner.className = 'top-mission-banner visible boss-theme';
    setMission(`⚔️ S3 決戰搶答（第 ${s3.bossIdx + 1}/${pkt.totalBosses} 題・率先推導正確即得分！）`);
    setProgress('Stage 3 決戰', s3.bossIdx, pkt.totalBosses);
    setControls([{ label: '🔥 S3 決戰時刻同步競速中', primary: true, onClick: () => {} }]);

    const pipsHtml = boss.steps.map((_, i) => `<span class="s3-pip ${i < s3.stepIdx ? 'filled' : ''}"></span>`).join('');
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
      </div>`;

    const combined = [{ ...step.ok, isTarget: true }, ...step.decoys.map(d => ({ ...d, isTarget: false }))];
    const ordered = (pkt.order || combined.map((_, i) => i)).map(i => combined[i]);
    const gridEl = document.getElementById('finalChoicesGrid');
    s3.items = [];
    ordered.forEach((item, idx) => {
      const el = document.createElement('button');
      el.className = 'final-choice-card';
      el.innerHTML = `<span class="final-key-tag">${idx + 1}</span><span class="tile-math-wrap">${renderMath(item.tex)}</span>`;
      const obj = { ...item, el, idx, _pvpIdx: idx };
      el.addEventListener('click', () => onFinalCardClick(obj));
      gridEl.appendChild(el);
      s3.items.push(obj);
    });
    resizeCanvas();
    sync1204PvpHud('🔥 S3 決戰時刻');
  }

  function processHost1204Action(actorRole, type, payload) {
    if (!isPvpMode || pvpRole !== 'host' || state.sessionOver) return;
    if (type === 'D1204_S1_CLAIM' && state.stage === 1) {
      const i1 = Number(payload.idx1), i2 = Number(payload.idx2);
      const t1 = s1.tiles[i1], t2 = s1.tiles[i2];
      if (!t1 || !t2 || i1 === i2 || t1.val !== t2.val) return;
      if (!t1.matched && !t2.matched) {
        t1.matched = true; t2.matched = true;
        t1.claimedBy = actorRole; t2.claimedBy = actorRole;
        s1.matchedPairs++;
        pvpState.scores[actorRole] += 120;
        const evt = { stage: 1, kind: 'claim', idx1: i1, idx2: i2, actorRole, val: t1.val, matchedPairs: s1.matchedPairs, scores: { ...pvpState.scores } };
        window.MathNetPVP.send('D1204_EVENT', evt);
        apply1204PvpEvent(evt);
        if (s1.matchedPairs >= s1.totalPairs) {
          setTimeout(() => { if (isPvpMode && pvpRole === 'host' && !state.sessionOver) hostStart1204S2(0); }, 1000);
        }
      } else {
        const evt = { stage: 1, kind: 'late', actorRole, scores: { ...pvpState.scores } };
        window.MathNetPVP.send('D1204_EVENT', evt);
        apply1204PvpEvent(evt);
      }
    } else if (type === 'D1204_S2_CLAIM' && state.stage === 2) {
      if (payload.anchorIdx !== s2.anchorIdx) return;
      const it = s2.items[payload.itemIdx];
      if (!it) return;
      if (it.isTarget && !it.gone) {
        it.gone = true;
        s2.hitsOnAnchor++;
        pvpState.scores[actorRole] += 160;
        const grp = S2_ANCHORS[s2.anchorIdx];
        const evt = { stage: 2, kind: 'claim', anchorIdx: s2.anchorIdx, itemIdx: payload.itemIdx, actorRole, okMsg: it.okMsg, hitsOnAnchor: s2.hitsOnAnchor, scores: { ...pvpState.scores } };
        window.MathNetPVP.send('D1204_EVENT', evt);
        apply1204PvpEvent(evt);
        if (s2.hitsOnAnchor >= grp.targets.length) {
          setTimeout(() => {
            if (!isPvpMode || pvpRole !== 'host' || state.sessionOver) return;
            const nextA = s2.anchorIdx + 1;
            if (nextA < pvpState.s2MaxAnchors) hostStart1204S2(nextA);
            else hostStart1204S3(0, 0);
          }, 700);
        }
      } else if (it.isTarget && it.gone) {
        const evt = { stage: 2, kind: 'late', actorRole, scores: { ...pvpState.scores } };
        window.MathNetPVP.send('D1204_EVENT', evt);
        apply1204PvpEvent(evt);
      } else {
        pvpState.scores[actorRole] = Math.max(0, pvpState.scores[actorRole] - 40);
        const evt = { stage: 2, kind: 'wrong', anchorIdx: s2.anchorIdx, itemIdx: payload.itemIdx, actorRole, errMsg: it.errMsg, scores: { ...pvpState.scores } };
        window.MathNetPVP.send('D1204_EVENT', evt);
        apply1204PvpEvent(evt);
      }
    } else if (type === 'D1204_S3_CLAIM' && state.stage === 3) {
      if (payload.bossIdx !== s3.bossIdx || payload.stepIdx !== s3.stepIdx || s3.locked) return;
      const obj = s3.items[payload.choiceIdx];
      if (!obj) return;
      if (obj.isTarget) {
        s3.locked = true;
        pvpState.scores[actorRole] += 200;
        const evt = { stage: 3, kind: 'claim', bossIdx: s3.bossIdx, stepIdx: s3.stepIdx, choiceIdx: payload.choiceIdx, actorRole, msg: obj.msg, scores: { ...pvpState.scores } };
        window.MathNetPVP.send('D1204_EVENT', evt);
        apply1204PvpEvent(evt);
        setTimeout(() => {
          if (!isPvpMode || pvpRole !== 'host' || state.sessionOver) return;
          const boss = S2_FINAL_BOSSES[s3.bossIdx];
          let nBoss = s3.bossIdx, nStep = s3.stepIdx + 1;
          if (nStep >= boss.steps.length) { nBoss++; nStep = 0; }
          if (nBoss >= pvpState.s3MaxBosses) {
            window.MathNetPVP.send('D1204_END', { scores: { ...pvpState.scores } });
            end1204PvpMatch(pvpState.scores);
          } else {
            hostStart1204S3(nBoss, nStep);
          }
        }, 550);
      } else {
        pvpState.scores[actorRole] = Math.max(0, pvpState.scores[actorRole] - 40);
        const evt = { stage: 3, kind: 'wrong', bossIdx: s3.bossIdx, stepIdx: s3.stepIdx, choiceIdx: payload.choiceIdx, actorRole, msg: obj.msg, scores: { ...pvpState.scores } };
        window.MathNetPVP.send('D1204_EVENT', evt);
        apply1204PvpEvent(evt);
      }
    } else if (type === 'D1204_WRONG') {
      pvpState.scores[actorRole] = Math.max(0, pvpState.scores[actorRole] - 40);
      const evt = { stage: payload.stage || state.stage, kind: 'wrong', idx1: payload.idx1, idx2: payload.idx2, actorRole, scores: { ...pvpState.scores } };
      window.MathNetPVP.send('D1204_EVENT', evt);
      apply1204PvpEvent(evt);
    }
  }

  function apply1204PvpEvent(evt) {
    if (!isPvpMode) return;
    pvpState.scores = evt.scores || pvpState.scores;
    const isMe = evt.actorRole === pvpRole;
    const actorLabel = isMe ? '你' : pvpOppCode;

    if (evt.stage === 1 && state.stage === 1) {
      if (evt.kind === 'claim') {
        const board = document.getElementById('gridBoard');
        const t1 = s1.tiles[evt.idx1], t2 = s1.tiles[evt.idx2];
        if (t1) { t1.matched = true; t1.claimedBy = evt.actorRole; }
        if (t2) { t2.matched = true; t2.claimedBy = evt.actorRole; }
        s1.matchedPairs = evt.matchedPairs || (s1.matchedPairs + 1);
        if (s1.selectedIdx === evt.idx1 || s1.selectedIdx === evt.idx2) s1.selectedIdx = null;
        if (board && board.children[evt.idx1] && board.children[evt.idx2]) {
          spawnLightning(getTileCenter(board.children[evt.idx1]), getTileCenter(board.children[evt.idx2]), isMe ? '#10b981' : '#f43f5e');
        }
        SFX.match(1);
        renderStage1();
        if (board) {
          [evt.idx1, evt.idx2].forEach(idx => {
            if (board.children[idx]) board.children[idx].classList.add(isMe ? 'mp-tile-claimed-me' : 'mp-tile-claimed-opp');
          });
        }
        setProgress('Stage 1 搶答', s1.matchedPairs, s1.totalPairs);
        showDiag(isMe ? `⚡ 你搶先配對成功 (+120⭐)！兩者皆 = ${evt.val}` : `⚔️ ${actorLabel} 搶先配對（= ${evt.val}）！`, isMe);
      } else if (evt.kind === 'late' && isMe) {
        showDiag('❌ 該組已被對手搶先消除 (0 分)');
      } else if (evt.kind === 'wrong' && isMe) {
        SFX.wrong();
        showDiag('❌ 配對不相等 (-40⭐)');
      }
    } else if (evt.stage === 2 && state.stage === 2 && evt.anchorIdx === s2.anchorIdx) {
      const it = s2.items[evt.itemIdx];
      if (evt.kind === 'claim' && it) {
        it.gone = true;
        it.el.classList.add('hit-gone');
        s2.hitsOnAnchor = evt.hitsOnAnchor;
        const anchorEl = document.getElementById('s2AnchorCard');
        if (anchorEl) spawnLightning(getTileCenter(it.el), getTileCenter(anchorEl), isMe ? '#10b981' : '#f43f5e');
        const hitText = document.getElementById('s2HitText');
        if (hitText) hitText.textContent = `${s2.hitsOnAnchor}/3`;
        document.querySelectorAll('#s2Pips .s3-pip').forEach((p, i) => p.classList.toggle('filled', i < s2.hitsOnAnchor));
        SFX.merge(1);
        showDiag(isMe ? `✨ 你搶中目標 (+160⭐)！${evt.okMsg}` : `⚔️ ${actorLabel} 搶中目標！`, isMe);
      } else if (evt.kind === 'late' && isMe) {
        showDiag('❌ 對手已搶先擊中該方塊 (0 分)');
      } else if (evt.kind === 'wrong' && isMe && it) {
        SFX.wrong();
        it.el.classList.add('wrong-shake');
        showDiag(`❌ 點錯幹擾項 (-40⭐)！${evt.errMsg || ''}`);
      }
    } else if (evt.stage === 3 && state.stage === 3 && evt.bossIdx === s3.bossIdx && evt.stepIdx === s3.stepIdx) {
      const obj = s3.items[evt.choiceIdx];
      if (evt.kind === 'claim' && obj) {
        s3.locked = true;
        obj.el.classList.add('hit-gone');
        SFX.shield(1);
        showDiag(isMe ? `💥 搶先推導命中 (+200⭐)！${evt.msg}` : `⚔️ ${actorLabel} 搶先推導命中！`, isMe);
      } else if (evt.kind === 'wrong' && isMe && obj) {
        SFX.wrong();
        obj.el.classList.add('wrong-shake');
        showDiag(`❌ 推導錯誤 (-40⭐)！${evt.msg || ''}`);
      }
    }
    sync1204PvpHud();
  }

  function end1204PvpMatch(finalScores) {
    if (!isPvpMode) return;
    clearTimers();
    state.sessionOver = true;
    pvpState.scores = finalScores || pvpState.scores;
    const oppRole = pvpRole === 'host' ? 'guest' : 'host';
    const mySc = pvpState.scores[pvpRole] || 0;
    const oppSc = pvpState.scores[oppRole] || 0;
    const won = mySc > oppSc;
    const draw = mySc === oppSc;
    SFX.win();
    if (mySc >= 200 || won) notifyFormula4CDGameCleared(mySc);
    try {
      if (!new URLSearchParams(window.location.search).get('demo') && window.GameBridge) {
        const stu = window.GameBridge.getCurrentStudent();
        window.GameBridge.report({ gameId: 'formula-4cd-3stage', score: mySc, win: won, durationMs: 60000, student: stu, skipDurationRecord: window.parent !== window });
      }
    } catch (e) {}
    isPvpMode = false;
    window.MathNetPVP.showResult({
      won: won,
      draw: draw,
      title: won ? '🏆 公式過三關對戰勝利！' : (draw ? '🤝 旗鼓相當！' : '⚔️ 惜敗對手'),
      subtitle: won ? '你的三關搶答與消消樂速度領先全場！' : (draw ? '雙方分數平手！' : `${pvpOppCode} 搶得了更多關卡得分`),
      myScore: mySc,
      oppScore: oppSc,
      onReturnSingle: function () { resetFullSession(); }
    });
  }

  function init1204PVP() {
    if (!window.MathNetPVP) return;
    window.MathNetPVP.init({
      gameId: 'formula-4cd-3stage',
      mode: 'realtime',
      onPauseSinglePlayer: function () { pvpPaused = true; },
      onResumeSinglePlayer: function (reason) {
        pvpPaused = false;
        if (reason) showDiag(reason, true);
      },
      onStartMatch: function (info) {
        isPvpMode = true;
        pvpRole = info.role;
        pvpMyCode = info.myCodename;
        pvpOppCode = info.oppCodename;
        pvpPaused = false;
        pvpState = { scores: { host: 0, guest: 0 }, s2MaxAnchors: Math.min(3, S2_ANCHORS.length), s3MaxBosses: Math.min(2, S2_FINAL_BOSSES.length) };
        closeModal();
        if (info.role === 'host') hostStart1204S1();
        else window.MathNetPVP.updateHud({ myScore: 0, oppScore: 0, statusText: '同步對戰題盤中…' });
      },
      onMessage: function (type, payload) {
        if (!isPvpMode) return;
        if (type === 'D1204_S1_INIT' && pvpRole === 'guest') load1204PvpS1(payload);
        else if (type === 'D1204_S2_INIT' && pvpRole === 'guest') load1204PvpS2(payload);
        else if (type === 'D1204_S3_INIT' && pvpRole === 'guest') load1204PvpS3(payload);
        else if ((type === 'D1204_S1_CLAIM' || type === 'D1204_S2_CLAIM' || type === 'D1204_S3_CLAIM' || type === 'D1204_WRONG') && pvpRole === 'host') {
          processHost1204Action('guest', type, payload);
        } else if (type === 'D1204_EVENT' && pvpRole === 'guest') {
          apply1204PvpEvent(payload);
        } else if (type === 'D1204_END' && pvpRole === 'guest') {
          end1204PvpMatch(payload.scores);
        }
      },
      onOpponentLeft: function () {
        isPvpMode = false; pvpPaused = false;
        showDiag('⚠️ 對手已離開對戰，已恢復單機模式', true);
        resetFullSession();
      },
      onExitToSinglePlayer: function () {
        isPvpMode = false; pvpPaused = false;
        resetFullSession();
      }
    });
  }

  window.addEventListener('load', () => {
    initThreeScene();
    resizeCanvas();
    startSessionTimer();
    updateHUD();
    switchStage(1, true);
    requestAnimationFrame(fxLoop);
    init1204PVP();
    if (new URLSearchParams(window.location.search).get('demo') === '1') {
      setTimeout(startDemoAutoPlay, 550);
    } else if (window.MathNetPVP) {
      window.MathNetPVP.onSinglePlayerStart();
    }
  });
