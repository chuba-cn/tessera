import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { Options } from 'pino-http';
import { EnvConfig } from './config/env.schema';

export function buildPinoHttpOptions(configService: ConfigService<EnvConfig, true>): Options {
  const isDevelopment = configService.get('NODE_ENV', { infer: true }) === 'development';

  return {
    level: isDevelopment ? 'debug' : 'info',
    transport: isDevelopment ? { target: 'pino-pretty' } : undefined,
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    genReqId: (req) => {
      const inbound = req.headers['x-request-id'];
      return typeof inbound === 'string' ? inbound : randomUUID();
    },
    customProps: (_req) => ({}),
  };
}
