begin;
-- PostgREST aplica el plazo a la descarga completa sin extender el reporte paginado.
create function public.annual_roa_export(report_year integer, filters jsonb, group_by text,
 sort_by text, sort_direction text, expected_revision text, tolerance_bps numeric)
returns jsonb language sql stable security invoker set search_path='' set statement_timeout='30s' as $$
 select app_private.annual_roa_report(report_year,filters||'{"account_detail":true}'::jsonb,
  group_by,10000,0,sort_by,sort_direction,expected_revision,tolerance_bps)
$$;
revoke all on function public.annual_roa_export(integer,jsonb,text,text,text,text,numeric) from public,anon,service_role;
grant execute on function public.annual_roa_export(integer,jsonb,text,text,text,text,numeric) to authenticated;
notify pgrst,'reload schema';
commit;
