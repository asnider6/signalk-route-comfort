import { describe, expect, it } from 'vitest';
import { timelinePath, timelinePoints } from '../../web/chart';

const H = 3600_000;

describe('timelinePath', () => {
  it('scales time across the width and comfort 0–100 up the height (SVG y grows downwards)', () => {
    const path = timelinePath(
      [
        { timeMs: 0, comfort: 100 },
        { timeMs: H, comfort: 50 },
        { timeMs: 2 * H, comfort: 0 },
      ],
      200,
      100,
    );
    expect(path).toBe('M0 0 L100 50 L200 100');
  });

  it('breaks the line at a gap, so a segment past the forecast is not drawn as a slope', () => {
    const path = timelinePath(
      [
        { timeMs: 0, comfort: 80 },
        { timeMs: H, comfort: 60 },
        { timeMs: 2 * H, comfort: null },
        { timeMs: 3 * H, comfort: 40 },
        { timeMs: 4 * H, comfort: 20 },
      ],
      400,
      100,
    );
    expect(path.match(/M/g)).toHaveLength(2);
    expect(path).toBe('M0 20 L100 40 M300 60 L400 80');
  });

  it('draws nothing for no points, and does not divide by zero for one', () => {
    expect(timelinePath([], 100, 50)).toBe('');
    expect(timelinePath([{ timeMs: 5, comfort: 50 }], 100, 50)).toBe('M0 25');
  });

  it('rounds coordinates to one decimal place', () => {
    expect(timelinePath([{ timeMs: 0, comfort: 33 }, { timeMs: 3, comfort: 66 }], 10, 10)).toBe('M0 6.7 L10 3.4');
  });
});

describe('timelinePoints', () => {
  it('puts each segment at its middle in time with its stored comfort', () => {
    const points = timelinePoints([
      { startTime: '2026-12-03T00:00:00.000Z', endTime: '2026-12-03T01:00:00.000Z', comfort: 90 },
      { startTime: '2026-12-03T01:00:00.000Z', endTime: '2026-12-03T02:00:00.000Z', comfort: null },
    ]);
    expect(points).toEqual([
      { timeMs: Date.parse('2026-12-03T00:30:00.000Z'), comfort: 90 },
      { timeMs: Date.parse('2026-12-03T01:30:00.000Z'), comfort: null },
    ]);
  });
});
