# The Arabian

The Arabian is a private helper for one MapleStory Classic player. This repository is its lookup tool: given one
NiaDB page address, it fetches that one page and prints a short, credited excerpt.

## Credit

Every game fact this tool shows comes from [NiaDB](https://meowdb.com) (its MapleStory Classic section,
https://meowdb.com/msclassic). Each output ends with a credit line linking the exact page it was taken from.

## The rules it keeps

These are enforced in code, not just written down. The tests in `test/` check each one.

1. **One request every 10 seconds, one at a time.** A lock file (created with the exclusive flag) stops parallel
   requests, also across separate runs; the 10 seconds are measured from the end of the previous request.
   `lib/polite.js`: `acquireLock` and the wait in `lookup`.
2. **A User-Agent that names the tool and its owner:** `TheArabian/0.1 (<contact>)`, with the contact read from
   `ARABIAN_CONTACT`. Without it the tool refuses to make a request. The contact is never stored or printed.
   `lib/polite.js`: `userAgent`.
3. **The same address for the same question.** Addresses are normalised (https, lower-case host, no fragment) and
   any query string is refused. A repeat within 24 hours is answered from a private local cache with no request.
   `lib/polite.js`: `normalise` and the cache check in `lookup`.
4. **Stop on 429 or 403.** The tool writes `stopped.json` and refuses every later request until a person deletes
   that file. Nothing is ever retried. `lib/polite.js`: `lookup`.
5. **Single pages only.** One address per run, links in a page are never followed, redirects are not followed,
   only `meowdb.com` and `www.meowdb.com` are allowed, and API (`/api/`) and data-file addresses (`.json`, `.csv`,
   `.xml`, `.zip`, `.gz`, `.sql`, `.txt`) are refused, except `/llms.txt` and `/llms-full.txt`, which the site
   offers to machines. Bodies over 2 MB are refused. `lib/polite.js`: `normalise`, `lookup`, `readCapped`;
   `lookup.js`: `parseArgs`.
6. **Excerpts only, with credit.** Output is the page title, its description and at most 600 characters of text
   (or, with `--find`, at most 5 matching lines within the same cap), then `Source: NiaDB, <page address>`.
   There is no way to print a whole page. `lib/excerpt.js`: `format` and `creditLine`.
7. **Permission first.** The tool will not contact the site unless `ARABIAN_NIADB_APPROVED` is `yes`.
   `lib/polite.js`: `lookup`.

## Status

Permission has been requested from NiaDB. Until it is granted, the tool refuses to contact the site.

## What it is not

Not a crawler. Not an API or data-file reader. Not a mirror: it republishes nothing. Not a mobile app. No accounts.
No game automation.

## Use

Node 20 or newer, no dependencies. Two environment variables:

- `ARABIAN_CONTACT`: how the site can reach the tool's owner (put in the User-Agent).
- `ARABIAN_NIADB_APPROVED`: set to `yes` only once NiaDB has given permission.

Optional: `ARABIAN_STATE_DIR` for the state folder (default `.the-arabian` in the home folder).

```
node lookup.js https://meowdb.com/msclassic/skills/bandit/steal
node lookup.js https://meowdb.com/msclassic/skills/bandit/steal --find mastery --markdown
```

Exit codes: 0 ok, 1 refused by a rule, 2 stopped by the site or a network error.

## Tests

```
node --test
```

All tests run offline: fetch is a fake, the clock is a fake and the state folder is a temporary one; no socket is opened.

## Contact

Open an issue on this repository.
