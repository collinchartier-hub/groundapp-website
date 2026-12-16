import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../workers/asc-sync/src/index.js';

async function testEnv() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keys.privateKey));
  let binary = '';
  for (const byte of der) binary += String.fromCharCode(byte);
  const body = btoa(binary).match(/.{1,64}/g).join('\n');
  return {
    ASC_ISSUER_ID: 'test-issuer', ASC_KEY_ID: 'TESTKEY', ASC_PRIVATE_KEY: `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`,
    ASC_APP_ID: '6760352779', SUPABASE_URL: 'https://db.example.test', SUPABASE_SERVICE_ROLE_KEY: 'test-service',
  };
}

// Exercises the real scheduled Worker + ASC orchestration with only remote HTTP
// mocked. A source-text assertion on the prune call would not catch this failure.
test('a failed retention RPC does not prevent the existing App Store sync from saving state', async () => {
  const env = await testEnv();
  const calls = [];
  const originalFetch = globalThis.fetch;
  const originalLog = console.log;
  const originalError = console.error;
  console.log = () => {};
  console.error = () => {};
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method || 'GET' });
    if (url.includes('/rpc/groundapp_usage_prune')) return new Response(JSON.stringify({ message: 'RPC unavailable' }), { status: 500 });
    if (url.includes('/groundapp_asc_state') && init.method === 'POST') return new Response(null, { status: 201 });
    if (url.includes('/groundapp_asc_state')) return new Response(JSON.stringify([{ key: 'requests', value: { appId: env.ASC_APP_ID, ongoing: 'request-1', snapshots: [] } }]), { status: 200 });
    if (url.includes('/v1/analyticsReportRequests/request-1/reports')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
    throw new Error(`Unexpected test URL: ${url}`);
  };
  try {
    await assert.rejects(worker.scheduled({ cron: '0 14 * * *' }, env, {}), /groundapp_usage_prune/);
    const savedAt = calls.findIndex((c) => c.url.includes('/groundapp_asc_state') && c.method === 'POST');
    const pruneAt = calls.findIndex((c) => c.url.includes('/rpc/groundapp_usage_prune'));
    assert.ok(savedAt >= 0, 'Apple sync must persist its state before reporting prune failure');
    assert.ok(pruneAt > savedAt, 'prune failure follows Apple sync, not before it');
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
    console.error = originalError;
  }
});

test('retention still attempts cleanup when App Store sync fails', async () => {
  const env = await testEnv();
  const calls = [];
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  console.error = () => {};
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/rpc/groundapp_usage_prune')) return new Response(null, { status: 204 });
    if (url.includes('/groundapp_asc_state')) return new Response(JSON.stringify({ message: 'database unavailable' }), { status: 500 });
    throw new Error(`Unexpected test URL: ${url}`);
  };
  try {
    await assert.rejects(worker.scheduled({ cron: '0 14 * * *' }, env, {}), /groundapp_asc_state/);
    assert.ok(calls.some((url) => url.includes('/rpc/groundapp_usage_prune')), 'ASC failure must not skip daily retention');
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalError;
  }
});

test('simultaneous App Store and retention failures surface both without masking ASC failure', async () => {
  const env = await testEnv();
  const errors = [];
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  console.error = (...args) => { errors.push(args.join(' ')); };
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes('/rpc/groundapp_usage_prune')) return new Response(JSON.stringify({ message: 'prune unavailable' }), { status: 500 });
    if (url.includes('/groundapp_asc_state')) return new Response(JSON.stringify({ message: 'ASC state unavailable' }), { status: 500 });
    throw new Error(`Unexpected test URL: ${url}`);
  };
  try {
    await assert.rejects(worker.scheduled({ cron: '0 14 * * *' }, env, {}), /groundapp_asc_state/);
    assert.ok(errors.some((message) => message.includes('usage prune failed') && message.includes('groundapp_usage_prune')));
    assert.ok(errors.some((message) => message.includes('scheduled run failed') && message.includes('groundapp_asc_state')));
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalError;
  }
});
