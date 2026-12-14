#!/usr/bin/env node
'use strict';
// The Arabian: a polite single-page lookup for NiaDB. Thin command line; the rules live in lib/polite.js.

const os = require('node:os');
const path = require('node:path');
const { createClient, Refusal } = require('./lib/polite');
const { format } = require('./lib/excerpt');

const HELP = `Usage: node lookup.js <one NiaDB page address> [--find <word>] [--markdown]

Prints the page title, its description, a short excerpt (600 characters at most) and a credit to NiaDB.
Rules it keeps: one request per 10 seconds, never in parallel; User-Agent TheArabian/0.1 (ARABIAN_CONTACT);
no query strings, a 24-hour local cache; stops for good on 429/403 until stopped.json is deleted;
single https pages on meowdb.com only, no redirects, no API or data files; excerpts only, always credited;
no contact with the site unless ARABIAN_NIADB_APPROVED=yes.
Exit codes: 0 ok, 1 refused by a rule, 2 stopped by the site or a network error.`;

function parseArgs(argv) {
  const opts = { help: false, markdown: false, find: null, addresses: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--markdown') opts.markdown = true;
    else if (a === '--find') {
      opts.find = argv[++i];
      if (!opts.find) throw new Refusal('--find needs a word.');
    } else if (a.startsWith('-')) throw new Refusal(`Unknown option ${a}.`);
    else opts.addresses.push(a);
  }
  if (!opts.help && opts.addresses.length !== 1) throw new Refusal('Give exactly one page address (single pages only).');
  return opts;
}

async function main(argv) {
  try {
    const opts = parseArgs(argv);
    if (opts.help) {
      console.log(HELP);
      return 0;
    }
    // Only these three variables are read from the environment.
    const env = {
      ARABIAN_CONTACT: process.env.ARABIAN_CONTACT,
      ARABIAN_NIADB_APPROVED: process.env.ARABIAN_NIADB_APPROVED,
    };
    const stateDir = process.env.ARABIAN_STATE_DIR || path.join(os.homedir(), '.the-arabian');
    const client = createClient({ fetchImpl: fetch, env, stateDir });
    const page = await client.lookup(opts.addresses[0]);
    console.log(format(page, page.address, opts));
    return 0;
  } catch (e) {
    console.error(`Refused: ${e.message}`);
    return e instanceof Refusal ? e.exitCode : 2;
  }
}

if (require.main === module) main(process.argv.slice(2)).then((code) => (process.exitCode = code));

module.exports = { parseArgs, main };
