import { describe, expect, it } from 'vitest';
import { serviceNameFor, startTracing } from './tracing';

describe('tracing', () => {
  it('is a no-op without OTEL_EXPORTER_OTLP_ENDPOINT', () => {
    expect(startTracing('api', {} as any)).toBe(false);
    expect(startTracing('api', { OTEL_EXPORTER_OTLP_ENDPOINT: '  ' } as any)).toBe(false);
  });
  it('names the service by role', () => {
    expect(serviceNameFor('worker')).toBe('qwikapply-worker');
    expect(serviceNameFor('api')).toBe('qwikapply-api');
    expect(serviceNameFor('all')).toBe('qwikapply-api');
  });
});
