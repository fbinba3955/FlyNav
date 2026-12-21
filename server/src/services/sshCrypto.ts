import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../db/index.js';

const KEY_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

let cachedMasterKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;

  const envKey = process.env.SSH_MASTER_KEY?.trim();
  if (envKey) {
    cachedMasterKey = crypto.createHash('sha256').update(envKey, 'utf-8').digest();
    return cachedMasterKey;
  }

  const keyPath = path.join(DATA_DIR, '.ssh-master-key');
  fs.mkdirSync(DATA_DIR, { recursive: true });

  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, 'utf-8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      cachedMasterKey = Buffer.from(raw, 'hex');
      return cachedMasterKey;
    }
    if (raw.length > 0) {
      cachedMasterKey = crypto.createHash('sha256').update(raw, 'utf-8').digest();
      return cachedMasterKey;
    }
  }

  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
  try {
    fs.chmodSync(keyPath, 0o600);
  } catch {
    // ignore chmod error on platforms without POSIX permissions
  }
  cachedMasterKey = generated;
  return cachedMasterKey;
}

export function encryptSecret(plaintext: string): string {
  const key = getMasterKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf-8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return `${KEY_VERSION}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) {
    throw new Error('Invalid encrypted SSH secret format');
  }

  const [, ivB64, tagB64, ctB64] = parts;
  if (!ivB64 || !tagB64 || ctB64 === undefined) {
    throw new Error('Malformed encrypted SSH secret payload');
  }

  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ct = Buffer.from(ctB64, 'base64');

  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Invalid IV or AuthTag length for encrypted SSH secret');
  }

  const key = getMasterKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]);
  return decrypted.toString('utf-8');
}
