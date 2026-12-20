// A Discord bot that, when mentioned, forwards the message to an
// OpenAI (v1 /chat/completions)-compatible API and replies to the
// original message with the answer.
require('dotenv').config();

const {
  Client,
  GatewayIntentBits,
  Partials,
  Events,
  ChannelType,
} = require('discord.js');

// ---------------------------------------------------------------------------
// Configuration (.env) — numeric values are always validated and clamped,
// falling back to the defaults
// ---------------------------------------------------------------------------
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
// e.g. https://api.openai.com/v1 / http://localhost:1234/v1 (trailing slashes are stripped)
const OPENAI_BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
// Key-free endpoints such as a local LM Studio / Ollama (v1 only) can leave this empty.
// When empty, no Authorization header is sent at all.
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const SYSTEM_PROMPT =
  process.env.SYSTEM_PROMPT ||
  'You are a helpful assistant that answers questions on Discord. Reply concisely and clearly in English.';

function envInt(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

const REQUEST_TIMEOUT_MS = envInt('REQUEST_TIMEOUT_MS', 120_000, 1_000, 600_000);
const MAX_TOKENS = envInt('MAX_TOKENS', 1024, 1, 8_192);
const MAX_CONCURRENT_REQUESTS = envInt('MAX_CONCURRENT_REQUESTS', 3, 1, 100);
const USER_COOLDOWN_MS = envInt('USER_COOLDOWN_MS', 3_000, 0, 3_600_000);
const DISCORD_MESSAGE_MAX = 2_000;

// User-facing constant messages (error details are never shown in the channel)
const MENTION_HELP = 'Please include the text of your question or request along with the mention!';
const COOLDOWN_TEXT = 'You are in a request cooldown. Please wait a moment and send it again!';
const BUSY_TEXT =
  'Too many requests are being processed right now, so this request was not accepted. Please wait a moment and try again.';
const WAITING_TEXT = 'Your previous request is still being processed. Please wait for the response.';

if (!DISCORD_TOKEN) {
  console.error('[Startup error] DISCORD_TOKEN is not set. Check your .env file.');
  process.exit(1);
}
if (!OPENAI_API_KEY) {
  console.warn('[Warning] OPENAI_API_KEY is empty. This is intended for key-free local endpoints.');
}

// ---------------------------------------------------------------------------
// Load control: cooldowns, de-duplication, and a concurrency cap
// ---------------------------------------------------------------------------
let inFlight = 0;
const processingUsers = new Set(); // author.id values currently being processed (de-duplication)
const userLastRequestAt = new Map(); // author.id -> time the last request was accepted

function isOnCooldown(userId) {
  const last = userLastRequestAt.get(userId);
  return last !== undefined && Date.now() - last < USER_COOLDOWN_MS;
}

function markUserRequest(userId) {
  userLastRequestAt.set(userId, Date.now());
  // Periodically prune old entries so the Map does not grow unbounded
  if (userLastRequestAt.size > 1_000) {
    const now = Date.now();
    for (const [id, at] of userLastRequestAt) {
      if (now - at > 3_600_000) userLastRequestAt.delete(id);
    }
  }
}

// ---------------------------------------------------------------------------
// Discord client
// ---------------------------------------------------------------------------
const client = new Client({
  // Defaults for bot-sent messages. Even if the LLM output contains <@id> or
  // @everyone, they are not parsed as mentions (they display as raw text).
  // repliedUser: true keeps only the notification to the user being replied to.
  allowedMentions: { parse: [], repliedUser: true },
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // Must be enabled in the Developer Portal (privileged)
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel],
});

client.once(Events.ClientReady, (c) => {
  console.log(`[Ready] Logged in as ${c.user.tag}.`);
  console.log(`[Config] model=${OPENAI_MODEL} baseUrl=${OPENAI_BASE_URL}`);
  console.log(
    `[Config] max_tokens=${MAX_TOKENS} max concurrent requests=${MAX_CONCURRENT_REQUESTS} cooldown=${USER_COOLDOWN_MS}ms`,
  );
  console.log('Accepting mentions (`@BotName question`).');
});

client.on(Events.MessageCreate, async (message) => {
  try {
    // Ignore messages from bots, including itself (blocks auto-response loops)
    if (message.author.bot) return;

    // Trigger check: a mention of this bot, or a direct message
    const mentioned = message.mentions.users.has(client.user.id);
    const isDM = message.channel.type === ChannelType.DM;
    if (!mentioned && !isDM) return;

    // Extract the body with the mention part removed
    const mentionPattern = new RegExp(`<@!?${client.user.id}>`, 'g');
    const userText = message.content.replace(mentionPattern, '').trim();
    if (!userText) {
      await message.reply(MENTION_HELP).catch(() => {});
      return;
    }

    // Spam guards: per-user cooldown
    const userId = message.author.id;
    if (isOnCooldown(userId)) {
      await message.reply(COOLDOWN_TEXT).catch(() => {});
      return;
    }

    // Spam guards: global concurrency cap
    if (inFlight >= MAX_CONCURRENT_REQUESTS) {
      await message.reply(BUSY_TEXT).catch(() => {});
      return;
    }

    // Spam guards: process only one concurrent request per user
    if (processingUsers.has(userId)) {
      await message.reply(WAITING_TEXT).catch(() => {});
      return;
    }

    markUserRequest(userId);
    processingUsers.add(userId);
    inFlight += 1;
    try {
      // Show the typing indicator (continue even if this fails)
      await message.channel.sendTyping().catch(() => {});

      const answer = await askOpenAI([
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userText },
      ]);
      await sendReplies(message, answer);
    } finally {
      processingUsers.delete(userId);
      inFlight -= 1;
    }
  } catch (err) {
    console.error('[Message handling error]', err);
    // Details (response body, exception stack) stay in the logs;
    // the channel only gets fixed text.
    let reply = '⚠️ An internal error occurred.';
    if (err instanceof ApiError) {
      if (err.kind === 'timeout') {
        reply = '⚠️ The API response timed out. Please wait a moment and try again.';
      } else if (err.status) {
        reply = `⚠️ An internal error occurred. (API HTTP ${err.status})`;
      }
    }
    await message.reply(reply).catch(() => {});
  }
});

// ---------------------------------------------------------------------------
// OpenAI v1-compatible API call
// ---------------------------------------------------------------------------
class ApiError extends Error {
  constructor(message, status = undefined, kind = undefined) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.kind = kind;
  }
}

async function askOpenAI(apiMessages) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(OPENAI_API_KEY ? { Authorization: `Bearer ${OPENAI_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        messages: apiMessages,
        stream: false,
        max_tokens: MAX_TOKENS, // Pin the upper bound on output length and billing
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      // Details go to the console log only. The channel gets up to the status code.
      console.error('[API error]', res.status, res.statusText, body.slice(0, 500));
      throw new ApiError(`API returned ${res.status} ${res.statusText || ''}`, res.status);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim().length > 0) {
      return content.trim();
    }
    console.error('[Unexpected API response]', JSON.stringify(data).slice(0, 300));
    throw new ApiError('API response has no choices[0].message.content');
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new ApiError(`API request timed out (${REQUEST_TIMEOUT_MS}ms)`, undefined, 'timeout');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Send helpers (split messages longer than 2000 characters)
// ---------------------------------------------------------------------------
async function sendReplies(message, text) {
  const chunks = splitMessage(text, DISCORD_MESSAGE_MAX);
  for (let i = 0; i < chunks.length; i++) {
    if (i === 0) {
      await message.reply(chunks[i]); // Send as a reply to the original message
    } else {
      await message.channel.send(chunks[i]);
    }
  }
}

function splitMessage(text, max) {
  if (text.length <= max) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > max) {
    // Split at the most natural position possible (blank line -> newline -> sentence end)
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < Math.floor(max * 0.3)) cut = rest.lastIndexOf('\n', max);
    if (cut < Math.floor(max * 0.3)) cut = rest.lastIndexOf('.', max);
    if (cut <= 0) cut = max;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).replace(/^\n+/, '').trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

// ---------------------------------------------------------------------------
// Process-wide error handling
// ---------------------------------------------------------------------------
process.on('unhandledRejection', (err) => console.error('[Unhandled rejection]', err));
client.on(Events.Error, (err) => console.error('[Client error]', err));

client
  .login(DISCORD_TOKEN)
  .catch((err) => {
    console.error('[Login failed] The token is invalid or there is a network problem:', err.message);
    process.exit(1);
  });
