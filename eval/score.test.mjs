import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { firstHit, matches, summarize, validate } from './score.mjs';

const PAGE = '/docs/default/component/my-service/plugins/backend/';

test('page-level expect ignores the result anchor', () => {
  assert.ok(matches(`${PAGE}#semantic-search`, PAGE));
  assert.ok(matches(PAGE, PAGE));
});

test('anchored expect needs the exact anchor', () => {
  assert.ok(matches(`${PAGE}#mcp-server`, `${PAGE}#mcp-server`));
  assert.ok(!matches(`${PAGE}#mcp-server_1`, `${PAGE}#mcp-server`));
  assert.ok(!matches(PAGE, `${PAGE}#mcp-server`));
});

test('ADR locations match exactly, query string included', () => {
  const adr = '/catalog/default/component/my-service/adrs?record=0001-x.md';
  assert.ok(matches(adr, adr));
  assert.ok(!matches(adr.replace('0001', '0002'), adr));
});

test('firstHit returns the 1-based rank of the first answer, 0 on a miss', () => {
  const locations = ['/a/', `${PAGE}#x`, '/b/'];
  assert.equal(firstHit(locations, [PAGE]), 2);
  assert.equal(firstHit(locations, ['/b/', PAGE]), 2);
  assert.equal(firstHit(locations, ['/c/']), 0);
  assert.equal(firstHit([], [PAGE]), 0);
});

test('summarize counts misses in every denominator', () => {
  assert.deepEqual(summarize([1, 4, 0, 0]), {
    n: 4,
    hit3: 0.25,
    hit5: 0.5,
    mrr: 0.3125,
  });
  assert.deepEqual(summarize([]), { n: 0, hit3: 0, hit5: 0, mrr: 0 });
});

const good = () => [
  {
    id: 'q01',
    question: 'a?',
    lang: 'en',
    kind: 'question',
    split: 'tune',
    expect: ['/a/'],
  },
  {
    id: 'q02',
    question: 'b?',
    lang: 'ka',
    kind: 'exact',
    split: 'tune',
    expect: ['/b/#x'],
  },
  {
    id: 'q03',
    question: 'c?',
    lang: 'en',
    kind: 'question',
    split: 'holdout',
    expect: ['/c?record=1.md'],
  },
];

test('validate accepts well-formed questions', () => {
  validate(good());
});

test('validate rejects each kind of bad edit', () => {
  const cases = [
    [qs => (qs[1].id = 'q01'), /duplicate id q01/],
    [qs => (qs[0].expect = []), /q01: expect/],
    [
      qs => (qs[0].expect = ['https://backstage.example.com/a/']),
      /q01: expect/,
    ],
    [qs => (qs[2].split = 'tune'), /q03: split/],
    [qs => (qs[0].lang = 'ru'), /q01: lang/],
    [qs => (qs[0].question = ' '), /q01: empty question/],
  ];
  for (const [edit, message] of cases) {
    const qs = good();
    edit(qs);
    assert.throws(() => validate(qs), message);
  }
  assert.throws(() => validate([]), /no questions/);
});

test('questions.example.json is valid', () => {
  validate(
    JSON.parse(
      readFileSync(
        new URL('./questions.example.json', import.meta.url),
        'utf8',
      ),
    ),
  );
});
