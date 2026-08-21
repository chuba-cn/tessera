import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClsService } from 'nestjs-cls';
import { EnvConfig } from '../../config/env.schema';

// Exact denied names, checked after normalization (lowercased, "_"/"-" stripped) so "email",
// "Email", "user_email", and "emailAddress" all match "email" the same way "faceImage" and
// "face_image" both match "faceimage". A field named exactly one of these is always denied.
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

// Broader stems, matched as a substring of the normalized key - catches variants an exact list
// can't predict in advance (emailAddress, candidatePhoneNumber, faceEmbeddingVector). Biased
// toward over-blocking on purpose: in dev/test this throws and forces a human decision, which is
// the correct failure mode for a guard protecting NDPA-regulated biometric and identity data -
// a silent miss here is worse than an occasional false positive someone has to rename around.
const DENIED_FIELD_STEMS = [
  'bvn',
  'nin',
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

function isDeniedKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return (
    DENIED_FIELD_NAMES.has(normalized) ||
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

    const current = this.cls.get('wideEvent') ?? {};
    this.cls.set('wideEvent', { ...current, ...patch });
  }

  get(): Record<string, unknown> {
    return this.cls.get('wideEvent') ?? {};
  }
}
