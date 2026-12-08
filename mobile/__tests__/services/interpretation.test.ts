import { interpretReminderText, parseInterpretation } from '../../src/services/interpretation';
import { ApiError } from '../../src/services/http';

const READY = {
  status: 'ready',
  task: 'Call the dentist',
  trigger_type: 'time',
  scheduled_at: '2099-06-01T10:30:00Z',
  place_categories: [],
  radius_m: null,
  clarification_question: null,
};

const CLARIFY = {
  status: 'needs_clarification',
  task: null,
  trigger_type: null,
  scheduled_at: null,
  place_categories: [],
  radius_m: null,
  clarification_question: 'What time should I remind you?',
};

describe('parseInterpretation', () => {
  it('maps a ready time result with all seven fields', () => {
    expect(parseInterpretation({ interpretation: READY })).toEqual({
      ok: true,
      value: {
        status: 'ready',
        task: 'Call the dentist',
        triggerType: 'time',
        scheduledAt: '2099-06-01T10:30:00Z',
        placeCategories: [],
        radiusM: null,
      },
    });
  });

  it('keeps a ready location result so the caller can refuse it (not coerced to time)', () => {
    const result = parseInterpretation({
      interpretation: { ...READY, trigger_type: 'location', scheduled_at: null, place_categories: ['grocery'], radius_m: 200 },
    });
    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ status: 'ready', triggerType: 'location', scheduledAt: null, placeCategories: ['grocery'], radiusM: 200 }),
    });
  });

  it('maps a clarification with exactly one question', () => {
    expect(parseInterpretation({ interpretation: CLARIFY })).toEqual({
      ok: true,
      value: { status: 'needs_clarification', clarificationQuestion: 'What time should I remind you?' },
    });
  });

  it.each([
    ['a body without interpretation', {}],
    ['an unknown status', { interpretation: { ...READY, status: 'maybe' } }],
    ['a ready result with a question', { interpretation: { ...READY, clarification_question: 'Which?' } }],
    ['a ready result with an empty task', { interpretation: { ...READY, task: '  ' } }],
    ['a ready result with a naive timestamp', { interpretation: { ...READY, scheduled_at: '2099-06-01T10:30' } }],
    ['an unknown trigger', { interpretation: { ...READY, trigger_type: 'weather' } }],
    ['a clarification without a question', { interpretation: { ...CLARIFY, clarification_question: null } }],
    ['a missing field', { interpretation: { ...READY, radius_m: undefined } }],
  ])('refuses %s as invalid_response', (_label, body) => {
    expect(parseInterpretation(body)).toEqual({ ok: false, failure: 'invalid_response' });
  });
});

describe('interpretReminderText', () => {
  it('posts only text and timezone to the interpretation endpoint', async () => {
    const request = jest.fn().mockResolvedValue({ interpretation: READY });
    await interpretReminderText(request, { text: 'Call the dentist', timezone: 'Europe/London' });
    expect(request).toHaveBeenCalledWith('/api/v1/reminders/interpret', {
      method: 'POST',
      body: { text: 'Call the dentist', timezone: 'Europe/London' },
    });
  });

  it('omits timezone when none is given', async () => {
    const request = jest.fn().mockResolvedValue({ interpretation: CLARIFY });
    await interpretReminderText(request, { text: 'Call' });
    expect(request).toHaveBeenCalledWith('/api/v1/reminders/interpret', { method: 'POST', body: { text: 'Call' } });
  });

  it.each([
    [new ApiError('unauthorized', 'x', { status: 401 }), 'unauthorized'],
    [new ApiError('http', 'x', { status: 422, code: 'validation_failed' }), 'validation'],
    [new ApiError('rate_limited', 'x', { status: 429, retryAfterSeconds: 30 }), 'rate_limited'],
    [new ApiError('http', 'x', { status: 503, code: 'service_unavailable' }), 'unavailable'],
    [new ApiError('network', 'x'), 'offline'],
    [new ApiError('invalid_response', 'x'), 'invalid_response'],
    [new ApiError('http', 'x', { status: 500 }), 'failed'],
    [new Error('boom'), 'failed'],
  ])('maps %p to %s', async (error, failure) => {
    const request = jest.fn().mockRejectedValue(error);
    await expect(interpretReminderText(request, { text: 'x' })).resolves.toEqual({ ok: false, failure });
  });

  it('does not retry a failed request', async () => {
    const request = jest.fn().mockRejectedValue(new ApiError('network', 'x'));
    await interpretReminderText(request, { text: 'x' });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
