# Simple AI Discord Bot

A Discord bot built with Node.js + discord.js. When you mention the bot, it forwards the message to an **OpenAI v1-compatible API** (`/v1/chat/completions`) and posts the answer back as a **reply** to your original message.

## Features

- Triggered by `@BotName question` (works in DMs, too)
- Works with any OpenAI-compatible endpoint: OpenAI / LM Studio / Ollama (v1 mode) / vLLM / OpenRouter, etc.
- Load control built in: per-user cooldown, duplicate-request suppression per user, global concurrency limit, and `max_tokens` output cap
- Personality configurable via `SYSTEM_PROMPT` — the default asks the model to answer concisely and clearly in English
- Safe by default: mention syntax in LLM output (`<@id>`, `@everyone`) is never delivered as a notification (`allowedMentions: { parse: [] }`); the reply notification to the user being answered is kept (`repliedUser: true`)
- Answers longer than 2000 characters are split automatically (at blank lines, newlines, or sentence ends)
- On errors, only a fixed message is sent to the channel; details are logged to the console only

## Setup

### 1. Create the Discord bot

1. Create an application at the [Discord Developer Portal](https://discord.com/developers/applications)
2. Get the token under the "Bot" tab (Reset Token)
3. Under the "Bot" tab, enable **MESSAGE CONTENT INTENT** in Privileged Gateway Intents
4. In OAuth2 > URL Generator, pick the `bot` scope with `Send Messages`, `Read Message History`, and `View Channels` permissions, then invite the bot to your server via the generated URL

### 2. Create your `.env` file

The `.env` file is **not** provided in this repository (it is gitignored because it holds secrets). Create it with the interactive setup wizard:

```
npm run setup
```

The wizard uses only Node.js built-in modules, so it works without `npm install` — running it before or after `npm install` both work (`npm install` is only needed before `npm start`). It asks for `DISCORD_TOKEN`, `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`, and `SYSTEM_PROMPT`, then optionally the load-control numbers (`MAX_TOKENS`, `MAX_CONCURRENT_REQUESTS`, `USER_COOLDOWN_MS`, `REQUEST_TIMEOUT_MS`). Press Enter to accept the defaults shown in brackets. Numeric answers are validated against the same ranges the bot enforces at startup, and your comments in `.env.example` are preserved in the generated `.env`.

If `.env` already exists, the wizard asks before overwriting it. In non-interactive shells (no TTY, e.g. CI), it does not prompt and simply copies `.env.example` to `.env` when the file does not exist yet (an existing file is left unchanged).

Alternatively, create it by hand:

```powershell
Copy-Item .env.example .env   # Windows / PowerShell
# cp .env.example .env        # macOS / Linux
```

Then open `.env` and fill in your values:

```
DISCORD_TOKEN=your_discord_bot_token
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_API_KEY=sk-...        (leave empty for local LLMs)
OPENAI_MODEL=gpt-4o-mini
```

> **Note:** editing `.env` after setup is a manual step — the wizard is only needed the first time.

Local LLM examples:

| Environment | OPENAI_BASE_URL | OPENAI_API_KEY |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `sk-...` |
| LM Studio | `http://localhost:1234/v1` | leave empty (no Authorization header is sent) |
| Ollama | `http://localhost:11434/v1` | leave empty (no Authorization header is sent) |

All other environment variables are documented in [.env.example](.env.example) (`SYSTEM_PROMPT`, `MAX_TOKENS`, `MAX_CONCURRENT_REQUESTS`, `USER_COOLDOWN_MS`, `REQUEST_TIMEOUT_MS`). Out-of-range numeric values fall back to defaults.

### 3. Start the bot

```
npm install
npm start
```

You should see:

```
[Ready] Logged in as BotName#0000.
[Config] model=gpt-4o-mini baseUrl=https://api.openai.com/v1
[Config] max_tokens=1024 max concurrent requests=3 cooldown=3000ms
Accepting mentions (`@BotName question`).
```

`npm run dev` does the same with `node --watch` (auto-restarts the bot when a file changes).

## Usage

```
@bot Explain Rust ownership in simple terms
```

The bot shows a typing indicator, then replies to your original message. Each mention is answered independently — there is no conversation memory.

## Security notes

- `<@userID>` or `@everyone` inside the answer text is **never delivered as a notification** (rendered as plain text). The bot does not need the "Mention Everyone" permission
- The bot answers as a reply to your message, which still notifies you directly (`repliedUser: true`)
- API error details (response bodies, etc.) are never posted to the channel. Check the bot's console log when troubleshooting
