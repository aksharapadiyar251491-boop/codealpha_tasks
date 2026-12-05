"use strict";
/**
 * Language Translator - small Express server.
 *  - GET  /              : the Language Translator homepage (index.html)
 *  - POST /api/translate : translates text on the server (no CORS problems, API keys stay private)
 *  - GET  /api/health    : quick check that the server is running
 *
 * index.html is looked up in the project root first (next to this file), then in ./public.
 * Only index.html (and the optional ./public folder) is ever served, so server.js, .env and
 * package.json can never be downloaded from the browser.
 */
try { require("dotenv").config(); } catch (e) { /* .env is optional */ }

const fs = require("fs");
const path = require("path");
const express = require("express");
const { translate } = require("./translate");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "127.0.0.1";

// ---- Find index.html ----
const PUBLIC_DIR = path.join(__dirname, "public");
let SITE_DIR = null;
if (fs.existsSync(path.join(__dirname, "index.html"))) SITE_DIR = __dirname;
else if (fs.existsSync(path.join(PUBLIC_DIR, "index.html"))) SITE_DIR = PUBLIC_DIR;

app.disable("x-powered-by");
app.use(express.json({ limit: "10kb" }));

// ---- API ----
// Very small rate limiter (per IP, in memory) so the free API quota is not burned by accident.
const hits = new Map();
function rateLimit(req, res, next) {
  const now = Date.now(), windowMs = 60 * 1000, max = 60;
  const rec = (hits.get(req.ip) || []).filter((t) => now - t < windowMs);
  rec.push(now); hits.set(req.ip, rec);
  if (rec.length > max) return res.status(429).json({ ok: false, kind: "quota", message: "Too many requests. Please wait a minute and try again." });
  next();
}

app.get("/api/health", (req, res) => {
  res.json({ ok: true, provider: process.env.GOOGLE_TRANSLATE_API_KEY ? "google" : "mymemory", page: SITE_DIR ? "found" : "missing" });
});

app.post("/api/translate", rateLimit, async (req, res) => {
  try {
    const result = await translate(req.body);
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error("Unexpected error:", err);
    res.status(500).json({ ok: false, kind: "api", message: "Unexpected server error. Please try again." });
  }
});

app.use("/api", (req, res) => res.status(404).json({ ok: false, kind: "api", message: "Unknown API route." }));

// ---- Website ----
function homepage(req, res) {
  if (!SITE_DIR) {
    return res.status(500).type("text/plain").send(
      "index.html was not found.\nPut index.html in the same folder as server.js (or inside a folder named public) and restart the server."
    );
  }
  res.sendFile("index.html", { root: SITE_DIR });   // 'root' avoids problems with folder names that start with a dot
}
app.get(["/", "/index.html"], homepage);
if (fs.existsSync(PUBLIC_DIR)) app.use(express.static(PUBLIC_DIR));   // optional extra assets (images, etc.)

app.use((req, res) => res.status(404).type("text/plain").send("Not found"));

const server = app.listen(PORT, HOST, () => {
  console.log("Language Translator is running.");
  console.log("Open this address in Chrome:  http://localhost:" + PORT);
  console.log("Homepage file: " + (SITE_DIR ? path.join(SITE_DIR, "index.html") : "NOT FOUND - put index.html next to server.js"));
  console.log("Translation provider: " + (process.env.GOOGLE_TRANSLATE_API_KEY ? "Google Cloud Translation" : "MyMemory (free)"));
});
server.on("error", (err) => {
  if (err.code === "EADDRINUSE") console.error("Port " + PORT + " is already in use. Close the other terminal running the server (Ctrl + C), or set a different PORT in a .env file.");
  else console.error(err);
  process.exit(1);
});
