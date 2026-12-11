-- Sólo lectura. Comparar huellas del parser privado y hechos activos por mes y custodio.
-- psql -v expected_scopes='<salida JSON de audit-profitability-sources.ts>' -f este_archivo.sql
with expected as (
 select * from jsonb_to_recordset(:'expected_scopes'::jsonb) as e(
  source text, period date, custodian_key text, file_hash text, rows bigint, "values" bigint, total_hash text, row_hash text)
), periods as (select min(period) first_month,max(period) last_month from expected),
facts as (
 select 'aum' source,a.period,a.custodian_id,a.batch_id,a.import_row_id,a.value_usd amount
 from app_private.aum_current a,periods p where a.period between p.first_month and p.last_month
 union all
 select 'revenue',r.period,r.custodian_id,r.batch_id,r.import_row_id,r.payout_broker_usd
 from app_private.revenue_current r,periods p where r.period between p.first_month and p.last_month
), published as (
 select f.source,f.period,lower(regexp_replace(btrim(c.code),'[[:space:]]+',' ','g')) custodian_key,b.file_sha256 file_hash,
  count(*) rows,count(f.amount) "values",md5(trim_scale(sum(f.amount))::text) total_hash,
  md5(string_agg(i.row_number::text||':'||coalesce(trim_scale(f.amount)::text,'N/D')||
   ':'||coalesce(i.cell_metadata->>'fingerprint','sin_huella'), E'\n' order by i.row_number)) row_hash,
  bool_and(i.sheet_name=b.parsing_conventions#>>'{options,sheet}') sheet_matches
 from facts f
 join app_private.import_batches b on b.id=f.batch_id
 join app_private.import_rows i on i.id=f.import_row_id and i.batch_id=f.batch_id
 join app_private.custodians c on c.id=f.custodian_id
 group by 1,2,3,4
), checks as (
 select source,period,coalesce(e.rows,0) excel_rows,coalesce(p.rows,0) published_rows,
  coalesce(e."values",0) excel_values,coalesce(p."values",0) published_values,
  e.source is not null and p.source is not null and e.file_hash=p.file_hash and p.sheet_matches file_matches,
  e.rows=p.rows and e."values"=p."values" counts_match,
  e.source is not null and p.source is not null and e.total_hash is not distinct from p.total_hash totals_match,
  e.row_hash=p.row_hash rows_match
 from expected e full join published p using(source,period,custodian_key)
)
select source,count(*) scopes,sum(excel_rows) excel_rows,sum(published_rows) published_rows,
 sum(published_rows-published_values) null_amounts,
 count(*) filter(where file_matches) matching_files,
 count(*) filter(where counts_match) matching_counts,
 count(*) filter(where totals_match) matching_totals,
 count(*) filter(where rows_match) matching_rows
from checks group by source order by source;
