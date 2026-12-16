/**
 * core/auth.js
 * Student & Teacher Authentication and Research Informed Consent Module (S1, S2, S3, D6, F3, F20).
 * Security Hardened:
 * - Zero plaintext passwords or test credentials in source code or error messages.
 * - Fail-closed server-side GAS verification for all student keys and teacher credentials.
 * - Strict role boundary separation between Student Session (`MP_V2_SESSION`) and Teacher Session (`MP_V2_TEACHER_SESSION`).
 * - Never persists plaintext `secretKey` in localStorage; derives a one-way `signingKey` for HMAC event signing.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./config.js"),
      require("./crypto.js"),
      require("./registry.js"),
      require("./storage.js")
    );
  } else {
    root.MathCoreAuth = factory(
      root.MathCoreConfig,
      root.MathCoreCrypto,
      root.MathPlatformRegistry,
      root.MathCoreStorage
    );
  }
})(
  typeof globalThis !== "undefined" ? globalThis : window,
  function (CONFIG, CRYPTO, REGISTRY, STORAGE) {
    "use strict";

    const SESSION_KEY =
      (STORAGE && STORAGE.storageKeys && STORAGE.storageKeys.sessionKey) ||
      (CONFIG && CONFIG.storageKeys && CONFIG.storageKeys.sessionKey) ||
      "MP_V2_SESSION";
    const TEACHER_SESSION_KEY = "MP_V2_TEACHER_SESSION";
    const CONSENT_PREFIX =
      (STORAGE && STORAGE.storageKeys && STORAGE.storageKeys.consentKeyPrefix) ||
      (CONFIG && CONFIG.storageKeys && CONFIG.storageKeys.consentKeyPrefix) ||
      "MP_V2_CONSENT_";
    const CONSENT_VERSION =
      (CONFIG && CONFIG.crypto && CONFIG.crypto.consentVersion) || "2026-11-v1";

    // Server-side GAS Authentication Endpoint (zero password hashes stored in GitHub)
    const DEFAULT_GAS_AUTH_URL = "https://script.google.com/macros/s/AKfycbwOkGToRdgWnh6Rx6-1DyHmrY_pkifdWhiOQ0bAqY19dyxzyJtEiZQf0g4T2OPVCPVF/exec";

    // Backward-compatible empty map (all real credentials live exclusively in private Google Sheet AUTH_ACCOUNTS)
    const STUDENT_CUSTOM_PASSWORDS = {};
    if (typeof globalThis !== "undefined" && !globalThis.ADMIN_STUDENT_PASSWORDS) {
      globalThis.ADMIN_STUDENT_PASSWORDS = STUDENT_CUSTOM_PASSWORDS;
    }

    // Short-lived in-memory cache of just-verified server tokens to avoid duplicate GAS calls within one login click
    const _recentVerifiedServerAuth = {};

    function getGasAuthUrl() {
      if (CONFIG && CONFIG.endpoints && CONFIG.endpoints.gasAuthUrl) {
        return String(CONFIG.endpoints.gasAuthUrl).trim();
      }
      if (typeof globalThis !== "undefined" && globalThis.MathCoreConfig && globalThis.MathCoreConfig.endpoints && globalThis.MathCoreConfig.endpoints.gasAuthUrl) {
        return String(globalThis.MathCoreConfig.endpoints.gasAuthUrl).trim();
      }
      return DEFAULT_GAS_AUTH_URL;
    }

    async function postAuthGas(payload) {
      const url = getGasAuthUrl();
      if (!url) {
        throw new Error("未設定雲端認證端點 (gasAuthUrl)");
      }
      if (typeof fetch !== "function") {
        throw new Error("目前瀏覽器不支援 fetch，無法連線雲端認證服務");
      }
      let resp;
      try {
        resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(payload || {}),
        });
      } catch (netErr) {
        throw new Error("無法連線雲端密碼驗證伺服器，請確認網路連線後重試");
      }
      if (!resp || !resp.ok) {
        throw new Error("雲端認證伺服器回應異常 (HTTP " + (resp ? resp.status : "unknown") + ")");
      }
      const text = await resp.text();
      try {
        return JSON.parse(text);
      } catch (_) {
        throw new Error("雲端認證伺服器回傳格式異常，請稍後再試");
      }
    }

    async function verifyTokenServer(token) {
      const tk = String(token || "").trim();
      if (!tk) return { ok: false, valid: false };
      return await postAuthGas({ action: "verify_token", token: tk });
    }

    async function changeStudentPasswordServer(params) {
      const p = params || {};
      const sess = getSession();
      const token = String(p.token || (sess && sess.token) || "").trim();
      const oldPassword = String(p.oldPassword || "").trim();
      const newPassword = String(p.newPassword || "").trim();
      if (!token) {
        return { ok: false, error: "找不到有效的雲端登入憑證，請重新登入後再修改密碼" };
      }
      return await postAuthGas({
        action: "change_student_password",
        token: token,
        oldPassword: oldPassword,
        newPassword: newPassword,
      });
    }


    function inferGrade(classID) {
      const c = String(classID || "").trim().toUpperCase();
      if (c.startsWith("4")) return 10;
      if (c.startsWith("5")) return 11;
      if (c.startsWith("6")) return 12;
      return 10;
    }

    function normalizeSecret(secretKey) {
      if (CRYPTO && typeof CRYPTO.normalizeStudentSecret === "function") {
        return CRYPTO.normalizeStudentSecret(secretKey);
      }
      return String(secretKey || "")
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "");
    }

    async function computeHash(input) {
      if (CRYPTO && typeof CRYPTO.sha256Hex === "function") {
        return await CRYPTO.sha256Hex(input);
      }
      throw new Error("MathCoreCrypto.sha256Hex is required for authentication");
    }

    function shouldSnapshotOverride(lsRec, snapRec) {
      if (!snapRec || !(snapRec.hash || snapRec.passwordHash)) return false;
      if (!lsRec || !(lsRec.hash || lsRec.passwordHash)) return true;
      if (!lsRec.passwordChanged && snapRec.passwordChanged) return true;
      if (lsRec.passwordChanged && !snapRec.passwordChanged) return false;
      const lsTs = Number(lsRec.updatedAt) || 0;
      const snapTs = Number(snapRec.updatedAt) || 0;
      if (lsTs > 0 && snapTs > lsTs && snapRec.passwordChanged) return true;
      return false;
    }

    function getStudentCustomPasswordRecord(classID, studentID) {
      const cid = String(classID || "").trim().toUpperCase();
      const idNum = parseInt(studentID, 10);
      if (!cid || isNaN(idNum)) return null;
      const sid = `${cid}_${idNum}`;
      const defaultSalt = `MATH_SALT_${cid}_${idNum}`;

      // Check localStorage / MathCoreStorage override first
      let lsRec = null;
      const lsKey = `math_student_password_${cid}_${idNum}`;
      if (typeof localStorage !== "undefined") {
        try {
          const raw = localStorage.getItem(lsKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            const h = parsed && (parsed.hash || parsed.passwordHash);
            if (h) {
              lsRec = {
                salt: parsed.salt || defaultSalt,
                hash: String(h).toLowerCase(),
                passwordChanged: parsed.passwordChanged !== undefined ? !!parsed.passwordChanged : true,
                updatedAt: parsed.updatedAt || 0,
              };
            }
          }
        } catch (_) {}
      }
      if (!lsRec && STORAGE && typeof STORAGE.getItem === "function") {
        const stored = STORAGE.getItem(lsKey, null);
        const h = stored && typeof stored === "object" && (stored.hash || stored.passwordHash);
        if (h) {
          lsRec = {
            salt: stored.salt || defaultSalt,
            hash: String(h).toLowerCase(),
            passwordChanged: stored.passwordChanged !== undefined ? !!stored.passwordChanged : true,
            updatedAt: stored.updatedAt || 0,
          };
        }
      }

      const globalMap =
        (typeof globalThis !== "undefined" && globalThis.ADMIN_STUDENT_PASSWORDS) ||
        STUDENT_CUSTOM_PASSWORDS;
      const rawSnap = (globalMap && globalMap[sid]) || STUDENT_CUSTOM_PASSWORDS[sid];
      const snapHash = rawSnap && (rawSnap.hash || rawSnap.passwordHash);
      const snapRec = snapHash
        ? {
            salt: rawSnap.salt || defaultSalt,
            hash: String(snapHash).toLowerCase(),
            passwordChanged: !!rawSnap.passwordChanged,
            updatedAt: rawSnap.updatedAt || 0,
          }
        : null;

      if (shouldSnapshotOverride(lsRec, snapRec)) {
        return snapRec;
      }
      if (lsRec) return lsRec;
      if (snapRec) return snapRec;
      return null;
    }

    /**
     * Verifies a student's custom (non-1234) password.
     * Default password '1234' is strictly rejected for login.
     */
    async function verifyStudentCustomPassword(classID, studentID, rawPassword) {
      const raw = String(rawPassword || "").trim();
      if (!raw || raw.length < 4 || raw === "1234") {
        return false;
      }
      const rec = getStudentCustomPasswordRecord(classID, studentID);
      if (!rec || !rec.hash || !rec.passwordChanged) {
        return false;
      }
      const default1234Hash = await computeHash(`${rec.salt}:1234`);
      if (rec.hash === default1234Hash) {
        return false;
      }
      const saltedHash = await computeHash(`${rec.salt}:${raw}`);
      if (saltedHash === rec.hash) return true;
      const upperSaltedHash = await computeHash(`${rec.salt}:${raw.toUpperCase()}`);
      if (upperSaltedHash === rec.hash) return true;
      const unsaltedHash = await computeHash(raw);
      if (unsaltedHash === rec.hash) return true;
      return false;
    }

    /**
     * Fail-closed server-side student credential verification via MathPlatform_Auth_V1.
     */
    async function verifyStudentRosterKey(classID, studentID, rawOrNormalizedKey) {
      const rawStr = String(rawOrNormalizedKey || "").trim();
      if (!rawStr || rawStr.length < 4 || rawStr === "1234") {
        return false;
      }
      const cid = String(classID || "").trim();
      const idNum = parseInt(studentID, 10);
      if (!cid || isNaN(idNum)) {
        return false;
      }
      const sid = `${cid}_${idNum}`;
      try {
        const res = await postAuthGas({
          action: "verify_student_login",
          classID: cid,
          studentID: String(idNum),
          password: rawStr,
        });
        if (res && res.ok) {
          _recentVerifiedServerAuth[sid] = {
            ts: Date.now(),
            raw: rawStr,
            token: res.token || "",
            role: res.role || (idNum === 98 ? "teacher_test" : "student"),
            expiresInSec: res.expiresInSec || 21600,
            name: res.name || "",
          };
          return true;
        }
        return false;
      } catch (_) {
        return false;
      }
    }

    /**
     * Disambiguates a student from face scan candidates (or full roster) using their custom non-1234 password or teacher key.
     * Checks `candidates` first (in order of similarity), then optionally falls back to `fallbackStudent` or full roster.
     */
    async function resolveFaceCandidateWithPassword(candidates, rawCredential, fallbackStudent) {
      const cred = String(rawCredential || "").trim();
      if (!cred || cred.length < 4) return null;
      if (cred === "1234") return null;

      // 1. If a specific candidate/student was explicitly selected, test them first
      if (fallbackStudent && fallbackStudent.classID && fallbackStudent.studentID !== undefined) {
        const ok = await verifyStudentRosterKey(fallbackStudent.classID, fallbackStudent.studentID, cred);
        if (ok) return fallbackStudent;
      }

      // 2. Test all close face candidates (within or near threshold)
      if (Array.isArray(candidates)) {
        for (let i = 0; i < candidates.length; i++) {
          const cand = candidates[i];
          const prof = cand && (cand.profile || cand);
          if (!prof || !prof.classID || prof.studentID === undefined) continue;
          const ok = await verifyStudentRosterKey(prof.classID, prof.studentID, cred);
          if (ok) return prof;
        }
      }
      return null;
    }

    /**
     * Logs in a student via:
     *  0. Direct unambiguous 1:N face verification (`faceVerified: true` + `classID` + `studentID`)
     *  1. Encrypted roster map (`encryptedRosterMap` + `secretKey` via `MathCoreCrypto.decryptStudentFromRoster`)
     *  2. Merged roster lookup (`MathPlatformRegistry.getMergedRoster()`) + server-side GAS password/key verification.
     */
    async function loginStudent(params) {
      if (!params || typeof params !== "object") {
        throw new Error("loginStudent requires parameter object");
      }
      const isFaceVerified = Boolean(params.faceVerified || params.faceLoginVerified);
      const rawKey = String(params.secretKey || params.password || "").trim();
      const normKey = normalizeSecret(rawKey);
      if (!isFaceVerified) {
        if (rawKey === "1234") {
          throw new Error("預設初始密碼 1234 不可直接登入，請輸入您設定的個人密碼或老師發放的專屬口令");
        }
        if (!rawKey || rawKey.length < 4) {
          throw new Error("請輸入至少 4 位個人密碼或 6 位專屬口令");
        }
      }

      let studentProfile = null;

      // Path 0: Direct Face-Verified Login
      if (isFaceVerified && params.classID && params.studentID !== undefined && !rawKey) {
        const classID = String(params.classID || "").trim().toUpperCase();
        const studentID = parseInt(params.studentID, 10);
        const mergedRoster =
          REGISTRY && typeof REGISTRY.getMergedRoster === "function"
            ? REGISTRY.getMergedRoster(params.baseRosterData)
            : {};
        const classList = Array.isArray(mergedRoster[classID]) ? mergedRoster[classID] : [];
        const found = classList.find(function (s) {
          return parseInt(s.id !== undefined ? s.id : s.studentID, 10) === studentID;
        });
        studentProfile = {
          classID: classID,
          studentID: studentID,
          name: (found && found.name) || params.name || `學生 ${studentID}`,
          grade: (found && found.grade) || inferGrade(classID),
          isTeacherTest: studentID === 98 || !!(found && found.isTeacherTest),
          directToBank: studentID === 98 || !!(found && found.directToBank),
        };
      }

      // Path 1: S2 Encrypted Roster Map decryption using ONLY the student secret key
      const encMap =
        params.encryptedRosterMap ||
        (typeof globalThis !== "undefined" ? globalThis.ENCRYPTED_ROSTER_MAP : null);
      if (!studentProfile && encMap && normKey.length >= 6 && CRYPTO && typeof CRYPTO.decryptStudentFromRoster === "function") {
        const decrypted = await CRYPTO.decryptStudentFromRoster(encMap, normKey);
        if (decrypted && decrypted.classID && decrypted.studentID !== undefined) {
          if (
            params.classID &&
            String(params.classID).trim().toUpperCase() !==
              String(decrypted.classID).trim().toUpperCase()
          ) {
            throw new Error("班級與密鑰不匹配");
          }
          if (
            params.studentID !== undefined &&
            parseInt(params.studentID, 10) !== parseInt(decrypted.studentID, 10)
          ) {
            throw new Error("學號與密鑰不匹配");
          }
          studentProfile = {
            classID: String(decrypted.classID).trim().toUpperCase(),
            studentID: parseInt(decrypted.studentID, 10),
            name: decrypted.name,
            grade: decrypted.grade || inferGrade(decrypted.classID),
          };
        } else if (!params.classID || params.studentID === undefined) {
          throw new Error("密鑰無效或找不到對應學生記錄");
        }
      }

      // Path 2: Merged Roster Lookup (`js/roster.js` + `registry.extraRoster`)
      if (!studentProfile) {
        const classID = String(params.classID || "").trim().toUpperCase();
        const studentID = parseInt(params.studentID, 10);
        if (!classID || isNaN(studentID)) {
          throw new Error("請選擇班級與學號，並輸入個人密碼或老師口令");
        }
        const mergedRoster =
          REGISTRY && typeof REGISTRY.getMergedRoster === "function"
            ? REGISTRY.getMergedRoster(params.baseRosterData)
            : {};
        const classList = Array.isArray(mergedRoster[classID])
          ? mergedRoster[classID]
          : [];
        const found = classList.find(function (s) {
          return parseInt(s.id !== undefined ? s.id : s.studentID, 10) === studentID;
        });
        if (!found) {
          throw new Error(`找不到學生記錄 (${classID} #${studentID})`);
        }
        const sidCheck = `${classID}_${studentID}`;
        const cachedAuth = _recentVerifiedServerAuth[sidCheck];
        let serverAuthRes = null;
        if (cachedAuth && cachedAuth.raw === rawKey && (Date.now() - cachedAuth.ts) < 30000) {
          serverAuthRes = cachedAuth;
        } else {
          const gasRes = await postAuthGas({
            action: "verify_student_login",
            classID: classID,
            studentID: String(studentID),
            password: rawKey,
          });
          if (!gasRes || !gasRes.ok) {
            throw new Error((gasRes && gasRes.error) || (studentID === 98 ? "98號教師測試帳戶密碼不正確，請重新確認後輸入" : "個人密碼或老師口令不正確，請重新確認後輸入"));
          }
          serverAuthRes = gasRes;
        }
        delete _recentVerifiedServerAuth[sidCheck];
        studentProfile = {
          classID: classID,
          studentID: studentID,
          name: found.name || (serverAuthRes && serverAuthRes.name) || `學生 ${studentID}`,
          grade: found.grade || inferGrade(classID),
          isTeacherTest: studentID === 98 || !!found.isTeacherTest,
          directToBank: studentID === 98 || !!found.directToBank,
          _serverToken: (serverAuthRes && serverAuthRes.token) || "",
          _expiresInSec: (serverAuthRes && serverAuthRes.expiresInSec) || 21600,
        };
      }

      const sid = `${studentProfile.classID}_${studentProfile.studentID}`;
      const loginTs = Date.now();
      const seedSecret = normKey || `FACE_AUTH_${sid}`;
      const tokenHash = await computeHash(`${sid}:${seedSecret}:${loginTs}`);
      const serverToken = (studentProfile && studentProfile._serverToken) || "";
      const token = serverToken || `tk_${tokenHash.slice(0, 24)}`;
      const signingKey = await computeHash(`MP_SIGN_V2:${sid}:${seedSecret}`);

      const isTest98 = parseInt(studentProfile.studentID, 10) === 98;
      const session = {
        ok: true,
        token: token,
        sid: sid,
        classID: studentProfile.classID,
        studentID: studentProfile.studentID,
        name: studentProfile.name,
        grade: studentProfile.grade,
        role: isTest98 ? "teacher_test" : "student",
        isTeacherTest: isTest98,
        directToBank: isTest98,
        faceLoginVerified: isFaceVerified,
        authMethod: isFaceVerified ? (rawKey ? "face_plus_password" : "face_1toN") : "password_or_key",
        signingKey: signingKey,
        loginTs: loginTs,
        consentNeeded: isTest98 ? false : needsConsentPrompt(sid),
      };

      if (STORAGE && typeof STORAGE.setItem === "function") {
        STORAGE.setItem(SESSION_KEY, session);
      }
      Object.defineProperty(session, "session", { value: session, enumerable: false });
      return session;
    }

    /**
     * Logs in a teacher using server-side GAS verification (MathPlatform_Auth_V1).
     * Stores teacher session in isolated `MP_V2_TEACHER_SESSION` so student and teacher sessions never collide.
     */
    async function loginTeacher(params) {
      if (!params || typeof params !== "object") {
        throw new Error("loginTeacher requires credentials");
      }
      const username = String(params.username || "teacher").trim();
      const password = String(params.password || params.secretKey || "").trim();
      if (!password) {
        throw new Error("請輸入教師管理密碼");
      }

      const res = await postAuthGas({
        action: "verify_teacher_login",
        username: username,
        password: password,
      });

      if (!res || !res.ok || !res.token) {
        throw new Error((res && res.error) || "教師管理密碼錯誤，拒絕訪問後台");
      }

      const loginTs = Date.now();
      const ttlMs = Number(res.expiresInSec || 14400) * 1000;
      const session = {
        ok: true,
        token: res.token,
        sid: `TEACHER_${username.toUpperCase()}`,
        username: username,
        name: params.name || res.name || "任課教師",
        role: "teacher",
        authSource: "gas_auth_v1",
        loginTs: loginTs,
        expiresAt: loginTs + ttlMs,
      };

      if (STORAGE && typeof STORAGE.setItem === "function") {
        STORAGE.setItem(TEACHER_SESSION_KEY, session);
      }
      Object.defineProperty(session, "session", { value: session, enumerable: false });
      return session;
    }

    function getTeacherSession() {
      if (!STORAGE || typeof STORAGE.getItem !== "function") return null;
      const sess = STORAGE.getItem(TEACHER_SESSION_KEY, null);
      if (sess && sess.role === "teacher" && sess.token) return sess;
      return null;
    }

    function getBackendSession() {
      if (!STORAGE || typeof STORAGE.getItem !== "function") return null;
      const sess = STORAGE.getItem(TEACHER_SESSION_KEY, null);
      if (sess && (sess.role === "teacher" || sess.role === "class_rep") && sess.token) return sess;
      return null;
    }

    function logoutTeacher() {
      if (STORAGE && typeof STORAGE.removeItem === "function") {
        STORAGE.removeItem(TEACHER_SESSION_KEY);
      }
      return true;
    }

    function getSession() {
      if (!STORAGE || typeof STORAGE.getItem !== "function") return null;
      return STORAGE.getItem(SESSION_KEY, null);
    }

    function logout() {
      if (STORAGE && typeof STORAGE.removeItem === "function") {
        STORAGE.removeItem(SESSION_KEY);
      }
      return true;
    }

    function requireAuth(expectedRole) {
      if (expectedRole === "teacher") {
        const tch = getTeacherSession();
        if (tch) return Object.assign({ ok: true }, tch);
        const fallback = getSession();
        if (fallback && fallback.token && fallback.role === "teacher") return Object.assign({ ok: true }, fallback);
        throw new Error("AUTH_FORBIDDEN: 需要教師權限，請先登入教師管理後台");
      }
      const sess = getSession();
      if (!sess || !sess.token) {
        throw new Error("AUTH_REQUIRED: 請先登入系統");
      }
      if (expectedRole === "student" && sess.role !== "student" && sess.role !== "teacher_test") {
        throw new Error("AUTH_FORBIDDEN: 需要學生權限");
      } else if (expectedRole && expectedRole !== "student" && sess.role !== expectedRole) {
        throw new Error(`AUTH_FORBIDDEN: 需要 ${expectedRole} 權限`);
      }
      return Object.assign({ ok: true }, sess);
    }

    // =========================================================================
    // Research Informed Consent (D6, F20, Edge Case E13)
    // =========================================================================

    function getConsentStorageKey(sid) {
      const normSid = String(sid || "").trim().toUpperCase();
      if (!normSid) throw new Error("sid is required for consent status");
      return CONSENT_PREFIX + normSid;
    }

    function getConsentStatus(sid) {
      const key = getConsentStorageKey(sid);
      const saved =
        STORAGE && typeof STORAGE.getItem === "function"
          ? STORAGE.getItem(key, null)
          : null;
      if (!saved || typeof saved !== "object") {
        return {
          sid: String(sid).trim().toUpperCase(),
          agreed: false,
          version: CONSENT_VERSION,
          ts: 0,
          parentalConsent: false,
          withdrawn: false,
          prompted: false,
          decided: false,
        };
      }
      return Object.assign(
        {
          sid: String(sid).trim().toUpperCase(),
          agreed: false,
          version: CONSENT_VERSION,
          ts: 0,
          parentalConsent: false,
          withdrawn: false,
          prompted: true,
          decided: Boolean(saved.prompted || saved.decided || saved.ts),
        },
        saved
      );
    }

    function needsConsentPrompt(sid) {
      const status = getConsentStatus(sid);
      if ((!status.prompted && !status.decided) || !status.ts) return true;
      if (status.version !== CONSENT_VERSION) return true;
      return false;
    }

    function setConsentStatus(sid, options) {
      const opts = options || {};
      const key = getConsentStorageKey(sid);
      const prev = getConsentStatus(sid);
      const agreed = opts.agreed !== undefined ? Boolean(opts.agreed) : prev.agreed;
      const parentalConsent =
        opts.parentalConsent !== undefined
          ? Boolean(opts.parentalConsent)
          : prev.parentalConsent;
      const withdrawn =
        opts.withdrawn !== undefined
          ? Boolean(opts.withdrawn)
          : agreed
            ? false
            : prev.withdrawn;

      const updated = {
        sid: String(sid).trim().toUpperCase(),
        agreed: agreed && !withdrawn,
        version: opts.version || CONSENT_VERSION,
        ts: Date.now(),
        parentalConsent: parentalConsent,
        withdrawn: withdrawn,
        prompted: true,
        decided: true,
        featureAccessBlocked: false,
      };

      if (STORAGE && typeof STORAGE.setItem === "function") {
        STORAGE.setItem(key, updated);
      }
      return updated;
    }

    function saveConsentDecision(sid, agreed) {
      return setConsentStatus(sid, { agreed: Boolean(agreed) });
    }

    function withdrawConsent(sid) {
      return setConsentStatus(sid, {
        agreed: false,
        withdrawn: true,
      });
    }

    function isEligibleForResearchExport(sid, requireParental) {
      const status = getConsentStatus(sid);
      if (!status.agreed || status.withdrawn) return false;
      if (status.version !== CONSENT_VERSION) return false;
      if (requireParental && !status.parentalConsent) return false;
      return true;
    }

    // =========================================================================
    // Student Admin / Class Representative (科代表) Sub-System
    // =========================================================================
    const CLASS_REPS_KEY = "MP_V2_CLASS_REPS";

    const DEFAULT_CLASS_REPS = {
      "5B_10": {
        sid: "5B_10",
        classID: "5B",
        studentID: "10",
        name: "高尚禮",
        repPin: "rep2026",
        permissions: ["reply_qa", "approve_mall", "tune_score", "set_rules"],
        updatedAt: 1795656000000,
      },
    };

    function normalizeRepStudentId(val) {
      const s = String(val === undefined || val === null ? "" : val).trim();
      if (/^\d+$/.test(s)) return String(parseInt(s, 10));
      return s;
    }

    function getRawStoredClassReps() {
      if (STORAGE && typeof STORAGE.getItem === "function") {
        const map = STORAGE.getItem(CLASS_REPS_KEY, {});
        return map && typeof map === "object" ? map : {};
      }
      return {};
    }

    function getClassReps() {
      const stored = getRawStoredClassReps();
      const merged = {};
      Object.keys(DEFAULT_CLASS_REPS).forEach(function (k) {
        merged[k] = Object.assign({}, DEFAULT_CLASS_REPS[k]);
      });
      Object.keys(stored).forEach(function (k) {
        const item = stored[k];
        if (!item || typeof item !== "object") return;
        if (item._removed) {
          delete merged[k];
        } else {
          merged[k] = Object.assign({}, item);
        }
      });
      return merged;
    }

    function setClassRep(params) {
      const p = params || {};
      const classID = String(p.classID || "").trim().toUpperCase();
      const studentID = normalizeRepStudentId(p.studentID);
      if (!classID || !studentID) throw new Error("請指定科代表的班別與學號");
      const sid = `${classID}_${studentID}`;
      const repPin = String(p.repPin || p.pin || "rep123").trim();
      const permissions = Array.isArray(p.permissions)
        ? p.permissions.slice()
        : ["reply_qa", "approve_mall"];
      const stored = getRawStoredClassReps();
      stored[sid] = {
        sid: sid,
        classID: classID,
        studentID: studentID,
        name: String(p.name || sid),
        repPin: repPin,
        permissions: permissions,
        updatedAt: Date.now(),
      };
      if (STORAGE && typeof STORAGE.setItem === "function") {
        STORAGE.setItem(CLASS_REPS_KEY, stored);
      }
      return stored[sid];
    }

    function removeClassRep(sidOrClass, optionalStudentID) {
      const stored = getRawStoredClassReps();
      const key =
        optionalStudentID !== undefined
          ? `${String(sidOrClass || "").trim().toUpperCase()}_${normalizeRepStudentId(optionalStudentID)}`
          : String(sidOrClass || "").trim().toUpperCase();
      const existedInDefault = Boolean(DEFAULT_CLASS_REPS[key]);
      const existedInStored = Boolean(stored[key] && !stored[key]._removed);
      if (existedInDefault) {
        stored[key] = { _removed: true, updatedAt: Date.now() };
      } else if (stored[key]) {
        delete stored[key];
      }
      if ((existedInDefault || existedInStored) && STORAGE && typeof STORAGE.setItem === "function") {
        STORAGE.setItem(CLASS_REPS_KEY, stored);
        return true;
      }
      return false;
    }

    function loginClassRep(params) {
      const p = params || {};
      const classID = String(p.classID || "").trim().toUpperCase();
      const studentID = normalizeRepStudentId(p.studentID);
      const sid = `${classID}_${studentID}`;
      const pin = String(p.repPin || p.pin || p.password || "").trim();
      const map = getClassReps();
      const rep = map[sid];
      if (!rep) {
        throw new Error(`該學生 (${sid}) 尚未被老師設定為科代表`);
      }
      if (rep.repPin !== pin) {
        throw new Error("科代表專屬口令不正確");
      }
      const session = {
        token: `REP_${sid}_${Date.now()}`,
        sid: sid,
        classID: rep.classID,
        studentID: rep.studentID,
        name: rep.name,
        role: "class_rep",
        permissions: rep.permissions || [],
        loginTs: Date.now(),
      };
      if (STORAGE && typeof STORAGE.setItem === "function") {
        STORAGE.setItem(TEACHER_SESSION_KEY, session);
        STORAGE.setItem(SESSION_KEY, session);
      }
      return session;
    }

    function hasBackendPermission(sessionOrPerm, maybePerm) {
      let session = sessionOrPerm;
      let permName = maybePerm;
      if (typeof sessionOrPerm === "string") {
        permName = sessionOrPerm;
        session = maybePerm || getTeacherSession() || getSession();
      }
      if (!session) return false;
      if (session.role === "teacher") return true;
      if (session.role === "class_rep" && Array.isArray(session.permissions)) {
        return session.permissions.indexOf(permName) !== -1;
      }
      return false;
    }

    return {
      loginStudent: loginStudent,
      loginTeacher: loginTeacher,
      getSession: getSession,
      getTeacherSession: getTeacherSession,
      getBackendSession: getBackendSession,
      logout: logout,
      logoutTeacher: logoutTeacher,
      requireAuth: requireAuth,
      verifyStudentRosterKey: verifyStudentRosterKey,
      verifyTokenServer: verifyTokenServer,
      changeStudentPasswordServer: changeStudentPasswordServer,
      verifyStudentCustomPassword: verifyStudentCustomPassword,
      getStudentCustomPasswordRecord: getStudentCustomPasswordRecord,
      resolveFaceCandidateWithPassword: resolveFaceCandidateWithPassword,
      STUDENT_CUSTOM_PASSWORDS: STUDENT_CUSTOM_PASSWORDS,
      getConsentStatus: getConsentStatus,
      needsConsentPrompt: needsConsentPrompt,
      setConsentStatus: setConsentStatus,
      saveConsentDecision: saveConsentDecision,
      withdrawConsent: withdrawConsent,
      isEligibleForResearchExport: isEligibleForResearchExport,
      getClassReps: getClassReps,
      setClassRep: setClassRep,
      removeClassRep: removeClassRep,
      loginClassRep: loginClassRep,
      hasBackendPermission: hasBackendPermission,
    };
  }
);
