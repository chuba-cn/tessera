import { type ArgumentsHost, BadRequestException, HttpException } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { WideEventService } from '../wide-event/wide-event.service';
import { ProblemDetailsFilter } from './problem-details.filter';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

function fakeHost() {
  const json = jest.fn();
  const chainable = { json, type: jest.fn(() => chainable) };
  const status = jest.fn(() => chainable);
  const response = { status };
  const request = { url: '/example' };

  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;

  return { host, status, json };
}

function fakeWideEventService(): WideEventService & { enrich: jest.Mock } {
  return { enrich: jest.fn(), get: jest.fn(() => ({})) } as unknown as WideEventService & {
    enrich: jest.Mock;
  };
}

describe('ProblemDetailsFilter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not send an expected client error (400) to Sentry', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService());
    const { host } = fakeHost();

    filter.catch(new BadRequestException('bad input'), host);

    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('sends an unexpected server error (500) to Sentry, marked as unhandled', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService());
    const { host } = fakeHost();
    const exception = new Error('unexpected');

    filter.catch(exception, host);

    expect(Sentry.captureException).toHaveBeenCalledWith(
      exception,
      expect.objectContaining({ mechanism: expect.objectContaining({ handled: false }) }),
    );
  });

  it('enriches the wide event with error type/message for a 500, not for a 400', () => {
    const wideEvent = fakeWideEventService();
    const filter = new ProblemDetailsFilter(wideEvent);
    const { host } = fakeHost();

    filter.catch(new BadRequestException('bad input'), host);
    expect(wideEvent.enrich).not.toHaveBeenCalled();

    filter.catch(new Error('unexpected'), host);
    expect(wideEvent.enrich).toHaveBeenCalledWith({
      error: { type: 'Error', message: 'unexpected' },
    });
  });

  it('produces an RFC 9457 body for a thrown HttpException', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService());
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
    const filter = new ProblemDetailsFilter(fakeWideEventService());
    const { host, json } = fakeHost();

    filter.catch(
      new BadRequestException({
        message: 'Validation failed',
        issues: [{ path: 'email', message: 'Invalid' }],
      }),
      host,
    );

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ issues: [{ path: 'email', message: 'Invalid' }] }),
    );
  });

  it('produces a 500 Problem Details body for a non-HttpException throwable, without crashing', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService());
    const { host, status, json } = fakeHost();

    filter.catch(new Error('unexpected'), host);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 500, title: 'Internal Server Error' }),
    );
  });

  it('passes a Terminus health-check-result body through unmodified, not reshaped as Problem Details', () => {
    const filter = new ProblemDetailsFilter(fakeWideEventService());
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
});
