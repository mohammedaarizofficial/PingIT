import { readApiConfig } from '../src/config/env';

describe('readApiConfig', () => {
  it('reports a configuration error when the value is missing', () => {
    expect(readApiConfig(undefined).ok).toBe(false);
  });

  it('reports a configuration error when the value is blank', () => {
    expect(readApiConfig('   ').ok).toBe(false);
  });

  it('rejects values without an http(s) scheme', () => {
    expect(readApiConfig('192.168.1.20:4000').ok).toBe(false);
  });

  it('rejects a non-http(s) scheme', () => {
    expect(readApiConfig('ftp://192.168.1.20:4000').ok).toBe(false);
  });

  it('rejects embedded credentials', () => {
    expect(readApiConfig('http://user:pass@192.168.1.20:4000').ok).toBe(false);
    expect(readApiConfig('http://user@192.168.1.20:4000').ok).toBe(false);
  });

  it('strips trailing slashes', () => {
    expect(readApiConfig('http://192.168.1.20:4000/')).toEqual({
      ok: true,
      baseUrl: 'http://192.168.1.20:4000',
    });
  });

  it('rejects a value with a path', () => {
    expect(readApiConfig('http://192.168.1.20:4000/foo').ok).toBe(false);
  });

  it('rejects a value with a query', () => {
    expect(readApiConfig('http://192.168.1.20/?x=1').ok).toBe(false);
  });

  it('rejects a value with a fragment', () => {
    expect(readApiConfig('http://192.168.1.20:4000/#a').ok).toBe(false);
  });

  it('accepts a valid origin', () => {
    expect(readApiConfig('https://api.example.com')).toEqual({
      ok: true,
      baseUrl: 'https://api.example.com',
    });
  });

  it('reads process.env.EXPO_PUBLIC_API_BASE_URL by default', () => {
    const previous = process.env.EXPO_PUBLIC_API_BASE_URL;
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    expect(readApiConfig().ok).toBe(false);
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://10.0.0.5:4000';
    expect(readApiConfig().ok).toBe(true);
    if (previous === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = previous;
  });
});
