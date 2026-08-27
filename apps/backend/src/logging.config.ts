import { ConfigService } from '@nestjs/config';
import { ClsServiceManager } from 'nestjs-cls';
import type { Options } from 'pino-http';
import { EnvConfig } from './config/env.schema';

export function buildPinoHttpOptions(configService: ConfigService<EnvConfig, true>): Options {
  const isDevelopment = configService.get('NODE_ENV', { infer: true }) === 'development';

  return {
    level: isDevelopment ? 'debug' : 'info',
    transport: isDevelopment ? { target: 'pino-pretty' } : undefined,
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    genReqId: () => ClsServiceManager.getClsService().getId(),
    autoLogging: {
      ignore: (req) => {
        const path = req.url?.split('?')[0];
        return path === '/v1/health' || path === '/metrics';
      },
    },
    customProps: (_req) => ({}),
  };
}
