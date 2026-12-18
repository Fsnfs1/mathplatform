/**
 * core/modeling_a16.js
 * A16 數學建模報告專頁（真離線 AES-256-GCM 密文解鎖 + 免二次輸密 + 登入通知 + 舊表 Google Form 全細節留痕）
 */
(function (root) {
  'use strict';

  const FORM_URL_FALLBACK = 'https://docs.google.com/forms/u/0/d/e/1FAIpQLSdx3FtrgG-797z1E1CV_QwjNHt6cg2In1XEAg_uExSvWnnktA/formResponse';
  const FORM_FIELDS_FALLBACK = {
    classID: 'entry.36224366',
    studentID: 'entry.600557645',
    dateID: 'entry.1143025062',
    score: 'entry.330929545',
  };

  const STORE_DRAFT_PREFIX = 'MP_A16_DRAFT_V1_';
  const STORE_AUDIT_PREFIX = 'MP_A16_AUDIT_V1_';
  const STORE_QUEUE_KEY = 'MP_A16_FORM_QUEUE_V1';
  const SESS_KEY_CACHE = 'MP_A16_SESS_KEY_V1';
  const SESS_NOTICE_DISMISSED = 'MP_A16_NOTICE_DISMISSED_V1';
  const VAULT_BASE_DEFAULT = 'modeling/vault/';

  const STEPS_7 = [
    { id: 1, title: '1. 理解問題', desc: '封面摘要齊全，第 1 章寫明具體可量度研究問題與生活來源' },
    { id: 2, title: '2. 簡化與假設', desc: '第 2 章逐條列出合理假設與理由，並定義所有數學符號與參數' },
    { id: 3, title: '3. 數學化建模', desc: '第 2 章建立清晰公式／方程／函數／概率／統計／幾何模型' },
    { id: 4, title: '4. 原始數據收集', desc: '第 3 章交代量度／抽樣工具、次數、日期，並附上原始數據表' },
    { id: 5, title: '5. 完整求解與圖表', desc: '第 4 章呈現可覆算的推導或模擬步驟，圖表具編號、標題、軸名與單位' },
    { id: 6, title: '6. 獨立驗證與誤差', desc: '第 5 章用新數據、實測或重複模擬檢驗模型，報告誤差大小與來源' },
    { id: 7, title: '7. 詮釋、局限與貢獻', desc: '第 6–7 章正面回答問題、指出局限與改進方向，附簽名貢獻表（附錄 C）' },
  ];

  const RUBRIC_BG = [
    { code: 'B', name: 'AI 使用報告與反思', max: 25, hint: '平台版本齊全、提示詞原文與回覆摘錄完整、交代核查修改與高 AI 濃度段落來源、全組簽名' },
    { code: 'C', name: '選題與研究問題', max: 10, hint: '源自真實生活並交代來源，全組能用自己的話講清每個公式與參數，無照搬超綱模型' },
    { code: 'D', name: '模型建立與求解', max: 15, hint: '假設合理、符號參數清楚、求解或模擬過程完整可覆算、圖表規範' },
    { code: 'E', name: '數據、驗證與詮釋', max: 10, hint: '數據真實附原表、完成驗證與誤差分析、正面回答研究問題並交代局限' },
    { code: 'F', name: '小組分工與個人貢獻', max: 10, hint: '附具體可核查的成員貢獻表（附錄 C）與過程留痕證據，全員實質參與' },
    { code: 'G', name: '結構、表達與格式', max: 5,  hint: '章節齊全、正文 2,500–4,500 字、11–12 號字 1.5 倍行距、.docx 命名正確' },
  ];

  const TIER_OPTS = [
    { key: 'exc', label: '優秀 (100%)', ratio: 1.0 },
    { key: 'ok',  label: '達標 (75%)',  ratio: 0.75 },
    { key: 'imp', label: '待改進 (50%)', ratio: 0.5 },
    { key: 'nil', label: '未完成 (0%)',  ratio: 0.0 },
  ];

  let _envelopesCache = null;

  function getFormConfig() {
    const cfg = (root && root.MathCoreConfig) || {};
    const ep = cfg.endpoints || cfg;
    return {
      url: ep.googleFormUrl || FORM_URL_FALLBACK,
      fields: (ep.formFields && ep.formFields.classID) ? ep.formFields : FORM_FIELDS_FALLBACK,
    };
  }

  function getVaultBase() {
    if (root && root.A16_VAULT_BASE) return root.A16_VAULT_BASE;
    return VAULT_BASE_DEFAULT;
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  function bytesToHex(buf) {
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function sha256Hex(str) {
    const data = new TextEncoder().encode(String(str));
    const hash = await crypto.subtle.digest('SHA-256', data);
    return bytesToHex(hash);
  }

  async function pbkdf2Unwrap(secretStr, env, iterations) {
    const salt = b64ToBytes(env.s);
    const iv = b64ToBytes(env.iv);
    const ct = b64ToBytes(env.ct);
    const baseKey = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(secretStr), { name: 'PBKDF2' }, false, ['deriveKey']
    );
    const kek = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt, iterations: iterations || 100000, hash: 'SHA-256' },
      baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
    );
    const rawKey = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, kek, ct);
    return new Uint8Array(rawKey);
  }

  async function aesDecryptBlob(rawKeyBytes, blobBuf) {
    const arr = new Uint8Array(blobBuf);
    const iv = arr.slice(0, 12);
    const ct = arr.slice(12);
    const key = await crypto.subtle.importKey('raw', rawKeyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(pt));
  }

  async function loadEnvelopes() {
    if (_envelopesCache) return _envelopesCache;
    const resp = await fetch(getVaultBase() + 'envelopes.json', { cache: 'default' });
    if (!resp.ok) throw new Error('加密檔案尚未同步完成，請稍後再試（或聯繫老師確認 modeling/vault/ 已上傳）');
    _envelopesCache = await resp.json();
    return _envelopesCache;
  }

  function saveSessionHashes(sid, classID, studentID, hashes) {
    try {
      sessionStorage.setItem(SESS_KEY_CACHE, JSON.stringify({
        sid: sid, classID: classID, studentID: studentID, hashes: hashes, ts: Date.now()
      }));
    } catch (_) {}
  }

  function loadSessionHashes() {
    try {
      const s = sessionStorage.getItem(SESS_KEY_CACHE);
      return s ? JSON.parse(s) : null;
    } catch (_) { return null; }
  }

  function clearSessionHashes() {
    try { sessionStorage.removeItem(SESS_KEY_CACHE); } catch (_) {}
  }

  async function unlockStudentVault(classID, studentID, secretInput) {
    const cid = String(classID || '').trim().toUpperCase().replace(/^F/, '');
    const idNum = parseInt(String(studentID || '').trim(), 10);
    const raw = String(secretInput || '').trim();
    if (!cid || isNaN(idNum) || !raw) {
      throw new Error('請填寫班別、學號及密碼（或老師發放的離線解鎖碼）');
    }
    const sid = `${cid}_${idNum}`;
    const envData = await loadEnvelopes();
    const env = envData.envelopes && envData.envelopes[sid];
    if (!env) {
      throw new Error(`找不到 ${cid} 班 ${idNum} 號的建模報告檔案`);
    }
    const iter = envData.iter || 100000;
    let groupKey = null;
    let authMode = '';

    if (/^A16-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(raw)) {
      try {
        groupKey = await pbkdf2Unwrap(raw.toUpperCase(), env.oc, iter);
        authMode = 'offline_code';
      } catch (_) {}
    }

    if (!groupKey) {
      const salt = env.salt || `MATH_SALT_${sid}`;
      const candidates = [
        await sha256Hex(`${salt}:${raw}`),
        await sha256Hex(`${salt}:${raw.toUpperCase()}`),
        await sha256Hex(raw),
      ];
      for (const h of candidates) {
        try {
          groupKey = await pbkdf2Unwrap(h, env.pw, iter);
          authMode = navigator.onLine ? 'online_pwd' : 'offline_pwd';
          break;
        } catch (_) {}
      }
    }

    if (!groupKey && env.tc) {
      try {
        const tHash = await sha256Hex(`MP_TCH_V2:${raw}`);
        groupKey = await pbkdf2Unwrap(tHash, env.tc, iter);
        authMode = 'teacher_preview';
      } catch (_) {}
      if (!groupKey) {
        try {
          const tHash2 = await sha256Hex(raw);
          groupKey = await pbkdf2Unwrap(tHash2, env.tc, iter);
          authMode = 'teacher_preview';
        } catch (_) {}
      }
    }

    if (!groupKey) {
      throw new Error('密碼或離線解鎖碼不正確，無法解鎖本組檔案');
    }

    const vResp = await fetch(getVaultBase() + env.v, { cache: 'default' });
    if (!vResp.ok) throw new Error('無法讀取本組加密檔案');
    const blobBuf = await vResp.arrayBuffer();
    const payload = await aesDecryptBlob(groupKey, blobBuf);

    if (authMode === 'online_pwd' || authMode === 'offline_pwd') {
      const salt = env.salt || `MATH_SALT_${sid}`;
      saveSessionHashes(sid, cid, idNum, [
        await sha256Hex(`${salt}:${raw}`),
        await sha256Hex(`${salt}:${raw.toUpperCase()}`),
        await sha256Hex(raw),
      ]);
    }
    return { sid, classID: cid, studentID: idNum, authMode, payload };
  }

  async function unlockWithCachedSession() {
    const cached = loadSessionHashes();
    if (!cached || !cached.sid || !Array.isArray(cached.hashes) || !cached.hashes.length) return null;
    const activeSess = (root.MathCoreAuth && typeof root.MathCoreAuth.getSession === 'function')
      ? root.MathCoreAuth.getSession() : null;
    if (activeSess && activeSess.classID && activeSess.studentID !== undefined) {
      const activeSid = `${String(activeSess.classID).toUpperCase().replace(/^F/, '')}_${parseInt(activeSess.studentID, 10)}`;
      if (activeSid !== cached.sid) {
        clearSessionHashes();
        return null;
      }
    }
    const envData = await loadEnvelopes();
    const env = envData.envelopes && envData.envelopes[cached.sid];
    if (!env) return null;
    const iter = envData.iter || 100000;
    let groupKey = null;
    for (const h of cached.hashes) {
      try {
        groupKey = await pbkdf2Unwrap(h, env.pw, iter);
        break;
      } catch (_) {}
    }
    if (!groupKey) return null;
    const vResp = await fetch(getVaultBase() + env.v, { cache: 'default' });
    if (!vResp.ok) return null;
    const blobBuf = await vResp.arrayBuffer();
    const payload = await aesDecryptBlob(groupKey, blobBuf);
    return {
      sid: cached.sid,
      classID: cached.classID,
      studentID: cached.studentID,
      authMode: navigator.onLine ? 'sso_online' : 'sso_offline',
      payload: payload,
    };
  }

  function installAuthBridge() {
    const auth = root && root.MathCoreAuth;
    if (!auth || auth._a16Bridged) return;
    auth._a16Bridged = true;

    if (typeof auth.loginStudent === 'function') {
      const origLogin = auth.loginStudent.bind(auth);
      auth.loginStudent = async function (params) {
        const res = await origLogin(params);
        try {
          const rawKey = String((params && (params.secretKey || params.password)) || '').trim();
          if (res && res.ok && res.classID && res.studentID !== undefined && rawKey) {
            const cid = String(res.classID).trim().toUpperCase().replace(/^F/, '');
            const idNum = parseInt(res.studentID, 10);
            if (cid && !isNaN(idNum)) {
              const sid = `${cid}_${idNum}`;
              const salt = `MATH_SALT_${sid}`;
              const hashes = [
                await sha256Hex(`${salt}:${rawKey}`),
                await sha256Hex(`${salt}:${rawKey.toUpperCase()}`),
                await sha256Hex(rawKey),
              ];
              saveSessionHashes(sid, cid, idNum, hashes);
              if (cid === '4C' || cid === '4D' || cid === '5B') {
                try { sessionStorage.removeItem(SESS_NOTICE_DISMISSED); } catch (_) {}
                setTimeout(() => showLoginNotice(res), 650);
              }
            }
          }
        } catch (_) {}
        return res;
      };
    }

    if (typeof auth.logout === 'function') {
      const origLogout = auth.logout.bind(auth);
      auth.logout = function () {
        clearSessionHashes();
        return origLogout();
      };
    }
  }

  function loadJsonLS(key, fallback) {
    try {
      const s = localStorage.getItem(key);
      return s ? JSON.parse(s) : fallback;
    } catch (_) { return fallback; }
  }

  function saveJsonLS(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (_) {}
  }

  function appendAuditEvent(sid, type, detail) {
    const key = STORE_AUDIT_PREFIX + sid;
    const log = loadJsonLS(key, []);
    log.push({ ts: Date.now(), type, detail });
    if (log.length > 250) log.splice(0, log.length - 250);
    saveJsonLS(key, log);
    return log;
  }

  async function postOneToForm(item) {
    const fc = getFormConfig();
    const body = new URLSearchParams();
    body.set(fc.fields.classID, String(item.classID));
    body.set(fc.fields.studentID, String(item.studentID));
    body.set(fc.fields.dateID, String(item.dateID));
    body.set(fc.fields.score, String(item.score));
    await fetch(fc.url, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: body.toString(),
    });
  }

  async function enqueueAndFlushForm(classID, studentID, scoreTag, datePayload) {
    const queue = loadJsonLS(STORE_QUEUE_KEY, []);
    queue.push({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      classID: String(classID),
      studentID: String(studentID),
      score: String(scoreTag),
      dateID: String(datePayload),
      createdAt: Date.now(),
      offlineQueued: !navigator.onLine,
    });
    saveJsonLS(STORE_QUEUE_KEY, queue);
    return await flushFormQueue();
  }

  async function flushFormQueue() {
    if (!navigator.onLine) {
      return { sent: 0, pending: loadJsonLS(STORE_QUEUE_KEY, []).length, online: false };
    }
    const q = loadJsonLS(STORE_QUEUE_KEY, []);
    if (!q.length) return { sent: 0, pending: 0, online: true };
    const remaining = [];
    let sent = 0;
    for (const item of q) {
      try {
        const finalDateID = item.offlineQueued && !item.dateID.includes('|OFFQ:1')
          ? item.dateID + '|OFFQ:1' : item.dateID;
        await postOneToForm({ ...item, dateID: finalDateID });
        sent++;
      } catch (_) {
        remaining.push(item);
      }
    }
    saveJsonLS(STORE_QUEUE_KEY, remaining);
    return { sent, pending: remaining.length, online: true };
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { flushFormQueue(); });
    setTimeout(() => { flushFormQueue(); }, 2500);
  }

  function injectStyles() {
    if (document.getElementById('a16-modeling-css')) return;
    const st = document.createElement('style');
    st.id = 'a16-modeling-css';
    st.textContent = `
      .a16-wrap{font-family:-apple-system,BlinkMacSystemFont,"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;color:#1e293b;max-width:920px;margin:0 auto;padding:16px;box-sizing:border-box}
      .a16-card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:18px;margin-bottom:16px;box-shadow:0 2px 8px rgba(15,23,42,.04)}
      .a16-hdr{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;border-bottom:1px solid #f1f5f9;padding-bottom:12px;margin-bottom:14px}
      .a16-badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700}
      .a16-b-ok{background:#dcfce7;color:#166534}.a16-b-mid{background:#fef9c3;color:#854d0e}.a16-b-low{background:#fee2e2;color:#991b1b}.a16-b-gray{background:#f1f5f9;color:#475569}
      .a16-btn{background:#2563eb;color:#fff;border:none;border-radius:10px;padding:10px 16px;font-size:14px;font-weight:600;cursor:pointer}
      .a16-btn:hover{background:#1d4ed8}.a16-btn-sec{background:#f1f5f9;color:#334155}.a16-btn-sec:hover{background:#e2e8f0}
      .a16-btn-ok{background:#059669}.a16-btn-ok:hover{background:#047857}
      .a16-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px}
      .a16-slot{background:#f8fafc;border:1px dashed #cbd5e1;border-radius:10px;padding:10px;text-align:center}
      .a16-scan{width:100%;border-radius:10px;border:1px solid #cbd5e1;cursor:zoom-in;display:block;margin-top:8px}
      .a16-chk-row{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:8px;cursor:pointer;background:#fff}
      .a16-chk-row input{margin-top:3px;transform:scale(1.2)}
      .a16-rubric-row{border:1px solid #e2e8f0;border-radius:10px;padding:12px;margin-bottom:10px;background:#fafcff}
      .a16-tier-grp{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
      .a16-tier-btn{border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:6px 10px;font-size:12px;cursor:pointer;color:#334155}
      .a16-tier-btn.active{background:#2563eb;color:#fff;border-color:#2563eb;font-weight:700}
      .a16-ta{width:100%;min-height:84px;border:1px solid #cbd5e1;border-radius:10px;padding:10px;font-size:14px;box-sizing:border-box;font-family:inherit;resize:vertical}
      .a16-inp{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:15px;box-sizing:border-box}
      .a16-modal-bg{position:fixed;inset:0;background:rgba(15,23,42,.65);z-index:99999;overflow-y:auto;padding:12px}
      .a16-lightbox{position:fixed;inset:0;background:rgba(0,0,0,.9);z-index:100000;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px}
      .a16-lightbox img{max-width:96vw;max-height:86vh;object-fit:contain;border-radius:8px}
      .a16-note{font-size:12px;color:#64748b;margin-top:4px;line-height:1.5}
      .a16-comment{background:#fffbeb;border-left:4px solid #f59e0b;padding:12px 14px;border-radius:8px;line-height:1.7}
    `;
    document.head.appendChild(st);
  }

  function renderUnlockView(container, opts) {
    const sess = (root.MathCoreAuth && typeof root.MathCoreAuth.getSession === 'function')
      ? root.MathCoreAuth.getSession() : null;
    const preClass = (sess && sess.classID) || '';
    const preId = (sess && sess.studentID) || '';
    const qLen = loadJsonLS(STORE_QUEUE_KEY, []).length;

    container.innerHTML = `
      <div class="a16-wrap">
        <div class="a16-card">
          <div class="a16-hdr">
            <div>
              <h2 style="margin:0;font-size:20px">📊 A16 數學建模報告專頁</h2>
              <div class="a16-note">支援離線解鎖・僅限本人查看所屬組別之計劃書、得分、概述與評語</div>
            </div>
            <div>
              <span class="a16-badge ${navigator.onLine ? 'a16-b-ok' : 'a16-b-mid'}">${navigator.onLine ? '🟢 已連線' : '🟠 離線模式'}</span>
              ${opts && opts.onClose ? '<button class="a16-btn a16-btn-sec" id="a16CloseBtn" style="margin-left:8px">返回平台</button>' : ''}
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px">
            <div>
              <label style="font-size:13px;font-weight:600;display:block;margin-bottom:4px">班別</label>
              <select id="a16Cls" class="a16-inp">
                <option value="4C" ${preClass === '4C' ? 'selected' : ''}>高一 C 班 (4C)</option>
                <option value="4D" ${preClass === '4D' ? 'selected' : ''}>高一 D 班 (4D)</option>
                <option value="5B" ${preClass === '5B' ? 'selected' : ''}>高二 B 班 (5B)</option>
              </select>
            </div>
            <div>
              <label style="font-size:13px;font-weight:600;display:block;margin-bottom:4px">學號</label>
              <input id="a16Sid" class="a16-inp" type="number" min="1" max="40" placeholder="例如：6" value="${escHtml(preId)}">
            </div>
          </div>

          <div style="margin-bottom:14px">
            <label style="font-size:13px;font-weight:600;display:block;margin-bottom:4px">平台登入密碼（或老師發放的 A16 離線解鎖碼）</label>
            <input id="a16Pwd" class="a16-inp" type="password" placeholder="輸入個人平台密碼 或 A16-XXXX-XXXX">
          </div>

          <div id="a16Err" style="color:#dc2626;font-size:13px;margin-bottom:10px;display:none"></div>
          <button id="a16UnlockBtn" class="a16-btn" style="width:100%">🔓 本地解密並進入本組報告</button>
          ${qLen ? `<div class="a16-note" style="margin-top:10px">📤 本地尚有 ${qLen} 筆離線留痕紀錄待補傳，連線後將自動同步。</div>` : ''}
        </div>
      </div>
    `;

    if (opts && opts.onClose) {
      const cb = container.querySelector('#a16CloseBtn');
      if (cb) cb.onclick = opts.onClose;
    }

    const btn = container.querySelector('#a16UnlockBtn');
    const errEl = container.querySelector('#a16Err');
    const doUnlock = async () => {
      errEl.style.display = 'none';
      btn.disabled = true;
      btn.textContent = '⏳ 正在本地 AES-256 解密中...';
      try {
        const unlocked = await unlockStudentVault(
          container.querySelector('#a16Cls').value,
          container.querySelector('#a16Sid').value,
          container.querySelector('#a16Pwd').value
        );
        renderWorkspaceView(container, unlocked, opts);
      } catch (e) {
        errEl.textContent = e.message || String(e);
        errEl.style.display = 'block';
        btn.disabled = false;
        btn.textContent = '🔓 本地解密並進入本組報告';
      }
    };
    btn.onclick = doUnlock;
    container.querySelector('#a16Pwd').addEventListener('keydown', e => { if (e.key === 'Enter') doUnlock(); });
  }

  function renderWorkspaceView(container, unlocked, opts) {
    const { sid, classID, studentID, authMode, payload } = unlocked;
    const me = payload.members.find(m => m.sid === sid) || { name: `學生${studentID}`, studentID };
    const draftKey = STORE_DRAFT_PREFIX + sid;
    const draft = loadJsonLS(draftKey, {
      sentDocx: false, sentDocxTs: 0,
      aiAttached: false, aiAttachedTs: 0, aiMode: 'used_signed',
      steps7: [0, 0, 0, 0, 0, 0, 0],
      rubric: { B: '', C: '', D: '', E: '', F: '', G: '' },
      rubricEdits: 0,
      reflProcess: '', reflChallenge: '', reflToTeacher: '',
      editStartTs: 0, editSeconds: 0, submitCount: 0, lastSubmitTs: 0,
    });

    const openTs = Date.now();
    let zoomCount = 0;
    let viewCount = (draft.viewCount || 0) + 1;
    draft.viewCount = viewCount;
    saveJsonLS(draftKey, draft);

    appendAuditEvent(sid, 'OPEN', { groupId: payload.groupId, authMode, viewCount });
    enqueueAndFlushForm(
      classID, studentID, 'A16_MOD_OPEN',
      `A16|OPEN|G:${payload.groupId}|M:${authMode}|VIEW:${viewCount}|ZOOM:0|DUR:0|T:${openTs}`
    );

    const scoreBadgeCls = payload.score >= 21.5 ? 'a16-b-ok' : (payload.score >= 15 ? 'a16-b-mid' : 'a16-b-low');
    const membersHtml = payload.members.map(m =>
      `<span class="a16-badge ${m.sid === sid ? 'a16-b-ok' : 'a16-b-gray'}" style="margin-right:6px;margin-bottom:4px">${String(m.studentID).padStart(2, '0')} ${escHtml(m.name)}${m.isLeader ? '（組長）' : ''}${m.sid === sid ? '・本人' : ''}</span>`
    ).join('');

    const scansHtml = payload.scans && payload.scans.length
      ? payload.scans.map((sc, i) => `
          <div style="margin-top:8px">
            <div class="a16-note">第 ${i + 1} 頁（點擊放大全螢幕檢視）</div>
            <img class="a16-scan" data-scan-idx="${i}" src="${sc.dataUrl}" alt="本組計劃書掃描原件第${i + 1}頁">
          </div>`).join('')
      : `<div style="padding:18px;background:#fef2f2;border:1px dashed #fca5a5;border-radius:10px;color:#991b1b;font-size:14px">本組尚未繳交第一階段紙本計劃書，故無掃描原件。請盡快聯絡老師，並完成下方第二階段核查與個人反思。</div>`;

    const pendingHtml = (payload.pendingSlots || []).map(sl => `
      <div class="a16-slot">
        <div style="font-size:12px;color:#64748b;font-weight:700">${escHtml(sl.code)}. ${escHtml(sl.name)}</div>
        <div style="font-size:16px;font-weight:800;margin:4px 0;color:#94a3b8">${escHtml(sl.status)}</div>
        <div style="font-size:11px;color:#64748b">滿分 ${sl.max} 分</div>
      </div>`).join('');

    const stepsHtml = STEPS_7.map((s, idx) => `
      <label class="a16-chk-row">
        <input type="checkbox" class="a16-step7" data-idx="${idx}" ${draft.steps7[idx] ? 'checked' : ''}>
        <div><strong>${escHtml(s.title)}</strong><div class="a16-note">${escHtml(s.desc)}</div></div>
      </label>`).join('');

    const rubricHtml = RUBRIC_BG.map(r => `
      <div class="a16-rubric-row" data-code="${r.code}">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong>${r.code}. ${escHtml(r.name)}（佔 ${r.max} 分）</strong>
          <span class="a16-badge a16-b-gray" id="a16RubScore_${r.code}">未評</span>
        </div>
        <div class="a16-note">${escHtml(r.hint)}</div>
        <div class="a16-tier-grp">
          ${TIER_OPTS.map(t => `<button type="button" class="a16-tier-btn ${draft.rubric[r.code] === t.key ? 'active' : ''}" data-code="${r.code}" data-tier="${t.key}">${t.label}</button>`).join('')}
        </div>
      </div>`).join('');

    container.innerHTML = `
      <div class="a16-wrap">
        <div class="a16-card">
          <div class="a16-hdr">
            <div>
              <h2 style="margin:0;font-size:19px">📊 ${escHtml(payload.classID)} 班・${escHtml(payload.groupLabel)}（${escHtml(me.name)}）</h2>
              <div style="margin-top:6px">${membersHtml}</div>
            </div>
            <div>
              <span class="a16-badge ${navigator.onLine ? 'a16-b-ok' : 'a16-b-mid'}">${navigator.onLine ? '🟢 已連線' : '🟠 離線模式'}</span>
              ${opts && opts.onClose ? '<button class="a16-btn a16-btn-sec" id="a16BackBtn" style="margin-left:6px">返回平台</button>' : ''}
              <button class="a16-btn a16-btn-sec" id="a16LockBtn" style="margin-left:6px">🔒 鎖定登出</button>
            </div>
          </div>

          <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-bottom:14px">
            <div style="flex:1;min-width:200px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px">
              <div style="font-size:12px;color:#64748b;font-weight:700">第一階段：A. 1 頁 A4 建模計劃書（已出分）</div>
              <div style="font-size:28px;font-weight:800;margin:4px 0">${payload.score} <span style="font-size:15px;color:#64748b">/ 25 分</span></div>
              <span class="a16-badge ${scoreBadgeCls}">${escHtml(payload.tier)}</span>
            </div>
            <div style="flex:2;min-width:260px">
              <div style="font-size:12px;color:#64748b;font-weight:700;margin-bottom:6px">第二階段：正式報告待定打分欄目（共 75 分）</div>
              <div class="a16-grid">${pendingHtml}</div>
            </div>
          </div>

          <h3 style="margin:12px 0 6px;font-size:16px">📝 計劃概述</h3>
          <div style="font-size:14px;line-height:1.7;background:#f8fafc;padding:12px;border-radius:10px">${escHtml(payload.overview)}</div>

          <h3 style="margin:14px 0 6px;font-size:16px">💬 老師對本組的評語</h3>
          <div class="a16-comment">${escHtml(payload.comment)}</div>

          <h3 style="margin:14px 0 6px;font-size:16px">📄 本組計劃書原件（僅本組可見）</h3>
          ${scansHtml}
        </div>

        <div class="a16-card">
          <h3 style="margin:0 0 10px;font-size:17px">✅ 第二階段提交核查（功能 5 & 7）</h3>
          <label class="a16-chk-row">
            <input type="checkbox" id="a16SentDocx" ${draft.sentDocx ? 'checked' : ''}>
            <div>
              <strong>5. 本組已將正式建模報告（.docx）發送給科代表</strong>
              <div class="a16-note">章程提醒：只收 .docx（不收 PDF／簡報），截止日期 2026 年 12 月 28 日；檔名格式「班別_組別_組員學號_報告題目.docx」。</div>
            </div>
          </label>
          <label class="a16-chk-row">
            <input type="checkbox" id="a16AiAtt" ${draft.aiAttached ? 'checked' : ''}>
            <div>
              <strong>7. 已將《附錄 B：AI 使用報告》放置於建模報告（.docx）末尾附件中</strong>
              <div class="a16-note">AI 使用報告佔總分 25%（必交，留空視作缺交）。請確認並選擇本組情況：</div>
              <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:12px;font-size:13px">
                <label><input type="radio" name="a16AiMode" value="used_signed" ${draft.aiMode !== 'unused_signed' ? 'checked' : ''}> 已使用 AI：已逐項填寫提示詞原文、核查修改理由並全組簽名</label>
                <label><input type="radio" name="a16AiMode" value="unused_signed" ${draft.aiMode === 'unused_signed' ? 'checked' : ''}> 全程未使用 AI：已勾選未用聲明並全組簽名</label>
              </div>
            </div>
          </label>
        </div>

        <div class="a16-card">
          <h3 style="margin:0 0 8px;font-size:17px">📋 6. 必備建模過程核查與章程自評量表</h3>
          <div class="a16-note" style="margin-bottom:10px">請先逐項勾選正式報告是否已涵蓋必備的建模七步循環，再對照章程 B–G 評分細則自評。</div>
          <div style="font-weight:700;font-size:14px;margin-bottom:6px">（一）必備建模七步循環核查（已勾選 <span id="a16Step7Cnt">0</span> / 7 項）</div>
          ${stepsHtml}

          <div style="font-weight:700;font-size:14px;margin:14px 0 6px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">
            <span>（二）對照章程 B–G 自評量表</span>
            <span class="a16-badge a16-b-ok" id="a16EstTotal">第二階段自評參考：0 / 75 分（連同 A 項預估：${payload.score} / 100）</span>
          </div>
          ${rubricHtml}
        </div>

        <div class="a16-card">
          <h3 style="margin:0 0 8px;font-size:17px">✍️ 8. 個人建模反思與給老師的話（按個人學號獨立記錄）</h3>
          <div style="margin-bottom:12px">
            <label style="font-size:13px;font-weight:700;display:block;margin-bottom:4px">我的建模過程與心得感悟 <span class="a16-note" id="a16Wc1"></span></label>
            <textarea id="a16Refl1" class="a16-ta" placeholder="描述你在小組裡負責了哪些步驟、最大的收穫或體會...">${escHtml(draft.reflProcess)}</textarea>
          </div>
          <div style="margin-bottom:12px">
            <label style="font-size:13px;font-weight:700;display:block;margin-bottom:4px">遇到的難點與挑戰 <span class="a16-note" id="a16Wc2"></span></label>
            <textarea id="a16Refl2" class="a16-ta" placeholder="在找數據、列公式、驗證誤差或小組協作中遇到了什麼困難？如何克服？">${escHtml(draft.reflChallenge)}</textarea>
          </div>
          <div style="margin-bottom:14px">
            <label style="font-size:13px;font-weight:700;display:block;margin-bottom:4px">一句對老師說的話 <span class="a16-note" id="a16Wc3"></span></label>
            <textarea id="a16Refl3" class="a16-ta" style="min-height:60px" placeholder="想向老師提問、反饋或分享的一句話...">${escHtml(draft.reflToTeacher)}</textarea>
          </div>

          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
            <button id="a16SubmitBtn" class="a16-btn a16-btn-ok">📤 提交核查、自評與個人反思（全程留痕）</button>
            <button id="a16CopyBtn" class="a16-btn a16-btn-sec">📋 複製離線提交憑證</button>
          </div>
          <div id="a16Status" class="a16-note" style="margin-top:10px;font-weight:600"></div>
        </div>
      </div>
    `;

    container.querySelectorAll('.a16-scan').forEach(img => {
      img.onclick = () => {
        zoomCount++;
        appendAuditEvent(sid, 'ZOOM', { page: img.dataset.scanIdx, zoomCount });
        const lb = document.createElement('div');
        lb.className = 'a16-lightbox';
        lb.innerHTML = `<img src="${img.src}"><div style="color:#fff;margin-top:10px;font-size:13px">點擊任意處關閉全螢幕檢視</div>`;
        lb.onclick = () => lb.remove();
        document.body.appendChild(lb);
      };
    });

    const logExit = () => {
      const dur = Math.max(1, Math.round((Date.now() - openTs) / 1000));
      enqueueAndFlushForm(
        classID, studentID, 'A16_MOD_OPEN',
        `A16|EXIT|G:${payload.groupId}|M:${authMode}|VIEW:${viewCount}|ZOOM:${zoomCount}|DUR:${dur}|T:${Date.now()}`
      );
    };

    if (opts && opts.onClose) {
      const bb = container.querySelector('#a16BackBtn');
      if (bb) bb.onclick = () => { logExit(); opts.onClose(); };
    }
    container.querySelector('#a16LockBtn').onclick = () => {
      logExit();
      clearSessionHashes();
      renderUnlockView(container, opts);
    };

    function updateRubricUI() {
      const s7cnt = draft.steps7.reduce((a, b) => a + (b ? 1 : 0), 0);
      container.querySelector('#a16Step7Cnt').textContent = String(s7cnt);
      let est = 0;
      for (const r of RUBRIC_BG) {
        const t = TIER_OPTS.find(x => x.key === draft.rubric[r.code]);
        const el = container.querySelector(`#a16RubScore_${r.code}`);
        if (t) {
          const pts = Math.round(r.max * t.ratio * 10) / 10;
          est += pts;
          el.textContent = `${pts} / ${r.max}`;
          el.className = 'a16-badge a16-b-ok';
        } else {
          el.textContent = '未評';
          el.className = 'a16-badge a16-b-gray';
        }
      }
      est = Math.round(est * 10) / 10;
      const tot = Math.round((payload.score + est) * 10) / 10;
      container.querySelector('#a16EstTotal').textContent =
        `第二階段自評參考：${est} / 75 分（連同 A 項預估：${tot} / 100，僅供自查）`;
      return est;
    }

    function postCheckEvent(changedKey) {
      appendAuditEvent(sid, 'CHECK', { changedKey, sentDocx: draft.sentDocx, aiAttached: draft.aiAttached, aiMode: draft.aiMode });
      enqueueAndFlushForm(
        classID, studentID, 'A16_MOD_CHECK',
        `A16|CHK|G:${payload.groupId}|DOCX:${draft.sentDocx ? 1 : 0}|AI_ATT:${draft.aiAttached ? 1 : 0}|AI_MODE:${draft.aiMode}|CHG:${changedKey}|T:${Date.now()}`
      );
    }

    let rubricDebounce = null;
    function scheduleRubricPost() {
      clearTimeout(rubricDebounce);
      rubricDebounce = setTimeout(() => {
        const est = updateRubricUI();
        const s7 = draft.steps7.map(x => (x ? '1' : '0')).join('');
        const bg = RUBRIC_BG.map(r => `${r.code}:${draft.rubric[r.code] || '-'}`).join(',');
        appendAuditEvent(sid, 'RUBRIC', { s7, bg, est, edits: draft.rubricEdits });
        enqueueAndFlushForm(
          classID, studentID, 'A16_MOD_RUBRIC',
          `A16|RUB|G:${payload.groupId}|S7:${s7}|BG:${bg}|EST:${est}|EDITS:${draft.rubricEdits}|T:${Date.now()}`
        );
      }, 900);
    }

    container.querySelector('#a16SentDocx').onchange = e => {
      draft.sentDocx = !!e.target.checked; draft.sentDocxTs = Date.now();
      saveJsonLS(draftKey, draft); postCheckEvent('DOCX');
    };
    container.querySelector('#a16AiAtt').onchange = e => {
      draft.aiAttached = !!e.target.checked; draft.aiAttachedTs = Date.now();
      saveJsonLS(draftKey, draft); postCheckEvent('AI_ATT');
    };
    container.querySelectorAll('input[name="a16AiMode"]').forEach(rb => {
      rb.onchange = e => { draft.aiMode = e.target.value; saveJsonLS(draftKey, draft); postCheckEvent('AI_MODE'); };
    });

    container.querySelectorAll('.a16-step7').forEach(cb => {
      cb.onchange = () => {
        draft.steps7[parseInt(cb.dataset.idx, 10)] = cb.checked ? 1 : 0;
        draft.rubricEdits = (draft.rubricEdits || 0) + 1;
        saveJsonLS(draftKey, draft); updateRubricUI(); scheduleRubricPost();
      };
    });
    container.querySelectorAll('.a16-tier-btn').forEach(b => {
      b.onclick = () => {
        const code = b.dataset.code, tier = b.dataset.tier;
        draft.rubric[code] = tier; draft.rubricEdits = (draft.rubricEdits || 0) + 1;
        saveJsonLS(draftKey, draft);
        container.querySelectorAll(`.a16-tier-btn[data-code="${code}"]`).forEach(x => x.classList.toggle('active', x.dataset.tier === tier));
        updateRubricUI(); scheduleRubricPost();
      };
    });

    const ta1 = container.querySelector('#a16Refl1');
    const ta2 = container.querySelector('#a16Refl2');
    const ta3 = container.querySelector('#a16Refl3');
    let lastTypeTs = 0;
    function onReflectInput() {
      const now = Date.now();
      if (!draft.editStartTs) draft.editStartTs = now;
      if (lastTypeTs && now - lastTypeTs < 30000) {
        draft.editSeconds = (draft.editSeconds || 0) + Math.round((now - lastTypeTs) / 1000);
      }
      lastTypeTs = now;
      draft.reflProcess = ta1.value; draft.reflChallenge = ta2.value; draft.reflToTeacher = ta3.value;
      saveJsonLS(draftKey, draft);
      container.querySelector('#a16Wc1').textContent = `（${ta1.value.trim().length} 字）`;
      container.querySelector('#a16Wc2').textContent = `（${ta2.value.trim().length} 字）`;
      container.querySelector('#a16Wc3').textContent = `（${ta3.value.trim().length} 字）`;
    }
    [ta1, ta2, ta3].forEach(ta => ta.addEventListener('input', onReflectInput));
    onReflectInput();
    updateRubricUI();

    async function buildSubmitBundle() {
      const est = updateRubricUI();
      const s7 = draft.steps7.map(x => (x ? '1' : '0')).join('');
      const bg = RUBRIC_BG.map(r => `${r.code}:${draft.rubric[r.code] || '-'}`).join(',');
      const dur = Math.max(1, Math.round((Date.now() - openTs) / 1000));
      const auditTail = loadJsonLS(STORE_AUDIT_PREFIX + sid, []).slice(-25);
      const txtObj = {
        p: draft.reflProcess.trim(), c: draft.reflChallenge.trim(), t: draft.reflToTeacher.trim(),
        wc: [draft.reflProcess.trim().length, draft.reflChallenge.trim().length, draft.reflToTeacher.trim().length],
        editSec: draft.editSeconds || 0, zoom: zoomCount, trail: auditTail.map(x => `${x.type}@${x.ts}`),
      };
      const txtJson = JSON.stringify(txtObj);
      const sha = (await sha256Hex(`${sid}|${payload.groupId}|${s7}|${bg}|${txtJson}`)).slice(0, 12);
      return { est, s7, bg, dur, txtJson, sha };
    }

    const statusEl = container.querySelector('#a16Status');
    container.querySelector('#a16SubmitBtn').onclick = async () => {
      draft.submitCount = (draft.submitCount || 0) + 1;
      draft.lastSubmitTs = Date.now();
      saveJsonLS(draftKey, draft);
      const b = await buildSubmitBundle();
      appendAuditEvent(sid, 'SUBMIT', { v: draft.submitCount, sha: b.sha });

      const header = `A16|SUB|V:${draft.submitCount}|G:${payload.groupId}|DOCX:${draft.sentDocx ? 1 : 0}|AI:${draft.aiAttached ? 1 : 0}|AIM:${draft.aiMode}|S7:${b.s7}|BG:${b.bg}|EST:${b.est}|DUR:${b.dur}|SHA:${b.sha}|T:${draft.lastSubmitTs}`;
      const CHUNK = 2400;
      let res;
      if (b.txtJson.length <= CHUNK) {
        res = await enqueueAndFlushForm(classID, studentID, 'A16_MOD_SUBMIT', `${header}|TXT:${b.txtJson}`);
      } else {
        const totalParts = Math.ceil(b.txtJson.length / CHUNK);
        for (let p = 0; p < totalParts; p++) {
          const slice = b.txtJson.slice(p * CHUNK, (p + 1) * CHUNK);
          res = await enqueueAndFlushForm(classID, studentID, 'A16_MOD_SUBMIT', `${header}|PART:${p + 1}/${totalParts}|TXT:${slice}`);
        }
      }
      if (res && res.online && res.pending === 0) {
        statusEl.style.color = '#059669';
        statusEl.textContent = `✅ 第 ${draft.submitCount} 次提交已寫入平台留痕表（校驗碼 ${b.sha}）。可隨時修改再次提交，歷史紀錄均會保留。`;
      } else {
        statusEl.style.color = '#b45309';
        statusEl.textContent = `🟠 目前為離線狀態：第 ${draft.submitCount} 次提交已安全保存在本機補傳隊列（校驗碼 ${b.sha}），恢復連線開啟頁面即自動補傳。`;
      }
    };

    container.querySelector('#a16CopyBtn').onclick = async () => {
      const b = await buildSubmitBundle();
      const receipt = `A16_RECEIPT|${sid}|${me.name}|${payload.groupId}|DOCX:${draft.sentDocx ? 1 : 0}|AI:${draft.aiAttached ? 1 : 0}|S7:${b.s7}|EST:${b.est}|SHA:${b.sha}|TXT:${b.txtJson}`;
      try {
        await navigator.clipboard.writeText(receipt);
        statusEl.style.color = '#2563eb';
        statusEl.textContent = '📋 已複製個人離線提交憑證到剪貼簿！';
      } catch (_) {
        prompt('請手動複製以下離線提交憑證：', receipt);
      }
    };
  }

  async function openWithAutoUnlock(container, opts) {
    container.innerHTML = '<div class="a16-wrap"><div class="a16-card" style="text-align:center;padding:28px">⏳ 正在為您自動解鎖本組建模計劃書...</div></div>';
    try {
      const autoUnlocked = await unlockWithCachedSession();
      if (autoUnlocked) {
        renderWorkspaceView(container, autoUnlocked, opts);
        return;
      }
    } catch (_) {}
    renderUnlockView(container, opts);
  }

  function showLoginNotice(sess) {
    if (typeof document === 'undefined') return;
    if (document.getElementById('a16StandaloneRoot')) return;
    if (document.getElementById('a16ModalOverlay') || document.getElementById('a16LoginNotice')) return;
    const s = sess || (root.MathCoreAuth && typeof root.MathCoreAuth.getSession === 'function' ? root.MathCoreAuth.getSession() : null);
    if (!s || !s.classID) return;
    const cid = String(s.classID).trim().toUpperCase().replace(/^F/, '');
    if (cid !== '4C' && cid !== '4D' && cid !== '5B') return;
    try { if (sessionStorage.getItem(SESS_NOTICE_DISMISSED) === '1') return; } catch (_) {}

    injectStyles();
    const bg = document.createElement('div');
    bg.id = 'a16LoginNotice';
    bg.className = 'a16-modal-bg';
    bg.style.display = 'flex';
    bg.style.alignItems = 'center';
    bg.style.justifyContent = 'center';
    const stuName = escHtml(s.name || `${cid} ${s.studentID || ''}號`);
    bg.innerHTML = `
      <div class="a16-card" style="max-width:480px;width:100%;margin:0 auto;border-top:5px solid #2563eb">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <span class="a16-badge a16-b-ok">📣 新通知・數學建模報告 (A16)</span>
          <span style="font-size:12px;color:#64748b">${escHtml(cid)} 班・${stuName}</span>
        </div>
        <h3 style="margin:6px 0 10px;font-size:18px;color:#0f172a">第一階段《建模計劃書》評分與評語已上線！</h3>
        <p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:#334155">
          點擊下方按鈕即可<strong>免再次輸入密碼</strong>，直接查看本組計劃書原件、得分與老師鼓勵評語；並請完成第二階段核查（已交 <code>.docx</code> 給科代表、章程自評量表、AI 使用報告附件確認）與個人反思。
        </p>
        <div class="a16-note" style="margin-bottom:14px">⏰ 第二階段正式報告（.docx）截止日期：2026 年 12 月 28 日</div>
        <div style="display:flex;flex-wrap:wrap;gap:10px">
          <button id="a16NoticeGo" class="a16-btn" style="flex:1">🚀 立即查看本組計劃書 (A16)</button>
          <button id="a16NoticeLater" class="a16-btn a16-btn-sec">稍後再看</button>
        </div>
      </div>
    `;
    document.body.appendChild(bg);
    const dismiss = () => {
      try { sessionStorage.setItem(SESS_NOTICE_DISMISSED, '1'); } catch (_) {}
      bg.remove();
    };
    bg.querySelector('#a16NoticeLater').onclick = dismiss;
    bg.querySelector('#a16NoticeGo').onclick = () => { dismiss(); openModal(); };
  }

  function openModal() {
    injectStyles();
    installAuthBridge();
    let bg = document.getElementById('a16ModalOverlay');
    if (bg) bg.remove();
    bg = document.createElement('div');
    bg.id = 'a16ModalOverlay';
    bg.className = 'a16-modal-bg';
    const box = document.createElement('div');
    bg.appendChild(box);
    document.body.appendChild(bg);
    openWithAutoUnlock(box, { onClose: () => bg.remove() });
  }

  function mountStandalone(el) {
    injectStyles();
    installAuthBridge();
    openWithAutoUnlock(el, {});
  }

  installAuthBridge();

  function autoMountEntry() {
    installAuthBridge();
    if (typeof document === 'undefined') return;
    if (document.getElementById('a16StandaloneRoot')) {
      mountStandalone(document.getElementById('a16StandaloneRoot'));
      return;
    }
    if (document.getElementById('a16FloatingEntry')) return;
    injectStyles();
    const btn = document.createElement('button');
    btn.id = 'a16FloatingEntry';
    btn.className = 'a16-btn';
    btn.textContent = '📊 建模報告 (A16)';
    btn.style.cssText = 'position:fixed;right:16px;bottom:18px;z-index:9990;box-shadow:0 6px 18px rgba(37,99,235,.35);border-radius:999px;padding:11px 18px;';
    btn.onclick = openModal;
    document.body.appendChild(btn);
    setTimeout(() => showLoginNotice(), 900);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', autoMountEntry);
    } else {
      autoMountEntry();
    }
  }

  root.MathModelingA16 = {
    open: openModal,
    mountStandalone: mountStandalone,
    unlockStudentVault: unlockStudentVault,
    flushFormQueue: flushFormQueue,
    showLoginNotice: showLoginNotice,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
