# Language Translator

A responsive web app that translates text between English, Hindi, French, Spanish, German, Japanese, Chinese and Arabic. It uses the free **MyMemory Translation API** through a small **Node.js + Express** server, so there are no browser CORS problems and any private API key stays on the server.
Built for **CodeAlpha AI Internship, Task 1**.

> Break Language Barriers, Communicate Freely

## Project structure

```
language-translator/
├── index.html            # the website (HTML + CSS + JavaScript)
├── server.js             # Express server: serves the site and exposes POST /api/translate
├── translate.js          # translation logic (MyMemory, optional Google), validation, error handling
├── test/
│   └── translate.test.js # offline unit tests (npm test)
├── package.json
├── .env.example          # optional settings (copy to .env)
├── .gitignore            # keeps .env and node_modules out of GitHub
└── README.md
```

## Run it on Windows with VS Code (step by step)

1. **Install Node.js (LTS)** from https://nodejs.org (accept the defaults). Restart VS Code afterwards.
2. In VS Code choose **File → Open Folder…** and select the `language-translator` folder (the one that contains `server.js`).
3. Open the terminal with **Terminal → New Terminal**. Check Node works:
   ```
   node -v
   npm -v
   ```
   Both should print version numbers (Node 18 or newer).
4. Install the dependencies (only once):
   ```
   npm install
   ```
5. Start the server:
   ```
   npm start
   ```
   You should see `Language Translator is running.` and `Open this address in Chrome: http://localhost:3000`.
6. Open **Google Chrome** and go to **http://localhost:3000**.
7. Stop the server later with **Ctrl + C** in the terminal.

> Open the site through `http://localhost:3000`, **not** by double-clicking `index.html`. The server is what makes translation reliable.
> If Chrome shows `Cannot GET /`, the server cannot find `index.html`. It must be in the same folder as `server.js`. Stop the server (Ctrl + C), fix the location, and run `npm start` again.

If PowerShell says "running scripts is disabled", use **Terminal → New Terminal** and pick **Command Prompt** from the dropdown next to the `+` button, then repeat the steps.

## Test the real API

1. **Check the server:** open http://localhost:3000/api/health in Chrome. You should see `{"ok":true,"provider":"mymemory"}`.
2. **Check MyMemory itself:** open this address in Chrome:
   https://api.mymemory.translated.net/get?q=Hello&langpair=en|hi
   You should see JSON containing `"translatedText"` with a Hindi word. If this page does not load, your network, ISP, firewall or VPN is blocking MyMemory. Try another network (for example a phone hotspot), or use the Google option below.
3. **Test the proxy from PowerShell** (a second terminal, while the server runs):
   ```
   Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/translate -ContentType "application/json" -Body '{"text":"Hello","from":"en","to":"hi"}'
   ```
   Expected: `ok : True` and `text : ` followed by the Hindi translation.
4. **Test the website in Chrome** at http://localhost:3000:
   - English → Hindi: type `Good morning`, press **Translate**.
   - Press **Swap Languages**, then **Translate** again to get Hindi → English.
   - Try every language in both dropdowns, **Copy Translation**, and **Clear**.
   - Press **F12 → Network** and click Translate: you will see one request to `/api/translate` with status 200.
   - Test errors: stop the server (Ctrl + C) or turn off Wi-Fi, then translate to see the friendly messages.
5. **Run the unit tests:** `npm test`

## Why you saw "Network error"

That message appears when the browser's `fetch()` cannot get any response from the API at all. Common causes:
- The page was opened from a file (`file://…`) or a network, firewall, antivirus, ad-blocker or VPN blocks `api.mymemory.translated.net`.
- Browser CORS or privacy restrictions on direct calls from the page.
- No internet connection.

The fix is the backend proxy: the browser only talks to your own server (`/api/translate`) and the server calls MyMemory, so browser CORS rules no longer apply. If the computer running the server cannot reach MyMemory either, the app now says so clearly ("The server could not reach the MyMemory service…") and step 2 above confirms it.

The page also has a fallback: if no backend is available (for example on GitHub Pages), it calls MyMemory directly from the browser.

## Optional settings (`.env`)

Copy `.env.example` to `.env` (in the same folder as `server.js`) and edit it. Restart the server after changes.

| Setting | Purpose |
|---|---|
| `PORT` | Change the port (default 3000) |
| `MYMEMORY_EMAIL` | Your email raises the free MyMemory limit (about 5,000 → 50,000 characters per day) |
| `GOOGLE_TRANSLATE_API_KEY` | Use **Google Cloud Translation** instead of MyMemory (more reliable and higher quality; needs a Google Cloud project with billing enabled) |

Keys live only in `.env` on the server and are never sent to the browser or committed to GitHub.

## Features
- Real translations from MyMemory (or Google if you add a key); no hardcoded or fake translations
- Languages: English, Hindi, French, Spanish, German, Japanese, Chinese (Simplified), Arabic, plus automatic detection of the source language
- Swap Languages, Translate, Copy Translation, Clear
- Loading indicator, character counter, example phrases, Listen (text-to-speech), recent-translations history, light/dark theme
- Long text is split into parts of under 500 bytes (MyMemory's limit) and rejoined
- Friendly errors for empty input, same language, unsupported language, text too long, no internet, timeouts, daily quota, rate limiting and API failures
- Server-side input validation and a small per-IP rate limit

## Technologies
HTML5, CSS3, vanilla JavaScript, Node.js, Express, dotenv, MyMemory Translation API (optional Google Cloud Translation).

## Notes
- MyMemory's free limits can change. See https://mymemory.translated.net/doc/spec.php
- Do not upload `.env` or `node_modules/` to GitHub (`.gitignore` already excludes them).

---
Created as part of CodeAlpha AI Internship.
