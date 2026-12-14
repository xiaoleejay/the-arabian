'use strict';
// HTML to title / description / excerpt, with no dependencies.
// The excerpt caps here are what make it impossible to print a whole page.

const CREDIT_NAME = 'NiaDB'; // every fact shown is credited to this site
const EXCERPT_CAP = 600; // characters of page text, at most, per output
const LINE_CAP = 200; // characters for the title and the description
const FIND_LINES = 5; // lines shown with --find
const STORED_TEXT_CAP = 200000; // readable text kept in the private cache

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    const known = ENTITIES[name.toLowerCase()];
    return known === undefined ? whole : known;
  });
}

// Remove control characters (so a page cannot send terminal escape codes) and collapse spaces.
function clean(s) {
  return s.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ').replace(/[ \t ]+/g, ' ').trim();
}

function htmlToText(html) {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(br|p|div|li|tr|h[1-6]|section|article|header|footer|table|ul|ol)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  return decodeEntities(text)
    .split('\n')
    .map(clean)
    .filter(Boolean)
    .join('\n');
}

function findDescription(html) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (!/\bname\s*=\s*["']?description["']?/i.test(tag)) continue;
    const m = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (m) return clean(decodeEntities(m[1] !== undefined ? m[1] : m[2]));
  }
  return '';
}

// Turns a fetched body into the small record that is cached and shown.
function toPage(html) {
  const t = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const body = html.replace(/<head\b[\s\S]*?<\/head>/i, ' ');
  return {
    title: t ? clean(decodeEntities(t[1])) : '',
    description: findDescription(html),
    text: htmlToText(body).slice(0, STORED_TEXT_CAP),
  };
}

function cap(s, n) {
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}

// The only way page content reaches the output. Every part is capped.
function format(page, address, { find, markdown } = {}) {
  const lines = [];
  if (page.title) lines.push(cap(page.title, LINE_CAP));
  if (page.description) lines.push(cap(page.description, LINE_CAP));
  let excerpt;
  if (find) {
    const word = find.toLowerCase();
    const hits = page.text.split('\n').filter((l) => l.toLowerCase().includes(word)).slice(0, FIND_LINES);
    excerpt = hits.length ? cap(hits.join('\n'), EXCERPT_CAP) : `(no line contains "${cap(find, 50)}")`;
  } else {
    excerpt = cap(page.text.replace(/\n/g, ' '), EXCERPT_CAP);
  }
  if (excerpt) lines.push('', excerpt);
  lines.push('', creditLine(address, markdown));
  return lines.join('\n');
}

function creditLine(address, markdown) {
  return markdown ? `Source: [${CREDIT_NAME}](${address})` : `Source: ${CREDIT_NAME}, ${address}`;
}

module.exports = { htmlToText, decodeEntities, toPage, format, creditLine, CREDIT_NAME, EXCERPT_CAP };
