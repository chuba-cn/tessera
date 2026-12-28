import { trace } from '@opentelemetry/api';
import { attachWideEventToActiveSpan } from './span-attributes';

describe('attachWideEventToActiveSpan', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('flattens nested plain objects into dotted wide_event.* span attributes', () => {
    const setAttributes = jest.fn();
    jest.spyOn(trace, 'getActiveSpan').mockReturnValue({ setAttributes } as never);

    attachWideEventToActiveSpan({
      requestId: 'req-1',
      statusCode: 500,
      rateLimited: false,
      org: { id: 'org-123', creditsRemaining: 10 },
      error: { type: 'Error', message: 'boom' },
      ignoredArray: [1, 2, 3],
      ignoredNull: null,
    });

    expect(setAttributes).toHaveBeenCalledWith({
      'wide_event.requestId': 'req-1',
      'wide_event.statusCode': 500,
      'wide_event.rateLimited': false,
      'wide_event.org.id': 'org-123',
      'wide_event.org.creditsRemaining': 10,
      'wide_event.error.type': 'Error',
      'wide_event.error.message': 'boom',
    });
  });

  it('is a no-op when there is no active span', () => {
    jest.spyOn(trace, 'getActiveSpan').mockReturnValue(undefined);

    expect(() => attachWideEventToActiveSpan({ requestId: 'req-1' })).not.toThrow();
  });
});
