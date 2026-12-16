-- Run AFTER the additive usage migration on a disposable/local Postgres database,
-- with sufficient privileges to set roles. Transaction rolls back all fixture data.
begin;
do $test$
declare
  first_id uuid := '61e1f33d-e820-49a8-8703-a843e133bb11';
  second_id uuid := '77a0e036-1af4-4e2e-801d-2c8588876610';
  sid uuid := 'a4872028-e47d-49b2-90d8-25baf65e4a12';
  click_id uuid := '77a0e036-1af4-4e2e-801d-2c8588876611';
  result jsonb;
begin
  if has_table_privilege('anon', 'public.groundapp_usage_pages', 'select')
    or has_table_privilege('authenticated', 'public.groundapp_usage_links', 'insert')
    or has_function_privilege('anon', 'public.groundapp_usage_ingest(jsonb)', 'execute')
    or has_function_privilege('authenticated', 'public.groundapp_usage_report(integer)', 'execute')
    or has_function_privilege('anon', 'public.groundapp_usage_prune()', 'execute') then
    raise exception 'usage data and RPC must not be public';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.groundapp_usage_pages'::regclass)
    or not (select relrowsecurity from pg_class where oid = 'public.groundapp_usage_links'::regclass) then
    raise exception 'usage tables need RLS';
  end if;

  result := public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','page','id',first_id,'session_id',sid,'path','/', 'active_seconds',10,'elapsed_seconds',20,'source','instagram','medium','social','campaign','bio_2026'));
  if result <> '{"accepted":true}'::jsonb then raise exception 'first page insert failed: %', result; end if;
  perform public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','page','id',first_id,'session_id',sid,'path','/', 'active_seconds',5,'elapsed_seconds',15,'source','instagram','medium','social','campaign','bio_2026'));
  perform public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','page','id',first_id,'session_id',sid,'path','/', 'active_seconds',14,'elapsed_seconds',25,'source','instagram','medium','social','campaign','bio_2026'));
  result := public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','page','id',first_id,'session_id',sid,'path','/about', 'active_seconds',30,'elapsed_seconds',30,'source','other','medium','other'));
  if result->>'reason' <> 'id_conflict' then raise exception 'a stable page ID changed its path'; end if;
  result := public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','page','id',first_id,'session_id',gen_random_uuid(),'path','/', 'active_seconds',30,'elapsed_seconds',30,'source','other','medium','other'));
  if result->>'reason' <> 'id_conflict' then raise exception 'a stable page ID changed its session'; end if;
  result := public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','page','id',first_id,'session_id',sid,'path','/', 'active_seconds',30,'elapsed_seconds',30,'source','google','medium','social','campaign','bio_2026'));
  if result->>'reason' <> 'id_conflict' then raise exception 'a stable page ID changed its attribution'; end if;
  if (select active_seconds from public.groundapp_usage_pages where id = first_id) <> 14
    or (select elapsed_seconds from public.groundapp_usage_pages where id = first_id) <> 25
    or (select source from public.groundapp_usage_pages where id = first_id) <> 'instagram' then raise exception 'page max/immutable fields broken'; end if;

  perform public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','page','id',second_id,'session_id',sid,'path','/about','previous_path','/','active_seconds',6,'elapsed_seconds',9,'source','google','medium','organic'));
  perform public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','link','id',click_id,'session_id',sid,'path','/about','target','app_store','placement','hero'));
  perform public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','link','id',click_id,'session_id',sid,'path','/about','target','app_store','placement','hero'));
  result := public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','link','id',click_id,'session_id',sid,'path','/about','target','external','placement','other'));
  if result->>'reason' <> 'id_conflict' then raise exception 'click id mutated'; end if;
  result := public.groundapp_usage_report(7);
  if (result #>> '{summary,sessions}')::int <> 1 or (result #>> '{summary,pageviews}')::int <> 2
    or (result #>> '{summary,active_seconds}')::int <> 20
    or (result #>> '{summary,average_active_seconds_per_session}')::numeric <> 20
    or (result #>> '{summary,link_clicks}')::int <> 1 then raise exception 'summary denominator/dedup wrong: %', result; end if;
  if result #>> '{pages,0,path}' <> '/' or (result #>> '{pages,0,average_active_seconds}')::numeric <> 14
    or result #>> '{pages,1,path}' <> '/about' or (result #>> '{pages,1,average_active_seconds}')::numeric <> 6 then
    raise exception 'page average denominator wrong: %', result;
  end if;
  if result #>> '{sources,0,source}' <> 'instagram' or (result #>> '{sources,0,sessions}')::int <> 1
    or (result #>> '{sources,0,app_store_clicks}')::int <> 1 then raise exception 'first page attribution wrong: %', result; end if;
  if result #>> '{journeys,0,from}' <> '/' or result #>> '{journeys,0,to}' <> '/about' then raise exception 'journey wrong: %', result; end if;
  if result #>> '{links,0,target}' <> 'app_store' then raise exception 'click aggregate wrong: %', result; end if;
  begin
    perform public.groundapp_usage_report(365);
    raise exception 'report accepted unbounded days';
  exception when check_violation then null;
  end;
end;
$test$;
do $test$
declare
  sid uuid := 'a4872028-e47d-49b2-90d8-25baf65e4a13';
  result jsonb;
begin
  -- A later page may arrive before the landing page; first-page attribution
  -- must still use the explicit landing event exactly once.
  perform public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','page','id','77a0e036-1af4-4e2e-801d-2c8588876612','session_id',sid,'path','/about','previous_path','/','active_seconds',1,'elapsed_seconds',1,'source','google','medium','organic'));
  perform public.groundapp_usage_ingest(jsonb_build_object('v',1,'type','page','id','77a0e036-1af4-4e2e-801d-2c8588876613','session_id',sid,'path','/','active_seconds',1,'elapsed_seconds',1,'source','facebook','medium','social'));
  result := public.groundapp_usage_report(7);
  if (result #>> '{summary,sessions}')::integer <> 2
    or not exists (select 1 from jsonb_array_elements(result->'sources') s where s->>'source' = 'facebook' and (s->>'sessions')::integer = 1)
    or exists (select 1 from jsonb_array_elements(result->'sources') s where s->>'source' = 'google') then
    raise exception 'out-of-order first page attribution failed: %', result;
  end if;
  -- Age-based deletion removes both raw tables, not just aggregates.
  insert into public.groundapp_usage_pages(id, session_id, path, source, medium, active_seconds, elapsed_seconds, created_at)
    values ('77a0e036-1af4-4e2e-801d-2c8588876614', sid, '/', 'direct', 'direct', 0, 0, now() - interval '91 days');
  insert into public.groundapp_usage_links(id, session_id, path, target, placement, created_at)
    values ('77a0e036-1af4-4e2e-801d-2c8588876615', sid, '/', 'app_store', 'hero', now() - interval '91 days');
  perform public.groundapp_usage_prune();
  if exists (select 1 from public.groundapp_usage_pages where id = '77a0e036-1af4-4e2e-801d-2c8588876614')
    or exists (select 1 from public.groundapp_usage_links where id = '77a0e036-1af4-4e2e-801d-2c8588876615') then
    raise exception 'raw usage retention failed';
  end if;
end;
$test$;
do $test$
declare
  seven jsonb;
  thirty jsonb;
  ninety jsonb;
begin
  insert into public.groundapp_usage_pages (id, session_id, path, source, medium, active_seconds, elapsed_seconds, created_at)
  values
    ('77a0e036-1af4-4e2e-801d-2c8588876616','a4872028-e47d-49b2-90d8-25baf65e4a14','/','email','email',3,3,now() - interval '8 days'),
    ('77a0e036-1af4-4e2e-801d-2c8588876617','a4872028-e47d-49b2-90d8-25baf65e4a15','/','google','organic',5,5,now() - interval '35 days'),
    ('77a0e036-1af4-4e2e-801d-2c8588876618','a4872028-e47d-49b2-90d8-25baf65e4a12','/blog/','instagram','social',2,2,now() - interval '8 days');
  seven := public.groundapp_usage_report(7);
  thirty := public.groundapp_usage_report(30);
  ninety := public.groundapp_usage_report(90);
  if (seven #>> '{summary,sessions}')::integer <> 2
    or (thirty #>> '{summary,sessions}')::integer <> 3
    or (ninety #>> '{summary,sessions}')::integer <> 4
    or (seven #>> '{summary,pageviews}')::integer <> 4
    or (thirty #>> '{summary,pageviews}')::integer <> 6
    or (ninety #>> '{summary,pageviews}')::integer <> 7 then
    raise exception 'calendar windows should not count every retained row: %, %, %', seven, thirty, ninety;
  end if;
end;
$test$;
rollback;
