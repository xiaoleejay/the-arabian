'use strict';
// All tests are offline: fetch is a fake, the clock is a fake, the state folder is temporary.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createClient, Refusal } = require('../lib/polite');

globalThis.fetch = () => {
  throw new Error('tests must never use the network');
};

const CONTACT = 'test-contact-7f3a';
const PAGE = 'https://meowdb.com/msclassic/skills/bandit/steal';
const OTHER = 'https://meowdb.com/msclassic/skills/bandit/savage-blow';
const HTML = '<html><head><title>Steal</title><meta name="description" content="A bandit skill."></head><body><p>Steal takes an item.</p></body></html>';

function setup({ env = { ARABIAN_CONTACT: CONTACT, ARABIAN_NIADB_APPROVED: 'yes' }, respond } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arabian-test-'));
  const clock = { t: 1_000_000_000_000 };
  const calls = [];
  const slept = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    clock.t += 500; // each request takes half a second
    return respond ? respond(url) : new Response(HTML, { status: 200 });
  };
  const client = createClient({
    fetchImpl,
    now: () => clock.t,
    sleep: async (ms) => {
      slept.push(ms);
      clock.t += ms;
    },
    env,
    stateDir,
  });
  test.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  return { client, calls, slept, clock, stateDir };
}

async function refuses(promise, exitCode = 1, pattern) {
  await assert.rejects(promise, (e) => {
    assert.ok(e instanceof Refusal, e.message);
    assert.strictEqual(e.exitCode, exitCode);
    if (pattern) assert.match(e.message, pattern);
    return true;
  });
}

test('refuses to contact the site without approval', async () => {
  const s = setup({ env: { ARABIAN_CONTACT: CONTACT } });
  await refuses(s.client.lookup(PAGE), 1, /Permission from NiaDB has been asked for and not yet given/);
  assert.strictEqual(s.calls.length, 0);
});

test('refuses without a contact', async () => {
  const s = setup({ env: { ARABIAN_NIADB_APPROVED: 'yes' } });
  await refuses(s.client.lookup(PAGE), 1, /ARABIAN_CONTACT/);
  assert.strictEqual(s.calls.length, 0);
});

test('sends the exact User-Agent and does not follow redirects', async () => {
  const s = setup();
  await s.client.lookup(PAGE);
  assert.strictEqual(s.calls[0].init.headers['User-Agent'], `TheArabian/0.1 (${CONTACT})`);
  assert.strictEqual(s.calls[0].init.redirect, 'manual');
  assert.strictEqual(s.calls[0].url, PAGE);
});

test('refuses other hosts, http, query strings, API and data files, and two addresses', async () => {
  const s = setup();
  const bad = [
    'https://example.com/msclassic',
    'http://meowdb.com/msclassic/skills/bandit/steal',
    PAGE + '?v=2',
    PAGE + '?',
    'https://meowdb.com/api/items',
    'https://meowdb.com/%61pi/items',
    'https://meowdb.com/msclassic/items.json',
    'https://meowdb.com/dump.csv',
    'https://meowdb.com/sitemap.xml',
    'https://meowdb.com/data.zip',
    'https://meowdb.com/robots.txt',
  ];
  for (const address of bad) await refuses(s.client.lookup(address));
  await refuses(s.client.lookup(PAGE, OTHER), 1, /exactly one/);
  assert.strictEqual(s.calls.length, 0);
});

test('normalises the host and drops the fragment', async () => {
  const s = setup();
  const page = await s.client.lookup('https://MEOWDB.com/msclassic/skills/bandit/steal#top');
  assert.strictEqual(page.address, PAGE);
});

test('allows /llms.txt and /llms-full.txt', async () => {
  const s = setup({ respond: () => new Response('NiaDB for machines', { status: 200 }) });
  await s.client.lookup('https://meowdb.com/llms.txt');
  await s.client.lookup('https://meowdb.com/llms-full.txt');
  assert.strictEqual(s.calls.length, 2);
});

test('waits out 10 seconds from the end of the previous request', async () => {
  const s = setup();
  await s.client.lookup(PAGE);
  assert.deepStrictEqual(s.slept, []);
  const endOfFirst = s.clock.t;
  s.clock.t += 3000;
  await s.client.lookup(OTHER);
  assert.deepStrictEqual(s.slept, [7000]);
  assert.strictEqual(s.clock.t - 500 - endOfFirst, 10000);
});

test('a held lock blocks a second request; a stale lock is taken over', async () => {
  const s = setup();
  fs.writeFileSync(path.join(s.stateDir, 'lock'), String(s.clock.t));
  await refuses(s.client.lookup(PAGE), 1, /lock/);
  assert.strictEqual(s.calls.length, 0);
  s.clock.t += 2 * 60 * 1000 + 1;
  await s.client.lookup(PAGE);
  assert.strictEqual(s.calls.length, 1);
  assert.ok(!fs.existsSync(path.join(s.stateDir, 'lock')));
});

test('a repeat within 24 hours comes from the cache, even without approval', async () => {
  const s = setup();
  await s.client.lookup(PAGE);
  const again = await s.client.lookup(PAGE + '#again');
  assert.strictEqual(again.fromCache, true);
  assert.strictEqual(again.title, 'Steal');
  assert.strictEqual(s.calls.length, 1);
  const later = createClient({ fetchImpl: s.calls.push.bind(s.calls), now: () => s.clock.t, env: {}, stateDir: s.stateDir });
  assert.strictEqual((await later.lookup(PAGE)).fromCache, true);
  assert.strictEqual(s.calls.length, 1);
});

for (const status of [429, 403]) {
  test(`a ${status} writes stopped.json and every later request is refused`, async () => {
    const s = setup({ respond: () => new Response('no', { status }) });
    await refuses(s.client.lookup(PAGE), 2, new RegExp(String(status)));
    const stopped = JSON.parse(fs.readFileSync(path.join(s.stateDir, 'stopped.json'), 'utf8'));
    assert.strictEqual(stopped.status, status);
    assert.strictEqual(stopped.address, PAGE);
    assert.ok(stopped.time);
    s.clock.t += 60 * 60 * 1000;
    await refuses(s.client.lookup(OTHER), 1, /stopped/);
    assert.strictEqual(s.calls.length, 1);
  });
}

test('a redirect is reported and not followed', async () => {
  const s = setup({ respond: () => new Response(null, { status: 301, headers: { location: 'https://example.com/' } }) });
  await refuses(s.client.lookup(PAGE), 2, /301/);
  assert.strictEqual(s.calls.length, 1);
});

test('a body over 2 MB is refused', async () => {
  const s = setup({ respond: () => new Response('x'.repeat(2 * 1024 * 1024 + 1), { status: 200 }) });
  await refuses(s.client.lookup(PAGE), 2, /2 MB/);
});

test('the contact appears in no file of the state folder', async () => {
  const s = setup({ respond: (url) => new Response(url === PAGE ? HTML : 'slow down', { status: url === PAGE ? 200 : 429 }) });
  await s.client.lookup(PAGE);
  await refuses(s.client.lookup(OTHER), 2);
  const files = fs.readdirSync(s.stateDir, { recursive: true }).map((f) => path.join(s.stateDir, f));
  const contents = files.filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8'));
  assert.ok(contents.length >= 3);
  for (const c of contents) assert.ok(!c.includes(CONTACT));
});
