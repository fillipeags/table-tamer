import { describe, it, expect } from 'vitest';
import { createRequest } from '../protocol';
import client062 from '../../fixtures/client-0.6.2.json';
import client070 from '../../fixtures/client-0.7.0.json';

/** Messages recorded from real clients. The Rust desktop app reads the same files. */
describe.each([['0.6.2', client062], ['0.7.0', client070]])('messages of client %s', (_version, messages) => {
  const requests = (messages as any[]).filter((message) => message.type === 'request');

  it.each(requests.map((request) => [request.payload.action, request]))(
    'createRequest still writes %s the same way', (_action, request) => {
      expect(Object.keys(createRequest(request.payload)).sort()).toEqual(Object.keys(request).sort());
      expect(createRequest(request.payload).payload).toEqual(request.payload);
    },
  );

  it('answers every request', () => {
    const answered = (messages as any[]).filter((m) => m.type === 'response').map((m) => m.requestId);
    expect(answered).toEqual(requests.map((request) => request.id));
  });
});
