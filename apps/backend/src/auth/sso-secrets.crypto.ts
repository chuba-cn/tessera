import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ENVELOPE_PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export function parseEncryptionKey(hexKey: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(hexKey)) {
    throw new Error('SSO_ENCRYPTION_KEY must be a 64-character hex string');
  }
  return Buffer.from(hexKey, 'hex');
}

export function encryptSsoConfig(plaintext: string, key: Buffer): string {
  if (plaintext.startsWith(ENVELOPE_PREFIX)) {
    return plaintext;
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('base64url')}.${authTag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function decryptSsoConfig(stored: string, key: Buffer): string {
  // Pass through legacy unencrypted JSON rows created before Ticket 2.6 so existing dev
  // rows remain readable until re-saved.
  if (!stored.startsWith(ENVELOPE_PREFIX)) {
    return stored;
  }

  const body = stored.slice(ENVELOPE_PREFIX.length);
  const parts = body.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted SSO config envelope');
  }

  const [ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(cipherB64, 'base64url');

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
    throw new Error('Invalid IV or authentication tag length in encrypted SSO config');
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}

function encryptFieldValue(value: unknown, key: Buffer): unknown {
  if (typeof value === 'string') {
    return encryptSsoConfig(value, key);
  }
  if (value && typeof value === 'object' && 'set' in value) {
    const setObj = value as { set?: unknown };
    if (typeof setObj.set === 'string') {
      return { ...setObj, set: encryptSsoConfig(setObj.set, key) };
    }
  }
  return value;
}

function encryptMutationRecord(data: unknown, key: Buffer): unknown {
  if (!data || typeof data !== 'object') return data;
  if (Array.isArray(data)) {
    return data.map((item) => encryptMutationRecord(item, key));
  }
  const record = { ...(data as Record<string, unknown>) };
  if ('oidcConfig' in record) {
    record.oidcConfig = encryptFieldValue(record.oidcConfig, key);
  }
  if ('samlConfig' in record) {
    record.samlConfig = encryptFieldValue(record.samlConfig, key);
  }
  return record;
}

export function encryptSsoMutationArgs<T>(operation: string, args: T, key: Buffer): T {
  if (!args || typeof args !== 'object') return args;
  const nextArgs = { ...(args as Record<string, unknown>) };
  if (
    operation === 'create' ||
    operation === 'createMany' ||
    operation === 'createManyAndReturn' ||
    operation === 'update' ||
    operation === 'updateMany' ||
    operation === 'updateManyAndReturn'
  ) {
    nextArgs.data = encryptMutationRecord(nextArgs.data, key);
  } else if (operation === 'upsert') {
    nextArgs.create = encryptMutationRecord(nextArgs.create, key);
    nextArgs.update = encryptMutationRecord(nextArgs.update, key);
  }
  return nextArgs as T;
}

export function decryptSsoQueryResult(row: unknown, key: Buffer): unknown {
  if (!row || typeof row !== 'object') return row;
  if (Array.isArray(row)) {
    return row.map((item) => decryptSsoQueryResult(item, key));
  }
  const record = row as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;

  if (typeof record.oidcConfig === 'string') {
    next = { ...record, oidcConfig: decryptSsoConfig(record.oidcConfig, key) };
  }
  if (typeof record.samlConfig === 'string') {
    next = { ...(next ?? record), samlConfig: decryptSsoConfig(record.samlConfig, key) };
  }
  return next ?? row;
}
