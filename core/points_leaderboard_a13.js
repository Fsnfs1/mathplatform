/**
 * core/points_leaderboard_a13.js
 * A13 積分榜單（Top 20）：
 * - 優先向 GAS（action=ann29_points_top20）拉取全校積分前 20 名同學；
 *   若 GAS 尚未部署該 action，則自動回退至雲端同步之 MP_V2_POINTS_GLOBAL_MAP（剔除測試帳號 >= 98）計算前 20 名。
 * - 預設僅免費顯示第 1 名；每支付 10 積分可解鎖查看下一名次（第 2 名至第 20 名）。
 * - 扣分會同步寫入個人帳本（PointsLedger）、雲端餘額（POINTS_BAL）與事件同步紀錄，並刷新 A13 顯示。
 */
(function (root) {
  'use strict';

  if (root.__MP_A13_POINTS_LEADERBOARD_INSTALLED__) return;
  root.__MP_A13_POINTS_LEADERBOARD_INSTALLED__ = true;

  var UNLOCK_STORAGE_PREFIX = 'MP_A13_LB_UNLOCK_V1_';
  var CACHE_KEY = 'MP_A13_LB_TOP20_CACHE_V1';
  var COST_PER_RANK = 10;
  var MAX_RANKS = 20;
  var FREE_RANKS = 1;

  var _top20 = [];
  var _sourceLabel = '尚未載入';
  var _loading = false;
  var _lastFetchTs = 0;
  var _observerInstalled = false;

  function getBonus() {
    return root.MathCoreBonus || null;
  }

  function getConfig() {
    return root.MathCoreConfig || null;
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getLocalJson(key, fallback) {
    try {
      if (typeof localStorage !== 'undefined') {
        var raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      }
    } catch (e) {}
    return fallback;
  }

  function setLocalJson(key, val) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(val));
      }
    } catch (e) {}
  }

  function getMacauDateStr(ts) {
    var d = new Date(Number(ts || Date.now()) + 8 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }

  function isRealStudentNum(stuStr) {
    var n = Number(stuStr);
    return !isNaN(n) && n > 0 && n < 98;
  }

  function getCurrentStudentSession() {
    try {
      if (root.MathCoreAuth && typeof root.MathCoreAuth.getSession === 'function') {
        var s = root.MathCoreAuth.getSession();
        if (s && s.classID && s.studentID !== undefined && s.studentID !== null) return s;
      }
    } catch (e) {}
    var sources = [];
    try { if (typeof sessionStorage !== 'undefined') sources.push(sessionStorage.getItem('MP_V2_SESSION')); } catch (e) {}
    try { if (typeof localStorage !== 'undefined') sources.push(localStorage.getItem('MP_V2_SESSION')); } catch (e) {}
    for (var i = 0; i < sources.length; i++) {
      if (!sources[i]) continue;
      try {
        var parsed = JSON.parse(sources[i]);
        if (parsed && parsed.classID && parsed.studentID !== undefined && parsed.studentID !== null) {
          return parsed;
        }
      } catch (e) {}
    }
    return null;
  }

  function getCurrentSid() {
    var s = getCurrentStudentSession();
    if (!s) return '';
    return String(s.classID).trim().toUpperCase() + '_' + String(parseInt(s.studentID, 10) || s.studentID).trim();
  }

  function getUnlockedCount(sid) {
    if (!sid) return FREE_RANKS;
    try {
      var raw = localStorage.getItem(UNLOCK_STORAGE_PREFIX + sid);
      var n = parseInt(raw, 10);
      if (!isNaN(n) && n >= FREE_RANKS) return Math.min(MAX_RANKS, n);
    } catch (e) {}
    return FREE_RANKS;
  }

  function setUnlockedCount(sid, count) {
    if (!sid) return;
    var clamped = Math.max(FREE_RANKS, Math.min(MAX_RANKS, parseInt(count, 10) || FREE_RANKS));
    try {
      localStorage.setItem(UNLOCK_STORAGE_PREFIX + sid, String(clamped));
    } catch (e) {}
  }

  function getGasReaderUrl() {
    var cfg = getConfig();
    var ep = (cfg && cfg.endpoints) || {};
    return String(ep.gasSheetReaderUrl || ep.sheetReaderUrl || '').trim();
  }

  function appendQs(url, qs) {
    if (!url || !qs) return url;
    return url + (url.indexOf('?') === -1 ? '?' : '&') + qs;
  }

  function normalizeTop20List(rawList) {
    var arr = Array.isArray(rawList) ? rawList : [];
    var cleaned = [];
    var seen = {};
    for (var i = 0; i < arr.length; i++) {
      var item = arr[i];
      if (!item || typeof item !== 'object') continue;
      var cid = String(item.classID || item.class || '').trim().toUpperCase();
      var stuRaw = String(item.studentID !== undefined ? item.studentID : (item.seat || '')).trim().replace(/^0+/, '');
      var sid = String(item.sid || (cid && stuRaw ? (cid + '_' + stuRaw) : '')).trim().toUpperCase();
      if (!cid && sid.indexOf('_') > 0) {
        var idx = sid.lastIndexOf('_');
        cid = sid.slice(0, idx);
        stuRaw = sid.slice(idx + 1).replace(/^0+/, '');
      }
      if (!cid || !stuRaw || !isRealStudentNum(stuRaw)) continue;
      var key = cid + '_' + stuRaw;
      if (seen[key]) continue;
      seen[key] = true;
      var confirmed = Math.max(0, Math.round(Number(item.confirmed !== undefined ? item.confirmed : (item.points !== undefined ? item.points : 0)) || 0));
      var pending = Math.max(0, Math.round(Number(item.pending || 0) || 0));
      var ts = Number(item.ts || 0) || 0;
      cleaned.push({
        sid: key,
        classID: cid,
        studentID: stuRaw,
        confirmed: confirmed,
        pending: pending,
        ts: ts,
      });
    }
    cleaned.sort(function (a, b) {
      if (b.confirmed !== a.confirmed) return b.confirmed - a.confirmed;
      if (b.pending !== a.pending) return b.pending - a.pending;
      return b.ts - a.ts;
    });
    return cleaned.slice(0, MAX_RANKS).map(function (entry, idx) {
      entry.rank = idx + 1;
      return entry;
    });
  }

  function buildTop20FromGlobalMap() {
    var gmap = getLocalJson('MP_V2_POINTS_GLOBAL_MAP', {});
    var list = [];
    if (gmap && typeof gmap === 'object') {
      Object.keys(gmap).forEach(function (k) {
        var info = gmap[k];
        if (!info || typeof info !== 'object') return;
        var sep = k.lastIndexOf('_');
        if (sep <= 0) return;
        var cid = k.slice(0, sep).trim().toUpperCase();
        var stu = k.slice(sep + 1).trim().replace(/^0+/, '');
        if (!cid || !stu || !isRealStudentNum(stu)) return;
        list.push({
          sid: cid + '_' + stu,
          classID: cid,
          studentID: stu,
          confirmed: Number(info.confirmed || 0),
          pending: Number(info.pending || 0),
          ts: Number(info.ts || 0),
        });
      });
    }
    return normalizeTop20List(list);
  }

  function fetchTop20FromGas() {
    var url = getGasReaderUrl();
    if (!url || typeof root.fetch !== 'function') {
      return Promise.resolve(null);
    }
    var reqUrl = appendQs(url, 'action=ann29_points_top20&limit=' + MAX_RANKS + '&t=' + Date.now());
    return root.fetch(reqUrl, { mode: 'cors', credentials: 'omit' })
      .then(function (resp) {
        if (!resp || !resp.ok) return null;
        return resp.json();
      })
      .then(function (data) {
        if (!data) return null;
        var raw = Array.isArray(data)
          ? data
          : (Array.isArray(data.rows) ? data.rows : (Array.isArray(data.top20) ? data.top20 : (Array.isArray(data.data) ? data.data : null)));
        if (!raw || !raw.length) return null;
        // Verify entries look like points leaderboard items (have confirmed or points)
        var looksValid = raw.some(function (r) {
          return r && typeof r === 'object' && (r.confirmed !== undefined || r.points !== undefined);
        });
        if (!looksValid) return null;
        return normalizeTop20List(raw);
      })
      .catch(function () {
        return null;
      });
  }

  function loadTop20(force) {
    if (_loading) return Promise.resolve(_top20);
    if (!force && _top20.length > 0 && Date.now() - _lastFetchTs < 25000) {
      return Promise.resolve(_top20);
    }
    _loading = true;
    renderSection();

    return fetchTop20FromGas().then(function (gasList) {
      if (gasList && gasList.length > 0) {
        _top20 = gasList;
        _sourceLabel = 'GAS 雲端即時榜單';
        _lastFetchTs = Date.now();
        setLocalJson(CACHE_KEY, { rows: _top20, source: _sourceLabel, ts: _lastFetchTs });
        return _top20;
      }
      // Fallback: sync remote balance map if empty, then build Top 20 from MP_V2_POINTS_GLOBAL_MAP
      var fallback = buildTop20FromGlobalMap();
      if (fallback.length > 0) {
        _top20 = fallback;
        _sourceLabel = '全校雲端同步';
        _lastFetchTs = Date.now();
        setLocalJson(CACHE_KEY, { rows: _top20, source: _sourceLabel, ts: _lastFetchTs });
        return _top20;
      }
      var b = getBonus();
      if (b && b.PointsLedger && typeof b.PointsLedger.syncRemoteBalance === 'function') {
        return Promise.resolve(b.PointsLedger.syncRemoteBalance(getCurrentSid())).then(function () {
          var synced = buildTop20FromGlobalMap();
          if (synced.length > 0) {
            _top20 = synced;
            _sourceLabel = '全校雲端同步';
            _lastFetchTs = Date.now();
            setLocalJson(CACHE_KEY, { rows: _top20, source: _sourceLabel, ts: _lastFetchTs });
          }
          return _top20;
        }).catch(function () { return _top20; });
      }
      return _top20;
    }).finally(function () {
      _loading = false;
      renderSection();
    });
  }

  function postSheetRow(cid, stu, dateID, score) {
    try {
      var cfg = getConfig();
      var ep = (cfg && cfg.endpoints) || {};
      var formUrl = ep.googleFormUrl;
      var f = ep.formFields;
      if (!formUrl || !f || typeof root.fetch !== 'function') return;
      var body = new URLSearchParams();
      body.set(f.classID, String(cid || '').toUpperCase());
      body.set(f.studentID, String(stu || '0'));
      body.set(f.dateID, String(dateID || ''));
      body.set(f.score, String(score || ''));
      root.fetch(formUrl, {
        method: 'POST',
        mode: 'no-cors',
        keepalive: true,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }).catch(function () {});
    } catch (e) {}
  }

  function deductPointsForRank(sid, nextRank) {
    var b = getBonus();
    var PL = b && b.PointsLedger;
    if (!PL || typeof PL.getBalance !== 'function' || typeof PL.getLedger !== 'function') {
      return { ok: false, error: '積分帳本模組尚未就緒，請重新整理後再試。' };
    }
    var bal = PL.getBalance(sid);
    var confirmed = Number((bal && bal.confirmed) || 0);
    if (confirmed < COST_PER_RANK) {
      return {
        ok: false,
        error: '積分不足！查看第 ' + nextRank + ' 名需要 ' + COST_PER_RANK + ' 積分，您目前可用積分為 ' + confirmed + ' 分。',
      };
    }

    var nowTs = Date.now();
    var dateStr = getMacauDateStr(nowTs);
    var entry = {
      id: 'LB_PEEK_' + nowTs + '_R' + nextRank,
      sid: sid,
      sourceType: 'leaderboard_peek',
      amount: -COST_PER_RANK,
      status: 'confirmed',
      dateStr: dateStr,
      ts: nowTs,
      meta: {
        reason: '解鎖積分榜單第 ' + nextRank + ' 名',
        mallItemId: 'leaderboard_peek',
        rank: nextRank,
      },
      revoked: false,
    };

    var ledger = PL.getLedger(sid);
    if (!ledger || !Array.isArray(ledger.entries)) {
      ledger = { entries: [] };
    }
    ledger.entries.push(entry);
    if (typeof PL._key === 'function') {
      setLocalJson(PL._key(sid), ledger);
    }

    // Update global map optimistically
    var newBal = PL.getBalance(sid);
    var newConfirmed = Math.max(0, Number((newBal && newBal.confirmed) || (confirmed - COST_PER_RANK)));
    var newPending = Math.max(0, Number((newBal && newBal.pending) || 0));
    var gmap = getLocalJson('MP_V2_POINTS_GLOBAL_MAP', {});
    gmap[sid] = { confirmed: newConfirmed, pending: newPending, ts: nowTs };
    setLocalJson('MP_V2_POINTS_GLOBAL_MAP', gmap);

    // Push updated balance + audit trail to cloud
    var sep = sid.lastIndexOf('_');
    var cid = sep > 0 ? sid.slice(0, sep) : '';
    var stu = sep > 0 ? sid.slice(sep + 1) : '';
    if (typeof PL.pushBalance === 'function') {
      try { PL.pushBalance(sid); } catch (e) {}
    } else if (cid && stu) {
      postSheetRow(cid, stu, 'POINTS_BAL|C:' + newConfirmed + '|P:' + newPending + '|T:' + nowTs, 'POINTS_SYNC');
    }
    if (cid && stu) {
      postSheetRow(cid, stu, 'MALL_REDEEM|leaderboard_peek_r' + nextRank + '|D:' + dateStr + '|P:' + COST_PER_RANK + '|T:' + nowTs, 'MALL_REDEEM');
    }
    try {
      if (root.MathCoreSync && typeof root.MathCoreSync.recordAction === 'function') {
        root.MathCoreSync.recordAction('points_redeem', entry, {
          sid: sid,
          classID: cid,
          studentID: stu,
          examId: 'general',
        });
      }
    } catch (e) {}

    return { ok: true, newConfirmed: newConfirmed, entry: entry };
  }

  function unlockNextRank() {
    var sid = getCurrentSid();
    if (!sid) {
      alert('請先登入學生帳號後再解鎖查看積分榜單。');
      return;
    }
    var curUnlocked = getUnlockedCount(sid);
    var totalAvailable = Math.min(MAX_RANKS, _top20.length || MAX_RANKS);
    if (curUnlocked >= totalAvailable) {
      return;
    }
    var nextRank = curUnlocked + 1;
    var okConfirm = typeof root.confirm === 'function'
      ? root.confirm('確定消耗 ' + COST_PER_RANK + ' 積分，解鎖查看積分榜第 ' + nextRank + ' 名？')
      : true;
    if (!okConfirm) return;

    var res = deductPointsForRank(sid, nextRank);
    if (!res.ok) {
      alert('⚠️ ' + res.error);
      return;
    }

    setUnlockedCount(sid, nextRank);

    // Refresh A13 balance / ledger UI if available
    try {
      if (root.AppUI && typeof root.AppUI.openPointsApp === 'function') {
        root.AppUI.openPointsApp();
      }
    } catch (e) {}
    try {
      if (root.MallGdpStats && typeof root.MallGdpStats.renderMarketBar === 'function') {
        root.MallGdpStats.renderMarketBar();
      }
    } catch (e) {}

    renderSection();
  }

  function ensureStyle() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('mpA13PointsLeaderboardCss')) return;
    var st = document.createElement('style');
    st.id = 'mpA13PointsLeaderboardCss';
    st.textContent = [
      '#pointsTop20Section table { font-variant-numeric: tabular-nums; }',
      '#pointsTop20Section th, #pointsTop20Section td { white-space: nowrap; vertical-align: middle; }',
      '#pointsTop20Section .lb-rank-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 28px; height: 24px; border-radius: 999px; font-weight: 700; font-size: 12px; padding: 0 8px; }',
      '#pointsTop20Section .lb-rank-1 { background: #fef3c7; color: #b45309; border: 1px solid #fcd34d; }',
      '#pointsTop20Section .lb-rank-2 { background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; }',
      '#pointsTop20Section .lb-rank-3 { background: #ffedd5; color: #9a3412; border: 1px solid #fdba74; }',
      '#pointsTop20Section .lb-rank-other { background: #f8fafc; color: #475569; border: 1px solid #e2e8f0; }',
      '#pointsTop20Section .lb-unlock-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 16px; margin-top: 10px; }',
    ].join('\n');
    document.head.appendChild(st);
  }

  function ensureSectionDom() {
    if (typeof document === 'undefined') return null;
    var screen = document.getElementById('screen-points');
    if (!screen) return null;
    ensureStyle();

    var existing = document.getElementById('pointsTop20Section');
    if (existing) return existing;

    var section = document.createElement('div');
    section.id = 'pointsTop20Section';
    section.className = 'mt-4 pt-3 border-top';

    var recentBox = document.getElementById('pointsMallRecentBox');
    if (recentBox && recentBox.parentNode) {
      // Insert directly after #pointsMallRecentBox (or its outer wrapper if inside one)
      if (recentBox.nextSibling) {
        recentBox.parentNode.insertBefore(section, recentBox.nextSibling);
      } else {
        recentBox.parentNode.appendChild(section);
      }
    } else {
      var card = screen.querySelector('.card-body') || screen.querySelector('.card') || screen;
      card.appendChild(section);
    }
    return section;
  }

  function renderRankBadge(rank) {
    if (rank === 1) return '<span class="lb-rank-badge lb-rank-1">🥇 第 1 名</span>';
    if (rank === 2) return '<span class="lb-rank-badge lb-rank-2">🥈 第 2 名</span>';
    if (rank === 3) return '<span class="lb-rank-badge lb-rank-3">🥉 第 3 名</span>';
    return '<span class="lb-rank-badge lb-rank-other">第 ' + rank + ' 名</span>';
  }

  function renderSection() {
    var sec = ensureSectionDom();
    if (!sec) return;

    var mySid = getCurrentSid();
    var unlocked = getUnlockedCount(mySid);
    var total = _top20.length;
    var shownCount = Math.min(unlocked, total);
    var nextRank = shownCount + 1;

    var headerHtml =
      '<div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">' +
        '<h6 class="fw-bold mb-0">🏆 全校積分榜單（Top 20）</h6>' +
        '<div class="d-flex align-items-center gap-2">' +
          '<span class="small text-muted">' + esc(_sourceLabel) + '</span>' +
          '<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="PointsLeaderboardA13.refresh(true)">🔄 更新榜單</button>' +
        '</div>' +
      '</div>';

    if (_loading && !total) {
      sec.innerHTML = headerHtml + '<div class="text-muted small py-3 text-center border rounded bg-light">⏳ 正在從 GAS 載入全校積分榜單...</div>';
      return;
    }

    if (!total) {
      sec.innerHTML = headerHtml + '<div class="text-muted small py-3 text-center border rounded bg-light">目前尚無全校積分資料，請點擊「🔄 更新榜單」重新載入。</div>';
      return;
    }

    var rowsHtml = '';
    for (var i = 0; i < shownCount; i++) {
      var r = _top20[i];
      var isMe = mySid && r.sid === mySid;
      var meTag = isMe ? ' <span class="badge bg-primary ms-1">本人</span>' : '';
      rowsHtml +=
        '<tr' + (isMe ? ' class="table-primary"' : '') + '>' +
          '<td>' + renderRankBadge(r.rank) + '</td>' +
          '<td class="text-center fw-semibold">' + esc(r.classID) + '</td>' +
          '<td class="text-center">' + esc(r.studentID) + meTag + '</td>' +
          '<td class="text-end fw-bold text-success">💎 ' + Number(r.confirmed || 0) + ' 分</td>' +
        '</tr>';
    }

    var footerBarHtml = '';
    if (shownCount < total) {
      footerBarHtml =
        '<div class="lb-unlock-bar">' +
          '<div class="small text-secondary">' +
            '💎 積分榜單免費顯示第 <strong>' + FREE_RANKS + '</strong> 名；每解鎖查看下一名次消耗 <strong>' + COST_PER_RANK + ' 積分</strong>（目前已顯示前 <strong>' + shownCount + ' / ' + total + '</strong> 名）' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-outline-primary fw-bold" onclick="PointsLeaderboardA13.unlockNextRank()">' +
            '🔓 消耗 ' + COST_PER_RANK + ' 積分查看第 ' + nextRank + ' 名' +
          '</button>' +
        '</div>';
    } else {
      footerBarHtml =
        '<div class="lb-unlock-bar">' +
          '<div class="small text-success fw-semibold">' +
            '✅ 已解鎖並顯示全部前 ' + total + ' 名全校積分榜單！' +
          '</div>' +
        '</div>';
    }

    sec.innerHTML =
      headerHtml +
      '<div class="table-responsive">' +
        '<table class="table table-sm table-hover align-middle mb-0">' +
          '<thead class="table-light">' +
            '<tr>' +
              '<th>名次</th>' +
              '<th class="text-center">班別</th>' +
              '<th class="text-center">學號</th>' +
              '<th class="text-end">目前可用積分</th>' +
            '</tr>' +
          '</thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table>' +
      '</div>' +
      footerBarHtml;
  }

  function installObserver() {
    if (_observerInstalled || typeof document === 'undefined') return;
    var screen = document.getElementById('screen-points');
    if (!screen) return;
    _observerInstalled = true;

    // Seed from cache immediately if available
    var cached = getLocalJson(CACHE_KEY, null);
    if (cached && Array.isArray(cached.rows) && cached.rows.length) {
      _top20 = normalizeTop20List(cached.rows);
      _sourceLabel = cached.source || '快取榜單';
    }

    if (typeof MutationObserver === 'function') {
      var obs = new MutationObserver(function () {
        if (screen.classList.contains('active')) {
          renderSection();
          loadTop20(false);
        }
      });
      obs.observe(screen, { attributes: true, attributeFilter: ['class'] });
    }

    if (screen.classList.contains('active')) {
      renderSection();
      loadTop20(false);
    }
  }

  function bootstrap() {
    installObserver();
    if (root.AppUI && typeof root.AppUI.openPointsApp === 'function' && !root.AppUI.__mpLbWrapped) {
      root.AppUI.__mpLbWrapped = true;
      var origOpen = root.AppUI.openPointsApp;
      root.AppUI.openPointsApp = function () {
        var ret = origOpen.apply(this, arguments);
        renderSection();
        loadTop20(false);
        return ret;
      };
    }
  }

  root.PointsLeaderboardA13 = {
    refresh: function (force) { return loadTop20(Boolean(force)); },
    unlockNextRank: unlockNextRank,
    render: renderSection,
    getTop20: function () { return _top20.slice(); },
    getUnlockedCount: function () { return getUnlockedCount(getCurrentSid()); },
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
    } else {
      bootstrap();
    }
    var tries = 0;
    var timer = setInterval(function () {
      tries += 1;
      bootstrap();
      if ((_observerInstalled && root.AppUI && root.AppUI.__mpLbWrapped) || tries >= 40) {
        clearInterval(timer);
      }
    }, 250);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
