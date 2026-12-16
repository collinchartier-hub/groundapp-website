import { isPublicPath } from './usage-routes.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCES = new Set(['direct', 'instagram', 'facebook', 'youtube', 'tiktok', 'google', 'email', 'referral', 'other']);
const MEDIA = new Set(['direct', 'social', 'email', 'cpc', 'organic', 'referral', 'other']);
const PLACEMENTS = new Set(['header', 'hero', 'body', 'footer', 'navigation', 'other']);
const PAGE_FIELDS = new Set(['v', 'type', 'id', 'session_id', 'path', 'active_seconds', 'elapsed_seconds', 'previous_path', 'source', 'medium', 'campaign']);
const LINK_FIELDS = new Set(['v', 'type', 'id', 'session_id', 'path', 'target', 'placement']);
const CAMPAIGN = /^[a-zA-Z0-9_-]{1,48}$/;

// Never normalize unknown values into safe-looking data; reject extra keys before DB storage.
export function validateUsageEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || event.v !== 1 || !['page', 'link'].includes(event.type)) return null;
  const fields = event.type === 'page' ? PAGE_FIELDS : LINK_FIELDS;
  if (Object.keys(event).some((key) => !fields.has(key))) return null;
  if (!UUID.test(event.id) || !UUID.test(event.session_id) || !isPublicPath(event.path)) return null;

  if (event.type === 'link') {
    if (!isPublicPath(event.target) && event.target !== 'app_store' && event.target !== 'external') return null;
    if (!PLACEMENTS.has(event.placement)) return null;
    return { v: 1, type: 'link', id: event.id, session_id: event.session_id, path: event.path, target: event.target, placement: event.placement };
  }

  const { active_seconds: active, elapsed_seconds: elapsed } = event;
  if (!Number.isSafeInteger(active) || !Number.isSafeInteger(elapsed) || active < 0 || elapsed > 86400 || active > elapsed) return null;
  if (Object.hasOwn(event, 'previous_path') && !isPublicPath(event.previous_path)) return null;
  if (!SOURCES.has(event.source) || !MEDIA.has(event.medium)) return null;
  if (Object.hasOwn(event, 'campaign') && (!CAMPAIGN.test(event.campaign) || /\d{10,}/.test(event.campaign) || /^(?:gclid|fbclid|msclkid|ttclid|email|phone|user|uid)[_-]/i.test(event.campaign))) return null;
  const clean = { v: 1, type: 'page', id: event.id, session_id: event.session_id, path: event.path,
    active_seconds: active, elapsed_seconds: elapsed };
  if (Object.hasOwn(event, 'previous_path')) clean.previous_path = event.previous_path;
  clean.source = event.source;
  clean.medium = event.medium;
  if (Object.hasOwn(event, 'campaign')) clean.campaign = event.campaign;
  return clean;
}
