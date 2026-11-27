import {spawnSync} from 'node:child_process';

const RUNTIME_SECRET_KEYS = [
  'ADMIN_PASSCODE',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET_ID',
  'SESSION_SECRET',
  'PAYSTACK_PUBLIC_KEY',
  'PAYSTACK_SECRET_KEY',
  'PAYSTACK_WEBHOOK_SECRET',
  'GEMINI_API_KEY',
  'APP_URL',
];

function cleanSecretValue(val) {
  if (typeof val !== 'string') return '';
  let trimmed = val.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function runWrangler(args, stdinText) {
  return spawnSync('npx', ['--yes', 'wrangler', ...args], {
    input: stdinText,
    stdio: stdinText !== undefined ? ['pipe', 'inherit', 'inherit'] : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
}

const deployResult = runWrangler(['deploy']);
if (deployResult.status !== 0) {
  process.exit(deployResult.status ?? 1);
}

const secretsToSync = [];
for (const key of RUNTIME_SECRET_KEYS) {
  const value = cleanSecretValue(process.env[key]);
  if (value) {
    secretsToSync.push([key, value]);
  }
}

if (secretsToSync.length === 0) {
  console.log('NexaDay deploy complete (no build-time runtime secrets to sync).');
  process.exit(0);
}

console.log(`Syncing ${secretsToSync.length} runtime secret(s) to Cloudflare Worker...`);
for (const [key, value] of secretsToSync) {
  console.log(`Uploading secret: ${key}`);
  const secretResult = runWrangler(['secret', 'put', key], value);
  if (secretResult.status !== 0) {
    console.error(`Failed to sync secret ${key}.`);
    process.exit(secretResult.status ?? 1);
  }
}

console.log('NexaDay Worker deploy and runtime secret sync completed.');
