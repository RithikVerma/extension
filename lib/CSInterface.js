/**
 * CSInterface.js — Minimal stub for development/testing outside Premiere Pro.
 * In production inside CEP, replace with the official Adobe CSInterface.js from:
 * https://github.com/Adobe-CEP/CSInterface/blob/master/src/CSInterface.js
 *
 * Place the real CSInterface.js here: extension/lib/CSInterface.js
 */

(function() {
  if (typeof CSInterface !== "undefined") return; // Already loaded (real CEP env)

  window.CSInterface = function() {
    this.getSystemPath = function(pathKey) { return ""; };
    this.evalScript = function(script, callback) {
      console.warn("[CSInterface stub] evalScript called:", script.substring(0, 80) + "...");
      if (callback) callback(JSON.stringify({ error: "Running outside Premiere Pro — stub mode" }));
    };
    this.addEventListener = function() {};
    this.dispatchEvent = function() {};
    this.getApplicationID = function() { return "PPRO"; };
    this.hostEnvironment = { appVersion: "22.0.0" };
  };

  console.info("[CSInterface] Loaded stub. For production, use the official Adobe CSInterface.js.");
})();
