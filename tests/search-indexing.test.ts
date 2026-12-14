import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import config from '../next.config';
import robots from '../src/app/robots';
import sitemap from '../src/app/sitemap';
import { PRIVATE_SEARCH_HEADER, PRIVATE_SEARCH_ROUTES } from '../src/lib/search-indexing';

test('application responses declare noindex even for redirects, downloads and APIs', async () => {
  const rules = await config.headers!();
  for (const source of PRIVATE_SEARCH_ROUTES) {
    assert.ok(rules.some(rule => rule.source === source && rule.headers.some(header =>
      header.key === 'X-Robots-Tag' && header.value === PRIVATE_SEARCH_HEADER)), source);
  }
});

test('crawlers can read noindex and sitemap only advertises marketing content', () => {
  const rules = robots().rules;
  assert.ok(Array.isArray(rules));
  assert.equal(rules[0].disallow, undefined);
  const paths = sitemap().map(entry => new URL(entry.url).pathname);
  for (const path of paths) {
    assert.doesNotMatch(path, /^\/(e|events|guest|client|team|invite|unsubscribe|api|uploads|login|signup|dashboard|settings)(\/|$)/);
  }
  assert.ok(paths.includes('/how-it-works'));
});

test('only the marketing layout opts into indexing, including future application pages', async () => {
  const root = await readFile('src/app/layout.tsx', 'utf8');
  const marketing = await readFile('src/app/(marketing)/layout.tsx', 'utf8');
  assert.match(root, /robots: PRIVATE_PAGE_ROBOTS/);
  assert.match(marketing, /robots: MARKETING_PAGE_ROBOTS/);
});

// Same semantics as Next's header `source` patterns for the shapes used in PRIVATE_SEARCH_ROUTES:
// `/x/:path*` matches `/x` and anything below it.
function routeMatches(source: string, pathname: string) {
  const pattern = source
    .split(/(\/:path\*)/)
    .map(part => part === '/:path*' ? '(?:/.*)?' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('');
  return new RegExp(`^${pattern}$`).test(pathname);
}

test('no page in the sitemap is sent with a noindex header', () => {
  assert.ok(routeMatches('/settings/:path*', '/settings'));
  assert.ok(routeMatches('/settings/:path*', '/settings/team'));
  assert.ok(!routeMatches('/settings/:path*', '/settings-x'));
  const paths = sitemap().map(entry => new URL(entry.url).pathname);
  assert.ok(paths.includes('/templates'));
  for (const path of paths) {
    for (const source of PRIVATE_SEARCH_ROUTES) assert.ok(!routeMatches(source, path), `${source} hides ${path}`);
  }
});

test('the public templates gallery is indexable', async () => {
  const rules = await config.headers!();
  const noindex = rules.filter(rule => rule.headers.some(header => header.key === 'X-Robots-Tag'));
  for (const rule of noindex) assert.ok(!routeMatches(rule.source, '/templates'), rule.source);
  // The only page under /templates is the marketing gallery, which inherits MARKETING_PAGE_ROBOTS.
  const { readdir } = await import('node:fs/promises');
  const entries = await readdir('src/app/(marketing)/templates', { withFileTypes: true });
  assert.deepEqual(entries.map(entry => entry.name), ['page.tsx']);
});
