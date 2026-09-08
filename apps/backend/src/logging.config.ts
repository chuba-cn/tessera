import { randomUUID } from 'node:crypto';
import type { Options } from 'pino-http';

const isDevelopment = process.env.NODE_ENV === 'development';

// Extracted from app.module.ts so the exact options actually used at runtime are also what
// logging.config.spec.ts tests - a config object duplicated between the module and its test
// can silently drift, which is exactly how the req.headers.cookies typo shipped undetected.
export const pinoHttpOptions: Options = {
  // Default to production-safe behavior (raw JSON, info level) unless NODE_ENV is explicitly
  // 'development' - anything unset, mistyped, or unrecognized (a staging env that isn't exactly
  // "production") should never fall through to pino-pretty, which isn't installed outside dev
  // dependencies and crashes the process at boot if loaded where it doesn't exist.
  level: isDevelopment ? 'debug' : 'info',
  transport: isDevelopment ? { target: 'pino-pretty' } : undefined,
  redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
  genReqId: (req) => {
    const inbound = req.headers['x-request-id'];
    return typeof inbound === 'string' ? inbound : randomUUID();
  },
  customProps: (_req) => ({
    // Populated once request-scoped context (e.g. authenticated org/user) exists - left empty
    // for now, this is the hook future auth/context tickets extend.
  }),
};
