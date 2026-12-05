"use strict";
/**
 * Translation logic used by server.js.
 * No framework needed here, so it is easy to test.
 * Providers: MyMemory (default, free) or Google Cloud Translation (if GOOGLE_TRANSLATE_API_KEY is set).
 */

const LANGS = new Set(["en", "hi", "fr", "es", "de", "ja", "zh-CN", "ar"]);
const MAX_BYTES = 500; // MyMemory limit for the "q" parameter
const TIMEOUT_MS = 12000;

// Scripts used by languages that do not use the Latin alphabet. A real translation INTO one of these
// languages must contain characters from its script (this catches MyMemory echoing the source text).
const SCRIPTS = {
  hi: /[\u0900-\u097F]/,
  ja: /[\u3040-\u30FF\u3400-\u9FFF]/,
  "zh-CN": /[\u3400-\u9FFF]/,
  ar: /[\u0600-\u06FF\u0750-\u077F]/
};
// Full locale codes, used for one retry if the short codes return no usable translation.
const LOCALES = { en: "en-GB", hi: "hi-IN", fr: "fr-FR", es: "es-ES", de: "de-DE", ja: "ja-JP", "zh-CN": "zh-CN", ar: "ar-SA" };

const fail = (status, kind, message) => ({ status, body: { ok: false, kind, message } });

function decodeEntities(s) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => (named[n.toLowerCase()] !== undefined ? named[n.toLowerCase()] : m));
}

function validate(input) {
  const { text, from, to } = input || {};
  if (typeof text !== "string" || !text.trim()) return fail(400, "invalid", "Please enter some text to translate.");
  if (Buffer.byteLength(text, "utf8") > MAX_BYTES) return fail(400, "toolong", "That piece of text is too long for one request (500 bytes maximum).");
  if (from !== "auto" && !LANGS.has(from)) return fail(400, "lang", "The source language is not supported.");
  if (!LANGS.has(to)) return fail(400, "lang", "The target language is not supported.");
  if (from === to) return fail(400, "lang", "Source and target languages are the same. Please choose two different languages.");
  return null;
}

function networkFailure(e, who) {
  if (e && (e.name === "TimeoutError" || e.name === "AbortError"))
    return fail(504, "timeout", who + " took too long to respond. Please try again.");
  return fail(502, "network", "The server could not reach " + who + ". Check the internet connection of the computer running the server.");
}

// ---- Choosing a trustworthy translation from MyMemory's answer ----
const MIN_RATIO = { ja: 0.12, "zh-CN": 0.12 };   // Japanese/Chinese are much shorter than English; others must be at least 0.3x

// Lower-case and strip punctuation/extra spaces so "How are you?" and "how are you" compare equal.
const norm = (s) => String(s).toLowerCase().replace(/[\p{P}\p{S}]/gu, " ").replace(/\s+/g, " ").trim();

// Share of the letters in `text` that belong to the target language's own script (0 to 1).
function scriptShare(text, to) {
  const rule = SCRIPTS[to];
  if (!rule) return 1;
  const letters = text.match(/\p{L}/gu) || [];
  if (!letters.length) return 0;
  return letters.filter((ch) => rule.test(ch)).length / letters.length;
}

// Does this candidate look like a real translation (not the source echoed back, not Roman letters like "tum kithar he")?
function looksTranslated(candidate, source, from, to, minShare) {
  if (!candidate || !candidate.trim()) return false;
  if (!/\p{L}/u.test(source)) return true;                                   // digits/emoji only: nothing to translate
  if ((SCRIPTS[to] || SCRIPTS[from]) && candidate.trim() === source.trim()) return false;   // echo
  if (SCRIPTS[to]) return scriptShare(candidate, to) >= minShare;            // must be written in the target script
  return true;
}

// A fallback entry from MyMemory's "matches" list is trusted only if ALL of these are true:
//  1. it is written in the target script (at least 70% of its letters),
//  2. it was stored for the SAME sentence we asked about (its "segment" equals our text), so it is not about something else,
//  3. its match score is at least 0.5,
//  4. its length is sensible compared with the source (too short = incomplete, too long = unrelated).
function reliableMatch(m, source, from, to) {
  if (!m || typeof m !== "object") return null;
  const text = decodeEntities(String(m.translation || "")).trim();
  const score = Number(m.match) || 0;
  if (!looksTranslated(text, source, from, to, 0.7)) return null;
  if (typeof m.segment !== "string" || norm(decodeEntities(m.segment)) !== norm(source)) return null;
  if (score < 0.5) return null;
  const ratio = text.length / source.trim().length;
  if (ratio < (MIN_RATIO[to] || 0.3) || ratio > 4) return null;
  return { text, score, quality: Number(m.quality) || 0 };
}

// Use MyMemory's main answer if it is usable, otherwise the best reliable entry from "matches". Returns null if none.
function pickTranslation(data, source, from, to) {
  const main = data && data.responseData ? decodeEntities(String(data.responseData.translatedText || "")) : "";
  if (looksTranslated(main, source, from, to, 0.5)) return main;
  const list = data && Array.isArray(data.matches) ? data.matches : [];
  const usable = list.map((m) => reliableMatch(m, source, from, to)).filter(Boolean)
    .sort((x, y) => y.score - x.score || y.quality - x.quality);
  return usable.length ? usable[0].text : null;
}

// One request to MyMemory. Returns { data } or { error } (a ready-made failure result).
async function callMyMemory(pair, text, env, fetchImpl) {
  const params = new URLSearchParams({ q: text, langpair: pair });
  if (env.MYMEMORY_EMAIL) params.set("de", env.MYMEMORY_EMAIL);
  let res;
  try {
    res = await fetchImpl("https://api.mymemory.translated.net/get?" + params.toString(), { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) { return { error: networkFailure(e, "the MyMemory service") }; }

  let data = null;
  try { data = await res.json(); } catch (e) { /* handled below */ }
  const status = data && data.responseStatus != null ? Number(data.responseStatus) : res.status;
  const translated = data && data.responseData ? String(data.responseData.translatedText || "") : "";

  if (status === 429 || /YOU USED ALL AVAILABLE FREE TRANSLATIONS/i.test(translated))
    return { error: fail(429, "quota", "The free daily translation limit has been reached. Please try again later; the limit resets every 24 hours.") };
  if (/INVALID LANGUAGE PAIR|PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(translated) || status === 403)
    return { error: fail(400, "lang", "This language combination isn't supported. Please choose different languages.") };
  if (!res.ok || status !== 200)
    return { error: fail(502, "api", "The translation service returned an error" + (status ? " (code " + status + ")" : "") + ". Please try again in a moment.") };
  return { data };
}

async function viaMyMemory({ text, from, to }, env, fetchImpl) {
  const first = await callMyMemory((from === "auto" ? "Autodetect" : from) + "|" + to, text, env, fetchImpl);
  if (first.error) return first.error;
  let data = first.data;
  let best = pickTranslation(data, text, from, to);

  // Nothing usable (for example the English text came back unchanged): retry once with full locale codes, e.g. en-GB|hi-IN.
  if (!best && from !== "auto") {
    const retry = await callMyMemory(LOCALES[from] + "|" + LOCALES[to], text, env, fetchImpl);
    if (retry.error && retry.error.body.kind === "quota") return retry.error;
    if (retry.data) {
      const again = pickTranslation(retry.data, text, from, to);
      if (again) { best = again; data = retry.data; }
    }
  }
  if (!best)
    return fail(502, "nomatch", "The translation service couldn't give a reliable translation into the selected language for this text right now. Please try rephrasing it, or try again in a moment.");

  const detected = data.responseData && data.responseData.detectedLanguage ? data.responseData.detectedLanguage : null;
  return { status: 200, body: { ok: true, text: best, detected, provider: "mymemory" } };
}

async function viaGoogle({ text, from, to }, env, fetchImpl) {
  const payload = { q: text, target: to, format: "text" };
  if (from !== "auto") payload.source = from;
  let res;
  try {
    res = await fetchImpl("https://translation.googleapis.com/language/translate/v2?key=" + encodeURIComponent(env.GOOGLE_TRANSLATE_API_KEY), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (e) { return networkFailure(e, "Google Cloud Translation"); }

  let data = null;
  try { data = await res.json(); } catch (e) { /* handled below */ }
  if (res.status === 429) return fail(429, "quota", "The translation quota has been reached. Please try again later.");
  const t = data && data.data && data.data.translations && data.data.translations[0];
  if (!res.ok || !t || !t.translatedText) {
    const detail = data && data.error && data.error.message ? " (" + data.error.message + ")" : "";
    return fail(502, "api", "Google Cloud Translation returned an error" + detail + ". Check your API key and that billing is enabled.");
  }
  return { status: 200, body: { ok: true, text: t.translatedText, detected: t.detectedSourceLanguage || null, provider: "google" } };
}

async function translate(input, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const fetchImpl = o.fetchImpl || fetch;
  const bad = validate(input);
  if (bad) return bad;
  const job = { text: input.text.trim(), from: input.from, to: input.to };
  return env.GOOGLE_TRANSLATE_API_KEY ? viaGoogle(job, env, fetchImpl) : viaMyMemory(job, env, fetchImpl);
}

module.exports = { translate, validate, decodeEntities, pickTranslation, LANGS };
