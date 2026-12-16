import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { PUBLIC_PATHS, isPublicPath } from '../lib/usage-routes.js';
import { validateUsageEvent } from '../lib/usage.js';
import { onRequestPost as ingest } from '../functions/api/usage.js';
import { onRequestGet as report } from '../functions/api/admin/usage.js';

import { pruneUsage } from '../workers/asc-sync/src/index.js';
const ID = '61e1f33d-e820-49a8-8703-a843e133bb11';
const SESSION = 'a4872028-e47d-49b2-90d8-25baf65e4a12';
const env = { SUPABASE_URL: 'https://db.example.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service', DEV_ADMIN_BYPASS: '1' };
const page = { v: 1, type: 'page', id: ID, session_id: SESSION, path: '/', active_seconds: 5, elapsed_seconds: 10, source: 'direct', medium: 'direct' };
const link = { v: 1, type: 'link', id: ID, session_id: SESSION, path: '/', target: 'app_store', placement: 'hero' };
let originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
function request(event = page, { origin = 'https://groundapp.live', headers = {}, body } = {}) {
  return new Request('https://groundapp.live/api/usage', { method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: body ?? JSON.stringify(event) });
}
function captureDb(result = null, status = 200) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    return new Response(result === null ? '' : JSON.stringify(result), { status });
  };
  return calls;
}

test('only actual canonical site paths are public, never admin, query or redirect aliases', () => {
  assert.deepEqual(PUBLIC_PATHS, ['/', '/about', '/privacy', '/terms', '/blog/', '/blog/breathing-techniques-for-anxiety/', '/blog/future-of-breathwork-tech/', '/blog/nervous-system-regulation-explained/', '/blog/science-of-breathwork/', '/blog/why-i-built-groundapp/', '/atlas/alternate-nostril/', '/atlas/coherence/', '/atlas/three-part-breath/']);
  for (const path of PUBLIC_PATHS) assert.equal(isPublicPath(path), true, path);
  for (const path of ['/admin', '/404', '/api/tap', '/unsubscribe', '/about?email=a@b.com', '/blog/unknown/', '/blog', '/about.html', '//about', '/%61bout']) assert.equal(isPublicPath(path), false, path);
});
test('valid page and link events retain only contract fields', () => {
  assert.deepEqual(validateUsageEvent(page), page);
  assert.deepEqual(validateUsageEvent({ ...page, previous_path: '/about', campaign: 'bio_2026' }), { ...page, previous_path: '/about', campaign: 'bio_2026' });
  assert.deepEqual(validateUsageEvent(link), link);
  assert.deepEqual(validateUsageEvent({ ...link, target: '/blog/' }).target, '/blog/');
});
test('rejects identifiers, hidden fields, sensitive campaigns, unknown paths, and impossible time', () => {
  for (const value of [
    { ...page, email: 'a@example.com' }, { ...page, id: 'not-a-uuid' }, { ...page, session_id: 'not-a-uuid' },
    { ...page, path: '/admin' }, { ...page, previous_path: '/anything' }, { ...page, source: 'mailto:a@example.com' },
    { ...page, active_seconds: -1 }, { ...page, active_seconds: 11 }, { ...page, active_seconds: 0.5 },
    { ...page, elapsed_seconds: 86401 }, { ...page, campaign: 'person@example.com' },
    { ...page, campaign: '123456789012345' }, { ...page, campaign: 'gclid_1234' },
    { ...link, target: 'https://evil.example/?email=secret' }, { ...link, placement: 'mailto' },
    { ...link, active_seconds: 1 }, { ...page, v: 2 }, null, [],
  ]) assert.equal(validateUsageEvent(value), null, JSON.stringify(value));
});
test('POST rejects missing or wrong origin, privacy signals and cross-site fetch metadata without DB calls', async () => {
  const calls = captureDb();
  for (const req of [request(page, { origin: 'https://evil.example' }), request(page, { origin: '' }), request(page, { headers: { 'sec-gpc': '1' } }), request(page, { headers: { dnt: '1' } }), request(page, { headers: { 'sec-fetch-site': 'cross-site' } })]) {
    assert.equal((await ingest({ request: req, env })).status, 403);
  }
  assert.equal(calls.length, 0);
});
test('POST bounds body and content type before persistence', async () => {
  const calls = captureDb();
  for (const req of [request(page, { headers: { 'content-type': 'text/plain' } }), request(page, { body: '{oops' }), request({ ...page, secret: 's' })]) assert.equal((await ingest({ request: req, env })).status, 400);
  assert.equal((await ingest({ request: request(page, { body: 'x'.repeat(4097) }), env })).status, 413);
  assert.equal(calls.length, 0);
});
test('POST returns 204 only after service-role RPC confirms storage, preserving immutable original fields in payload', async () => {
  const calls = captureDb({ accepted: true });
  assert.equal((await ingest({ request: request(page), env })).status, 204);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://db.example.test/rest/v1/rpc/groundapp_usage_ingest');
  assert.equal(calls[0].headers.apikey, 'test-service');
  assert.deepEqual(calls[0].body, { event: page });
});
test('POST never reports success when database is missing, fails, or rejects an ID collision', async () => {
  assert.equal((await ingest({ request: request(), env: {} })).status, 503);
  captureDb(null, 500);
  assert.equal((await ingest({ request: request(), env })).status, 503);
  captureDb(null, 200);
  assert.equal((await ingest({ request: request(), env })).status, 503);
  captureDb({ accepted: false, reason: 'id_conflict' });
  assert.equal((await ingest({ request: request(), env })).status, 400);
});
test('admin endpoint requires Access, allows only 7/30/90 and returns exact aggregate shape', async () => {
  const calls = captureDb({ summary: { sessions: 0, pageviews: 0, link_clicks: 0, active_seconds: 0, average_active_seconds_per_session: 0 }, pages: [], journeys: [], sources: [], links: [] });
  const admin = (days, envOverride = env) => report({ request: new Request(`http://localhost/api/admin/usage${days ? `?days=${days}` : ''}`), env: envOverride });
  assert.equal((await admin('30', { ...env, DEV_ADMIN_BYPASS: undefined })).status, 503);
  assert.equal((await admin('7')).status, 200);
  const res = await admin('90');
  const data = await res.json();
  assert.deepEqual(Object.keys(data), ['ok', 'days', 'generated_at', 'summary', 'pages', 'journeys', 'sources', 'links']);
  assert.deepEqual(data.summary, { sessions: 0, pageviews: 0, link_clicks: 0, active_seconds: 0, average_active_seconds_per_session: 0 });
  assert.deepEqual(calls.map((c) => c.body), [{ days: 7 }, { days: 90 }]);
  assert.equal((await admin('365')).status, 400);
  assert.equal((await admin('7&x=secret')).status, 400);
  assert.equal(calls.length, 2);
});
test('admin storage failure is not converted into empty success', async () => {
  captureDb(null, 500);
  const res = await report({ request: new Request('http://localhost/api/admin/usage?days=30'), env });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).ok, false);
});

test('scheduled sync retention invokes service-role pruning and surfaces failures', async () => {
  const calls = [];
  await pruneUsage({ req: async (path, options) => { calls.push({ path, options }); } });
  assert.deepEqual(calls, [{ path: 'rpc/groundapp_usage_prune', options: { method: 'POST', body: {} } }]);
  await assert.rejects(pruneUsage({ req: async () => { throw new Error('storage unavailable'); } }), /storage unavailable/);
});
