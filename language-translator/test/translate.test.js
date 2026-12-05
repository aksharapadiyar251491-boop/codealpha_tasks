"use strict";
// Offline unit tests for translate.js. The upstream HTTP call is replaced by a stub ONLY inside these tests,
// to check our validation, parsing and error handling. The real app always calls the real API.
const assert = require("assert");
const { translate, decodeEntities } = require("../translate");

const json = (obj, status = 200) => ({ ok: status < 400, status, json: async () => obj });
const mm = (text, status = 200, extra = {}) => json({ responseData: Object.assign({ translatedText: text }, extra), responseStatus: status });

let passed = 0;
async function t(name, fn) { await fn(); passed++; console.log("  ok  " + name); }

(async () => {
  await t("English to Hindi builds the right MyMemory request and decodes entities", async () => {
    let url;
    const r = await translate({ text: "Hello", from: "en", to: "hi" }, { env: {}, fetchImpl: async (u) => { url = u; return mm("नमस्ते &amp; स्वागत"); } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.text, "नमस्ते & स्वागत");
    assert.ok(url.includes("langpair=en%7Chi") && url.includes("q=Hello"));
  });
  await t("Hindi to English uses hi|en", async () => {
    let url;
    await translate({ text: "नमस्ते", from: "hi", to: "en" }, { env: {}, fetchImpl: async (u) => { url = u; return mm("Hello"); } });
    assert.ok(url.includes("langpair=hi%7Cen"));
  });
  await t("auto-detect sends Autodetect and returns detected language", async () => {
    let url;
    const r = await translate({ text: "Bonjour", from: "auto", to: "en" }, { env: {}, fetchImpl: async (u) => { url = u; return mm("Hello", 200, { detectedLanguage: "fr-FR" }); } });
    assert.ok(url.includes("Autodetect")); assert.strictEqual(r.body.detected, "fr-FR");
  });
  await t("MYMEMORY_EMAIL is sent as 'de'", async () => {
    let url;
    await translate({ text: "Hi", from: "en", to: "fr" }, { env: { MYMEMORY_EMAIL: "a@b.com" }, fetchImpl: async (u) => { url = u; return mm("Salut"); } });
    assert.ok(url.includes("de=a%40b.com"));
  });
  await t("validation: empty, same language, unsupported, too long", async () => {
    const o = { env: {}, fetchImpl: async () => { throw new Error("must not be called"); } };
    assert.strictEqual((await translate({ text: "  ", from: "en", to: "hi" }, o)).body.kind, "invalid");
    assert.strictEqual((await translate({ text: "x", from: "en", to: "en" }, o)).body.kind, "lang");
    assert.strictEqual((await translate({ text: "x", from: "en", to: "xx" }, o)).body.kind, "lang");
    assert.strictEqual((await translate({ text: "a".repeat(501), from: "en", to: "hi" }, o)).body.kind, "toolong");
    assert.strictEqual((await translate(undefined, o)).status, 400);
  });
  await t("quota warning (HTTP 200 body or 429) becomes 'quota'", async () => {
    const q1 = await translate({ text: "x", from: "en", to: "fr" }, { env: {}, fetchImpl: async () => mm("MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.", 200) });
    const q2 = await translate({ text: "x", from: "en", to: "fr" }, { env: {}, fetchImpl: async () => mm("x", 429) });
    assert.strictEqual(q1.body.kind, "quota"); assert.strictEqual(q2.body.kind, "quota");
  });
  await t("network failure and timeout are reported separately", async () => {
    const n = await translate({ text: "x", from: "en", to: "hi" }, { env: {}, fetchImpl: async () => { throw new TypeError("fetch failed"); } });
    const to = await translate({ text: "x", from: "en", to: "hi" }, { env: {}, fetchImpl: async () => { const e = new Error("t"); e.name = "TimeoutError"; throw e; } });
    assert.strictEqual(n.body.kind, "network"); assert.strictEqual(to.body.kind, "timeout");
  });
  await t("bad upstream responses become 'api' errors", async () => {
    const a = await translate({ text: "x", from: "en", to: "hi" }, { env: {}, fetchImpl: async () => ({ ok: false, status: 500, json: async () => { throw new Error("not json"); } }) });
    const b = await translate({ text: "x", from: "en", to: "fr" }, { env: {}, fetchImpl: async () => mm("") });
    assert.strictEqual(a.body.kind, "api"); assert.strictEqual(b.body.kind, "nomatch");
  });
  await t("Google provider is used only when the key is set, and the key stays in the server request", async () => {
    let url, body;
    const r = await translate({ text: "Hello", from: "en", to: "hi" }, { env: { GOOGLE_TRANSLATE_API_KEY: "K" }, fetchImpl: async (u, o) => { url = u; body = JSON.parse(o.body); return json({ data: { translations: [{ translatedText: "नमस्ते" }] } }); } });
    assert.ok(url.startsWith("https://translation.googleapis.com/") && url.includes("key=K"));
    assert.deepStrictEqual(body, { q: "Hello", target: "hi", format: "text", source: "en" });
    assert.strictEqual(r.body.text, "नमस्ते"); assert.strictEqual(r.body.provider, "google");
  });
  await t("English echoed back for en|hi: Hindi entry from the matches list is used", async () => {
    const data = { responseData: { translatedText: "How are you?" }, responseStatus: 200,
      matches: [{ segment: "How are you?", translation: "How are you?", match: 1 }, { segment: "How are you?", translation: "आप कैसे हैं?", match: 0.85 }, { segment: "How are you?", translation: "तुम कैसे हो?", match: 0.7 }] };
    const r = await translate({ text: "How are you?", from: "en", to: "hi" }, { env: {}, fetchImpl: async () => json(data) });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.body.text, "आप कैसे हैं?");
  });
  await t("English echoed back with no Hindi match: retries with en-GB|hi-IN and uses that answer", async () => {
    const urls = [];
    const r = await translate({ text: "How are you?", from: "en", to: "hi" }, { env: {}, fetchImpl: async (u) => {
      urls.push(decodeURIComponent(u));
      return urls.length === 1 ? mm("How are you?") : mm("आप कैसे हैं?"); } });
    assert.ok(urls[0].includes("langpair=en|hi") && urls[1].includes("langpair=en-GB|hi-IN"));
    assert.strictEqual(r.body.text, "आप कैसे हैं?");
  });
  await t("English echoed back twice: a clear 'nomatch' error instead of showing English as the translation", async () => {
    const r = await translate({ text: "How are you?", from: "en", to: "hi" }, { env: {}, fetchImpl: async () => mm("How are you?") });
    assert.strictEqual(r.status, 502); assert.strictEqual(r.body.kind, "nomatch");
  });
  const romanMain = (matches) => ({ responseData: { translatedText: "tum kithar he" }, responseStatus: 200, matches });
  const ask = (matches) => translate({ text: "How are you?", from: "en", to: "hi" }, { env: {}, fetchImpl: async () => json(romanMain(matches)) });
  await t("Roman-letter Hindi ('tum kithar he') is rejected; the best Devanagari match for the same sentence is used", async () => {
    const r = await ask([
      { segment: "How are you?", translation: "tum kithar he", match: 0.99 },
      { segment: "How are you?", translation: "तुम कैसे हो?", match: 0.7, quality: "70" },
      { segment: "how are you", translation: "आप कैसे हैं?", match: 0.9, quality: "74" }]);
    assert.strictEqual(r.status, 200); assert.strictEqual(r.body.text, "आप कैसे हैं?");
  });
  await t("matches written for a DIFFERENT sentence are never used", async () => {
    const r = await ask([{ segment: "How are you doing today, my friend?", translation: "मेरे दोस्त, आज आप कैसे हैं?", match: 0.95 }]);
    assert.strictEqual(r.body.kind, "nomatch");
  });
  await t("incomplete (far too short) and Roman-script matches are rejected", async () => {
    const r = await ask([
      { segment: "How are you?", translation: "आप", match: 0.95 },
      { segment: "How are you?", translation: "aap kaise hain", match: 0.95 }]);
    assert.strictEqual(r.body.kind, "nomatch");
  });
  await t("low-score matches (below 0.5) are rejected", async () => {
    const r = await ask([{ segment: "How are you?", translation: "आप कैसे हैं?", match: 0.3 }]);
    assert.strictEqual(r.body.kind, "nomatch");
  });
  await t("mostly-Latin mixed text is rejected for a Hindi target, but a brand name inside Hindi is fine", async () => {
    const a = await translate({ text: "Open it", from: "en", to: "hi" }, { env: {}, fetchImpl: async () => mm("Open kar do") });
    const b = await translate({ text: "Log in to Facebook now", from: "en", to: "hi" }, { env: {}, fetchImpl: async () => mm("अभी Facebook में लॉगिन करें") });
    assert.strictEqual(a.body.kind, "nomatch"); assert.strictEqual(b.status, 200);
  });
  await t("Latin-script targets and number-only text are not rejected", async () => {
    const a = await translate({ text: "Hotel", from: "en", to: "fr" }, { env: {}, fetchImpl: async () => mm("Hotel") });
    const b = await translate({ text: "12345", from: "en", to: "hi" }, { env: {}, fetchImpl: async () => mm("12345") });
    assert.strictEqual(a.status, 200); assert.strictEqual(b.status, 200);
  });
  await t("decodeEntities handles numeric and named entities", async () => {
    assert.strictEqual(decodeEntities("a &amp; b &#x41; &#66; &unknown;"), "a & b A B &unknown;");
  });
  console.log("\nAll " + passed + " tests passed.");
})().catch((e) => { console.error("\nTEST FAILED:", e); process.exit(1); });
