<p align="center">
  <a href="https://chromewebstore.google.com/detail/kolay-for-youtube/jlbgeidkdbpnbpimklbcgdblidlbgiff"><img src="https://img.shields.io/badge/%E2%AC%87_Chrome_%C2%B7_Edge_%C2%B7_Brave-2ea44f?style=for-the-badge" alt="⬇ Chrome · Edge · Brave"></a>
  <a href="https://addons.mozilla.org/en-US/firefox/addon/kolay-for-youtube/"><img src="https://img.shields.io/badge/%E2%AC%87_Firefox-e66000?style=for-the-badge" alt="⬇ Firefox"></a>
</p>

<p align="center"><img src="assets/icon256.png" width="96" height="96" alt="Kolay for YouTube"></p>
<h1 align="center">Kolay for YouTube</h1>
<p align="center"><b>A calmer, faster YouTube — plus speed hotkeys for every video on the web.</b></p>
<p align="center">
  <a href="https://makolay322.github.io/Kolay-for-Youtube/">Website</a> ·
  <a href="#browser-support">Browser Support</a> ·
  <a href="#install">Install</a> ·
  <a href="#features">Features</a> ·
  <a href="#permissions--privacy">Permissions &amp; Privacy</a> ·
  <a href="https://makolay322.github.io/Kolay-for-Youtube/privacy.html">Privacy Policy</a> ·
  <a href="https://github.com/makolay322/Kolay-for-Youtube/issues">Report a problem</a>
</p>

<p align="center"><img src="docs/img/og.png" width="760" alt="Kolay for YouTube settings page"></p>

**Kolay for YouTube** is a free, open-source Manifest V3 browser extension for Chromium browsers and Firefox. Every feature has its own toggle, the toolbar popup keeps the most-used switches one click away, and the interface supports English, Türkçe, Español, Português, Deutsch, Français, Русский, and 日本語.

## Browser Support

| Browser | Minimum Version | Distribution |
|---|---|---|
| Google Chrome, Microsoft Edge, Brave, Opera, Vivaldi | Chromium 105+ | [Chrome Web Store](https://chromewebstore.google.com/detail/kolay-for-youtube/jlbgeidkdbpnbpimklbcgdblidlbgiff) |
| Mozilla Firefox (desktop) | Firefox 140+ | [Firefox Add-ons (AMO)](https://addons.mozilla.org/en-US/firefox/addon/kolay-for-youtube/) |

## Install

Install from your browser's extension store for automatic updates:

- **Chrome / Edge / Brave / Opera / Vivaldi:** [**Chrome Web Store**](https://chromewebstore.google.com/detail/kolay-for-youtube/jlbgeidkdbpnbpimklbcgdblidlbgiff)
- **Firefox 140+ (desktop):** [**Firefox Add-ons**](https://addons.mozilla.org/en-US/firefox/addon/kolay-for-youtube/)

To install a specific release manually, download the matching archive from [GitHub Releases](https://github.com/makolay322/Kolay-for-Youtube/releases):

- **Chromium:** extract `kolay-for-youtube-<ver>-chrome.zip` into a permanent folder, open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the folder.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and pick `kolay-for-youtube-<ver>-firefox.zip` (Firefox removes temporary add-ons on restart).

## Features

**Most used** (top of the settings page and in the toolbar popup)

| Section | What it does |
|---|---|
| Video speed (all sites) | `G` preset speed, `R` 1×, `O` slower, `P` faster; keys and step are configurable. The last speed is remembered and applied across videos (optionally per site). |
| Video quality | Steps down automatically when the chosen quality is unavailable (4K → 1440p → 1080p → …) and prefers the high-bitrate (Premium) stream when available. |
| Gemini summary | Adds a ✦ summary button (and copy button) on video tiles and the watch page. Supports short summary, study notes, Q&A, "worth watching?", or custom prompts, any target language, clickable timestamps, Shift+click batch summaries, `Shift+S` on the watch page, and Google account index selection. Falls back to copy if Gemini cannot be pre-filled; diagnostics and history live in Settings. |
| Feed decluttering | Independently hide Shorts (everywhere), "Explore new topics", surveys and Playables, repeated recommendations, Mixes, course and podcast playlists, watched videos, and live/ended streams on Subscriptions. |

**More** (detailed settings)

| Section | What it does |
|---|---|
| Hiding details | Watched-percentage threshold, upcoming premieres, members-only videos, duration filter, keyword/channel blocklists (regex supported), extra shelf titles, dim instead of hide, and excluded pages. |
| Repeat hider | Configure which pages track scrolled-past recommendations, visibility threshold, retention, statistics, and reset. |
| Playlist cleaner | Clear Watch Later or your own playlists from the toolbar popup with configurable delays, limit, and confirmation. |
| Player | Default or remembered volume, captions, preferred audio language (selects YouTube's dubbed/extra audio track in your language when present), disable autoplay, pause when tab is hidden, pause other tabs, theater mode, and expanded description. |
| Page layout | Hide comments, recommendations, live chat, end cards, watermark, shelves, info panels, and ambient mode; configure videos per row, progress bar color, and popup/settings UI theme. |
| Volume keys | Keyboard shortcuts for volume up and down. |
| Gemini diagnostics | Inspect the last error, retry recent summaries, or copy diagnostics for bug reports. |

Settings are searchable and can be exported or imported as JSON.

> YouTube changes its markup frequently. If something breaks, enable **Settings → General → Debug log**, check the browser console, and [open an issue](https://github.com/makolay322/Kolay-for-Youtube/issues).

## Permissions & Privacy

No tracking, no analytics, no developer backend, and no account required. All settings remain in your browser. See the full [Privacy Policy](https://makolay322.github.io/Kolay-for-Youtube/privacy.html).

| Permission / Host Access | Why it is needed |
|---|---|
| `storage` | Save your extension preferences, blocklists, repeat-hider counters, and temporary Gemini prompt handoff locally in the browser. |
| `https://www.youtube.com/*` | Apply YouTube feed hiding, quality/player preferences, playlist cleanup, and transcript reading for the optional Gemini summary button. |
| `https://gemini.google.com/*` | Used **only** when you click the Gemini summary button: a small content script inserts your prepared prompt into the Gemini chat box via local extension storage. Nothing is sent to any server of ours. |
| `http://*/*` and `https://*/*` ("Read and change data on all websites") | Enables site-wide `<video>` speed hotkeys (`G`/`R`/`O`/`P`). The `speed.js` script only listens for your configured shortcut keys and adjusts `<video>` playback rate; it reads nothing else and transmits nothing. You can restrict site access in your browser's extension settings. |
| `alarms` *(unpacked development builds only)* | Checks `manifest.json` every 15 minutes for automatic reload during local development. **Stripped** from Chrome Web Store and Firefox Add-ons builds by `tools/build.py`. |

## Development

The extension is plain JavaScript, HTML, and CSS with no bundler. Load `extension/` unpacked in Chrome, or run `npx web-ext run --source-dir extension` in Firefox.

```bash
./tools/build.sh             # dist/kolay-for-youtube-<ver>-{chrome,firefox,source}.zip
./tools/build.sh --unpacked  # also extracts to dist/unpacked/{chrome,firefox}
node tools/check-i18n.js     # verify every locale has every string
```

`tools/build.py` generates store-specific manifests from `extension/manifest.json` (adding the Firefox add-on ID and data-collection declaration, and removing `alarms` from store packages).

| Path | Contents |
|---|---|
| `extension/content/` | Content scripts: `speed.js` (all sites), YouTube modules, `main-world.js` (player API), `gemini.js` |
| `extension/shared/` | Settings schema, i18n, and translations (`locales/*.js`) |
| `extension/options/`, `extension/popup/` | Settings page and toolbar popup |
| `docs/` | Website and privacy policy (GitHub Pages) |
| `tools/` | Build scripts, tests, translation checks, and screenshot rendering |

### Releasing

CI runs translation checks, unit tests, packaging, and `web-ext lint` on every push. Releases are published to the Chrome Web Store, Firefox Add-ons, and GitHub Releases only when `version` in `extension/manifest.json` is bumped to an unreleased version on `main`. See [AGENTS.md](AGENTS.md) for store credential setup.

### Translations

UI strings live in `extension/shared/locales/<lang>.js` (English strings live inline in `schema.js` and `t()` fallbacks), and store metadata lives in `extension/_locales/<lang>/messages.json`. Pull requests should pass `node tools/check-i18n.js`.

## License

[MIT](LICENSE). The bundled Sora font is licensed under SIL OFL 1.1 ([`extension/ui-kit/fonts/LICENSE-Sora.txt`](extension/ui-kit/fonts/LICENSE-Sora.txt)). Kolay for YouTube is an independent project and is not affiliated with, endorsed by, or sponsored by YouTube or Google LLC.
