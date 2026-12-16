// GET /api/admin/usage?days=7|30|90. Distinct from existing summary endpoint:
// consented first-party browser subset only; no raw session rows leave the DB.
import { json, supabase } from '../../../lib/util.js';
import { requireAdmin } from '../../../lib/access.js';

export async function onRequestGet({ request, env }) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((key) => key !== 'days') || params.getAll('days').length > 1) return json({ ok: false, error: 'invalid_days' }, 400);
  const days = params.has('days') ? Number(params.get('days')) : 30;
  if (![7, 30, 90].includes(days) || (params.has('days') && String(days) !== params.get('days'))) return json({ ok: false, error: 'invalid_days' }, 400);
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ ok: false, error: 'storage_unavailable' }, 503);

  try {
    const db = await supabase(env, 'rpc/groundapp_usage_report', { method: 'POST', body: { days } });
    if (!db.ok || !db.data || !db.data.summary || !Array.isArray(db.data.pages)
      || !Array.isArray(db.data.journeys) || !Array.isArray(db.data.sources) || !Array.isArray(db.data.links)) {
      console.error('admin usage query failed', db.status);
      return json({ ok: false, error: 'storage_unavailable' }, 503);
    }
    const { summary, pages, journeys, sources, links } = db.data;
    return json({ ok: true, days, generated_at: new Date().toISOString(), summary, pages, journeys, sources, links });
  } catch {
    console.error('admin usage storage unavailable');
    return json({ ok: false, error: 'storage_unavailable' }, 503);
  }
}

export function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
