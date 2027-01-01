import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { free, networkOf, take, takeAll } from '../src/lib/server/limits.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

let rules = 0;
const rule = (max: number) => ({ name: `rule ${++rules}`, max, windowMs: 1000 });

test('allows max calls within any window', () => {
  const two = rule(2);
  expect(take(two, 'a')).toBe(true);
  vi.advanceTimersByTime(900);
  expect(take(two, 'a')).toBe(true);
  expect(take(two, 'a')).toBe(false);
  // Only the first call is older than the window now.
  vi.advanceTimersByTime(100);
  expect(take(two, 'a')).toBe(true);
  expect(take(two, 'a')).toBe(false);
});

test('keys and rules count apart', () => {
  const [one, other] = [rule(1), rule(1)];
  expect(take(one, 'a')).toBe(true);
  expect(take(one, 'b')).toBe(true);
  expect(take(other, 'a')).toBe(true);
  expect(take(one, 'a')).toBe(false);
});

test('addresses in one IPv6 /64 share a limit', () => {
  const one = rule(1);
  expect(take(one, '2001:db8:0:1::1')).toBe(true);
  for (const same of ['2001:db8:0:1:ffff:ffff:ffff:ffff', '2001:0DB8::1:0:0:0:2', '2001:db8:0:1::1%eth0']) {
    expect(take(one, same)).toBe(false);
  }
  expect(take(one, '2001:db8:0:2::1')).toBe(true);
  expect(take(one, '2001:db8::1')).toBe(true);
});

test('IPv4 addresses count each, also in their IPv6 form', () => {
  const one = rule(1);
  expect(take(one, '::ffff:192.0.2.1')).toBe(true);
  expect(take(one, '::ffff:192.0.2.2')).toBe(true);
  expect(take(one, '192.0.2.1')).toBe(false);
  expect(take(one, '::ffff:c000:202')).toBe(false);
});

test('many addresses do not grow the memory without end, and the newest stay limited', () => {
  const one = rule(1);
  take(one, 'first');
  for (let i = 0; i < 10_000; i++) take(one, `address ${i}`);
  expect(take(one, 'address 9999')).toBe(false);
  // Pushed out by the others, so it starts again.
  expect(take(one, 'first')).toBe(true);
});

test('several limits are charged together or not at all, and looking charges nothing', () => {
  const [wide, narrow] = [rule(3), rule(1)];
  const both = [[wide, 'a'], [narrow, 'a']] as const;
  for (let i = 0; i < 5; i++) expect(free(both)).toBe(true);
  expect(takeAll(both)).toBe(true);
  expect(free(both)).toBe(false);
  for (let i = 0; i < 5; i++) expect(takeAll(both)).toBe(false);
  // Only one of the three is gone.
  expect([take(wide, 'a'), take(wide, 'a'), take(wide, 'a')]).toEqual([true, true, false]);
});

test('the network of an IPv6 address is its /48, an IPv4 address stands for itself', () => {
  expect(new Set(['2001:db8:7:1::1', '2001:db8:7:ffff::2', '2001:0DB8:0007::'].map(networkOf)).size).toBe(1);
  expect(networkOf('2001:db8:8::1')).not.toBe(networkOf('2001:db8:7::1'));
  expect(networkOf('::ffff:192.0.2.1')).toBe('192.0.2.1');
});
