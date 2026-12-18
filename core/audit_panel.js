/**
 * core/audit_panel.js
 * Phase 4: Teacher Anti-Cheat Audit Timeline & Anomaly Dashboard for teacher.html
 *
 * Capabilities:
 * - Aggregates telemetry & anti-cheat events from:
 *   1. Local browser storage (`MathCoreStorage` / `localStorage`)
 *   2. Cloud GAS Sheet Reader (`MathCoreConfig.endpoints.gasSheetReaderUrl`)
 *   3. Uploaded Google Forms / Sheets CSV or JSON exports (offline-ready parser)
 * - Computes per-student risk levels (HIGH / MEDIUM / LOW), multi-account shared-device flags,
 *   AB-device suspect counts, honeypot hits (`ab_honeypot`), focus/split-screen away time,
 *   watermark tampering, and copy attempts.
 * - Renders an interactive filterable summary table, per-student chronological audit timeline,
 *   and one-click UTF-8 BOM CSV export.
 * - Mounts an offline login pass issuer shortcut button below the login box on teacher.html.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MathCoreAuditPanel = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const FLAG_LABELS = {
    long_idle_single_tap: '長時零互動後單點極速提交（疑似 AB 機）',
    instant_blind_submit: '極短時間盲交（< 2.5 秒）',
    focus_loss_then_snap: '切屏失焦後極速提交',
    honeypot_old_slot_hit: '命中選項交換蜜罐（盲點交換前原位置）',
  };

  const ACTION_META = {
    ab_honeypot: { badge: 'bg-danger', icon: '🍯', label: '蜜罐命中' },
    watermark_tamper: { badge: 'bg-danger', icon: '🖼️', label: '浮水印篡改' },
    question_integrity: { badge: 'bg-info text-dark', icon: '⏱️', label: '單題作答' },
    focus_anomaly: { badge: 'bg-warning text-dark', icon: '🪟', label: '切屏/分屏' },
    input_anomaly: { badge: 'bg-warning text-dark', icon: '⌨️', label: '快捷鍵/輸入異常' },
    stem_copy_attempt: { badge: 'bg-warning text-dark', icon: '📋', label: '題幹複製嘗試' },
    clock_jump: { badge: 'bg-danger', icon: '⏰', label: '系統時鐘跳變' },
    device_fingerprint: { badge: 'bg-secondary', icon: '📱', label: '設備指紋' },
    screen_dwell: { badge: 'bg-light text-dark border', icon: '👀', label: '畫面停留' },
    bio_summary: { badge: 'bg-light text-dark border', icon: '🧬', label: '互動節律' },
    network_beacon: { badge: 'bg-light text-dark border', icon: '🌐', label: '網路探針' },
  };

  let allEvents = [];
  let aggregatedList = [];
  let selectedSid = null;
  let initialized = false;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTs(ts) {
    const n = Number(ts);
    const d = !isNaN(n) && n > 1e9 ? new Date(n) : (ts ? new Date(ts) : null);
    if (!d || isNaN(d.getTime())) return String(ts || '-');
    const p = function (x) { return x < 10 ? '0' + x : String(x); };
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function lookupStudentName(classID, studentID) {
    try {
      const roster = typeof window !== 'undefined' && window.ROSTER_DATA;
      if (roster && roster[classID]) {
        const list = roster[classID];
        const idNum = parseInt(studentID, 10);
        for (let i = 0; i < list.length; i++) {
          const s = list[i];
          if (String(s.id) === String(studentID) || (!isNaN(idNum) && Number(s.id) === idNum)) {
            return s.name || '';
          }
        }
      }
    } catch (_) {}
    return '';
  }

  function normalizeEvent(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const action = String(raw.action || raw.type || '').trim();
    if (!action) return null;
    const rawSid = String(raw.sid || '').trim();
    const classID = String(raw.classID || raw.class || (rawSid ? rawSid.split('_')[0] : '')).trim().toUpperCase();
    const rawStuId = String(raw.studentID !== undefined ? raw.studentID : (raw.id !== undefined ? raw.id : (rawSid ? rawSid.split('_')[1] || '' : ''))).trim();
    const idNum = parseInt(rawStuId, 10);
    const studentID = !isNaN(idNum) && /^\d+$/.test(rawStuId) ? String(idNum) : rawStuId;
    const sid = (classID && studentID) ? `${classID}_${studentID}` : rawSid;
    if (!sid && !classID) return null;

    let payload = raw.payload;
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload); } catch (_) { payload = { raw: payload }; }
    }
    if (!payload || typeof payload !== 'object') payload = {};

    const ts = Number(raw.clientTs || raw.ts || raw.timestamp || Date.parse(raw.createdAt || '') || Date.now());
    const devId = String(raw.devId || payload.devId || payload.deviceId || '').trim();
    const fpHash = String(raw.fpHash || payload.fpHash || '').trim();
    const qid = String(raw.qid || payload.qid || '').trim();
    const mode = String(raw.mode || payload.mode || 'online').trim();

    return {
      sid: sid || `${classID}_${studentID}`,
      classID: classID || (sid.split('_')[0] || ''),
      studentID: studentID || (sid.split('_')[1] || ''),
      action: action,
      payload: payload,
      ts: isNaN(ts) ? Date.now() : ts,
      devId: devId,
      fpHash: fpHash,
      qid: qid,
      mode: mode,
      seq: raw.seq || null,
    };
  }

  /**
   * Parses raw CSV text (e.g., Google Forms / Sheets export) containing either
   * direct columns or JSON batch arrays embedded in a cell.
   */
  function parseCsvRows(csvText) {
    const rows = [];
    let cur = [];
    let field = '';
    let inQuotes = false;
    const text = String(csvText || '').replace(/^\uFEFF/, '');

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          cur.push(field);
          field = '';
        } else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          cur.push(field);
          if (cur.some(function (c) { return c.trim() !== ''; })) rows.push(cur);
          cur = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    cur.push(field);
    if (cur.some(function (c) { return c.trim() !== ''; })) rows.push(cur);
    return rows;
  }

  function extractEventsFromAnyData(data) {
    const out = [];
    if (!data) return out;

    const pushCandidate = function (item) {
      if (!item) return;
      if (Array.isArray(item)) {
        item.forEach(pushCandidate);
        return;
      }
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
          try { pushCandidate(JSON.parse(trimmed)); } catch (_) {}
        }
        return;
      }
      if (typeof item === 'object') {
        if (Array.isArray(item.events)) {
          item.events.forEach(function (ev) {
            const merged = Object.assign({
              classID: item.classID || item.class,
              studentID: item.studentID || item.id,
              sid: item.sid,
            }, ev);
            const norm = normalizeEvent(merged);
            if (norm) out.push(norm);
          });
          return;
        }
        if (Array.isArray(item.rows)) {
          item.rows.forEach(pushCandidate);
          return;
        }
        const norm = normalizeEvent(item);
        if (norm) out.push(norm);
      }
    };

    if (typeof data === 'string') {
      const trimmed = data.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          pushCandidate(JSON.parse(trimmed));
          return out;
        } catch (_) {}
      }
      // Fallback: CSV text
      const rows = parseCsvRows(trimmed);
      if (rows.length >= 2) {
        const headers = rows[0].map(function (h) { return h.trim(); });
        for (let r = 1; r < rows.length; r++) {
          const row = rows[r];
          const obj = {};
          let foundEmbedded = false;
          for (let c = 0; c < row.length; c++) {
            const cell = (row[c] || '').trim();
            if (headers[c]) obj[headers[c]] = cell;
            if ((cell.startsWith('{') && cell.endsWith('}')) || (cell.startsWith('[') && cell.endsWith(']'))) {
              try {
                const parsed = JSON.parse(cell);
                if (parsed && (Array.isArray(parsed) || parsed.events || parsed.action)) {
                  pushCandidate(parsed);
                  foundEmbedded = true;
                }
              } catch (_) {}
            }
          }
          if (!foundEmbedded) pushCandidate(obj);
        }
      }
      return out;
    }

    pushCandidate(data);
    return out;
  }

  /**
   * Aggregates normalized events per student and computes risk levels & shared-device flags.
   */
  function aggregateEvents(events) {
    const byStudent = {};
    const deviceToSids = {};

    const dedupSeen = new Set();
    const clean = [];
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev || !ev.sid) continue;
      const key = `${ev.sid}|${ev.action}|${ev.ts}|${ev.qid}|${ev.seq || ''}`;
      if (dedupSeen.has(key)) continue;
      dedupSeen.add(key);
      clean.push(ev);

      if (ev.devId) {
        if (!deviceToSids[ev.devId]) deviceToSids[ev.devId] = new Set();
        deviceToSids[ev.devId].add(ev.sid);
      }
    }

    for (let i = 0; i < clean.length; i++) {
      const ev = clean[i];
      if (!byStudent[ev.sid]) {
        byStudent[ev.sid] = {
          sid: ev.sid,
          classID: ev.classID,
          studentID: ev.studentID,
          name: lookupStudentName(ev.classID, ev.studentID),
          events: [],
          devices: new Set(),
          modes: new Set(),
          questionsTracked: 0,
          abSuspectCount: 0,
          honeypotHits: 0,
          focusLossCount: 0,
          totalAwayMs: 0,
          splitScreenCount: 0,
          copyAttemptCount: 0,
          watermarkTamperCount: 0,
          clockJumpCount: 0,
          multiAccountDevices: [],
          lastTs: 0,
          riskLevel: 'LOW',
          riskScore: 0,
          riskReasons: [],
        };
      }
      const st = byStudent[ev.sid];
      st.events.push(ev);
      if (ev.devId) st.devices.add(ev.devId);
      if (ev.mode) st.modes.add(ev.mode);
      if (ev.ts > st.lastTs) st.lastTs = ev.ts;

      const p = ev.payload || {};
      if (ev.action === 'question_integrity') {
        st.questionsTracked++;
        if (p.abSuspect) st.abSuspectCount++;
      } else if (ev.action === 'ab_honeypot') {
        st.honeypotHits++;
      } else if (ev.action === 'focus_anomaly') {
        st.focusLossCount++;
        st.totalAwayMs += Number(p.awayMs || 0);
        if (p.isSplitScreen || p.kind === 'split_screen') st.splitScreenCount++;
      } else if (ev.action === 'stem_copy_attempt' || ev.action === 'input_anomaly') {
        st.copyAttemptCount++;
      } else if (ev.action === 'watermark_tamper') {
        st.watermarkTamperCount++;
      } else if (ev.action === 'clock_jump') {
        st.clockJumpCount++;
      }
    }

    const list = Object.keys(byStudent).map(function (sid) {
      const st = byStudent[sid];
      st.events.sort(function (a, b) { return a.ts - b.ts; });

      st.devices.forEach(function (devId) {
        if (deviceToSids[devId] && deviceToSids[devId].size > 1) {
          st.multiAccountDevices.push(devId);
        }
      });

      // Compute risk score & reasons
      let score = 0;
      const reasons = [];
      if (st.honeypotHits > 0) {
        score += 60 * st.honeypotHits;
        reasons.push(`蜜罐命中 ${st.honeypotHits} 次`);
      }
      if (st.watermarkTamperCount > 0) {
        score += 50;
        reasons.push(`浮水印遭移除 ${st.watermarkTamperCount} 次`);
      }
      if (st.abSuspectCount > 0) {
        score += 25 * st.abSuspectCount;
        reasons.push(`AB 機疑似 ${st.abSuspectCount} 題`);
      }
      if (st.clockJumpCount > 0) {
        score += 35;
        reasons.push('系統時鐘異常跳變');
      }
      if (st.focusLossCount >= 2 || st.splitScreenCount > 0) {
        score += 15 + Math.min(25, st.focusLossCount * 5);
        reasons.push(`切屏/分屏 ${st.focusLossCount} 次（離屏 ${Math.round(st.totalAwayMs / 1000)}s）`);
      }
      if (st.copyAttemptCount > 0) {
        score += 15;
        reasons.push(`複製/快捷鍵異常 ${st.copyAttemptCount} 次`);
      }
      if (st.multiAccountDevices.length > 0) {
        score += 20;
        reasons.push('多帳號共用同一設備');
      }

      st.riskScore = score;
      st.riskReasons = reasons;
      if (st.honeypotHits > 0 || st.watermarkTamperCount > 0 || st.abSuspectCount >= 2 || score >= 50) {
        st.riskLevel = 'HIGH';
      } else if (score >= 15) {
        st.riskLevel = 'MEDIUM';
      } else {
        st.riskLevel = 'LOW';
      }
      return st;
    });

    const rank = { HIGH: 3, MEDIUM: 2, LOW: 1 };
    list.sort(function (a, b) {
      if (rank[b.riskLevel] !== rank[a.riskLevel]) return rank[b.riskLevel] - rank[a.riskLevel];
      if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore;
      return b.lastTs - a.lastTs;
    });
    return list;
  }

  function loadLocalEvents() {
    const collected = [];
    try {
      if (typeof window !== 'undefined' && window.MathCoreStorage && typeof window.MathCoreStorage.getEvents === 'function') {
        const list = window.MathCoreStorage.getEvents();
        if (Array.isArray(list)) collected.push.apply(collected, extractEventsFromAnyData(list));
      }
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined') {
        const keys = ['MP_V2_EVENT_QUEUE', 'MP_V2_PENDING_EVENTS', 'MP_V2_EVENTS'];
        for (let i = 0; i < keys.length; i++) {
          const raw = localStorage.getItem(keys[i]);
          if (raw) collected.push.apply(collected, extractEventsFromAnyData(raw));
        }
      }
    } catch (_) {}
    return collected;
  }

  async function loadCloudEvents() {
    const url =
      typeof window !== 'undefined' &&
      window.MathCoreConfig &&
      window.MathCoreConfig.endpoints &&
      window.MathCoreConfig.endpoints.gasSheetReaderUrl;
    if (!url || typeof fetch !== 'function') {
      return { ok: false, error: '未設定雲端讀取端點', events: [] };
    }
    try {
      const resp = await fetch(url + (url.indexOf('?') === -1 ? '?' : '&') + 'action=audit_events&t=' + Date.now());
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const text = await resp.text();
      const events = extractEventsFromAnyData(text);
      return { ok: true, events: events };
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err), events: [] };
    }
  }

  function describeEventDetail(ev) {
    const p = ev.payload || {};
    if (ev.action === 'ab_honeypot') {
      return `盲點交換前原正確位置「${esc(p.oldSlotVisualKey || '?')}」（實際提交 ${esc(p.chosenKey || '?')}，正解已移至 ${esc(p.newSlotVisualKey || '?')}），交換後 ${p.clickAfterSwapMs != null ? (p.clickAfterSwapMs / 1000).toFixed(1) + 's' : '-'} 點擊`;
    }
    if (ev.action === 'question_integrity') {
      const fi = p.firstInteractMs != null ? (p.firstInteractMs / 1000).toFixed(1) + 's' : '無';
      const ts = p.totalSolveMs != null ? (p.totalSolveMs / 1000).toFixed(1) + 's' : '-';
      const flags = Array.isArray(p.abFlags) && p.abFlags.length
        ? ' ｜ 警示：' + p.abFlags.map(function (f) { return FLAG_LABELS[f] || f; }).join('、')
        : '';
      const hp = p.honeypotSwapped ? (p.honeypotTriggered ? ' ｜ 🍯蜜罐命中' : ' ｜ 蜜罐未觸發（正常作答）') : '';
      return `首觸 ${fi} · 總耗時 ${ts} · 改選 ${p.optionChanges || 0} 次${hp}${flags}`;
    }
    if (ev.action === 'focus_anomaly') {
      const away = p.awayMs != null ? `離屏 ${(Number(p.awayMs) / 1000).toFixed(1)}s` : '';
      const split = p.isSplitScreen ? '偵測到分屏／縮窄視窗' : '視窗切屏／失焦';
      return `${split}${away ? '（' + away + '）' : ''}`;
    }
    if (ev.action === 'stem_copy_attempt') {
      return `作答中嘗試複製題幹文字（選取長度 ${p.selLen || 0}，累計第 ${p.count || 1} 次）`;
    }
    if (ev.action === 'watermark_tamper') {
      return `防拍浮水印節點遭手動移除，系統已自動復原（累計第 ${p.count || 1} 次）`;
    }
    if (ev.action === 'clock_jump') {
      return `系統時間與單調時鐘偏差 ${p.driftMs ? Math.round(p.driftMs / 1000) + 's' : '異常'}`;
    }
    if (ev.action === 'device_fingerprint') {
      return `設備碼 ${esc(ev.devId || p.deviceId || '-')} · 指紋 ${esc((ev.fpHash || p.fpHash || '').slice(0, 10))}${p.multiAccountFlag ? ' · ⚠️多帳號同機' : ''}`;
    }
    return esc(JSON.stringify(p).slice(0, 140));
  }

  function buildCsvExport(list) {
    const header = ['風險等級', '風險分', '班別', '座號', '姓名', '追蹤題數', 'AB機疑似題數', '蜜罐命中', '切屏/分屏次數', '累計離屏秒數', '複製/篡改異常', '設備數', '登入模式', '異常原因摘要'];
    const lines = [header.join(',')];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const row = [
        s.riskLevel,
        s.riskScore,
        s.classID,
        s.studentID,
        s.name || '',
        s.questionsTracked,
        s.abSuspectCount,
        s.honeypotHits,
        s.focusLossCount,
        Math.round(s.totalAwayMs / 1000),
        s.copyAttemptCount + s.watermarkTamperCount,
        s.devices.size,
        Array.from(s.modes).join('/'),
        s.riskReasons.join('；') || '正常',
      ].map(function (v) {
        return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      });
      lines.push(row.join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  // ==================== DOM Mounting in teacher.html ====================

  function mountOfflinePassLoginButton() {
    try {
      if (typeof document === 'undefined') return;
      const overlay = document.getElementById('teacherAuthOverlay');
      if (!overlay || document.getElementById('teacherOfflinePassLoginWrap')) return;

      const wrap = document.createElement('div');
      wrap.id = 'teacherOfflinePassLoginWrap';
      wrap.className = 'mt-3 text-center';
      wrap.style.cssText = 'max-width:460px;margin:14px auto 0;text-align:center;';

      const btn = document.createElement('a');
      btn.id = 'teacherOfflinePassLoginBtn';
      btn.href = 'https://fsnfs1.github.io/mathplatform/offline_pass_issuer.html';
      btn.target = '_blank';
      btn.rel = 'noopener noreferrer';
      btn.className = 'btn btn-warning fw-bold w-100 shadow-sm';
      btn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:10px;padding:10px 16px;';
      btn.textContent = '🔑 開啟離線臨時口令簽發器（協助離線登錄）';

      const hint = document.createElement('div');
      hint.className = 'small text-muted mt-1';
      hint.style.cssText = 'font-size:12px;color:#64748b;margin-top:6px;';
      hint.textContent = '無法連線或網路受限時，可透過此工具協助離線登錄';

      wrap.appendChild(btn);
      wrap.appendChild(hint);

      const card = overlay.querySelector('.card, .auth-card, form');
      if (card && card.parentNode) {
        const cs = typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle(card.parentNode) : null;
        if (cs && /flex/.test(cs.display) && cs.flexDirection === 'row') {
          wrap.style.cssText = 'border-top:1px solid #e2e8f0;padding:12px 16px 14px;text-align:center;';
          card.appendChild(wrap);
        } else {
          card.parentNode.insertBefore(wrap, card.nextSibling);
        }
      } else {
        overlay.appendChild(wrap);
      }
    } catch (_) {}
  }

  function renderPanelHtml() {
    return (
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">' +
      '  <h5 class="fw-bold mb-0">🛡️ 防作弊稽核時間軸與異常警示中心（Phase 2–4）</h5>' +
      '  <div class="d-flex flex-wrap gap-2">' +
      '    <a href="offline_pass_issuer.html" target="_blank" class="btn btn-sm btn-warning fw-bold">🔑 開啟離線臨時口令簽發器</a>' +
      '    <button id="btnAuditRefreshLocal" type="button" class="btn btn-sm btn-outline-primary fw-semibold">🔄 讀取本機事件</button>' +
      '    <button id="btnAuditRefreshCloud" type="button" class="btn btn-sm btn-primary fw-semibold">☁️ 拉取雲端紀錄</button>' +
      '    <label class="btn btn-sm btn-outline-secondary fw-semibold mb-0">' +
      '      📂 匯入表單 CSV/JSON' +
      '      <input id="auditFileImport" type="file" accept=".csv,.json,.txt" class="d-none" />' +
      '    </label>' +
      '    <button id="btnAuditExportCsv" type="button" class="btn btn-sm btn-outline-success fw-semibold">📥 匯出稽核 CSV</button>' +
      '  </div>' +
      '</div>' +
      '<p class="small text-muted mb-2">' +
      '  自動彙整學生端上報的 <code>question_integrity</code>（單題 AB 機行為）、<code>ab_honeypot</code>（選項交換蜜罐）、<code>focus_anomaly</code>（切屏/分屏）、<code>watermark_tamper</code>（浮水印篡改）與設備指紋紀錄，協助老師快速聚焦異常學生並檢視完整時間軸。' +
      '</p>' +
      '<div class="row g-2 align-items-center mb-3">' +
      '  <div class="col-md-3">' +
      '    <select id="auditClassFilter" class="form-select form-select-sm"><option value="">全部班級</option></select>' +
      '  </div>' +
      '  <div class="col-md-4">' +
      '    <div class="form-check form-switch mb-0">' +
      '      <input class="form-check-input" type="checkbox" id="auditOnlyAnomalyToggle" />' +
      '      <label class="form-check-label small fw-semibold" for="auditOnlyAnomalyToggle">僅顯示高風險／需複核學生</label>' +
      '    </div>' +
      '  </div>' +
      '  <div class="col-md-5 text-md-end">' +
      '    <span id="auditStatusBadge" class="badge bg-light text-dark border">尚未載入事件</span>' +
      '  </div>' +
      '</div>' +
      '<div id="auditKpiRow" class="row g-2 mb-3 text-center"></div>' +
      '<div class="table-responsive mb-3">' +
      '  <table class="table table-sm table-hover align-middle small mb-0">' +
      '    <thead class="table-light">' +
      '      <tr>' +
      '        <th>風險</th><th>班別 / 座號</th><th>姓名</th><th>AB疑似 / 總題</th>' +
      '        <th>蜜罐命中</th><th>切屏/分屏</th><th>設備 / 模式</th><th>異常摘要</th><th>時間軸</th>' +
      '      </tr>' +
      '    </thead>' +
      '    <tbody id="auditSummaryBody">' +
      '      <tr><td colspan="9" class="text-center text-muted py-3">請點擊「讀取本機事件」、「拉取雲端紀錄」或「匯入表單 CSV/JSON」開始稽核。</td></tr>' +
      '    </tbody>' +
      '  </table>' +
      '</div>' +
      '<div id="auditTimelineWrap" class="border rounded-3 p-3 bg-light d-none">' +
      '  <div class="d-flex justify-content-between align-items-center mb-2">' +
      '    <h6 id="auditTimelineTitle" class="fw-bold mb-0">📋 學生作答稽核時間軸</h6>' +
      '    <button id="btnAuditCloseTimeline" type="button" class="btn btn-sm btn-outline-secondary">收合</button>' +
      '  </div>' +
      '  <div id="auditTimelineBody" class="small" style="max-height:360px; overflow-y:auto;"></div>' +
      '</div>'
    );
  }

  function renderTableAndKpis() {
    if (typeof document === 'undefined') return;
    const classFilter = (document.getElementById('auditClassFilter')?.value || '').trim().toUpperCase();
    const onlyAnomaly = Boolean(document.getElementById('auditOnlyAnomalyToggle')?.checked);

    // Populate class options
    const clsSel = document.getElementById('auditClassFilter');
    if (clsSel) {
      const classes = Array.from(new Set(aggregatedList.map(function (s) { return s.classID; }).filter(Boolean))).sort();
      const prev = clsSel.value;
      clsSel.innerHTML = '<option value="">全部班級</option>' + classes.map(function (c) {
        return `<option value="${esc(c)}">${esc(c)} 班</option>`;
      }).join('');
      if (classes.indexOf(prev) !== -1) clsSel.value = prev;
    }

    const filtered = aggregatedList.filter(function (s) {
      if (classFilter && s.classID !== classFilter) return false;
      if (onlyAnomaly && s.riskLevel === 'LOW') return false;
      return true;
    });

    const highCnt = filtered.filter(function (s) { return s.riskLevel === 'HIGH'; }).length;
    const medCnt = filtered.filter(function (s) { return s.riskLevel === 'MEDIUM'; }).length;
    const hpTotal = filtered.reduce(function (acc, s) { return acc + s.honeypotHits; }, 0);

    const kpiRow = document.getElementById('auditKpiRow');
    if (kpiRow) {
      kpiRow.innerHTML =
        `<div class="col-6 col-md-3"><div class="p-2 border rounded bg-white"><div class="small text-muted">稽核學生數</div><div class="fs-5 fw-bold">${filtered.length}</div></div></div>` +
        `<div class="col-6 col-md-3"><div class="p-2 border rounded bg-white"><div class="small text-muted">🔴 高風險</div><div class="fs-5 fw-bold text-danger">${highCnt}</div></div></div>` +
        `<div class="col-6 col-md-3"><div class="p-2 border rounded bg-white"><div class="small text-muted">🟡 需複核</div><div class="fs-5 fw-bold text-warning">${medCnt}</div></div></div>` +
        `<div class="col-6 col-md-3"><div class="p-2 border rounded bg-white"><div class="small text-muted">🍯 蜜罐命中總計</div><div class="fs-5 fw-bold text-danger">${hpTotal}</div></div></div>`;
    }

    const tbody = document.getElementById('auditSummaryBody');
    if (!tbody) return;
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="text-center text-muted py-3">目前篩選條件下無稽核紀錄。</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(function (s) {
      const badge = s.riskLevel === 'HIGH'
        ? '<span class="badge bg-danger">🔴 高風險</span>'
        : (s.riskLevel === 'MEDIUM'
            ? '<span class="badge bg-warning text-dark">🟡 需複核</span>'
            : '<span class="badge bg-success">🟢 正常</span>');
      const modeBadge = s.modes.has('offline_pass')
        ? '<span class="badge bg-warning text-dark">🟠離線口令</span>'
        : '<span class="badge bg-light text-dark border">線上</span>';
      const devBadge = `${s.devices.size || 1} 機` + (s.multiAccountDevices.length ? ' <span class="badge bg-danger">多號同機</span>' : '');
      return (
        `<tr>` +
        `<td>${badge}</td>` +
        `<td class="fw-semibold">${esc(s.classID)} #${esc(s.studentID)}</td>` +
        `<td>${esc(s.name || '-')}</td>` +
        `<td><span class="${s.abSuspectCount > 0 ? 'text-danger fw-bold' : ''}">${s.abSuspectCount}</span> / ${s.questionsTracked}</td>` +
        `<td>${s.honeypotHits > 0 ? `<span class="badge bg-danger">🍯 ${s.honeypotHits}</span>` : '0'}</td>` +
        `<td>${s.focusLossCount} 次 (${Math.round(s.totalAwayMs / 1000)}s)</td>` +
        `<td>${devBadge} ${modeBadge}</td>` +
        `<td class="text-muted">${esc(s.riskReasons.join('；') || '無明顯異常')}</td>` +
        `<td><button type="button" class="btn btn-xs btn-outline-dark py-0 px-2" data-audit-sid="${esc(s.sid)}">查看時間軸</button></td>` +
        `</tr>`
      );
    }).join('');

    tbody.querySelectorAll('button[data-audit-sid]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openTimeline(btn.getAttribute('data-audit-sid'));
      });
    });
  }

  function openTimeline(sid) {
    selectedSid = sid;
    const st = aggregatedList.find(function (x) { return x.sid === sid; });
    const wrap = document.getElementById('auditTimelineWrap');
    const title = document.getElementById('auditTimelineTitle');
    const body = document.getElementById('auditTimelineBody');
    if (!st || !wrap || !body) return;

    if (title) {
      title.textContent = `📋 ${st.classID} #${st.studentID} ${st.name || ''} — 稽核時間軸（共 ${st.events.length} 筆事件）`;
    }
    body.innerHTML = st.events.map(function (ev) {
      const meta = ACTION_META[ev.action] || { badge: 'bg-secondary', icon: '•', label: ev.action };
      const qTag = ev.qid ? `<span class="badge bg-light text-dark border me-1">題號 ${esc(ev.qid)}</span>` : '';
      const devTag = ev.devId ? `<span class="text-muted ms-1">[${esc(ev.devId.slice(-4))}]</span>` : '';
      return (
        `<div class="d-flex gap-2 py-1 border-bottom">` +
        `  <div class="text-nowrap font-monospace text-muted" style="min-width:118px;">${esc(formatTs(ev.ts))}</div>` +
        `  <div class="text-nowrap"><span class="badge ${meta.badge}">${meta.icon} ${esc(meta.label)}</span></div>` +
        `  <div class="flex-grow-1">${qTag}${describeEventDetail(ev)}${devTag}</div>` +
        `</div>`
      );
    }).join('');

    wrap.classList.remove('d-none');
  }

  function setStatus(msg) {
    const el = document.getElementById('auditStatusBadge');
    if (el) el.textContent = msg;
  }

  function ingestAndRender(newEvents, sourceLabel) {
    allEvents = allEvents.concat(newEvents || []);
    aggregatedList = aggregateEvents(allEvents);
    setStatus(`${sourceLabel}：共 ${allEvents.length} 筆事件 / ${aggregatedList.length} 位學生`);
    renderTableAndKpis();
  }

  function mountIntoTeacherDashboard() {
    mountOfflinePassLoginButton();
    if (initialized || typeof document === 'undefined') return;
    const secNotices = document.getElementById('secNotices');
    if (!secNotices || !secNotices.parentNode) return;
    if (document.getElementById('secAntiCheatAudit')) {
      initialized = true;
      return;
    }
    initialized = true;

    const card = document.createElement('div');
    card.id = 'secAntiCheatAudit';
    card.className = 'section-card';
    card.innerHTML = renderPanelHtml();
    secNotices.parentNode.insertBefore(card, secNotices);

    const btnLocal = document.getElementById('btnAuditRefreshLocal');
    const btnCloud = document.getElementById('btnAuditRefreshCloud');
    const fileInput = document.getElementById('auditFileImport');
    const btnExport = document.getElementById('btnAuditExportCsv');
    const clsSel = document.getElementById('auditClassFilter');
    const toggle = document.getElementById('auditOnlyAnomalyToggle');
    const btnClose = document.getElementById('btnAuditCloseTimeline');

    if (btnLocal) {
      btnLocal.addEventListener('click', function () {
        allEvents = [];
        const evs = loadLocalEvents();
        ingestAndRender(evs, '已讀取本機事件');
      });
    }
    if (btnCloud) {
      btnCloud.addEventListener('click', async function () {
        setStatus('⏳ 正在拉取雲端紀錄...');
        const res = await loadCloudEvents();
        if (res.ok) {
          allEvents = [];
          ingestAndRender(res.events, '已同步雲端紀錄');
        } else {
          setStatus('⚠️ 雲端拉取失敗（' + res.error + '），可改用「匯入表單 CSV/JSON」');
        }
      });
    }
    if (fileInput) {
      fileInput.addEventListener('change', function (e) {
        const f = e.target && e.target.files && e.target.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = function (ev) {
          const parsed = extractEventsFromAnyData(String(ev.target.result || ''));
          ingestAndRender(parsed, `已匯入 ${f.name}`);
        };
        reader.readAsText(f, 'utf-8');
        fileInput.value = '';
      });
    }
    if (btnExport) {
      btnExport.addEventListener('click', function () {
        if (aggregatedList.length === 0) {
          alert('目前尚無可匯出的稽核資料，請先讀取事件或匯入表單檔案。');
          return;
        }
        const csv = buildCsvExport(aggregatedList);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `MathPlatform_Audit_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });
    }
    if (clsSel) clsSel.addEventListener('change', renderTableAndKpis);
    if (toggle) toggle.addEventListener('change', renderTableAndKpis);
    if (btnClose) {
      btnClose.addEventListener('click', function () {
        const wrap = document.getElementById('auditTimelineWrap');
        if (wrap) wrap.classList.add('d-none');
      });
    }

    // Auto-load any local events quietly on mount
    const initialLocal = loadLocalEvents();
    if (initialLocal.length > 0) {
      ingestAndRender(initialLocal, '已載入本機事件');
    }
  }

  function init() {
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mountIntoTeacherDashboard);
      } else {
        mountIntoTeacherDashboard();
      }
    }
    return api;
  }

  const api = {
    version: '4.0.0',
    init: init,
    extractEventsFromAnyData: extractEventsFromAnyData,
    aggregateEvents: aggregateEvents,
    buildCsvExport: buildCsvExport,
    describeEventDetail: describeEventDetail,
  };

  // Auto-init when loaded in browser teacher.html
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    init();
  }

  return api;
});
