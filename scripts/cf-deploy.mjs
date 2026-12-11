import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
  'GROQ_API_KEY',
  'GEMINI_API_KEY',
  'OPENROUTER_API_KEY',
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

const deleteNames = cleanSecretValue(process.env.DELETE_SECRETS)
  .split(',')
  .map((s) => s.trim())
  .filter((s) => /^[A-Z0-9_]+$/i.test(s));

const deleteSet = new Set(deleteNames);
const secretsMap = {};
for (const key of RUNTIME_SECRET_KEYS) {
  if (deleteSet.has(key)) continue;
  const value = cleanSecretValue(process.env[key]);
  if (value) {
    secretsMap[key] = value;
  }
}

const secretKeys = Object.keys(secretsMap);
let secretsFilePath = null;

try {
  const deployArgs = ['deploy'];
  if (secretKeys.length > 0) {
    secretsFilePath = path.join(os.tmpdir(), `nexaday-cf-secrets-${process.pid}.json`);
    fs.writeFileSync(secretsFilePath, JSON.stringify(secretsMap), {mode: 0o600});
    deployArgs.push('--secrets-file', secretsFilePath);
    console.log(
      `Deploying Worker with ${secretKeys.length} runtime secret(s): ${secretKeys.join(', ')}`
    );
  }

  const deployResult = runWrangler(deployArgs);
  if (deployResult.status !== 0) {
    process.exit(deployResult.status ?? 1);
  }
} finally {
  if (secretsFilePath && fs.existsSync(secretsFilePath)) {
    fs.rmSync(secretsFilePath, {force: true});
  }
}

if (deleteNames.length > 0) {
  const deletePayload = {
    secrets: Object.fromEntries(deleteNames.map((name) => [name, null])),
  };
  console.log(`Deleting ${deleteNames.length} runtime secret(s): ${deleteNames.join(', ')}`);
  const deleteResult = runWrangler(['secret', 'bulk'], JSON.stringify(deletePayload));
  if (deleteResult.status !== 0) {
    console.error('Failed to delete requested secrets.');
    process.exit(deleteResult.status ?? 1);
  }
}

console.log('NexaDay Worker deploy and runtime secret sync completed.');
