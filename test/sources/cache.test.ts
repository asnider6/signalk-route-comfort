import { describe, expect, it } from 'vitest';
import { TtlCache } from '../../src/sources/cache';

describe('TtlCache', () => {
  it('returns a value until it expires', () => {
    let now = 1000;
    const cache = new TtlCache<string>(() => now, 60_000);
    cache.set('a', 'x');
    now += 59_999;
    expect(cache.get('a')).toBe('x');
    now += 1;
    expect(cache.get('a')).toBeUndefined();
  });

  it('forgets expired entries so the map does not grow forever', () => {
    let now = 0;
    const cache = new TtlCache<number>(() => now, 10);
    for (let i = 0; i < 100; i++) cache.set(`k${i}`, i);
    now = 11;
    cache.set('fresh', 1);
    expect(cache.size).toBe(1);
  });

  it('returns undefined for a missing key', () => {
    expect(new TtlCache<number>(() => 0, 10).get('nope')).toBeUndefined();
  });
});
