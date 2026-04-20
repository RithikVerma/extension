/**
 * main.js — CEP Panel Logic
 * Handles: Tab switching, API calls to backend, ExtendScript bridge,
 * Image/Video generation, AI editing, Kinetic mode, SFX automation.
 */

const SERVER = "http://localhost:3700";
let csInterface = null;
let timelineInfo = null;
let kineticIntensity = "medium";
let currentBPM = 120;
let sfxResults = [];
let generatedMedia = [];
let chatHistory = [];

// ─── Init ──────────────────────────────────────────────────────────────────────
window.addEventListener("DOMContentLoaded", () => {
  try {
    csInterface = new CSInterface();
  } catch (e) {
    console.warn("CSInterface not available (running outside Premiere):", e);
  }
  initTabs();
  initSettings();
  checkServer();
  loadSavedKeys();
  setInterval(checkServer, 15000);
  setInterval(refreshTimeline, 20000);
  refreshTimeline();
});

// ─── Tab System ───────────────────────────────────────────────────────────────
function initTabs() {
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("panel-" + id).classList.add("active");
    });
  });
}

// ─── Server Health ─────────────────────────────────────────────────────────────
async function checkServer() {
  const dot = document.getElementById("status-dot");
  const txt = document.getElementById("status-text");
  try {
    const r = await fetch(SERVER + "/health", { signal: AbortSignal.timeout(3000) });
    if (r.ok) {
      dot.classList.add("online");
      txt.textContent = "Server online";
      return true;
    }
  } catch (_) {}
  dot.classList.remove("online");
  txt.textContent = "Server offline";
  return false;
}

// ─── ExtendScript Bridge ───────────────────────────────────────────────────────
function runScript(funcName, args = []) {
  return new Promise((resolve) => {
    if (!csInterface) return resolve({ error: "No CSInterface" });
    const argsStr = args.map(a => typeof a === "string" ? JSON.stringify(a) : a).join(", ");
    const script = `${funcName}(${argsStr})`;
    csInterface.evalScript(script, (result) => {
      try { resolve(JSON.parse(result)); }
      catch { resolve({ raw: result }); }
    });
  });
}

async function refreshTimeline() {
  const info = await runScript("getProjectInfo");
  if (info && !info.error) {
    timelineInfo = info;
    updateTimelineBar(info);
  }
}

function updateTimelineBar(info) {
  const bar = document.getElementById("timeline-bar");
  if (!bar) return;
  bar.innerHTML = `
    <div class="tl-chip">🎬 <span>${info.sequenceName || "—"}</span></div>
    <div class="tl-chip">⏱ <span>${info.duration ? info.duration.toFixed(1) + "s" : "—"}</span></div>
    <div class="tl-chip">🎞 <span>${info.clips ? info.clips.length : 0} clips</span></div>
    <div class="tl-chip">🎵 <span>V${info.videoTrackCount || 0} A${info.audioTrackCount || 0}</span></div>
  `;
}

// ─── Toast Notifications ────────────────────────────────────────────────────────
function toast(msg, type = "info") {
  const icons = { success: "✅", error: "❌", info: "💡", warning: "⚠️" };
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span>${icons[type]}</span><span>${msg}</span>`;
  document.getElementById("toast-container").appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

function setProgress(id, visible, pct, label) {
  const wrap = document.getElementById(id);
  if (!wrap) return;
  if (!visible) { wrap.classList.remove("visible"); return; }
  wrap.classList.add("visible");
  const fill = wrap.querySelector(".progress-fill");
  const lbl  = wrap.querySelector(".progress-label span:last-child");
  if (pct === null) {
    fill.classList.add("indeterminate");
    fill.style.width = "";
  } else {
    fill.classList.remove("indeterminate");
    fill.style.width = pct + "%";
  }
  if (lbl && label) lbl.textContent = label;
}

// ─── API Key Helpers ───────────────────────────────────────────────────────────
function getKey(id) { return document.getElementById(id)?.value?.trim() || ""; }

function apiHeaders(extra = {}) {
  return {
    "Content-Type": "application/json",
    "x-anthropic-key":  getKey("key-anthropic"),
    "x-stability-key":  getKey("key-stability"),
    "x-runway-key":     getKey("key-runway"),
    "x-freesound-key":  getKey("key-freesound"),
    "x-elevenlabs-key": getKey("key-elevenlabs"),
    ...extra
  };
}

async function post(endpoint, body) {
  const r = await fetch(SERVER + endpoint, {
    method: "POST",
    headers: apiHeaders(),
    body: JSON.stringify(body)
  });
  return r.json();
}

// ─── Settings ──────────────────────────────────────────────────────────────────
function initSettings() {
  document.getElementById("btn-save-keys")?.addEventListener("click", saveKeys);
}

function saveKeys() {
  const keys = ["anthropic","stability","runway","freesound","elevenlabs"];
  keys.forEach(k => {
    const val = getKey("key-" + k);
    if (val) localStorage.setItem("key_" + k, val);
  });
  toast("API keys saved!", "success");
}

function loadSavedKeys() {
  const keys = ["anthropic","stability","runway","freesound","elevenlabs"];
  keys.forEach(k => {
    const saved = localStorage.getItem("key_" + k);
    const el = document.getElementById("key-" + k);
    if (saved && el) el.value = saved;
  });
}

window.toggleKeyVisibility = function(inputId) {
  const el = document.getElementById(inputId);
  if (!el) return;
  el.type = el.type === "password" ? "text" : "password";
};

// ─── TAB 1: Generate (Image / Video) ─────────────────────────────────────────
window.generateImage = async function() {
  const prompt = document.getElementById("gen-prompt")?.value?.trim();
  if (!prompt) return toast("Enter a prompt first", "warning");

  setProgress("gen-progress", true, null, "Generating image...");
  document.getElementById("btn-gen-img").disabled = true;

  try {
    const data = await post("/api/generate-image", { prompt, width: 1920, height: 1080 });
    if (data.error) throw new Error(data.error);
    addMediaThumb(data);
    toast("Image generated!", "success");
  } catch (e) {
    toast("Image generation failed: " + e.message, "error");
  } finally {
    setProgress("gen-progress", false);
    document.getElementById("btn-gen-img").disabled = false;
  }
};

window.generateVideo = async function() {
  const prompt = document.getElementById("gen-prompt")?.value?.trim();
  if (!prompt) return toast("Enter a prompt first", "warning");

  setProgress("gen-progress", true, null, "Starting video generation...");
  document.getElementById("btn-gen-vid").disabled = true;

  try {
    const data = await post("/api/generate-video", { prompt, duration: 4 });
    if (data.error) throw new Error(data.error);
    toast("Video generation started (Task: " + data.taskId + ")", "info");
    pollVideoStatus(data.taskId);
  } catch (e) {
    toast("Video generation failed: " + e.message, "error");
    setProgress("gen-progress", false);
    document.getElementById("btn-gen-vid").disabled = false;
  }
};

async function pollVideoStatus(taskId) {
  const interval = setInterval(async () => {
    try {
      const r = await fetch(SERVER + "/api/video-status/" + taskId, { headers: apiHeaders() });
      const data = await r.json();
      if (data.status === "completed") {
        clearInterval(interval);
        addMediaThumb(data);
        setProgress("gen-progress", false);
        document.getElementById("btn-gen-vid").disabled = false;
        toast("Video ready!", "success");
      } else if (data.status === "FAILED") {
        clearInterval(interval);
        setProgress("gen-progress", false);
        document.getElementById("btn-gen-vid").disabled = false;
        toast("Video generation failed", "error");
      } else {
        const pct = data.progress ? Math.round(data.progress * 100) : null;
        setProgress("gen-progress", true, pct, "Generating video... " + (pct ? pct + "%" : ""));
      }
    } catch(e) { /* keep polling */ }
  }, 4000);
}

function addMediaThumb(data) {
  generatedMedia.push(data);
  const grid = document.getElementById("media-grid");
  const isVideo = data.filename?.endsWith(".mp4");
  const div = document.createElement("div");
  div.className = "thumb-item";
  div.innerHTML = `
    ${isVideo
      ? `<video src="${data.url}" muted loop style="width:100%;height:100%;object-fit:cover;"></video>`
      : `<img src="${data.url}" alt="Generated media">`}
    <div class="thumb-actions">
      <button class="btn btn-primary" onclick="importMediaToProject('${data.localPath}')">Import</button>
      <button class="btn btn-secondary" onclick="importToTimeline('${data.localPath}')">+ TL</button>
    </div>
  `;
  if (isVideo) div.querySelector("video")?.addEventListener("mouseenter", v => v.target.play());
  grid.appendChild(div);
  document.getElementById("thumb-empty")?.remove();
}

window.importMediaToProject = async function(localPath) {
  const result = await runScript("importMedia", [localPath]);
  if (result.error) toast("Import failed: " + result.error, "error");
  else toast("Imported to project panel!", "success");
};

window.importToTimeline = async function(localPath) {
  const result = await runScript("importAndAddToTimeline", [localPath, 0, 0]);
  if (result.error) toast("Timeline import failed: " + result.error, "error");
  else toast("Added to timeline!", "success");
};

// ─── TAB 2: AI Edit (Natural Language) ───────────────────────────────────────
window.sendEditCommand = async function() {
  const prompt = document.getElementById("edit-prompt")?.value?.trim();
  if (!prompt) return toast("Describe what you want to edit", "warning");
  if (!getKey("key-anthropic")) return toast("Set your Anthropic API key in Settings", "warning");

  addChatMsg(prompt, "user");
  document.getElementById("edit-prompt").value = "";
  setProgress("edit-progress", true, null, "Claude is analyzing your request...");

  try {
    await refreshTimeline();
    const data = await post("/api/parse-edit", { prompt, timelineInfo });
    if (data.error) throw new Error(data.error);

    const plan = data.plan;
    addChatMsg(`✅ Plan ready: "${plan.summary}" — ${plan.actions.length} actions`, "assistant");
    showEditPlan(plan);
    window._pendingPlan = plan;
    document.getElementById("btn-execute-plan").style.display = "flex";
  } catch (e) {
    addChatMsg("❌ Error: " + e.message, "assistant");
    toast("AI parse failed: " + e.message, "error");
  } finally {
    setProgress("edit-progress", false);
  }
};

window.executePlan = async function() {
  const plan = window._pendingPlan;
  if (!plan) return;
  document.getElementById("btn-execute-plan").style.display = "none";
  setProgress("edit-progress", true, null, "Executing on timeline...");
  addChatMsg("⚡ Executing " + plan.actions.length + " actions on your timeline...", "assistant");

  try {
    const result = await runScript("executeEditPlan", [JSON.stringify(plan)]);
    if (result.error) throw new Error(result.error);
    const ok = result.results?.filter(r => !r.result?.error).length || 0;
    addChatMsg(`✅ Done! ${ok}/${plan.actions.length} actions applied.`, "assistant");
    toast("Edit plan executed!", "success");
    refreshTimeline();
  } catch (e) {
    addChatMsg("❌ Execution error: " + e.message, "assistant");
    toast("Execution failed: " + e.message, "error");
  } finally {
    setProgress("edit-progress", false);
  }
};

function addChatMsg(text, role) {
  const box = document.getElementById("chat-messages");
  const div = document.createElement("div");
  div.className = "chat-msg " + role;
  div.textContent = text;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
  chatHistory.push({ role: role === "user" ? "user" : "assistant", content: text });
}

function showEditPlan(plan) {
  const preview = document.getElementById("plan-preview");
  preview.classList.add("visible");
  preview.innerHTML = plan.actions.map(a => `
    <div class="plan-action-item">
      <span class="plan-action-type">${a.type}</span>
      <span class="plan-action-detail">${JSON.stringify(a).replace(/"type":"[^"]*",?/, "").slice(1,-1).substring(0,60)}</span>
    </div>
  `).join("");
}

// ─── TAB 3: Kinetic Engine ─────────────────────────────────────────────────────
window.setIntensity = function(level) {
  kineticIntensity = level;
  document.querySelectorAll(".intensity-btn").forEach(b => {
    b.className = "intensity-btn";
    if (b.dataset.level === level) b.classList.add("selected-" + level);
  });
};

window.detectBPM = async function() {
  const input = document.getElementById("audio-file-input");
  if (!input?.files?.length) return toast("Select an audio file first", "warning");
  const file = input.files[0];
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const buf = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(buf);
    const bpm = estimateBPM(decoded);
    currentBPM = bpm;
    document.getElementById("bpm-number").textContent = bpm;
    toast("BPM detected: " + bpm, "success");
    ctx.close();
  } catch (e) {
    toast("BPM detection failed: " + e.message, "error");
  }
};

window.manualBPM = function() {
  const val = parseInt(document.getElementById("manual-bpm")?.value);
  if (!val || val < 40 || val > 300) return toast("Enter BPM between 40–300", "warning");
  currentBPM = val;
  document.getElementById("bpm-number").textContent = val;
  toast("BPM set to " + val, "success");
};

function estimateBPM(audioBuffer) {
  const data = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const windowSize = Math.floor(sampleRate * 0.05);
  const energies = [];
  for (let i = 0; i < data.length - windowSize; i += windowSize) {
    let e = 0;
    for (let j = i; j < i + windowSize; j++) e += data[j] * data[j];
    energies.push(e);
  }
  const avg = energies.reduce((a, b) => a + b, 0) / energies.length;
  let beats = 0;
  let inBeat = false;
  energies.forEach(e => {
    if (e > avg * 1.5 && !inBeat) { beats++; inBeat = true; }
    else if (e < avg) inBeat = false;
  });
  const durationSecs = audioBuffer.duration;
  return Math.round((beats / durationSecs) * 60);
}

window.runKineticEdit = async function() {
  if (!timelineInfo) { await refreshTimeline(); }
  if (!currentBPM) return toast("Set BPM first", "warning");

  const duration = timelineInfo?.duration || 60;
  setProgress("kinetic-progress", true, null, "Calculating beat times...");

  try {
    const r = await post("/api/detect-bpm", { bpm: currentBPM, audioDuration: duration });
    if (r.error) throw new Error(r.error);

    setProgress("kinetic-progress", true, 40, "Applying kinetic edits...");
    const result = await runScript("executeKineticPlan", [JSON.stringify(r.beats), kineticIntensity]);

    if (result.error) throw new Error(result.error);
    toast("Kinetic edit applied! " + r.beats.length + " beats processed.", "success");
    refreshTimeline();
  } catch (e) {
    toast("Kinetic edit failed: " + e.message, "error");
  } finally {
    setProgress("kinetic-progress", false);
  }
};

// ─── TAB 4: Sound FX ──────────────────────────────────────────────────────────
window.planSFX = async function() {
  const desc = document.getElementById("sfx-desc")?.value?.trim();
  if (!desc) return toast("Describe the sound effects you want", "warning");
  if (!getKey("key-anthropic")) return toast("Set your Anthropic API key in Settings", "warning");

  setProgress("sfx-progress", true, null, "Claude is planning SFX placement...");

  try {
    await refreshTimeline();
    const data = await post("/api/plan-sfx", { description: desc, timelineInfo });
    if (data.error) throw new Error(data.error);

    window._sfxPlan = data.sfxPlan;
    renderSFXPlan(data.sfxPlan);
    toast("SFX plan created — " + data.sfxPlan.length + " placements", "success");
    document.getElementById("btn-execute-sfx").style.display = "flex";
  } catch (e) {
    toast("SFX planning failed: " + e.message, "error");
  } finally {
    setProgress("sfx-progress", false);
  }
};

window.searchSFX = async function() {
  const query = document.getElementById("sfx-search")?.value?.trim();
  if (!query) return toast("Enter a search term", "warning");
  if (!getKey("key-freesound")) return toast("Set your Freesound API key in Settings", "warning");

  setProgress("sfx-progress", true, null, "Searching Freesound...");

  try {
    const data = await post("/api/search-sfx", { query });
    if (data.error) throw new Error(data.error);
    sfxResults = data.results;
    renderSFXResults(data.results);
  } catch (e) {
    toast("SFX search failed: " + e.message, "error");
  } finally {
    setProgress("sfx-progress", false);
  }
};

function renderSFXResults(results) {
  const list = document.getElementById("sfx-list");
  list.innerHTML = "";
  if (!results.length) { list.innerHTML = '<div class="empty-state"><span class="empty-icon">🔇</span><p>No results found</p></div>'; return; }
  results.forEach(s => {
    const el = document.createElement("div");
    el.className = "sfx-item";
    el.innerHTML = `
      <button class="sfx-play-btn" onclick="previewSFX('${s.previewUrl}')">▶</button>
      <div class="sfx-info">
        <div class="sfx-name">${s.name}</div>
        <div class="sfx-meta">${s.duration.toFixed(1)}s</div>
      </div>
      <button class="sfx-add-btn" onclick="downloadAndPlace(${s.id},'${s.previewUrl}',0)">+ TL</button>
    `;
    list.appendChild(el);
  });
}

function renderSFXPlan(plan) {
  const list = document.getElementById("sfx-plan-list");
  if (!list) return;
  list.innerHTML = "";
  plan.forEach((item, i) => {
    const el = document.createElement("div");
    el.className = "sfx-item";
    el.innerHTML = `
      <span style="font-size:16px">🔊</span>
      <div class="sfx-info">
        <div class="sfx-name">${item.search}</div>
        <div class="sfx-meta">@ ${item.timeSecs}s • Track ${item.trackIndex} • ${item.source}</div>
      </div>
    `;
    list.appendChild(el);
  });
  list.style.display = "flex";
}

let previewAudio = null;
window.previewSFX = function(url) {
  if (previewAudio) { previewAudio.pause(); previewAudio = null; }
  previewAudio = new Audio(url);
  previewAudio.play().catch(e => toast("Preview failed: " + e.message, "error"));
};

window.downloadAndPlace = async function(soundId, previewUrl, trackIndex) {
  setProgress("sfx-progress", true, null, "Downloading SFX...");
  try {
    const data = await post("/api/download-sfx", { soundId, previewUrl });
    if (data.error) throw new Error(data.error);
    const result = await runScript("importAudioToTimeline", [data.localPath, trackIndex || 1, 0]);
    if (result.error) throw new Error(result.error);
    toast("SFX added to timeline!", "success");
  } catch (e) {
    toast("SFX placement failed: " + e.message, "error");
  } finally {
    setProgress("sfx-progress", false);
  }
};

window.executeSFXPlan = async function() {
  const plan = window._sfxPlan;
  if (!plan) return;
  setProgress("sfx-progress", true, null, "Fetching and placing SFX...");

  let placed = 0;
  for (const item of plan) {
    try {
      if (item.source === "freesound") {
        const search = await post("/api/search-sfx", { query: item.search });
        if (search.results?.length) {
          const sfx = search.results[0];
          const dl = await post("/api/download-sfx", { soundId: sfx.id, previewUrl: sfx.previewUrl });
          if (!dl.error) {
            await runScript("importAudioToTimeline", [dl.localPath, item.trackIndex || 1, item.timeSecs || 0]);
            placed++;
          }
        }
      } else if (item.source === "elevenlabs") {
        const gen = await post("/api/generate-sfx", { prompt: item.search, duration_seconds: 3 });
        if (!gen.error) {
          await runScript("importAudioToTimeline", [gen.localPath, item.trackIndex || 1, item.timeSecs || 0]);
          placed++;
        }
      }
    } catch (e) { console.warn("SFX item failed:", e); }
  }

  setProgress("sfx-progress", false);
  toast(`SFX plan executed! ${placed}/${plan.length} sounds placed.`, "success");
  document.getElementById("btn-execute-sfx").style.display = "none";
};

// ─── Chat Tab Key Handler ─────────────────────────────────────────────────────
window.handleEditKeydown = function(e) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendEditCommand();
  }
};
