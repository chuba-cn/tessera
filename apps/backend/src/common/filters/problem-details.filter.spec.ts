import { type ArgumentsHost, BadRequestException, HttpException } from '@nestjs/common';
import { ProblemDetailsFilter } from './problem-details.filter';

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

describe('ProblemDetailsFilter', () => {
  it('produces an RFC 9457 body for a thrown HttpException', () => {
    const filter = new ProblemDetailsFilter();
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
    const filter = new ProblemDetailsFilter();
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
    const filter = new ProblemDetailsFilter();
    const { host, status, json } = fakeHost();

    filter.catch(new Error('unexpected'), host);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 500, title: 'Internal Server Error' }),
    );
  });

  it('passes a Terminus health-check-result body through unmodified, not reshaped as Problem Details', () => {
    const filter = new ProblemDetailsFilter();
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
