import test from 'node:test';
import assert from 'node:assert/strict';
import { batches, complete, group, listed } from './rust-test-group.mjs';

const names = Array.from({ length: 6361 }, (_, i) => `module_${i % 90}::tests::a_test_with_a_long_name_${i}`);
test('the groups hold every test once', () => {
  for (const total of [1, 2, 4, 7]) {
    const all = Array.from({ length: total }, (_, i) => group(names, i + 1, total));
    assert.deepEqual(all.flat().sort(), [...names].sort());
    assert.ok(Math.max(...all.map(g => g.length)) - Math.min(...all.map(g => g.length)) <= 1);
  }
});
test('a wrong group stops the run and a repeated name is asked for once', () => {
  for (const [i, n] of [[0, 4], [5, 4], [1, 0], [NaN, 4], [1.5, 4]]) assert.throws(() => group(names, i, n));
  assert.deepEqual(group(['b', 'a', 'b'], 1, 1), ['a', 'b']);
});
test('batches keep every name under the limit', () => {
  const all = batches(names, 1000);
  assert.deepEqual(all.flat(), names);
  assert.ok(all.every(b => b.length && b.join(' ').length <= 1000));
  assert.deepEqual(batches([]), []);
});
test('only tests are listed', () => assert.deepEqual(listed('a::b: test\r\nc: benchmark\nd: test\n\n2 tests, 1 benchmark\n'), ['a::b', 'd']));
test('a run that skipped, lost or failed a test is not complete', () => {
  const row = (p, f, i) => `test result: ${f ? 'FAILED' : 'ok'}. ${p} passed; ${f} failed; ${i} ignored; 0 measured; 9 filtered out; finished in 1s\n`;
  assert.equal(complete(row(8, 0, 2), 10), true);
  assert.equal(complete(row(8, 0, 1), 10), false);
  assert.equal(complete(row(9, 1, 0), 10), false);
  assert.equal(complete(row(1, 0, 0) + 'test b ... ok\n\n' + row(8, 0, 2) + '\n', 10), true, 'a child printed its own total first');
  assert.equal(complete(row(8, 0, 2) + 'test b ... ', 10), false, 'cut short');
  assert.equal(complete('', 10), false);
  assert.equal(complete('', 0), false);
});
