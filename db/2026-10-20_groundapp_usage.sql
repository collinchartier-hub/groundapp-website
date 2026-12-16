-- Additive first-party, explicitly opt-in website usage reporting.
-- Apply to the existing Supabase project BEFORE deploying Pages Functions or the
-- asc-sync retention hook. Requires a migration role able to create tables/functions
-- and grant service_role. No application secrets belong in this file.
-- Only server-side service-role calls may read/write; never expose the service key
-- to browsers. Raw IDs/paths/campaign codes expire after 90 days via the existing
-- daily asc-sync Worker calling groundapp_usage_prune(). No new scheduled resource.
-- These are consented site interactions, NOT all traffic or native app analytics.

create table public.groundapp_usage_pages (
  id uuid primary key,
  session_id uuid not null,
  path text not null check (length(path) between 1 and 120 and path like '/%' and position('?' in path) = 0 and position('#' in path) = 0),
  previous_path text check (length(previous_path) between 1 and 120 and previous_path like '/%' and position('?' in previous_path) = 0 and position('#' in previous_path) = 0),
  source text not null check (source in ('direct','instagram','facebook','youtube','tiktok','google','email','referral','other')),
  medium text not null check (medium in ('direct','social','email','cpc','organic','referral','other')),
  campaign text check (campaign ~ '^[A-Za-z0-9_-]{1,48}$'),
  active_seconds integer not null check (active_seconds between 0 and 86400),
  elapsed_seconds integer not null check (elapsed_seconds between 0 and 86400 and active_seconds <= elapsed_seconds),
  created_at timestamptz not null default now()
);
create index groundapp_usage_pages_created_idx on public.groundapp_usage_pages (created_at, session_id);
create index groundapp_usage_pages_session_idx on public.groundapp_usage_pages (session_id, created_at, id);
alter table public.groundapp_usage_pages enable row level security;
revoke all on table public.groundapp_usage_pages from public, anon, authenticated;
grant select, insert, update, delete on table public.groundapp_usage_pages to service_role;

create table public.groundapp_usage_links (
  id uuid primary key,
  session_id uuid not null,
  path text not null check (length(path) between 1 and 120 and path like '/%' and position('?' in path) = 0 and position('#' in path) = 0),
  target text not null check (length(target) between 1 and 120 and position('?' in target) = 0 and position('#' in target) = 0),
  placement text not null check (placement in ('header','hero','body','footer','navigation','other')),
  created_at timestamptz not null default now()
);
create index groundapp_usage_links_created_idx on public.groundapp_usage_links (created_at, session_id);
create index groundapp_usage_links_session_idx on public.groundapp_usage_links (session_id, created_at);
alter table public.groundapp_usage_links enable row level security;
revoke all on table public.groundapp_usage_links from public, anon, authenticated;
grant select, insert, delete on table public.groundapp_usage_links to service_role;

-- The Pages Function validates the exact public canonical pathname allowlist and
-- event fields before calling this RPC. This second boundary rejects malformed data,
-- but must never be callable by a browser key. Immutable identifying fields cannot
-- change on retry; cumulative active/elapsed totals monotonically increase.
create function public.groundapp_usage_ingest(event jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  inserted uuid;
  uuid_pattern text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';
begin
  if jsonb_typeof(event) is distinct from 'object' or event->>'v' is distinct from '1'
    or event->>'type' not in ('page', 'link')
    or coalesce(event->>'id' ~ uuid_pattern, false) = false
    or coalesce(event->>'session_id' ~ uuid_pattern, false) = false
    or coalesce(event->>'path' ~ '^/[A-Za-z0-9/-]{0,119}$', false) = false
    or event->>'path' like '//%' then
    raise exception 'invalid usage event' using errcode = '22023';
  end if;
  if event->>'type' = 'page' then
    if (select count(*) from jsonb_object_keys(event) as keys(field) where field not in
      ('v','type','id','session_id','path','active_seconds','elapsed_seconds','previous_path','source','medium','campaign')) > 0
      or coalesce(event->>'active_seconds' ~ '^(0|[1-9][0-9]{0,4})$', false) = false
      or coalesce(event->>'elapsed_seconds' ~ '^(0|[1-9][0-9]{0,4})$', false) = false
      or (event->>'active_seconds')::integer > (event->>'elapsed_seconds')::integer
      or (event->>'elapsed_seconds')::integer > 86400
      or (event ? 'previous_path' and (coalesce(event->>'previous_path' ~ '^/[A-Za-z0-9/-]{0,119}$', false) = false or event->>'previous_path' like '//%'))
      or event->>'source' not in ('direct','instagram','facebook','youtube','tiktok','google','email','referral','other')
      or event->>'medium' not in ('direct','social','email','cpc','organic','referral','other')
      or (event ? 'campaign' and (coalesce(event->>'campaign' ~ '^[A-Za-z0-9_-]{1,48}$', false) = false or event->>'campaign' ~ '[0-9]{10,}' or event->>'campaign' ~* '^(gclid|fbclid|msclkid|ttclid|email|phone|user|uid)[_-]')) then
      raise exception 'invalid page event' using errcode = '22023';
    end if;
    insert into public.groundapp_usage_pages
      (id, session_id, path, previous_path, source, medium, campaign, active_seconds, elapsed_seconds)
    values ((event->>'id')::uuid, (event->>'session_id')::uuid, event->>'path', event->>'previous_path',
      event->>'source', event->>'medium', event->>'campaign', (event->>'active_seconds')::integer, (event->>'elapsed_seconds')::integer)
    on conflict (id) do update set
      active_seconds = greatest(public.groundapp_usage_pages.active_seconds, excluded.active_seconds),
      elapsed_seconds = greatest(public.groundapp_usage_pages.elapsed_seconds, excluded.elapsed_seconds)
    where public.groundapp_usage_pages.session_id = excluded.session_id
      and public.groundapp_usage_pages.path = excluded.path
      and public.groundapp_usage_pages.previous_path is not distinct from excluded.previous_path
      and public.groundapp_usage_pages.source = excluded.source
      and public.groundapp_usage_pages.medium = excluded.medium
      and public.groundapp_usage_pages.campaign is not distinct from excluded.campaign
    returning id into inserted;
  else
    if (select count(*) from jsonb_object_keys(event) as keys(field) where field not in
      ('v','type','id','session_id','path','target','placement')) > 0
      or (coalesce(event->>'target' ~ '^/[A-Za-z0-9/-]{0,119}$', false) = false
        and event->>'target' not in ('app_store','external'))
      or event->>'target' like '//%'
      or event->>'placement' not in ('header','hero','body','footer','navigation','other') then
      raise exception 'invalid link event' using errcode = '22023';
    end if;
    insert into public.groundapp_usage_links (id, session_id, path, target, placement)
    values ((event->>'id')::uuid, (event->>'session_id')::uuid, event->>'path', event->>'target', event->>'placement')
    on conflict (id) do nothing
    returning id into inserted;
    if inserted is null then
      select id into inserted from public.groundapp_usage_links
      where id = (event->>'id')::uuid and session_id = (event->>'session_id')::uuid
        and path = event->>'path' and target = event->>'target'
        and placement = event->>'placement';
    end if;
  end if;
  if inserted is null then return jsonb_build_object('accepted', false, 'reason', 'id_conflict'); end if;
  return jsonb_build_object('accepted', true);
end;
$$;
revoke all on function public.groundapp_usage_ingest(jsonb) from public, anon, authenticated;
grant execute on function public.groundapp_usage_ingest(jsonb) to service_role;

-- UTC calendar-day windows, including today; never count a session separately per
-- page/day. Attribute each session once to its first observed page, preferring a
-- landing page (previous_path null) even if a later page arrived first. Links
-- without a page in the window appear in link totals but not source attribution.
create function public.groundapp_usage_report(days integer)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  result jsonb;
begin
  if days is null or days not in (7,30,90) then
    raise exception 'invalid usage window' using errcode = '23514';
  end if;
  with bounds as (
    select date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' - (days - 1) * interval '1 day' as start_at
  ),
  pages_in_window as (
    select p.* from public.groundapp_usage_pages p, bounds b where p.created_at >= b.start_at
  ),
  links_in_window as (
    select l.* from public.groundapp_usage_links l, bounds b where l.created_at >= b.start_at
  ),
  sessions as (select distinct session_id from pages_in_window),
  first_pages as (
    select distinct on (p.session_id) p.session_id, p.source, p.medium, p.campaign
    from public.groundapp_usage_pages p join sessions s using (session_id)
    order by p.session_id, (p.previous_path is null) desc, p.created_at, p.id
  ),
  session_clicks as (
    select l.session_id, count(*)::bigint as clicks from links_in_window l
    where l.target = 'app_store' group by l.session_id
  )
  select jsonb_build_object(
    'summary', jsonb_build_object(
      'sessions', (select count(*) from sessions),
      'pageviews', (select count(*) from pages_in_window),
      'link_clicks', (select count(*) from links_in_window),
      'active_seconds', (select coalesce(sum(active_seconds),0) from pages_in_window),
      'average_active_seconds_per_session', (select coalesce(round(sum(p.active_seconds)::numeric / nullif(count(distinct p.session_id),0),1),0) from pages_in_window p)
    ),
    'pages', coalesce((select jsonb_agg(to_jsonb(x) order by x.pageviews desc, x.path) from (
      select path, count(*)::bigint as pageviews, sum(active_seconds)::bigint as active_seconds,
        round(sum(active_seconds)::numeric / count(*),1) as average_active_seconds
      from pages_in_window group by path order by pageviews desc, path limit 20
    ) x), '[]'::jsonb),
    'journeys', coalesce((select jsonb_agg(to_jsonb(x) order by x.transitions desc, x."from", x."to") from (
      select previous_path as "from", path as "to", count(*)::bigint as transitions
      from pages_in_window where previous_path is not null
      group by previous_path, path order by transitions desc, previous_path, path limit 20
    ) x), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(to_jsonb(x) order by x.sessions desc, x.source, x.medium, x.campaign nulls first) from (
      select f.source, f.medium, f.campaign, count(*)::bigint as sessions,
        coalesce(sum(c.clicks),0)::bigint as app_store_clicks
      from first_pages f left join session_clicks c using (session_id)
      group by f.source, f.medium, f.campaign
      order by sessions desc, f.source, f.medium, f.campaign nulls first limit 20
    ) x), '[]'::jsonb),
    'links', coalesce((select jsonb_agg(to_jsonb(x) order by x.clicks desc, x.path, x.target, x.placement) from (
      select path, target, placement, count(*)::bigint as clicks
      from links_in_window group by path, target, placement
      order by clicks desc, path, target, placement limit 20
    ) x), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.groundapp_usage_report(integer) from public, anon, authenticated;
grant execute on function public.groundapp_usage_report(integer) to service_role;

-- Called once per run through the EXISTING daily asc-sync scheduled Worker.
-- Raw pages and links aged beyond 90 * 24 hours are deleted; no individual
-- session/page data is returned or logged. The report only queries retained data.
create function public.groundapp_usage_prune()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.groundapp_usage_links where created_at < now() - interval '90 days';
  delete from public.groundapp_usage_pages where created_at < now() - interval '90 days';
end;
$$;
revoke all on function public.groundapp_usage_prune() from public, anon, authenticated;
grant execute on function public.groundapp_usage_prune() to service_role;
