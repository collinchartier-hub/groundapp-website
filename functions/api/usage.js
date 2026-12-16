// Consent-only first-party website events. Never log or retain request bodies, IPs,
// user agents, URLs, referrer paths, or rejected data. Cloudflare's existing
// aggregate beacon and /api/tap remain independent of this endpoint.
import { json, supabase } from '../../lib/util.js';
import { validateUsageEvent } from '../../lib/usage.js';

const MAX_BYTES = 4096;
const noContent = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

function trustedOrigin(request) {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  if (!origin || origin !== url.origin) return false;
  if (url.origin === 'https://groundapp.live' || url.origin === 'https://www.groundapp.live') return true;
  if (url.protocol === 'https:' && /^(?:[a-z0-9-]+\.)?groundapp\.pages\.dev$/.test(url.hostname)) return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
}

// Bound the STREAM, not only Content-Length (which clients control). Never copy
// more than 4096 bytes into memory even when the header is absent or false.
async function boundedJson(request) {
  const length = request.headers.get('content-length');
  if (length && /^\d+$/.test(length) && Number(length) > MAX_BYTES) return { tooLarge: true };
  if (!request.body) return { invalid: true };
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return { tooLarge: true };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { event: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    return { invalid: true };
  } finally {
    reader.releaseLock();
  }
}

export async function onRequestPost({ request, env }) {
  const headers = request.headers;
  if (!trustedOrigin(request) || headers.get('sec-gpc') === '1' || headers.get('dnt') === '1'
    || (headers.has('sec-fetch-site') && headers.get('sec-fetch-site') !== 'same-origin')) {
    return json({ ok: false, error: 'forbidden' }, 403);
  }
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(headers.get('content-type') || '')) return json({ ok: false, error: 'invalid_event' }, 400);
  const { tooLarge, event: raw } = await boundedJson(request);
  if (tooLarge) return json({ ok: false, error: 'too_large' }, 413);
  const event = validateUsageEvent(raw);
  if (!event) return json({ ok: false, error: 'invalid_event' }, 400);
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ ok: false, error: 'storage_unavailable' }, 503);
  try {
    const db = await supabase(env, 'rpc/groundapp_usage_ingest', { method: 'POST', body: { event } });
    if (!db.ok) {
      // A DB-side validation rejection is an invalid event, not a storage outage.
      if (db.data?.code === '22023' || db.data?.code === '23514') return json({ ok: false, error: 'invalid_event' }, 400);
      console.error('usage ingest storage failed', db.status);
      return json({ ok: false, error: 'storage_unavailable' }, 503);
    }
    if (db.data?.accepted === false && db.data.reason === 'id_conflict') return json({ ok: false, error: 'invalid_event' }, 400);
    if (db.data?.accepted !== true) return json({ ok: false, error: 'storage_unavailable' }, 503);
    return noContent();
  } catch {
    console.error('usage ingest storage unavailable');
    return json({ ok: false, error: 'storage_unavailable' }, 503);
  }
}

export function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
