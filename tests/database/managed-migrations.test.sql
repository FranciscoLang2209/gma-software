-- Solo en el clúster sintético efímero del runner.
do $$ begin
 assert (select not prosecdef from pg_proc where oid='public.quarterly_roa_report(integer,integer,uuid,uuid,uuid,uuid,uuid,text,text,integer,integer,text)'::regprocedure);
 assert (select pg_get_userbyid(proowner)='app_papa_executor' and 'search_path=""'=any(proconfig) from pg_proc
  where oid='app_private.quarterly_roa_report(integer,integer,uuid,uuid,uuid,uuid,uuid,text,text,integer,integer,text)'::regprocedure);
 assert not has_function_privilege('anon','public.publish_roa_rate(uuid,uuid,uuid,text)','EXECUTE');
 assert not has_function_privilege('service_role','public.quarterly_roa_report(integer,integer,uuid,uuid,uuid,uuid,uuid,text,text,integer,integer,text)','EXECUTE');
 assert not has_table_privilege('authenticated','app_private.roa_rate_versions','SELECT');
 assert not has_table_privilege('authenticated','app_private.roa_rate_invalidations','INSERT');
 assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='app_private.roa_rate_versions'::regclass);
 assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='app_private.roa_rate_invalidations'::regclass);
end $$;
do $$ begin
 assert (select 'statement_timeout=60s'=any(proconfig) and not prosecdef from pg_proc where oid='public.manage_historical(uuid,text,jsonb)'::regprocedure);
 assert not has_function_privilege('anon','public.manage_historical(uuid,text,jsonb)','EXECUTE');
end $$;
do $$ begin
  assert not (select rolsuper from pg_roles where rolname='app_papa_migration_test');
  assert not (select prosecdef from pg_proc where oid='app_private.session_user_id()'::regprocedure);
  assert not has_table_privilege('app_papa_executor','auth.users','SELECT');
  assert not has_table_privilege('app_papa_executor','auth.sessions','SELECT');
  assert exists (select 1 from pg_roles where rolname='app_papa_executor' and not rolcanlogin and not rolbypassrls);
  assert not exists (select 1 from pg_auth_members where roleid='app_papa_executor'::regrole and (set_option or inherit_option));
  assert (select pg_get_userbyid(proowner)='app_papa_executor' from pg_proc where oid='app_private.begin_import(uuid,text,date,uuid,text,text,integer,jsonb)'::regprocedure);
end $$;
do $$ begin
 assert (select pg_get_userbyid(proowner)='app_papa_executor' from pg_proc where oid='app_private.manage_historical(uuid,text,jsonb)'::regprocedure);
 assert has_function_privilege('authenticated','app_private.manage_historical(uuid,text,jsonb)','EXECUTE');
 assert not has_function_privilege('anon','app_private.manage_historical(uuid,text,jsonb)','EXECUTE');
 assert not has_function_privilege('service_role','app_private.manage_historical(uuid,text,jsonb)','EXECUTE');
 assert not has_function_privilege('anon','public.manage_historical(uuid,text,jsonb)','EXECUTE');
 assert not has_table_privilege('authenticated','app_private.import_uploads','UPDATE');
 assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='app_private.import_uploads'::regclass);
end $$;

do $$ begin
 assert (select pg_get_userbyid(proowner)='app_papa_quality_reader' from pg_proc where oid='app_private.commission_dashboard(jsonb)'::regprocedure);
 assert has_function_privilege('authenticated','public.commission_dashboard(jsonb)','EXECUTE');
 assert not has_function_privilege('anon','public.commission_dashboard(jsonb)','EXECUTE');
 assert not has_function_privilege('service_role','public.commission_dashboard(jsonb)','EXECUTE');
 assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='app_private.commission_events'::regclass);
 assert not has_table_privilege('authenticated','app_private.commission_events','INSERT');
 assert not has_table_privilege('authenticated','app_private.commission_events','UPDATE');
end $$;

-- Reporte anual bajo el mismo ejecutor y el mismo operador administrado.
do $$ begin
 assert (select not prosecdef and provolatile='s' from pg_proc where oid='public.annual_roa_report(integer,jsonb,text,integer,integer,text,text,text,numeric)'::regprocedure);
 assert (select pg_get_userbyid(proowner)='app_papa_executor' and prosecdef and 'search_path=""'=any(proconfig) from pg_proc
  where oid='app_private.annual_roa_report(integer,jsonb,text,integer,integer,text,text,text,numeric)'::regprocedure);
 assert not has_function_privilege('anon','public.annual_roa_report(integer,jsonb,text,integer,integer,text,text,text,numeric)','EXECUTE');
 assert not has_function_privilege('service_role','public.annual_roa_report(integer,jsonb,text,integer,integer,text,text,text,numeric)','EXECUTE');
 assert (select not prosecdef and provolatile='s' and proconfig @> array['statement_timeout=30s']
  from pg_proc where oid='public.annual_roa_export(integer,jsonb,text,text,text,text,numeric)'::regprocedure);
 assert not has_function_privilege('anon','public.annual_roa_export(integer,jsonb,text,text,text,text,numeric)','EXECUTE');
 assert not has_function_privilege('service_role','public.annual_roa_export(integer,jsonb,text,text,text,text,numeric)','EXECUTE');
 assert has_function_privilege('authenticated','public.annual_roa_export(integer,jsonb,text,text,text,text,numeric)','EXECUTE');
 assert not has_function_privilege('authenticated','app_private.annual_roa_metric(jsonb,integer,boolean,numeric)','EXECUTE');
 assert not has_schema_privilege('app_papa_executor','app_private','CREATE');
end $$;
