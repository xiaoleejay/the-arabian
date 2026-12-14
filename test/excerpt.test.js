'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { toPage, format, htmlToText, EXCERPT_CAP } = require('../lib/excerpt');
const { parseArgs } = require('../lookup');

const ADDRESS = 'https://meowdb.com/msclassic/skills/bandit/steal';

test('html to text drops scripts, styles and tags and decodes entities', () => {
  const html = '<script>alert(1)</script><style>p{}</style><noscript>x</noscript><p>Tom &amp; Jerry&#39;s&nbsp;&#x41;</p>';
  assert.strictEqual(htmlToText(html), "Tom & Jerry's A");
});

test('reads title and description', () => {
  const page = toPage('<head><meta content="Steals an item." name="description"><title>Steal - NiaDB</title></head><body>Body</body>');
  assert.strictEqual(page.title, 'Steal - NiaDB');
  assert.strictEqual(page.description, 'Steals an item.');
  assert.strictEqual(page.text, 'Body');
});

test('the excerpt cap holds on a huge page', () => {
  const huge = '<title>' + 'T'.repeat(5000) + '</title><meta name="description" content="' + 'D'.repeat(5000) + '">' + '<p>word </p>'.repeat(200000);
  const out = format(toPage(huge), ADDRESS);
  assert.ok(out.length < 200 + 200 + EXCERPT_CAP + 100, `output was ${out.length} characters`);
  const found = format(toPage(huge), ADDRESS, { find: 'word' });
  assert.ok(found.length < 200 + 200 + EXCERPT_CAP + 100);
});

test('--find shows at most 5 matching lines', () => {
  const page = toPage('<p>alpha one</p><p>beta</p>' + '<p>alpha more</p>'.repeat(10));
  const out = format(page, ADDRESS, { find: 'ALPHA' });
  assert.strictEqual(out.split('\n').filter((l) => l.includes('alpha')).length, 5);
  assert.ok(!out.includes('beta'));
});

test('the credit line carries the exact address', () => {
  const page = toPage('<title>Steal</title><p>text</p>');
  assert.ok(format(page, ADDRESS).endsWith(`Source: NiaDB, ${ADDRESS}`));
  assert.ok(format(page, ADDRESS, { markdown: true }).endsWith(`Source: [NiaDB](${ADDRESS})`));
});

test('the command line takes one address only', () => {
  assert.throws(() => parseArgs([ADDRESS, ADDRESS]), /exactly one/);
  assert.throws(() => parseArgs([]), /exactly one/);
  assert.throws(() => parseArgs([ADDRESS, '--find']), /needs a word/);
  assert.deepStrictEqual(parseArgs([ADDRESS, '--find', 'item', '--markdown']).addresses, [ADDRESS]);
});
