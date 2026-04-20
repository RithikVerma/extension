/**
 * server.js — Node.js Express backend for AI-Powered Premiere Extension
 * Handles: Claude AI, Stability AI, Runway ML, Freesound, ElevenLabs
 * Run: node server.js  (port 3700)
 */

require("dotenv").config();
const express    = require("express");
const cors       = require("cors");
const axios      = require("axios");
const fs         = require("fs-extra");
const path       = require("path");
const FormData   = require("form-data");
const Anthropic  = require("@anthropic-ai/sdk");

const app  = express();
const PORT = process.env.PORT || 3700;

app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Serve generated media files
const MEDIA_DIR = path.join(__dirname, "generated_media");
fs.ensureDirSync(MEDIA_DIR);
app.use("/media", express.static(MEDIA_DIR));

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
  res.json({ status: "ok", port: PORT, time: new Date().toISOString() });
});

// ─── Claude AI — Natural Language Edit Parser ─────────────────────────────────
app.post("/api/parse-edit", async (req, res) => {
  const { prompt, timelineInfo } = req.body;
  const apiKey = req.headers["x-anthropic-key"] || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(400).json({ error: "Missing Anthropic API key" });

  try {
    const client = new Anthropic({ apiKey });

    const systemPrompt = `You are an expert video editor assistant for Adobe Premiere Pro.
Convert the user's natural language editing instructions into a structured JSON action plan.

The JSON must have this exact shape:
{
  "summary": "Short description of what will be done",
  "actions": [
    { "type": "speed_ramp",      "startSecs": 0,   "endSecs": 10,  "speedPercent": 200 },
    { "type": "add_cut",         "timeSecs": 5.5 },
    { "type": "add_multiple_cuts","times": [2.0, 4.0, 6.0] },
    { "type": "color_grade",     "style": "cinematic" },
    { "type": "apply_lut",       "trackIndex": 0, "clipIndex": 0, "lutPath": "" },
    { "type": "zoom_punch",      "timeSecs": 3.0, "trackIndex": 0, "clipIndex": 0, "scale": 115 },
    { "type": "flash_frame",     "timeSecs": 5.0 },
    { "type": "import_audio",    "filePath": "/path/to/sfx.wav", "trackIndex": 1, "startSecs": 3.0 },
    { "type": "import_media",    "filePath": "/path/to/clip.mp4" }
  ]
}

Only output valid JSON. No markdown, no explanation. Use the timeline info to infer clip positions.
Timeline info: ${JSON.stringify(timelineInfo || {})}`;

    const message = await client.messages.create({
      model: "claude-opus-4-5",
      max_tokens: 2048,
      system: systemPrompt,
      messages: [{ role: "user", content: prompt }]
    });

    const rawText = message.content[0].text.trim();
    // Strip markdown code fences if Claude wraps in ```json
    const jsonText = rawText.replace(/^```json\n?/, "").replace(/\n?```$/, "");
    const plan = JSON.parse(jsonText);
    res.json({ success: true, plan });
  } catch (err) {
    console.error("[Claude parse-edit]", err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Claude AI — Chat / General Assistant ────────────────────────────────────
app.post("/api/chat", async (req, res) => {
  const { messages } = req.body;
  const apiKey = req.headers["x-anthropic-key"] || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(400).json({ error: "Missing Anthropic API key" });

  try {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model: "claude-opus-4-5",
      max_tokens: 1024,
      system: "You are a helpful AI video editing assistant for Adobe Premiere Pro. Give concise, practical advice.",
      messages
    });
    res.json({ success: true, reply: response.content[0].text });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Stability AI — Image Generation ─────────────────────────────────────────
app.post("/api/generate-image", async (req, res) => {
  const { prompt, width = 1920, height = 1080, steps = 30 } = req.body;
  const apiKey = req.headers["x-stability-key"] || process.env.STABILITY_API_KEY;
  if (!apiKey) return res.status(400).json({ error: "Missing Stability AI API key" });

  try {
    const response = await axios.post(
      "https://api.stability.ai/v2beta/stable-image/generate/sd3",
      { prompt, output_format: "png", width, height },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "image/*",
          "Content-Type": "application/json"
        },
        responseType: "arraybuffer"
      }
    );

    const filename  = `img_${Date.now()}.png`;
    const filepath  = path.join(MEDIA_DIR, filename);
    await fs.writeFile(filepath, response.data);

    res.json({
      success: true,
      filename,
      url: `http://localhost:${PORT}/media/${filename}`,
      localPath: filepath
    });
  } catch (err) {
    const msg = err.response
      ? `Stability AI error ${err.response.status}: ${Buffer.from(err.response.data).toString()}`
      : err.message;
    console.error("[Stability]", msg);
    res.status(500).json({ error: msg });
  }
});

// ─── Runway ML — Video Generation ────────────────────────────────────────────
app.post("/api/generate-video", async (req, res) => {
  const { prompt, duration = 4 } = req.body;
  const apiKey = req.headers["x-runway-key"] || process.env.RUNWAY_API_KEY;
  if (!apiKey) return res.status(400).json({ error: "Missing Runway ML API key" });

  try {
    // Step 1: Create generation task
    const createRes = await axios.post(
      "https://api.dev.runwayml.com/v1/image_to_video",
      {
        model: "gen3a_turbo",
        promptText: prompt,
        duration,
        ratio: "1280:768"
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "X-Runway-Version": "2024-11-06"
        }
      }
    );

    const taskId = createRes.data.id;
    res.json({ success: true, taskId, status: "pending", message: "Video generation started" });
  } catch (err) {
    const msg = err.response
      ? `Runway error ${err.response.status}: ${JSON.stringify(err.response.data)}`
      : err.message;
    console.error("[Runway]", msg);
    res.status(500).json({ error: msg });
  }
});

// Poll Runway task status
app.get("/api/video-status/:taskId", async (req, res) => {
  const { taskId } = req.params;
  const apiKey = req.headers["x-runway-key"] || process.env.RUNWAY_API_KEY;
  if (!apiKey) return res.status(400).json({ error: "Missing Runway ML API key" });

  try {
    const statusRes = await axios.get(
      `https://api.dev.runwayml.com/v1/tasks/${taskId}`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "X-Runway-Version": "2024-11-06"
        }
      }
    );

    const task = statusRes.data;

    if (task.status === "SUCCEEDED" && task.output && task.output[0]) {
      // Download the video
      const videoUrl = task.output[0];
      const filename = `video_${Date.now()}.mp4`;
      const filepath = path.join(MEDIA_DIR, filename);

      const videoRes = await axios.get(videoUrl, { responseType: "arraybuffer" });
      await fs.writeFile(filepath, videoRes.data);

      res.json({
        success: true,
        status: "completed",
        filename,
        url: `http://localhost:${PORT}/media/${filename}`,
        localPath: filepath
      });
    } else {
      res.json({ success: true, status: task.status, progress: task.progress || 0 });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Freesound API — SFX Search ───────────────────────────────────────────────
app.post("/api/search-sfx", async (req, res) => {
  const { query, duration_from = 0.1, duration_to = 30 } = req.body;
  const apiKey = req.headers["x-freesound-key"] || process.env.FREESOUND_API_KEY;
  if (!apiKey) return res.status(400).json({ error: "Missing Freesound API key" });

  try {
    const response = await axios.get("https://freesound.org/apiv2/search/text/", {
      params: {
        query,
        token: apiKey,
        fields: "id,name,previews,duration,tags,license",
        filter: `duration:[${duration_from} TO ${duration_to}]`,
        sort: "rating_desc",
        page_size: 10
      }
    });

    const results = response.data.results.map(s => ({
      id: s.id,
      name: s.name,
      duration: s.duration,
      previewUrl: s.previews["preview-hq-mp3"],
      license: s.license
    }));

    res.json({ success: true, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Download a Freesound clip
app.post("/api/download-sfx", async (req, res) => {
  const { soundId, previewUrl } = req.body;
  const apiKey = req.headers["x-freesound-key"] || process.env.FREESOUND_API_KEY;
  if (!apiKey) return res.status(400).json({ error: "Missing Freesound API key" });

  try {
    const filename = `sfx_${soundId}_${Date.now()}.mp3`;
    const filepath = path.join(MEDIA_DIR, filename);

    const audioRes = await axios.get(previewUrl, {
      params: { token: apiKey },
      responseType: "arraybuffer"
    });
    await fs.writeFile(filepath, audioRes.data);

    res.json({
      success: true,
      filename,
      localPath: filepath,
      url: `http://localhost:${PORT}/media/${filename}`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── ElevenLabs — SFX Generation ─────────────────────────────────────────────
app.post("/api/generate-sfx", async (req, res) => {
  const { prompt, duration_seconds = 3 } = req.body;
  const apiKey = req.headers["x-elevenlabs-key"] || process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return res.status(400).json({ error: "Missing ElevenLabs API key" });

  try {
    const response = await axios.post(
      "https://api.elevenlabs.io/v1/sound-generation",
      { text: prompt, duration_seconds, prompt_influence: 0.3 },
      {
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json"
        },
        responseType: "arraybuffer"
      }
    );

    const filename = `sfx_gen_${Date.now()}.mp3`;
    const filepath = path.join(MEDIA_DIR, filename);
    await fs.writeFile(filepath, response.data);

    res.json({
      success: true,
      filename,
      localPath: filepath,
      url: `http://localhost:${PORT}/media/${filename}`
    });
  } catch (err) {
    const msg = err.response
      ? `ElevenLabs error ${err.response.status}: ${Buffer.from(err.response.data).toString()}`
      : err.message;
    console.error("[ElevenLabs]", msg);
    res.status(500).json({ error: msg });
  }
});

// ─── Claude — SFX Placement Plan ─────────────────────────────────────────────
app.post("/api/plan-sfx", async (req, res) => {
  const { description, timelineInfo } = req.body;
  const apiKey = req.headers["x-anthropic-key"] || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(400).json({ error: "Missing Anthropic API key" });

  try {
    const client = new Anthropic({ apiKey });
    const message = await client.messages.create({
      model: "claude-opus-4-5",
      max_tokens: 1024,
      system: `You are an expert sound designer for video editing. 
Parse the user's SFX description and output a JSON array of sound placements:
[
  { "search": "heavy impact", "timeSecs": 3.0, "trackIndex": 2, "source": "freesound" },
  { "search": "woosh", "timeSecs": 5.5, "trackIndex": 2, "source": "freesound" },
  { "search": "ambient rain loop", "timeSecs": 0, "trackIndex": 3, "source": "freesound", "loop": true }
]
Source can be "freesound" or "elevenlabs". Output only valid JSON array. No markdown.
Timeline: ${JSON.stringify(timelineInfo || {})}`,
      messages: [{ role: "user", content: description }]
    });

    const rawText = message.content[0].text.trim().replace(/^```json\n?/, "").replace(/\n?```$/, "");
    const sfxPlan = JSON.parse(rawText);
    res.json({ success: true, sfxPlan });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── BPM Detection ───────────────────────────────────────────────────────────
app.post("/api/detect-bpm", async (req, res) => {
  // BPM detection is handled client-side via Web Audio API
  // This endpoint accepts user-provided BPM or manual override
  const { bpm, audioDuration } = req.body;
  try {
    const beatInterval = 60 / bpm;
    const beats = [];
    let t = 0;
    while (t < (audioDuration || 60)) {
      beats.push(Math.round(t * 1000) / 1000);
      t += beatInterval;
    }
    res.json({ success: true, bpm, beatInterval, beats });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Start Server ─────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ AI Premiere Extension backend running at http://localhost:${PORT}`);
  console.log(`   Media files served from: ${MEDIA_DIR}`);
});
