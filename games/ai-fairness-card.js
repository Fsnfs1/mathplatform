/* ==========================================================================
   新華 29 週年博弈遊戲：開局拋硬幣先手模組 + 29/90/2/9/0「取0個」限時功能卡
   ========================================================================== */
(function (global) {
    'use strict';

    function detectAnnivDigit(num) {
        var s = String(num);
        if (s.indexOf('29') !== -1) return '29';
        if (s.indexOf('90') !== -1) return '90';
        var m = s.match(/[290]/);
        return m ? m[0] : null;
    }

    function playExtraSound(soundManager, kind) {
        try {
            if (!soundManager) return;
            if (typeof soundManager.init === 'function') soundManager.init();
            var ac = soundManager.ctx;
            var dest = soundManager._sfxGain || (ac && ac.destination);
            if (!ac || !dest) return;
            var presets = {
                coin_flip: { freqs: [880, 1174.66, 1396.91], types: ['sine', 'triangle', 'sine'], vol: 0.08, dur: 0.35 },
                coin_win:  { freqs: [523.25, 659.25, 783.99, 1046.5], types: ['sine', 'triangle', 'sine', 'triangle'], vol: 0.1, dur: 0.45 },
                card:      { freqs: [587.33, 880, 1174.66], types: ['triangle', 'sine', 'sine'], vol: 0.11, dur: 0.5 },
                card_use:  { freqs: [659.25, 987.77, 1318.51], types: ['sine', 'triangle', 'sine'], vol: 0.12, dur: 0.4 }
            };
            var p = presets[kind];
            if (!p) return;
            var t0 = ac.currentTime;
            p.freqs.forEach(function (f, i) {
                var o = ac.createOscillator();
                var g = ac.createGain();
                o.type = p.types[i] || 'sine';
                o.frequency.setValueAtTime(f, t0);
                o.connect(g);
                g.connect(dest);
                g.gain.setValueAtTime(0, t0);
                g.gain.linearRampToValueAtTime(p.vol * (0.35 + i * 0.15), t0 + 0.03);
                g.gain.exponentialRampToValueAtTime(0.001, t0 + p.dur);
                o.start(t0);
                o.stop(t0 + p.dur + 0.05);
            });
        } catch (e) {}
    }

    function createController(opts) {
        var coinPending = false;
        var coinLandTimer = null;
        var coinDoneTimer = null;

        var cardTriggered = false;
        var cardActive = false;
        var cardRemainSec = 0;
        var cardTimerId = null;

        function removeCoinOverlay() {
            if (coinLandTimer !== null) { clearTimeout(coinLandTimer); coinLandTimer = null; }
            if (coinDoneTimer !== null) { clearTimeout(coinDoneTimer); coinDoneTimer = null; }
            coinPending = false;
            var ov = document.getElementById('coin-toss-overlay');
            if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
        }

        function dismissCard() {
            if (cardTimerId !== null) { clearInterval(cardTimerId); cardTimerId = null; }
            cardActive = false;
            cardRemainSec = 0;
            var slot = document.getElementById('zero-card-slot');
            if (slot) slot.classList.add('hidden');
            var btn = document.getElementById('zero-card-btn');
            if (btn) btn.classList.remove('urgent');
        }

        function resetAll() {
            removeCoinOverlay();
            dismissCard();
            cardTriggered = false;
        }

        function clearTimers() {
            removeCoinOverlay();
            dismissCard();
        }

        function ensureCardSlot() {
            var slot = document.getElementById('zero-card-slot');
            if (slot) return slot;
            var fZone = document.getElementById('formula-zone');
            if (!fZone) return null;
            slot = document.createElement('div');
            slot.id = 'zero-card-slot';
            slot.className = 'zero-card-wrap hidden';
            slot.innerHTML =
                '<button type="button" id="zero-card-btn" class="zero-card-btn">' +
                '  <div class="zero-card-top">' +
                '    <span id="zero-card-badge">🎴 校慶彩蛋功能卡</span>' +
                '    <span id="zero-card-timer" class="zero-card-timer">⏱ 10s</span>' +
                '  </div>' +
                '  <div class="zero-card-main">✨ 取 0 個（本回合不取，直接換 AI）</div>' +
                '  <div class="zero-card-bar-bg"><div id="zero-card-bar" class="zero-card-bar-fill"></div></div>' +
                '</button>';
            var anchor = document.getElementById('pillar-pills') || document.getElementById('selection-hint') || document.getElementById('action-grid');
            if (anchor && anchor.parentNode === fZone) {
                fZone.insertBefore(slot, anchor);
            } else {
                fZone.appendChild(slot);
            }
            var btn = document.getElementById('zero-card-btn');
            if (btn) {
                btn.addEventListener('click', function () {
                    useCard();
                });
            }
            return slot;
        }

        function checkAndTrigger() {
            if (coinPending || cardTriggered || cardActive) return false;
            if (!opts.canTrigger || !opts.canTrigger()) return false;
            var remVal = opts.getRemaining ? opts.getRemaining() : 0;
            if (remVal <= 0) return false;
            var matched = detectAnnivDigit(remVal);
            if (!matched) return false;

            cardTriggered = true;
            cardActive = true;
            cardRemainSec = 10;

            var slot = ensureCardSlot();
            var badge = document.getElementById('zero-card-badge');
            var timerEl = document.getElementById('zero-card-timer');
            var barEl = document.getElementById('zero-card-bar');
            var btn = document.getElementById('zero-card-btn');

            if (badge) badge.textContent = '🎴 ' + (opts.remLabel || '剩餘數量') + ' ' + remVal + ' 觸發「' + matched + '」彩蛋（本局僅1次）';
            if (timerEl) timerEl.textContent = '⏱ 10s';
            if (btn) btn.classList.remove('urgent');
            if (barEl) {
                barEl.style.transition = 'none';
                barEl.style.width = '100%';
                void barEl.offsetWidth;
                barEl.style.transition = 'width 0.95s linear';
            }
            if (slot) slot.classList.remove('hidden');

            if (!opts.isMuted || !opts.isMuted()) playExtraSound(opts.soundManager, 'card');
            if (opts.onFloat) opts.onFloat('🎴 觸發「' + matched + '」彩蛋！限時10秒【取0個】', '#FACC15');

            cardTimerId = setInterval(function () {
                if (!cardActive || !opts.isRoundAlive || !opts.isRoundAlive()) {
                    dismissCard();
                    return;
                }
                if (opts.isPaused && opts.isPaused()) return;
                cardRemainSec = Math.max(0, cardRemainSec - 1);
                if (timerEl) timerEl.textContent = '⏱ ' + cardRemainSec + 's';
                if (barEl) barEl.style.width = (cardRemainSec * 10) + '%';
                if (btn && cardRemainSec <= 3 && cardRemainSec > 0) btn.classList.add('urgent');
                if (cardRemainSec <= 0) {
                    dismissCard();
                    if (opts.onFloat) opts.onFloat('⏳ 【取0個】功能卡已過期消失', '#94A3B8');
                }
            }, 1000);
            return true;
        }

        function useCard() {
            if (!cardActive || coinPending) return false;
            if (!opts.canTrigger || !opts.canTrigger()) return false;
            dismissCard();
            if (!opts.isMuted || !opts.isMuted()) playExtraSound(opts.soundManager, 'card_use');
            if (opts.onFloat) opts.onFloat('🃏 使用功能卡：取 0 個！換 AI 出手', '#FACC15');
            if (opts.onUseZeroCard) opts.onUseZeroCard();
            return true;
        }

        function runCoinToss(firstTurn, playerName, onComplete) {
            removeCoinOverlay();
            coinPending = true;
            if (opts.onUIUpdate) opts.onUIUpdate();

            var isPlayerFirst = (firstTurn === 'player');
            var ov = document.createElement('div');
            ov.id = 'coin-toss-overlay';
            ov.className = 'coin-overlay' + (opts.isMobile ? ' coin-mobile' : '');
            ov.innerHTML =
                '<div class="coin-card">' +
                '  <div class="coin-title">🪙 拋硬幣決定先手</div>' +
                '  <div class="coin-stage">' +
                '    <div id="coin-3d-el" class="coin-3d">' +
                '      <div class="coin-face coin-front">' +
                '        <div class="coin-emoji">🌟</div>' +
                '        <div class="coin-label">你先手</div>' +
                '      </div>' +
                '      <div class="coin-face coin-back">' +
                '        <div class="coin-emoji">🤖</div>' +
                '        <div class="coin-label">AI 先手</div>' +
                '      </div>' +
                '    </div>' +
                '  </div>' +
                '  <div id="coin-result-text" class="coin-result">硬幣翻轉中…</div>' +
                '  <div id="coin-sub-text" class="coin-sub">正面：挑戰者先手 ｜ 反面：AI 導師先手</div>' +
                '</div>';
            document.body.appendChild(ov);

            var landed = false;
            var finished = false;
            function finalize() {
                if (finished) return;
                finished = true;
                removeCoinOverlay();
                if (typeof onComplete === 'function') onComplete();
            }

            ov.addEventListener('click', function () {
                if (landed) finalize();
            });

            if (!opts.isMuted || !opts.isMuted()) playExtraSound(opts.soundManager, 'coin_flip');
            requestAnimationFrame(function () {
                var coinEl = document.getElementById('coin-3d-el');
                if (coinEl) coinEl.classList.add(isPlayerFirst ? 'flip-player' : 'flip-ai');
            });

            coinLandTimer = setTimeout(function () {
                coinLandTimer = null;
                if (finished) return;
                landed = true;
                var resEl = document.getElementById('coin-result-text');
                var subEl = document.getElementById('coin-sub-text');
                if (resEl) {
                    resEl.textContent = isPlayerFirst
                        ? ('🎉 正面！由你（' + (playerName || '挑戰者') + '）先手！')
                        : '🤖 反面！由 AI 導師先手！';
                    resEl.style.color = isPlayerFirst ? '#34D399' : '#C084FC';
                }
                if (subEl) subEl.textContent = '點擊任意處立即開始，或自動進入對局…';
                if (!opts.isMuted || !opts.isMuted()) {
                    if (isPlayerFirst) playExtraSound(opts.soundManager, 'coin_win');
                    else if (opts.soundManager && typeof opts.soundManager.play === 'function') opts.soundManager.play('ai_take');
                }
                coinDoneTimer = setTimeout(function () {
                    coinDoneTimer = null;
                    finalize();
                }, 1050);
            }, 1480);
        }

        return {
            isCoinPending: function () { return coinPending; },
            isCardActive: function () { return cardActive; },
            resetAll: resetAll,
            clearTimers: clearTimers,
            dismissCard: dismissCard,
            checkAndTrigger: checkAndTrigger,
            useCard: useCard,
            runCoinToss: runCoinToss
        };
    }

    global.AIFairnessCard = {
        detectAnnivDigit: detectAnnivDigit,
        createController: createController
    };
})(window);
