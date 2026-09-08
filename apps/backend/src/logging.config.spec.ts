import pino from 'pino';
import { pinoHttpOptions } from './logging.config';

// Regression test for a real bug: req.headers.cookies (plural, wrong) shipped instead of
// req.headers.cookie, and was invisible to every other gate (lint/typecheck/build/test all
// passed) because nothing exercised the actual redact behavior. This constructs a real pino
// instance with the exact options used at runtime (imported, not duplicated) and asserts
// redaction actually happens, so inverting any of these paths makes this test fail.
describe('pinoHttpOptions redaction', () => {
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
    expect(output.req).toEqual({ headers: { 'content-type': 'application/json' } });
  });
});
