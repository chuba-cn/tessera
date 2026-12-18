import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClsService } from 'nestjs-cls';
import { EnvConfig } from '../../config/env.schema';

const DENIED_FIELD_NAMES = new Set([
  'bvn',
  'nin',
  'email',
  'phone',
  'faceimage',
  'livenessframe',
  'signedurl',
  'signedmediaurl',
  'facematchscore',
  'embedding',
  'embeddings',
  'dateofbirth',
  'dob',
  'fullname',
  'firstname',
  'lastname',
  'address',
  'passportnumber',
  'idnumber',
  'nationalid',
  'transcript',
  'audiourl',
  'videourl',
  'photo',
  'selfie',
  'idimage',
]);

// Short acronyms match on word boundaries rather than raw substrings so words like
// "creditsRemaining" or "warning" (which contain "nin") are not falsely rejected.
const DENIED_FIELD_TOKENS = new Set(['bvn', 'nin']);

const DENIED_FIELD_STEMS = [
  'email',
  'phone',
  'face',
  'liveness',
  'embedding',
  'transcript',
  'audio',
  'signedurl',
  'passport',
  'biometric',
];

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, '');
}

function tokenizeKey(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[_-]+/)
    .filter(Boolean);
}

function isDeniedKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return (
    DENIED_FIELD_NAMES.has(normalized) ||
    tokenizeKey(key).some((token) => DENIED_FIELD_TOKENS.has(token)) ||
    DENIED_FIELD_STEMS.some((stem) => normalized.includes(stem))
  );
}

function findDeniedField(value: unknown, path: string[] = []): string | undefined {
  if (value === null || typeof value !== 'object') return undefined;

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findDeniedField(value[i], [...path, String(i)]);
      if (hit) return hit;
    }
    return undefined;
  }

  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isDeniedKey(key)) return [...path, key].join('.');
    const hit = findDeniedField(val, [...path, key]);
    if (hit) return hit;
  }

  return undefined;
}

function stripDeniedFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripDeniedFields);
  if (value === null || typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isDeniedKey(key)) continue;
    result[key] = stripDeniedFields(val);
  }
  return result;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMergePlainObjects(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };

  for (const [key, value] of Object.entries(patch)) {
    const existing = merged[key];
    merged[key] =
      isPlainObject(existing) && isPlainObject(value)
        ? deepMergePlainObjects(existing, value)
        : value;
  }

  return merged;
}

@Injectable()
export class WideEventService {
  private readonly logger = new Logger(WideEventService.name);

  constructor(
    private readonly cls: ClsService,
    private readonly configService: ConfigService<EnvConfig, true>,
  ) {}

  enrich(patch: Record<string, unknown>) {
    const deniedPath = findDeniedField(patch);

    if (deniedPath) {
      const message = `WideEventService.enrich() rejected field "${deniedPath}"`;

      if (this.configService.get('NODE_ENV', { infer: true }) !== 'production') {
        throw new Error(message);
      }
      this.logger.warn(message);
      patch = stripDeniedFields(patch) as Record<string, unknown>;
    }

    if (!this.cls.isActive()) return;

    const current = this.cls.get('wideEvent') ?? {};
    this.cls.set('wideEvent', deepMergePlainObjects(current, patch));
  }

  get(): Record<string, unknown> {
    if (!this.cls.isActive()) {
      return {};
    }

    return this.cls.get('wideEvent') ?? {};
  }

  markLogged(): boolean {
    if (!this.cls.isActive()) {
      return true;
    }

    const alreadyLogged = this.cls.get('wideEventLogged') === true;
    this.cls.set('wideEventLogged', true);
    return !alreadyLogged;
  }
}
