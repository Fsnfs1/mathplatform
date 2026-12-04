/* ==========================================================================
   10 秒無操作自動漫遊與紅軍將領數學遊戲隨機演示（Attract / Demo Mode）
   - 依逐字稿字數動態延時：每 15 字至少 30 秒（calcMonologueDurationMs >= 30000）
   - 紅軍將領獨白搭配 face-logo 卡通人臉頭像與逐字打字機呈現
   - 內建 Web Audio API《紅軍長征路》進行曲背景 MIDI 音效（啟動演示即播、移動鼠標即停）
   ========================================================================== */

import { RED_ARMY_GENERALS } from './roster.js';
import { createDemoFaceTracker } from './demo-face-tracker.js?v=20261204b';

const IDLE_MS = 10000;

export const FACE_LOGOS = [
  'fcyym2016072905p24_b.jpg',
  'fcyym2016072905p25_b.jpg',
  'fcyym2016072905p26_b.jpg',
  'fcyym2016072905p28_b.jpg',
  'fcyym2016072905p29_b.jpg',
];

function getFaceUrl(filename) {
  return new URL('../face-logo/' + filename, import.meta.url).href;
}

export function calcMonologueDurationMs(text) {
  const cleanCount = String(text || '').replace(/\s+/g, '').length;
  return Math.max(30000, cleanCount * 2000);
}

export function calcZoneSubtitleDurationMs(text) {
  const chars = Array.from(String(text || ''));
  return Math.max(4500, chars.length * 170 + 1800);
}

const ZONE_SCRIPT = [
  {
    zone: 'hall',
    text: (g) => `吾乃${g}，今賀新華廿九校慶，願數理薪火永傳！`,
  },
  {
    zone: 'gallery',
    text: (g) => `${g}觀榮譽長廊，讚新華學子屢奪國際奧數殊榮！`,
  },
  {
    zone: 'brochure',
    text: (g) => `${g}閱招生章程，欣見新華廿九載育才碩果滿枝！`,
  },
  {
    zone: 'arcade',
    text: (g) => `${g}赴數學挑戰區，以長征勇氣與諸君共試算力！`,
  },
];

const DEMO_GAMES = [
  {
    idx: 0,
    title: '《新華 29 載 · 幾何測繪師》',
    text: (g) => `${g}演練幾何測繪，巧取正弦餘弦共克數理難關！`,
  },
  {
    idx: 1,
    title: '《新華 29 週年 · 祈福金星爭奪戰》',
    text: (g) => `${g}對弈祈福金星，巧算餘數搶佔制勝星陣！`,
  },
  {
    idx: 2,
    title: '《新華 29 週年 · 數韻禮柱疊環》',
    text: (g) => `${g}挑戰數韻禮柱，運籌奇偶平衡勝似長征！`,
  },
  {
    idx: 3,
    title: '《新華 29 週年 · 指對秘境過三關》',
    text: (g) => `${g}勇闖指對秘境三關，精算底數換底破除數理迷霧！`,
  },
  {
    idx: 4,
    title: '《新華 29 週年 · 數列排陣過三關》',
    text: (g) => `${g}督戰數列排陣三關，等差等比與歸納法一步不退！`,
  },
];

/* ================= 5 通道交響 MIDI 引擎：《東方紅》＆《保衛黃河》 ================= */
const MIDI_SONGS = [
  {
    name: '東方紅',
    bpm: 94,
    // 64 eighth-note steps (8 measures of 4/4), authentic pentatonic melody
    melody: [
      79, 0, 79, 81, 74, 0, 0, 0,
      72, 0, 72, 69, 74, 0, 0, 0,
      79, 0, 79, 0, 81, 84, 81, 79,
      72, 0, 72, 69, 74, 0, 0, 0,
      79, 0, 74, 0, 72, 0, 69, 67,
      74, 76, 74, 72, 69, 0, 67, 0,
      79, 79, 81, 0, 79, 74, 72, 69,
      67, 0, 0, 0, 0, 0, 0, 0,
    ],
    chords: [
      [55, 59, 62], [50, 55, 57], [48, 52, 55], [50, 54, 57],
      [55, 59, 62], [53, 57, 60], [48, 52, 55], [55, 59, 62],
    ],
  },
  {
    name: '保衛黃河',
    bpm: 118,
    // 64 eighth-note steps (heroic Yellow River march)
    melody: [
      67, 72, 76, 72, 67, 0, 0, 0,
      67, 72, 76, 72, 67, 0, 0, 0,
      79, 0, 76, 0, 72, 0, 69, 0,
      67, 0, 72, 74, 76, 74, 72, 0,
      76, 79, 76, 79, 81, 79, 76, 0,
      74, 76, 74, 72, 69, 67, 72, 0,
      67, 72, 74, 76, 79, 76, 79, 81,
      79, 76, 74, 76, 72, 0, 0, 0,
    ],
    chords: [
      [48, 52, 55], [48, 55, 60], [53, 57, 60], [55, 59, 62],
      [48, 52, 55], [55, 59, 62], [53, 57, 60], [48, 52, 55],
    ],
  },
];

export const LongMarchMidiBGM = {
  ctx: null,
  master: null,
  compressor: null,
  bgmBus: null,
  noiseBuf: null,
  timer: null,
  playing: false,
  step: 0,
  songIdx: 0,
  next: 0,
  onSongChange: null,

  unlock() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (!this.ctx) {
        this.ctx = new AC();
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 6;
        this.compressor.attack.value = 0.004;
        this.compressor.release.value = 0.16;

        this.master = this.ctx.createGain();
        this.master.gain.value = 0.88;
        this.master.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);

        this.bgmBus = this.ctx.createGain();
        this.bgmBus.gain.value = 0.92;
        this.bgmBus.connect(this.master);

        const len = this.ctx.sampleRate;
        const buf = this.ctx.createBuffer(1, len, len);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        this.noiseBuf = buf;
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    } catch (_) {
      return false;
    }
  },

  // Channel 1: Lead Brass / Bugle Horn (detuned sawtooth + lowpass sweep)
  playBrassLead(freq, dur, delay) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + delay;
    const o1 = this.ctx.createOscillator();
    const o2 = this.ctx.createOscillator();
    const fl = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    o1.type = 'sawtooth';
    o2.type = 'square';
    o1.frequency.setValueAtTime(freq, t);
    o2.frequency.setValueAtTime(freq * 1.004, t);
    fl.type = 'lowpass';
    fl.frequency.setValueAtTime(900, t);
    fl.frequency.linearRampToValueAtTime(3200, t + 0.06);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.025);
    g.gain.setValueAtTime(0.14, t + Math.max(0.04, dur * 0.72));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o1.connect(fl);
    o2.connect(fl);
    fl.connect(g);
    g.connect(this.bgmBus);
    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.04);
    o2.stop(t + dur + 0.04);
  },

  // Channel 2: Warm Symphonic String Pad (sustained 3-voice harmony)
  playStringPad(chordMidi, hz, dur, delay) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + delay;
    const fl = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    fl.type = 'lowpass';
    fl.frequency.setValueAtTime(1600, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.09, t + 0.14);
    g.gain.setValueAtTime(0.08, t + Math.max(0.2, dur * 0.75));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    fl.connect(g);
    g.connect(this.bgmBus);
    chordMidi.forEach((m) => {
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(hz(m), t);
      o.connect(fl);
      o.start(t);
      o.stop(t + dur + 0.05);
    });
  },

  // Channel 3: Plucked Arpeggio Harmony
  playPluckArp(freq, dur, delay) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.11, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.bgmBus);
    o.start(t);
    o.stop(t + dur + 0.03);
  },

  // Channel 4: Tuba Bass + Timpani Punch on Downbeat
  playTubaTimpani(bassFreq, isDownbeat, dur, delay) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(bassFreq, t);
    const fl = this.ctx.createBiquadFilter();
    fl.type = 'lowpass';
    fl.frequency.setValueAtTime(420, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.24, t + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(fl);
    fl.connect(g);
    g.connect(this.bgmBus);
    o.start(t);
    o.stop(t + dur + 0.04);

    if (isDownbeat) {
      const k = this.ctx.createOscillator();
      const kg = this.ctx.createGain();
      k.type = 'sine';
      k.frequency.setValueAtTime(115, t);
      k.frequency.exponentialRampToValueAtTime(42, t + 0.14);
      kg.gain.setValueAtTime(0.26, t);
      kg.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      k.connect(kg);
      kg.connect(this.bgmBus);
      k.start(t);
      k.stop(t + 0.18);
    }
  },

  // Channel 5: Marching Snare & Cymbals
  noise(dur, vol, freq, delay, filterType) {
    if (!this.ctx || !this.noiseBuf || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    const fl = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    src.buffer = this.noiseBuf;
    fl.type = filterType;
    fl.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(fl);
    fl.connect(g);
    g.connect(this.bgmBus);
    src.start(t, Math.random() * 0.4);
    src.stop(t + dur + 0.04);
  },

  scheduleNote(song, s, spb, delay) {
    if (delay < 0) return;
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const barIdx = Math.floor(s / 8) % song.chords.length;
    const chord = song.chords[barIdx];
    const i = s % 8;

    // Channel 1: Brass Melody
    const mn = song.melody[s % song.melody.length];
    if (mn) {
      let hold = 1;
      for (let k = 1; k <= 3; k++) {
        if (song.melody[(s + k) % song.melody.length] === 0) hold++;
        else break;
      }
      this.playBrassLead(hz(mn), spb * Math.min(2.8, hold * 0.9), delay);
    }

    // Channel 2: String Pad every bar
    if (i === 0) {
      this.playStringPad(chord, hz, spb * 7.8, delay);
    }

    // Channel 3: Plucked Arpeggio
    this.playPluckArp(hz(chord[i % chord.length] + 12), spb * 0.85, delay);

    // Channel 4: Tuba Bass + Timpani Downbeat
    if (i % 2 === 0) {
      const bassNote = i % 4 === 0 ? chord[0] : chord[2];
      this.playTubaTimpani(hz(bassNote - 12), i % 4 === 0, spb * 1.6, delay);
    }

    // Channel 5: Snare & Cymbal Percussion
    if (i === 2 || i === 6) this.noise(0.11, 0.14, 2400, delay, 'bandpass');
    if (i === 0) this.noise(0.22, 0.08, 6200, delay, 'highpass');
    else if (i % 2 === 1) this.noise(0.04, 0.045, 7000, delay, 'highpass');
  },

  currentSong() {
    return MIDI_SONGS[this.songIdx % MIDI_SONGS.length];
  },

  start() {
    this.unlock();
    this.playing = true;
    if (this.timer) return;
    this.step = 0;
    this.next = this.ctx ? this.ctx.currentTime + 0.08 : 0;
    this.timer = setInterval(() => {
      if (!this.playing) return;
      if (!this.ctx) this.unlock();
      if (!this.ctx || this.ctx.state !== 'running') return;
      const song = this.currentSong();
      const spb = 60 / song.bpm / 2;
      if (this.next < this.ctx.currentTime - 0.25) this.next = this.ctx.currentTime + 0.05;
      while (this.next < this.ctx.currentTime + 0.16) {
        if (this.step > 0 && this.step % 64 === 0) {
          this.songIdx = (this.songIdx + 1) % MIDI_SONGS.length;
          if (typeof this.onSongChange === 'function') this.onSongChange(this.currentSong());
        }
        this.scheduleNote(this.currentSong(), this.step, spb, this.next - this.ctx.currentTime);
        this.next += spb;
        this.step++;
      }
    }, 40);
  },

  stop() {
    this.playing = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },
};

const ONLINE_TRACKS = [
  {
    name: '東方紅（管弦樂版）',
    url: getFaceUrl('2 The East is Red-band.mp3'),
  },
  {
    name: '保衛黃河（中央樂團交響版）',
    url: getFaceUrl('Defend The Yellow River.mp3'),
  },
];

const OnlineTrackPlayer = {
  audio: null,
  idx: 0,
  playing: false,
  usingFallback: false,
  needsGesture: false,
  unlocked: false,
  onSongChange: null,
  onNeedGesture: null,

  currentSong() {
    if (this.usingFallback) return LongMarchMidiBGM.currentSong();
    return ONLINE_TRACKS[this.idx % ONLINE_TRACKS.length];
  },

  _ensureAudio() {
    if (!this.audio) {
      this.audio = new Audio();
      this.audio.preload = 'auto';
      this.audio.volume = 0.85;
      this.audio.addEventListener('ended', () => {
        if (!this.playing) return;
        this.idx = (this.idx + 1) % ONLINE_TRACKS.length;
        this._playCurrent();
      });
      this.audio.addEventListener('error', () => {
        if (!this.playing) return;
        this._fallbackToMidi();
      });
    }
    return this.audio;
  },

  unlock() {
    LongMarchMidiBGM.unlock();
    const a = this._ensureAudio();
    if (!this.unlocked) {
      if (!this.playing) {
        if (!a.src) a.src = ONLINE_TRACKS[0].url;
        a.muted = true;
        const p = a.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (!this.playing) {
              a.pause();
              a.currentTime = 0;
            }
            a.muted = false;
            this.unlocked = true;
          }).catch(() => {
            a.muted = false;
          });
        }
      }
    }
    if (this.playing && (this.needsGesture || (this.audio && this.audio.paused))) {
      this.resumeWithGesture();
    }
  },

  resumeWithGesture() {
    this.needsGesture = false;
    this.unlocked = true;
    if (typeof this.onNeedGesture === 'function') this.onNeedGesture(false);
    if (this.usingFallback) {
      LongMarchMidiBGM.unlock();
      return;
    }
    const a = this._ensureAudio();
    const p = a.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  },

  start() {
    if (this.playing) return;
    this.playing = true;
    this.usingFallback = false;
    this.needsGesture = false;
    this.idx = Math.floor(Math.random() * ONLINE_TRACKS.length);
    this._playCurrent();
  },

  _playCurrent() {
    if (!this.playing) return;
    const track = ONLINE_TRACKS[this.idx % ONLINE_TRACKS.length];
    const a = this._ensureAudio();
    a.src = track.url;
    if (typeof this.onSongChange === 'function') this.onSongChange(track);
    const p = a.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        this.needsGesture = false;
        this.unlocked = true;
        if (typeof this.onNeedGesture === 'function') this.onNeedGesture(false);
      }).catch((err) => {
        if (!this.playing) return;
        // If browser blocked autoplay due to no prior user gesture, wait for gesture instead of discarding MP3
        if (err && err.name === 'NotAllowedError') {
          this.needsGesture = true;
          if (typeof this.onNeedGesture === 'function') this.onNeedGesture(true);
        } else {
          this._fallbackToMidi();
        }
      });
    }
  },

  _fallbackToMidi() {
    if (this.usingFallback) return;
    this.usingFallback = true;
    if (this.audio) {
      try { this.audio.pause(); } catch (_) {}
    }
    LongMarchMidiBGM.onSongChange = (song) => {
      if (typeof this.onSongChange === 'function') this.onSongChange(song);
    };
    LongMarchMidiBGM.start();
    if (typeof this.onSongChange === 'function') this.onSongChange(LongMarchMidiBGM.currentSong());
  },

  stop() {
    this.playing = false;
    this.usingFallback = false;
    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.currentTime = 0;
      } catch (_) {}
    }
    LongMarchMidiBGM.stop();
  },
};

export function initAttractDemo({
  nav,
  heroBoard,
  arcade,
  openGameModal,
  closeGameModal,
  isManualGameOpen,
  onDemoStateChange,
}) {
  const banner = document.getElementById('demo-banner');
  const heroModal = document.getElementById('hero-modal');
  const demoLbEl = document.getElementById('demo-leaderboards');
  const demoQrEl = document.getElementById('demo-qr-card');

  let lastActivityAt = performance.now();
  let demoActive = false;
  let inDemoGame = false;
  let demoEnteredAt = 0;
  let stepTimer = null;
  let typeTimer = null;
  let gamePollTimer = null;
  let gameEndScheduled = false;
  let currentGeneral = RED_ARMY_GENERALS[0];
  let currentFace = FACE_LOGOS[0];
  let stepIdx = 0;
  let gameCursor = Math.floor(Math.random() * DEMO_GAMES.length);

  const faceTracker = createDemoFaceTracker({
    isGameDemoOpen: () => demoActive && inDemoGame,
    onHallFollowStart: () => {
      clearStepTimer();
    },
    onHallFollowUpdate: (yawDeg) => {
      if (demoActive && !inDemoGame && typeof nav.setFaceLookRate === 'function') {
        nav.setFaceLookRate(yawDeg);
      }
    },
    onHallFollowEnd: () => {
      if (typeof nav.setFaceLookRate === 'function') {
        nav.setFaceLookRate(0);
      }
    },
    onCooldownEnd: () => {
      if (demoActive && !inDemoGame && !stepTimer) {
        stepTimer = setTimeout(runNextDemoStep, 6000);
      }
    },
    onGameSwitch: () => {
      if (demoActive && inDemoGame) {
        switchToNextDemoGame();
      }
    },
  });

  function pickGeneralAndFace() {
    const pool = RED_ARMY_GENERALS.filter((g) => g !== currentGeneral);
    currentGeneral = pool[Math.floor(Math.random() * pool.length)] || RED_ARMY_GENERALS[0];
    const idx = RED_ARMY_GENERALS.indexOf(currentGeneral);
    currentFace = FACE_LOGOS[(idx >= 0 ? idx : Math.floor(Math.random() * FACE_LOGOS.length)) % FACE_LOGOS.length];
    return { general: currentGeneral, face: currentFace };
  }

  function clearTypeTimer() {
    if (typeTimer) {
      clearInterval(typeTimer);
      typeTimer = null;
    }
  }

  function showBanner(title, fullLine, durMs) {
    if (!banner) return;
    clearTypeTimer();
    const faceUrl = getFaceUrl(currentFace);
    const secLabel = Math.round(durMs / 1000);
    banner.innerHTML = `
      <img class="demo-avatar" src="${faceUrl}" alt="紅軍將領卡通頭像">
      <div class="demo-copy">
        <strong>${title}</strong>
        <span class="demo-monologue"></span>
        <small>🎵 典藏原聲：《<span class="demo-song-name">${OnlineTrackPlayer.currentSong().name}</span>》· 本幕賞析 ${secLabel} 秒 · 滑動鼠標點擊右上角「退出 DEMO」返回登錄界面 <button id="demo-unmute-btn" type="button" style="display:${OnlineTrackPlayer.needsGesture ? 'inline-block' : 'none'};margin-left:8px;padding:2px 9px;border-radius:999px;border:1px solid #facc15;background:rgba(159,18,57,0.92);color:#fef08a;font-size:12px;font-weight:700;cursor:pointer;">🔊 點擊開啟配樂</button></small>
        <div class="demo-progress-track"><div class="demo-progress-bar"></div></div>
      </div>
    `;
    banner.classList.remove('hidden');

    const unmuteBtn = banner.querySelector('#demo-unmute-btn');
    if (unmuteBtn) {
      ['pointerdown', 'mousedown', 'click', 'touchstart'].forEach((evName) => {
        unmuteBtn.addEventListener(evName, (ev) => {
          ev.stopPropagation();
          if (evName === 'click') OnlineTrackPlayer.resumeWithGesture();
        });
      });
    }

    OnlineTrackPlayer.onSongChange = (song) => {
      const sn = banner.querySelector('.demo-song-name');
      if (sn && song) sn.textContent = song.name;
    };
    OnlineTrackPlayer.onNeedGesture = (need) => {
      const ub = banner.querySelector('#demo-unmute-btn');
      if (ub) ub.style.display = need ? 'inline-block' : 'none';
    };

    const monoEl = banner.querySelector('.demo-monologue');
    const barEl = banner.querySelector('.demo-progress-bar');
    if (barEl) {
      barEl.style.transition = 'none';
      barEl.style.width = '0%';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          barEl.style.transition = `width ${durMs}ms linear`;
          barEl.style.width = '100%';
        });
      });
    }

    // Typewriter reveal (~180ms/char so monologue unfolds cleanly and stays readable)
    const chars = Array.from(fullLine);
    let shown = 0;
    if (monoEl) {
      monoEl.textContent = chars[0] || '';
      shown = 1;
      typeTimer = setInterval(() => {
        if (!demoActive || shown >= chars.length) {
          clearTypeTimer();
          return;
        }
        shown++;
        monoEl.textContent = chars.slice(0, shown).join('');
      }, 170);
    }
  }

  function hideBanner() {
    clearTypeTimer();
    if (!banner) return;
    banner.classList.add('hidden');
  }

  function clearStepTimer() {
    if (stepTimer) {
      clearTimeout(stepTimer);
      stepTimer = null;
    }
  }

  function clearGamePollTimer() {
    if (gamePollTimer) {
      clearInterval(gamePollTimer);
      gamePollTimer = null;
    }
  }

  function scheduleReturnAfterGameEnd(delayMs = 2500) {
    if (!demoActive || gameEndScheduled) return;
    gameEndScheduled = true;
    clearGamePollTimer();
    clearStepTimer();
    stepTimer = setTimeout(() => {
      if (!demoActive) return;
      inDemoGame = false;
      closeGameModal();
      pickGeneralAndFace();
      stepIdx = 0;
      runNextDemoStep();
    }, delayMs);
  }

  function startDemoGameEndWatcher() {
    clearGamePollTimer();
    gameEndScheduled = false;
    gamePollTimer = setInterval(() => {
      if (!demoActive || gameEndScheduled) {
        clearGamePollTimer();
        return;
      }
      try {
        const iframe = document.querySelector('#game-modal iframe');
        const doc = iframe && (iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document));
        if (!doc || !doc.body) return;
        const mb = doc.getElementById('modalBackdrop');
        if (mb && mb.classList.contains('open') && doc.getElementById('replayAllBtn')) {
          scheduleReturnAfterGameEnd(2500);
          return;
        }
        if (doc.getElementById('game-over-screen')) {
          scheduleReturnAfterGameEnd(2500);
          return;
        }
        const h1 = doc.querySelector('.overlay h1');
        if (h1 && /DEFEAT|VICTORY|TIME\s*UP/i.test(h1.textContent || '')) {
          scheduleReturnAfterGameEnd(2500);
        }
      } catch (_) {
        // ignore cross-origin or loading states
      }
    }, 350);
  }

  function launchDemoGame() {
    if (!demoActive) return;
    clearStepTimer();
    clearGamePollTimer();
    if (typeof nav.setFaceLookRate === 'function') {
      nav.setFaceLookRate(0);
    }

    const dg = DEMO_GAMES[gameCursor % DEMO_GAMES.length];
    gameCursor++;
    const monologue = dg.text(currentGeneral);
    const durMs = Math.max(90000, calcMonologueDurationMs(monologue));

    inDemoGame = true;
    const target = arcade.interactables[dg.idx];
    if (target && target.userData && target.userData.game) {
      const baseGame = target.userData.game;
      const demoUrl = baseGame.url + (baseGame.url.includes('?') ? '&' : '?') + 'demo=1';
      openGameModal(Object.assign({}, baseGame, { url: demoUrl, isDemo: true }));
      showBanner(`🎮 紅軍將領・${currentGeneral} 正在演示 ${dg.title}`, monologue, durMs);
      startDemoGameEndWatcher();
    }

    stepTimer = setTimeout(() => {
      if (!demoActive) return;
      clearGamePollTimer();
      inDemoGame = false;
      closeGameModal();
      pickGeneralAndFace();
      stepIdx = 0;
      runNextDemoStep();
    }, durMs);
  }

  function switchToNextDemoGame() {
    if (!demoActive || !inDemoGame) return;
    launchDemoGame();
  }

  function runNextDemoStep() {
    if (!demoActive) return;
    clearStepTimer();

    if (stepIdx < ZONE_SCRIPT.length) {
      inDemoGame = false;
      closeGameModal();
      const st = ZONE_SCRIPT[stepIdx];
      stepIdx++;
      nav.teleportTo(st.zone);
      document.querySelectorAll('.nav-pill').forEach((p) => {
        p.classList.toggle('active', p.getAttribute('data-zone') === st.zone);
      });
      const monologue = st.text(currentGeneral);
      const durMs = calcZoneSubtitleDurationMs(monologue);
      showBanner(`🚩 紅軍將領・${currentGeneral} 蒞臨參觀`, monologue, durMs);
      stepTimer = setTimeout(runNextDemoStep, durMs);
      return;
    }

    // Launch a random math game in ?demo=1 mode with generous max duration
    // (will return to hall 3s after receiving game-end postMessage)
    launchDemoGame();
  }

  function onDemoGameMessage(ev) {
    if (!demoActive) return;
    const d = ev && ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'anniversary29_demo_game_end' || d.type === 'math_game_done' || d.event === 'game_over') {
      scheduleReturnAfterGameEnd(2500);
    }
  }
  window.addEventListener('message', onDemoGameMessage);

  function escHtmlDemo(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function renderDemoLeaderboards() {
    if (!demoLbEl) return;
    const data = heroBoard && typeof heroBoard.getLatestBoards === 'function'
      ? heroBoard.getLatestBoards()
      : null;
    if (!data || !Array.isArray(data.cfg)) return;

    demoLbEl.innerHTML = data.cfg.map((cfg) => {
      const list = (data.boards && data.boards[cfg.id]) || [];
      const rowsHtml = list.length > 0
        ? list.map((row, idx) => {
            const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
            return `<li><span class="demo-lb-rank">${medal}</span><span class="demo-lb-who">${escHtmlDemo(row.displayName)}</span><span class="demo-lb-val">${escHtmlDemo(row.score)}</span></li>`;
          }).join('')
        : `<li class="demo-lb-empty">暫無達標（${escHtmlDemo(cfg.thresholdLabel.replace('達標門檻：', ''))}）</li>`;
      return `
        <div class="demo-lb-card">
          <div class="demo-lb-head"><span>${escHtmlDemo(cfg.title)}</span><small>${escHtmlDemo(cfg.unit)}</small></div>
          <ol class="demo-lb-list">${rowsHtml}</ol>
        </div>
      `;
    }).join('');

    demoLbEl.classList.remove('two-col');
    document.body.classList.remove('demo-lb-twocol');
    const overflows = demoLbEl.scrollHeight > demoLbEl.clientHeight + 2;
    if (overflows) {
      demoLbEl.classList.add('two-col');
      document.body.classList.add('demo-lb-twocol');
    }
  }

  if (heroBoard && typeof heroBoard.onBoardsUpdate === 'function') {
    heroBoard.onBoardsUpdate(() => {
      if (demoActive) renderDemoLeaderboards();
    });
  }
  window.addEventListener('resize', () => {
    if (demoActive) renderDemoLeaderboards();
  });

  function showDemoOverlays() {
    document.body.classList.add('demo-active');
    if (demoLbEl) demoLbEl.classList.remove('hidden');
    if (demoQrEl) demoQrEl.classList.remove('hidden');
    renderDemoLeaderboards();
    if (heroBoard && typeof heroBoard.refresh === 'function') {
      heroBoard.refresh().catch(() => {});
    }
  }

  function hideDemoOverlays() {
    document.body.classList.remove('demo-active', 'demo-lb-twocol');
    if (demoLbEl) {
      demoLbEl.classList.add('hidden');
      demoLbEl.classList.remove('two-col');
    }
    if (demoQrEl) demoQrEl.classList.add('hidden');
  }

  function startDemo() {
    if (demoActive) return;
    if (isManualGameOpen()) return;
    demoActive = true;
    inDemoGame = false;
    demoEnteredAt = performance.now();
    if (heroModal) heroModal.classList.remove('open');
    if (typeof onDemoStateChange === 'function') onDemoStateChange(true);
    showDemoOverlays();
    OnlineTrackPlayer.start();
    faceTracker.start();
    pickGeneralAndFace();
    stepIdx = 0;
    runNextDemoStep();
  }

  let exitBtn = null;
  let exitBtnHideTimer = null;

  function ensureExitDemoButton() {
    if (exitBtn) return exitBtn;
    exitBtn = document.createElement('button');
    exitBtn.id = 'btn-exit-demo';
    exitBtn.type = 'button';
    exitBtn.textContent = '✕ 退出 DEMO';
    Object.assign(exitBtn.style, {
      position: 'fixed',
      zIndex: '100001',
      display: 'none',
      padding: '8px 16px',
      borderRadius: '999px',
      border: '2px solid #facc15',
      background: 'linear-gradient(135deg, #be123c, #991b1b)',
      color: '#fef08a',
      fontWeight: '800',
      fontSize: '14px',
      cursor: 'pointer',
      boxShadow: '0 8px 24px rgba(153, 27, 27, 0.55)',
      letterSpacing: '0.5px',
      whiteSpace: 'nowrap',
    });
    exitBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      exitDemoToLogin();
    });
    document.body.appendChild(exitBtn);
    return exitBtn;
  }

  function positionAndShowExitDemoButton() {
    if (!demoActive) return;
    const btn = ensureExitDemoButton();
    const helpBtn = document.getElementById('btn-help');
    if (helpBtn) {
      const r = helpBtn.getBoundingClientRect();
      btn.style.top = `${Math.round(r.bottom + 8)}px`;
      btn.style.right = `${Math.max(12, Math.round(window.innerWidth - r.right))}px`;
      btn.style.minWidth = `${Math.round(r.width)}px`;
    } else {
      btn.style.top = '64px';
      btn.style.right = '18px';
    }
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.justifyContent = 'center';
    if (exitBtnHideTimer) clearTimeout(exitBtnHideTimer);
    exitBtnHideTimer = setTimeout(() => {
      if (exitBtn && !exitBtn.matches(':hover')) {
        exitBtn.style.display = 'none';
      }
    }, 8000);
  }

  function hideExitDemoButton() {
    if (exitBtnHideTimer) {
      clearTimeout(exitBtnHideTimer);
      exitBtnHideTimer = null;
    }
    if (exitBtn) exitBtn.style.display = 'none';
  }

  function exitDemoToLogin() {
    if (!demoActive) return;
    demoActive = false;
    inDemoGame = false;
    if (typeof nav.setFaceLookRate === 'function') {
      nav.setFaceLookRate(0);
    }
    faceTracker.stop();
    hideExitDemoButton();
    hideDemoOverlays();
    OnlineTrackPlayer.stop();
    clearGamePollTimer();
    clearStepTimer();
    hideBanner();
    closeGameModal();
    if (typeof onDemoStateChange === 'function') onDemoStateChange(false);
    lastActivityAt = performance.now();
    if (heroBoard) heroBoard.open();
  }

  function onUserActivity(ev) {
    if (ev && ev.type !== 'mousemove') {
      OnlineTrackPlayer.unlock();
    } else {
      LongMarchMidiBGM.unlock();
    }
    if (demoActive) {
      if (performance.now() - demoEnteredAt < 350) return;
      positionAndShowExitDemoButton();
      return;
    }
    lastActivityAt = performance.now();
  }

  ['mousemove', 'pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((evt) => {
    window.addEventListener(evt, onUserActivity, { passive: true });
  });

  const idleInterval = setInterval(() => {
    if (demoActive) return;
    if (isManualGameOpen()) {
      lastActivityAt = performance.now();
      return;
    }
    if (performance.now() - lastActivityAt >= IDLE_MS) {
      startDemo();
    }
  }, 1000);

  return {
    startDemo,
    launchDemoGame,
    exitDemoToLogin,
    isDemoActive: () => demoActive,
    getMidiStatus: () => ({ playing: LongMarchMidiBGM.playing, ctxState: LongMarchMidiBGM.ctx ? LongMarchMidiBGM.ctx.state : 'uninit' }),
    getFaceTrackerState: () => faceTracker.getState(),
    simulateFaceSample: (s) => faceTracker.simulateFaceSample(s),
    destroy: () => {
      inDemoGame = false;
      if (typeof nav.setFaceLookRate === 'function') {
        nav.setFaceLookRate(0);
      }
      faceTracker.stop();
      clearInterval(idleInterval);
      clearGamePollTimer();
      clearStepTimer();
      clearTypeTimer();
      hideExitDemoButton();
      hideDemoOverlays();
      OnlineTrackPlayer.stop();
      if (typeof onDemoStateChange === 'function') onDemoStateChange(false);
    },
  };
}
