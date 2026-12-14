'use strict';
// The rule-keeping client. Every rule NiaDB asks of tools is enforced here,
// before and around the one request this tool may make per run.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { toPage, CREDIT_NAME } = require('./excerpt');

const ALLOWED_HOSTS = ['meowdb.com', 'www.meowdb.com'];
const USER_AGENT_NAME = 'TheArabian/0.1';
const MIN_GAP_MS = 10 * 1000; // rule 1: from the end of one request to the start of the next
const LOCK_STALE_MS = 2 * 60 * 1000;
const CACHE_MS = 24 * 60 * 60 * 1000; // rule 3
const TIMEOUT_MS = 20 * 1000;
const MAX_BYTES = 2 * 1024 * 1024;
const DATA_FILE = /\.(json|csv|xml|zip|gz|sql|txt)$/;
const MACHINE_FILES = ['/llms.txt', '/llms-full.txt']; // offered by the site to machines

// A refusal by a rule (exit code 1) or a stop by the site / network (exit code 2).
class Refusal extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

// Rules 3 and 5: one canonical https address on an allowed host, no query, no API or data file.
function normalise(address) {
  if (typeof address !== 'string') throw new Refusal('Give exactly one page address.');
  let u;
  try {
    u = new URL(address);
  } catch {
    throw new Refusal('That is not a valid address.');
  }
  if (u.protocol !== 'https:') throw new Refusal('Only https addresses are allowed.');
  if (u.search || address.split('#')[0].includes('?')) {
    throw new Refusal('Addresses with a query string are refused (no cache-skipping).');
  }
  if (u.username || u.password || u.port) throw new Refusal('Addresses with a user, password or port are refused.');
  const host = u.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.includes(host)) throw new Refusal(`Host ${host} is not on the allow-list.`);
  let p;
  try {
    p = decodeURIComponent(u.pathname).toLowerCase();
  } catch {
    throw new Refusal('That address has a malformed path.');
  }
  if (p.includes('/api/')) throw new Refusal('API addresses are refused.');
  if (DATA_FILE.test(p) && !MACHINE_FILES.includes(p)) throw new Refusal('Data-file addresses are refused.');
  return `https://${host}${u.pathname}`;
}

function createClient({ fetchImpl, now = Date.now, sleep = defaultSleep, env = {}, stateDir }) {
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl is required');
  if (!stateDir) throw new Error('stateDir is required');
  const file = (...parts) => path.join(stateDir, ...parts);
  const readJson = (f) => {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      return null;
    }
  };
  const writeJson = (f, value) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(value, null, 2));
  };

  // Rule 1: a lock file created with the exclusive flag; one request at a time, across runs.
  function acquireLock() {
    fs.mkdirSync(stateDir, { recursive: true });
    const lock = file('lock');
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        fs.writeFileSync(lock, String(now()), { flag: 'wx' });
        return () => fs.rmSync(lock, { force: true });
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const since = Number(fs.readFileSync(lock, 'utf8')) || 0;
        if (attempt > 0 || now() - since <= LOCK_STALE_MS) {
          throw new Refusal('Another request is in progress (lock held). Try again later.');
        }
        fs.rmSync(lock, { force: true }); // stale: older than 2 minutes, take it over
      }
    }
    throw new Refusal('Could not take the lock.');
  }

  // Rule 2: the User-Agent names the tool and its owner's contact, from the environment only.
  function userAgent() {
    const contact = (env.ARABIAN_CONTACT || '').trim();
    if (!contact) throw new Refusal('ARABIAN_CONTACT is not set: the tool will not contact the site without a way to reach its owner.');
    if (/[\x00-\x1f\x7f]/.test(contact)) throw new Refusal('ARABIAN_CONTACT contains control characters.');
    return `${USER_AGENT_NAME} (${contact})`;
  }

  async function lookup(...args) {
    if (args.length !== 1) throw new Refusal('Give exactly one page address.'); // rule 5
    const address = normalise(args[0]);
    const cacheFile = file('cache', crypto.createHash('sha256').update(address).digest('hex') + '.json');

    // Rule 3: a repeat within 24 hours is answered from the private cache, with no request.
    const cached = readJson(cacheFile);
    if (cached && cached.address === address && now() - cached.savedAt < CACHE_MS) {
      return { address, fromCache: true, ...cached.page };
    }

    // Rule 7: no contact with the site until NiaDB has given permission.
    if (env.ARABIAN_NIADB_APPROVED !== 'yes') {
      throw new Refusal('Permission from NiaDB has been asked for and not yet given, so the tool will not contact the site. (Set ARABIAN_NIADB_APPROVED=yes only once it is granted.)');
    }
    const ua = userAgent();
    const release = acquireLock();
    try {
      // Rule 4: once stopped by the site, refuse until a person deletes stopped.json.
      if (fs.existsSync(file('stopped.json'))) {
        throw new Refusal(`The site stopped this tool earlier. Read and delete ${file('stopped.json')} to continue.`);
      }
      // Rule 1: wait out 10 seconds from the end of the previous request.
      const last = readJson(file('last-request.json'));
      const wait = last ? last.endedAt + MIN_GAP_MS - now() : 0;
      if (wait > 0) await sleep(wait);

      let res, body;
      try {
        res = await fetchImpl(address, {
          redirect: 'manual', // rule 5: never follow redirects
          headers: { 'User-Agent': ua, Accept: 'text/html, text/plain' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status === 429 || res.status === 403) {
          writeJson(file('stopped.json'), { time: new Date(now()).toISOString(), status: res.status, address });
          throw new Refusal(`The site answered ${res.status}. Stopped; no retry. Every later request is refused until a person deletes stopped.json.`, 2);
        }
        if (res.status >= 300 && res.status < 400) throw new Refusal(`The site answered ${res.status} (a redirect). Not followed; stopped.`, 2);
        if (!res.ok) throw new Refusal(`The site answered ${res.status}. Stopped; no retry.`, 2);
        body = await readCapped(res);
      } catch (e) {
        if (e instanceof Refusal) throw e;
        throw new Refusal(`Network error: ${e.message}. No retry.`, 2);
      } finally {
        writeJson(file('last-request.json'), { endedAt: now() });
        if (res && body === undefined && res.body && !res.bodyUsed) res.body.cancel().catch(() => {});
      }
      const page = toPage(body);
      writeJson(cacheFile, { address, savedAt: now(), page });
      return { address, fromCache: false, ...page };
    } finally {
      release();
    }
  }

  return { lookup };
}

// Refuses bodies over 2 MB without reading past the limit.
async function readCapped(res) {
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Refusal('The page is larger than 2 MB; refused.', 2);
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Refusal('The page is larger than 2 MB; refused.', 2);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = { createClient, normalise, Refusal, ALLOWED_HOSTS, CREDIT_NAME, MIN_GAP_MS, USER_AGENT_NAME };
