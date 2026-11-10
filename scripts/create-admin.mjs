#!/usr/bin/env node
/**
 * Create a sign-in account directly in the database (used for the very first admin, before anyone can sign in).
 *
 *   npm run create-admin -- --username=admin --name="Hub Admin" --email=you@example.com
 *
 * Default target is the PREVIEW database (the one `npm run dev` and preview deploys use).
 * Production needs BOTH flags:  --prod --yes-production
 * A temporary password is generated and printed once. The person must change it at first sign-in.
 */
import { randomInt } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import { blindIndex, encryptField } from './admin-crypto.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).map(a => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);

function fail(msg) {
  console.error(`\nError: ${msg}\n`);
  process.exit(1);
}

try {
  process.loadEnvFile('.env.local');
} catch {
  fail('Could not read .env.local in the current folder. Run this from the project root.');
}

const username = String(args.username ?? '').trim().toLowerCase();
const fullName = String(args.name ?? '').trim();
const email = String(args.email ?? '').trim().toLowerCase();
const prod = args.prod === true;

if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) fail('--username must be 3-32 characters: letters, numbers, dot, dash or underscore.');
if (!fullName || fullName.length > 80) fail('--name is required (up to 80 characters).');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) fail('--email must be a valid email address.');
if (prod && args['yes-production'] !== true) fail('Creating a PRODUCTION account needs both --prod and --yes-production.');

// Local files hold the preview keys as ENCRYPTION_KEY / BLIND_INDEX_SECRET and a readable backup of the production keys.
const cfg = prod
  ? { label: 'PRODUCTION', url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY, enc: process.env.PROD_ENCRYPTION_KEY_BACKUP, blind: process.env.PROD_BLIND_INDEX_SECRET_BACKUP }
  : { label: 'PREVIEW', url: process.env.PREVIEW_SUPABASE_URL, key: process.env.PREVIEW_SUPABASE_SECRET_KEY, enc: process.env.ENCRYPTION_KEY, blind: process.env.BLIND_INDEX_SECRET };

for (const [k, v] of Object.entries({ url: cfg.url, key: cfg.key, enc: cfg.enc, blind: cfg.blind })) {
  if (!v) fail(`Missing ${cfg.label} setting "${k}" in .env.local.`);
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function tempPassword() {
  for (;;) {
    const s = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    if (/[A-Z]/.test(s) && /[a-z]/.test(s) && /[2-9]/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
  }
}

const db = createClient(cfg.url, cfg.key, { auth: { persistSession: false, autoRefreshToken: false } });
const password = tempPassword();

const { error } = await db.from('ath_users').insert({
  username_idx: blindIndex(username, 'username', cfg.blind),
  username_enc: encryptField(username, 'ath_users.username', cfg.enc),
  full_name_enc: encryptField(fullName, 'ath_users.full_name', cfg.enc),
  email_enc: encryptField(email, 'ath_users.email', cfg.enc),
  email_idx: blindIndex(email, 'email', cfg.blind),
  password_hash: await bcrypt.hash(password, 12),
  must_change_password: true,
  // --no-digest keeps the daily email off (useful when the email is a placeholder the person will replace).
  digest_enabled: args['no-digest'] !== true,
});

if (error) {
  if (error.code === '23505') fail(`An account with that username or email already exists in the ${cfg.label} database.`);
  if (error.code === '42P01' || /ath_users/.test(error.message)) fail(`The ath_ tables are not in the ${cfg.label} database yet. Run supabase/schema.sql there first.`);
  fail(`Database error: ${error.message}`);
}

console.log(`
Created account in the ${cfg.label} database

  Username:            ${username}
  Temporary password:  ${password}

This password is shown once and is not stored anywhere readable.
The person must choose their own password the first time they sign in.
`);
