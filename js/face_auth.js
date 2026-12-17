/**
 * js/face_auth.js - Retired for student biometric privacy compliance.
 * Facial recognition login and biometric descriptor serialization have been
 * permanently disabled. This lightweight stub prevents reference errors in
 * legacy callers without loading any face models or collecting biometric data.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    const api = factory();
    root.FaceAuthModule = api;
    root.initFaceApi = api.initFaceApi;
    root.startCamera = api.startCamera;
    root.stopCamera = api.stopCamera;
    root.detectFace = api.detectFace;
    root.verifyFace = api.verifyFace;
    root.identifyFace1toN = api.identifyFace1toN;
    root.checkDuplicateFace = api.checkDuplicateFace;
    root.serializeDescriptor = api.serializeDescriptor;
    root.deserializeDescriptor = api.deserializeDescriptor;
    root.serializeDescriptorWithTimestamp = api.serializeDescriptorWithTimestamp;
    root.getDemoDescriptor = api.getDemoDescriptor;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  function disabledAsync() {
    return Promise.resolve({ ok: false, disabled: true, reason: 'FACE_AUTH_RETIRED' });
  }

  return {
    isRetired: true,
    areModelsLoaded: function () { return false; },
    setDemoMode: function () {},
    initFaceApi: disabledAsync,
    startCamera: disabledAsync,
    stopCamera: function (videoEl) {
      try {
        if (videoEl && videoEl.srcObject && typeof videoEl.srcObject.getTracks === 'function') {
          videoEl.srcObject.getTracks().forEach(function (t) { t.stop(); });
          videoEl.srcObject = null;
        }
      } catch (e) {}
    },
    startBlinkDetection: function () {
      return { stop: function () {} };
    },
    detectFace: function () { return Promise.resolve(null); },
    verifyFace: function () { return { match: false, disabled: true }; },
    identifyFace1toN: function () { return { matched: false, candidates: [], disabled: true }; },
    checkDuplicateFace: function () { return { isDuplicate: false, disabled: true }; },
    serializeDescriptor: function () { return ''; },
    deserializeDescriptor: function () { return null; },
    serializeDescriptorWithTimestamp: function () { return ''; },
    getDemoDescriptor: function () { return null; },
  };
});
