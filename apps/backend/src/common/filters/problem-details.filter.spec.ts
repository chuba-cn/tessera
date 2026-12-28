import { type ArgumentsHost, BadRequestException, HttpException } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { PinoLogger } from 'nestjs-pino';
import type { WideEventService } from '../wide-event/wide-event.service';
import { ProblemDetailsFilter } from './problem-details.filter';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

function fakeHost() {
  const json = jest.fn();
  const chainable: { json: jest.Mock; type: jest.Mock } = {
    json,
    type: jest.fn(() => chainable),
  };
  const status = jest.fn(() => chainable);
  const response = { status };
  const request = { url: '/example', path: '/example' };

  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;

  return { host, status, json };
}

function fakeWideEventService(): WideEventService & {
  enrich: jest.Mock;
  markLogged: jest.Mock;
} {
  return {
    enrich: jest.fn(),
    get: jest.fn(() => ({})),
    markLogged: jest.fn(() => true),
  } as unknown as WideEventService & {
    enrich: jest.Mock;
    markLogged: jest.Mock;
  };
}

function fakePinoLogger(): PinoLogger & { info: jest.Mock; error: jest.Mock } {
  return { info: jest.fn(), error: jest.fn() } as unknown as PinoLogger & {
    info: jest.Mock;
    error: jest.Mock;
  };
}

describe('ProblemDetailsFilter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not send an expected client error (400) to Sentry', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService(), fakePinoLogger());
    const { host } = fakeHost();

    filter.catch(new BadRequestException('bad input'), host);

    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('sends an unexpected server error (500) to Sentry, marked as unhandled', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService(), fakePinoLogger());
    const { host } = fakeHost();
    const exception = new Error('unexpected');

    filter.catch(exception, host);

    expect(Sentry.captureException).toHaveBeenCalledWith(
      exception,
      expect.objectContaining({
        mechanism: expect.objectContaining({ handled: false }),
      }),
    );
  });

  it('enriches the wide event with error type/message for a 500, not for a 400', () => {
    const wideEvent = fakeWideEventService();
    const filter = new ProblemDetailsFilter(wideEvent, fakePinoLogger());
    const { host } = fakeHost();

    filter.catch(new BadRequestException('bad input'), host);
    expect(wideEvent.enrich).not.toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.anything() }),
    );

    filter.catch(new Error('unexpected'), host);
    expect(wideEvent.enrich).toHaveBeenCalledWith({
      error: { type: 'Error', message: 'unexpected' },
    });
  });

  it('produces an RFC 9457 body for a thrown HttpException', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService(), fakePinoLogger());
    const { host, status, json } = fakeHost();

    filter.catch(new BadRequestException('bad input'), host);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'bad input',
      }),
    );
  });

  it('surfaces per-field issues from a ValibotValidationPipe-style body', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService(), fakePinoLogger());
    const { host, json } = fakeHost();

    filter.catch(
      new BadRequestException({
        message: 'Validation failed',
        issues: [{ path: 'email', message: 'Invalid' }],
      }),
      host,
    );

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        issues: [{ path: 'email', message: 'Invalid' }],
      }),
    );
  });

  it('produces a 500 Problem Details body for a non-HttpException throwable, without crashing', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService(), fakePinoLogger());
    const { host, status, json } = fakeHost();

    filter.catch(new Error('unexpected'), host);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 500, title: 'Internal Server Error' }),
    );
  });

  it('passes a Terminus health-check-result body through unmodified, not reshaped as Problem Details', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService(), fakePinoLogger());
    const { host, status, json } = fakeHost();
    const healthResult = {
      status: 'error',
      info: {},
      error: { database: { status: 'down' } },
      details: {},
    };
    const exception = new HttpException(healthResult, 503);

    filter.catch(exception, host);

    expect(status).toHaveBeenCalledWith(503);
    expect(json).toHaveBeenCalledWith(healthResult);
  });

  it('does not log the wide event twice when it was already logged', () => {
    const wideEvent = fakeWideEventService();
    wideEvent.markLogged.mockReturnValue(false);
    const pinoLogger = fakePinoLogger();
    const filter = new ProblemDetailsFilter(wideEvent, pinoLogger);
    const { host } = fakeHost();

    filter.catch(new BadRequestException('bad input'), host);

    expect(pinoLogger.info).not.toHaveBeenCalled();
  });

  it('logs the wide event when nothing has claimed it yet, with statusCode and outcome set', () => {
    const wideEvent = fakeWideEventService();
    const pinoLogger = fakePinoLogger();
    const filter = new ProblemDetailsFilter(wideEvent, pinoLogger);
    const { host } = fakeHost();

    filter.catch(new BadRequestException('bad input'), host);

    expect(wideEvent.markLogged).toHaveBeenCalledTimes(1);
    expect(wideEvent.enrich).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400, outcome: 'error' }),
    );
    expect(pinoLogger.info).toHaveBeenCalledTimes(1);
    expect(pinoLogger.info).toHaveBeenCalledWith(expect.anything(), 'request completed');
  });

  it('computes durationMs from the wide event timestamp already set before this filter ran', () => {
    const wideEvent = fakeWideEventService();
    const startedAt = new Date(Date.now() - 42).toISOString();
    (wideEvent.get as jest.Mock).mockReturnValue({ timestamp: startedAt });
    const pinoLogger = fakePinoLogger();
    const filter = new ProblemDetailsFilter(wideEvent, pinoLogger);
    const { host } = fakeHost();

    filter.catch(new BadRequestException('bad input'), host);

    expect(wideEvent.enrich).toHaveBeenCalledWith(
      expect.objectContaining({ durationMs: expect.any(Number) }),
    );
    const [[enrichArg]] = wideEvent.enrich.mock.calls.filter(([patch]) => 'durationMs' in patch);
    expect(enrichArg.durationMs).toBeGreaterThanOrEqual(42);
  });

  it('logs 5xx wide events at error level instead of info', () => {
    const wideEvent = fakeWideEventService();
    const pinoLogger = fakePinoLogger();
    const filter = new ProblemDetailsFilter(wideEvent, pinoLogger);
    const { host } = fakeHost();

    filter.catch(new Error('unexpected'), host);

    expect(pinoLogger.error).toHaveBeenCalledWith(expect.anything(), 'request completed');
    expect(pinoLogger.info).not.toHaveBeenCalled();
  });

  it('uses request.path rather than request.url for instance so query strings are not leaked', () => {
    const json = jest.fn();
    const chainable: { json: jest.Mock; type: jest.Mock } = {
      json,
      type: jest.fn(() => chainable),
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status: jest.fn(() => chainable) }),
        getRequest: () => ({
          url: '/v1/invites?token=secret',
          path: '/v1/invites',
        }),
      }),
    } as unknown as ArgumentsHost;

    const filter = new ProblemDetailsFilter(fakeWideEventService(), fakePinoLogger());
    filter.catch(new BadRequestException('bad input'), host);

    expect(json).toHaveBeenCalledWith(expect.objectContaining({ instance: '/v1/invites' }));
  });
});
