# HeraAi — a private AI assistant in the Chrome Side Panel

> Turkish: [README.tr.md](./README.tr.md)

**Every model you have keys for, in a panel beside the page you are reading.**

HeraAi lives in Chrome's Side Panel. It talks to Gemini and OpenRouter Free, searches the web through Tavily, crops a region off your screen, attaches files and takes voice input. API keys are encrypted and kept in an IndexedDB vault on your device. Optional Google sign-in syncs end-to-end encrypted data through Firebase/Firestore.

![HeraAi · Chat](./docs/screenshots/00-main-chat.png)

---

## Contents

- [What it does](#what-it-does)
- [Screens, one by one](#screens-one-by-one)
  - [1. Chat](#1-chat)
  - [2. Setup — API keys](#2-setup--api-keys)
  - [3. Main screen and menu](#3-main-screen-and-menu)
  - [4. Model picker](#4-model-picker)
  - [5. General settings](#5-general-settings)
- [Install](#build-from-source)
- [Providers and models](#providers-and-models)
- [Key handling](#key-handling)
- [Privacy and the optional cloud](#privacy-and-the-optional-cloud)
- [Build from source](#build-from-source)
- [Known limits](#known-limits)
- [License](#license)

---

## What it does

| Capability | Detail |
|---|---|
| **Side panel** | stays open beside the page; does not cover what you are reading |
| **Two providers** | Gemini (4 models), OpenRouter Free (2 models) |
| **Streaming chat** | SSE for Gemini and OpenRouter |
| **History tools** | tags per chat, automatic cleanup (off / 7 / 30 / 90 days, starred chats kept), search |
| **Vision input** | images and PDF pages inline, plus screen-region capture |
| **URL context** | reads a public page directly instead of scraping it |
| **Ask about this page** | send selected text or the current page to the composer, then preview it and choose an action |
| **Request context** | review attachments and URLs, and omit individual items or chat history for one request |
| **Quick commands** | save and reuse prompts for text, images, or files on this device |
| **Chat branches** | start an independent conversation from a message, with a branch banner and in-chat divider, and return to the original |
| **Inline sources** | open a research citation next to the claim and inspect the link or available excerpt |
| **Context counter** | a live estimate under the message box against a 250,000 token budget |
| **Tavily fallback** | web search plus page extraction when URL context cannot reach a page |
| **Key rotation** | primary key or balanced rotation, with automatic failover, cooldown and retry timing |
| **Model catalogue** | choose from a fixed list of four Gemini models and two Nemotron models |
| **Role presets** | one-click system prompts in Settings: Balanced, Code Expert, Finance Analyst, Summarizer, Editor |
| **Local vault** | keys encrypted in IndexedDB on the device |
| **Optional sync** | Google sign-in, end-to-end encrypted, through Firebase/Firestore |
| **Backup and sync status** | see the last successful sync, queued operations, and backup preparation time, then preview a backup before restoring |
| **Interface** | 13 languages, light / dark / system |

---

## Screens, one by one

### 1. Chat

![Chat](./docs/screenshots/00-main-chat.png)

The main surface, sized for a side panel.

- **Header** — session title, rename, search inside the chat, export as Markdown, copy the whole chat, open in a full page, new chat, and the *more* menu.
- **Welcome state** — `Hello, how can I help?` with four starter cards: **Translate**, **Summarize**, **Select from screen** (crop a region and ask about it), and **Attach a file** (image, PDF, document or text). Web research is no longer a welcome card.
- **Composer** — the message box, plus tools for attach, voice input, screen-region capture, OCR from an attached image, translate the selection, and the send button.
- **Footer** — the active model pill (`Gemini 3.5 Flash Lite` with a `GEMINI` tag), a context counter against the 250,000 token budget, and the standing note that AI can be wrong and important facts should be checked.

The panel is deliberately narrow: one column, one composer, no sidebars competing for space.

### 2. Setup — API keys

![Setup · API keys](./docs/screenshots/01-setup-api.png)

First launch asks for keys, one row per provider: **Gemini**, **OpenRouter**, **Tavily search**.

Each row shows how many keys are registered (`0` until you add one) and accepts several keys per provider. `Save and continue` saves and continues.

Nothing else works before this step — the app does not ship with a key and does not proxy through someone else's account.

### 3. Main screen and menu

![Main screen and menu](./docs/screenshots/02-main-screen-menu.png)

The *more* menu, opened from the header:

| Item | What it does |
|---|---|
| **New chat** | start a fresh session |
| **History** | the history overlay |
| **Import** / **Export** | import or export a chat |
| **Statistics** | usage statistics |
| **Release notes** | changelog |
| **Settings** | the settings panel |
| **Clear** | bulk delete, with confirmation |

### 4. Model picker

![Model picker](./docs/screenshots/03-model-picker.png)

The pill at the bottom opens the picker. Models are grouped by provider — `GEMINI` first, then `OPENROUTER` — and each entry shows the model name and whether it accepts images (the camera icon).

Choosing a model changes the active provider for the next message. Gemini offers 3.5 Flash Lite, 3.6 Flash, 4 Hydrogen and Helium — all accept images and PDF pages. OpenRouter offers Nemotron 3.5 Lightning and Super VL for text. Only Super VL accepts images.

### 5. General settings

![General settings](./docs/screenshots/05-general-settings.png)

- **API key usage** — `Use primary keys` (primary keys only) or `Rotate healthy keys` (rotate through all keys).
- **Appearance** — `System default`, `Light theme`, `Dark theme`, plus an accent colour picker.
- **Language** — 13 languages for the whole interface.
- **Show sources** — whether a research answer renders its source cards.
- **Auto-clean history** — off, 7, 30 or 90 days; unstarred chats inactive longer than the period are removed automatically, starred chats are always kept.
- **System prompt** — the base instruction sent with every conversation (empty by default; you write your own). Editing it changes the assistant's default behaviour for your account, not for anyone else. Quick role presets (Balanced, Code Expert, Finance Analyst, Summarizer, Editor) fill it in with one click.

`Save and continue` applies the changes.

---

## Providers and models

| Provider | Models | Streaming | Vision |
|---|---|---|---|
| **Gemini** | 4 (3.5 Flash Lite → Gemini Helium) | SSE | yes, images and PDF pages |
| **OpenRouter Free** | 2 | SSE | yes, select models |

Plus **Tavily** for web search and page extraction, used when URL context cannot reach a page.

## Key handling

- Keys live in an **encrypted IndexedDB vault** on the device.
- Multiple keys per provider are supported.
- **Primary mode** always uses the first key. **Rotation mode** walks the list, so one key's quota does not stall the session.
- A key that fails is put on a cooldown with a visible retry clock; the next key takes over.
- A request that already failed is not silently re-sent to a paid path.

## Privacy and the optional cloud

- Nothing is sent anywhere until you add a key. There is no built-in key, no proxy account.
- Chats and keys stay on the device in the default setup.
- **Google sign-in is optional.** When enabled, end-to-end encrypted data syncs through Firebase/Firestore — the server stores ciphertext, not your plaintext chats.
- Screen crops and files are sent only to the provider you selected for that message.

## Build from source

```powershell
npm install
npm run build          # production build into dist/
npm run package        # build + zip the extension for the store
```

Then load the built folder as an unpacked extension:

1. `chrome://extensions` → enable **Developer mode**.
2. `Load unpacked` → pick `dist/`.
3. Open the side panel from the toolbar.

Tests (62 files, 1,128 tests):

```powershell
npm run test:run      # watch mode: npm test
npm run lint          # eslint must be clean
```

The `functions/` gateway has its own manifest — run `npm ci` inside
`functions/` before `npm test` there.

## Known limits

- Free-tier models are rate-limited and their availability changes; the catalogue is a snapshot, not a promise.
- The optional cloud requires a live Firebase project and billing for anything beyond the free tier; the local path needs neither.
- Sync is end-to-end encrypted, which means a lost passphrase cannot be recovered by the server.

## License

MIT — see [LICENSE](./LICENSE).
