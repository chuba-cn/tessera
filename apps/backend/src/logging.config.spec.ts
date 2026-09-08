import type { ConfigService } from '@nestjs/config';
import pino from 'pino';
import type { EnvConfig } from './config/env.schema';
import { buildPinoHttpOptions } from './logging.config';

function fakeConfigService(nodeEnv: EnvConfig['NODE_ENV']): ConfigService<EnvConfig, true> {
  return {
    get: (key: string) => {
      if (key === 'NODE_ENV') return nodeEnv;
      throw new Error(`fakeConfigService was not set up to answer for "${key}"`);
    },
  } as unknown as ConfigService<EnvConfig, true>;
}

describe('pinoHttpOptions redaction', () => {
  const pinoHttpOptions = buildPinoHttpOptions(fakeConfigService('production'));

  function captureLogOutput(logFn: (logger: pino.Logger) => void): Record<string, unknown> {
    const chunks: string[] = [];
    const stream = { write: (chunk: string) => chunks.push(chunk) };
    const logger = pino({ redact: pinoHttpOptions.redact }, stream as pino.DestinationStream);
    logFn(logger);
    return JSON.parse(chunks[0]);
  }

  it('redacts req.headers.authorization', () => {
    const output = captureLogOutput((logger) =>
      logger.info({ req: { headers: { authorization: 'Bearer secret-token' } } }, 'test'),
    );
    expect(output.req).toEqual({ headers: { authorization: '[Redacted]' } });
  });

  it('redacts req.headers.cookie', () => {
    const output = captureLogOutput((logger) =>
      logger.info({ req: { headers: { cookie: 'session=secret-session-value' } } }, 'test'),
    );
    expect(output.req).toEqual({ headers: { cookie: '[Redacted]' } });
  });

  it('redacts res.headers["set-cookie"]', () => {
    const output = captureLogOutput((logger) =>
      logger.info({ res: { headers: { 'set-cookie': 'session=secret-session-value' } } }, 'test'),
    );
    expect(output.res).toEqual({ headers: { 'set-cookie': '[Redacted]' } });
  });

  it('does not redact unrelated headers', () => {
    const output = captureLogOutput((logger) =>
      logger.info({ req: { headers: { 'content-type': 'application/json' } } }, 'test'),
    );
    expect(output.req).toEqual({
      headers: { 'content-type': 'application/json' },
    });
  });
});

describe('buildPinoHttpOptions level selection', () => {
  it('uses debug level and pino-pretty when NODE_ENV is development', () => {
    const options = buildPinoHttpOptions(fakeConfigService('development'));
    expect(options.level).toBe('debug');
    expect(options.transport).toEqual({ target: 'pino-pretty' });
  });

  it.each(['test', 'staging', 'production'] as const)(
    'uses info level and no transport when NODE_ENV is %s',
    (nodeEnv) => {
      const options = buildPinoHttpOptions(fakeConfigService(nodeEnv));
      expect(options.level).toBe('info');
      expect(options.transport).toBeUndefined();
    },
  );
});

describe('buildPinoHttpOptions autoLogging.ignore', () => {
  const options = buildPinoHttpOptions(fakeConfigService('production'));
  const ignore = typeof options.autoLogging === 'object' ? options.autoLogging.ignore : undefined;

  it.each(['/v1/health', '/metrics'])('ignores %s with no query string', (path) => {
    expect(ignore?.({ url: path } as never)).toBe(true);
  });

  it.each(['/v1/health?compact=true', '/metrics?foo=bar'])(
    'still ignores %s even with a query string',
    (url) => {
      expect(ignore?.({ url } as never)).toBe(true);
    },
  );

  it('does not ignore an unrelated route', () => {
    expect(ignore?.({ url: '/v1/candidates' } as never)).toBe(false);
  });
});
