import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PriceBook, normalizeModel } from '../src/pricing.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('normalizeModel strips dates, provider prefixes and [1m]', () => {
  assert.equal(normalizeModel('claude-sonnet-4-5-20250929'), 'claude-sonnet-4-5');
  assert.equal(normalizeModel('us.anthropic.claude-opus-4-1-20250805-v1:0'), 'claude-opus-4-1');
  assert.equal(normalizeModel('claude-sonnet-4-5[1m]'), 'claude-sonnet-4-5');
  assert.equal(normalizeModel('openai/gpt-5-2025-08-07'), 'gpt-5');
  assert.equal(normalizeModel(undefined), 'unknown');
});

test('longest prefix wins and unknown models have no price', () => {
  const p = new PriceBook();
  assert.equal(p.lookup('claude-opus-4-1-20250805').match, 'claude-opus-4-1');
  assert.equal(p.lookup('claude-opus-4-20250514').match, 'claude-opus-4');
  assert.equal(p.lookup('claude-opus-5-5').match, 'claude-opus-5-5');
  assert.equal(p.lookup('gpt-5-codex').match, 'gpt-5-codex');
  assert.equal(p.lookup('gpt-5').match, 'gpt-5');
  assert.equal(p.lookup('gpt-5.2-codex'), null, 'unverified model must stay unpriced');
  assert.equal(p.cost('totally-new-model', { input: 1000, output: 10 }), null);
});

test('a newer minor version never borrows the price of an older model', () => {
  const p = new PriceBook();
  // Opus 5.6: $4 in, $20 out, cache read $0.20. Sonnet 5.6: $2 / $10 / $0.10.
  near(p.cost('claude-opus-5-6', { input: 1e6, cacheRead: 1e6, output: 1e6 }), 4 + 0.2 + 20);
  near(p.cost('claude-sonnet-5-6', { input: 1e6, cacheRead: 1e6, output: 1e6 }), 2 + 0.1 + 10);
  assert.equal(p.lookup('claude-opus-5-9'), null, 'unknown minor version must stay unpriced');
  assert.equal(p.lookup('claude-sonnet-5-12-20270101'), null);
  assert.equal(p.lookup('claude-sonnet-4-0').match, 'claude-sonnet-4', 'the -0 alias is the same model');
  assert.equal(PriceBook.fromJSON({ 'claude-opus-5': { input: 1, output: 2 } }).lookup('claude-opus-5-9').input, 1, 'a custom prefix is the user\'s choice');
});

test('Claude cost uses separate 5m / 1h cache-write and cache-read rates', () => {
  const p = new PriceBook();
  // Sonnet 4.5: $3 in, $15 out, read $0.30, write 5m $3.75, write 1h $6 per MTok
  const c = p.cost('claude-sonnet-4-5-20250929', { input: 50_000, cacheRead: 50_000, cacheWrite: 50_000, cacheWrite1h: 20_000, output: 50_000 });
  near(c, (50_000 * 3 + 50_000 * 0.3 + 30_000 * 3.75 + 20_000 * 6 + 50_000 * 15) / 1e6);
});

test('long-prompt tier applies above the threshold', () => {
  const p = new PriceBook();
  const small = p.cost('claude-sonnet-4-5', { input: 100_000, output: 0 });
  const big = p.cost('claude-sonnet-4-5', { input: 250_000, output: 0 });
  near(small, 0.3);
  near(big, 250_000 * 6 / 1e6);
});

test('Codex: cached input billed at the cached rate, no write fee', () => {
  const p = new PriceBook();
  near(p.cost('gpt-5-codex', { input: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0, output: 1_000_000 }), 1.25 + 0.125 + 10);
});

test('custom pricing overrides the built-in table and validates input', () => {
  const p = PriceBook.fromJSON({ 'gpt-5.2-codex': { input: 2, output: 16, cacheRead: 0.2 } });
  near(p.cost('gpt-5.2-codex', { input: 1e6, cacheRead: 1e6, output: 1e6 }), 2 + 0.2 + 16);
  assert.ok(p.lookup('gpt-5.2-codex').custom);
  assert.throws(() => PriceBook.fromJSON([{ match: 'x' }]), /Invalid pricing entry/);
});
