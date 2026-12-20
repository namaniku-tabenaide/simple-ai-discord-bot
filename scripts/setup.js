#!/usr/bin/env node
// ---------------------------------------------------------------------------
// Interactive setup wizard: creates .env from .env.example
//
// - Copies .env.example to .env (all comments are preserved)
// - Interactively asks for each value, with defaults accepted by pressing Enter
// - In non-interactive shells (no TTY, e.g. CI) it just copies the file
// ---------------------------------------------------------------------------

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');

const EXAMPLE_PATH = path.join(__dirname, '..', '.env.example');
const ENV_PATH = path.join(__dirname, '..', '.env');

// Same ranges and defaults as src/index.js: [min, max, default]
const NUMBER_SETTINGS = {
  MAX_TOKENS: [1, 8_192, 1_024],
  MAX_CONCURRENT_REQUESTS: [1, 100, 3],
  USER_COOLDOWN_MS: [0, 3_600_000, 3_000],
  REQUEST_TIMEOUT_MS: [1_000, 600_000, 120_000],
};

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_SYSTEM_PROMPT =
  'You are a helpful assistant that answers questions on Discord. Reply concisely and clearly in English.';

// Replace the value of KEY=... in the template text, keeping the surrounding
// comments intact. If the key is missing, append it at the end.
function replaceValue(text, key, value) {
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  if (pattern.test(text)) {
    // Use a function replacement so "$" in user input is never treated specially
    return text.replace(pattern, () => `${key}=${value}`);
  }
  return `${text.replace(/\n*$/, '\n\n')}${key}=${value}\n`;
}

function isYes(answer) {
  const a = answer.trim().toLowerCase();
  return a === 'y' || a === 'yes';
}

async function main() {
  if (!fs.existsSync(EXAMPLE_PATH)) {
    console.error('[Setup error] .env.example not found. Run this from the project root.');
    process.exit(1);
  }
  let content = fs.readFileSync(EXAMPLE_PATH, 'utf8');

  // Non-interactive mode: plain copy, no prompts
  if (!process.stdin.isTTY) {
    if (fs.existsSync(ENV_PATH)) {
      console.log('[Setup] .env already exists — left unchanged.');
      return;
    }
    fs.writeFileSync(ENV_PATH, content);
    console.log('[Setup] Copied .env.example to .env (non-interactive mode). Edit .env manually.');
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  try {
    console.log('=== Simple AI Discord Bot setup ===');
    console.log('Creates .env from .env.example. Press Enter to accept [defaults].');
    console.log('');

    if (fs.existsSync(ENV_PATH)) {
      const overwrite = await rl.question('.env already exists. Overwrite it? (y/N) ');
      if (!isYes(overwrite)) {
        console.log('[Setup] Aborted. .env was left unchanged.');
        return;
      }
    }

    // DISCORD_TOKEN (required)
    let token = '';
    while (!token) {
      token = (await rl.question('DISCORD_TOKEN (Developer Portal > Bot > Reset Token): ')).trim();
      if (!token) console.log('  This value is required. Paste the bot token.');
    }

    // OPENAI_BASE_URL
    let baseUrl = (await rl.question(`OPENAI_BASE_URL [${DEFAULT_BASE_URL}]: `)).trim();
    if (!baseUrl) baseUrl = DEFAULT_BASE_URL;
    baseUrl = baseUrl.replace(/\/+$/, '');

    // OPENAI_API_KEY
    const apiKey = (
      await rl.question('OPENAI_API_KEY [empty = no Authorization header, for local LLMs]: ')
    ).trim();

    // OPENAI_MODEL
    let model = (await rl.question(`OPENAI_MODEL [${DEFAULT_MODEL}]: `)).trim();
    if (!model) model = DEFAULT_MODEL;

    // SYSTEM_PROMPT
    let systemPrompt = (await rl.question(`SYSTEM_PROMPT [${DEFAULT_SYSTEM_PROMPT}]: `)).trim();
    if (!systemPrompt) systemPrompt = DEFAULT_SYSTEM_PROMPT;

    // Advanced load-control numbers (optional, validated against the same
    // ranges the bot enforces at startup)
    const advanced = await rl.question('Customize load-control settings (MAX_TOKENS, cooldowns...)? (y/N) ');
    const numbers = {};
    for (const [key, [min, max, fallback]] of Object.entries(NUMBER_SETTINGS)) {
      let value = fallback;
      if (isYes(advanced)) {
        while (true) {
          const raw = (await rl.question(`${key} [${min}-${max}, default ${fallback}]: `)).trim();
          if (raw === '') break;
          const n = Number(raw);
          if (!Number.isInteger(n) || n < min || n > max) {
            console.log(`  Please enter an integer from ${min} to ${max} (blank = default).`);
            continue;
          }
          value = n;
          break;
        }
      }
      numbers[key] = value;
    }

    // Write .env (comments from .env.example are preserved)
    content = replaceValue(content, 'DISCORD_TOKEN', token);
    content = replaceValue(content, 'OPENAI_BASE_URL', baseUrl);
    content = replaceValue(content, 'OPENAI_API_KEY', apiKey);
    content = replaceValue(content, 'OPENAI_MODEL', model);
    content = replaceValue(content, 'SYSTEM_PROMPT', systemPrompt);
    for (const [key, value] of Object.entries(numbers)) {
      content = replaceValue(content, key, String(value));
    }

    fs.writeFileSync(ENV_PATH, content);
    console.log('');
    console.log('[Setup] Wrote .env. Start the bot with "npm start".');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  if (err && err.name === 'AbortError') {
    console.log('');
    console.log('[Setup] Aborted. .env was left unchanged.');
    process.exit(1);
  }
  console.error('[Setup error]', err);
  process.exit(1);
});
