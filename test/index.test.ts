import { expect, it } from 'vitest';
import createPlugin from '../src/index';
import { fakeApp } from './helpers/fakeApp';

it('exposes a Signal K plugin', () => {
  const p = createPlugin(fakeApp());
  expect(p.id).toBe('signalk-route-comfort');
  expect(typeof p.start).toBe('function');
  expect(typeof p.stop).toBe('function');
  expect(p.schema).toBeDefined();
});
