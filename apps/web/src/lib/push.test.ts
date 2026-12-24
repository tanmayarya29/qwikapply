import { describe, expect, it } from 'vitest';
import { pushSupport, urlBase64ToUint8Array } from './push';

describe('push helpers', () => {
  it('decodes a url-safe base64 VAPID key', () => {
    // bytes [251, 255, 190] encode to "-_--" in url-safe base64
    expect(Array.from(urlBase64ToUint8Array('-_--'))).toEqual([251, 255, 190]);
    expect(Array.from(urlBase64ToUint8Array('AQI'))).toEqual([1, 2]); // unpadded input
  });

  it('reports unsupported where service workers or PushManager are missing (jsdom)', () => {
    expect(pushSupport()).toBe('unsupported');
  });
});
