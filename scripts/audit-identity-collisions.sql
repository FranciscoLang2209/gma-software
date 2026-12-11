-- Sólo lectura. Revisa los pares candidatos por clave normalizada sin devolver
-- nombres, UUID, identificadores de cuenta ni importes. No acredita equivalencias.
with collisions as (
 select custodian_id,source,namespace,lower(btrim(value_original)) diagnostic_key,
  array_agg(distinct account_id) accounts
 from app_private.account_identifiers
 where resolution_status='resolved'
 group by 1,2,3,4 having count(distinct account_id)>1
), candidates as (
 select row_number() over (order by source,namespace,custodian_id,diagnostic_key collate "C") candidate,
  custodian_id,source,accounts
 from collisions
), owners as (
 select c.candidate,c.custodian_id,unnest(c.accounts) account_id from candidates c
), facts as (
 select o.candidate,'aum' source,a.account_id,a.period,a.batch_id
 from owners o join app_private.aum_current a using(account_id)
 union all
 select o.candidate,'revenue',r.account_id,r.period,r.batch_id
 from owners o join app_private.revenue_current r using(account_id)
), monthly as (
 select candidate,period,count(distinct account_id) filter(where source='aum') aum_accounts,
  count(distinct account_id) filter(where source='revenue') revenue_accounts,
  (array_agg(distinct account_id) filter(where source='aum'))[1] aum_account,
  (array_agg(distinct account_id) filter(where source='revenue'))[1] revenue_account
 from facts group by candidate,period
), primary_rates as (
 select distinct on(v.account_id,v.quarter) o.candidate,v.account_id,v.quarter,v.annual_rate,
  v.source_event_id
 from owners o join app_private.roa_rate_versions v using(account_id)
 order by v.account_id,v.quarter,v.revision desc
), rate_checks as (
 select r.candidate,r.quarter,count(*) enabled_rates,count(distinct r.annual_rate) distinct_rates
 from primary_rates r left join app_private.roa_rate_invalidations i on i.source_event_id=r.source_event_id
 where i.source_event_id is null group by r.candidate,r.quarter
)
select c.candidate,c.source,cardinality(c.accounts) accounts,
 (select count(*) from facts f where f.candidate=c.candidate and f.source='aum') aum_rows,
 (select count(*) from facts f where f.candidate=c.candidate and f.source='revenue') revenue_rows,
 (select count(distinct batch_id) from facts f where f.candidate=c.candidate) active_batches,
 (select count(*) from monthly m where m.candidate=c.candidate and m.aum_accounts>1) overlapping_aum_months,
 (select count(*) from monthly m where m.candidate=c.candidate and m.revenue_accounts>1) overlapping_revenue_months,
 (select count(*) from monthly m where m.candidate=c.candidate and m.aum_accounts=1 and m.revenue_accounts=1
  and m.aum_account<>m.revenue_account) opposite_account_months,
 (select count(*) from app_private.reference_current r where r.account_id=any(c.accounts)) accounts_with_ref,
 (select count(*) from app_private.accounts a where a.id=any(c.accounts) and a.client_id is not null) accounts_with_client,
 (select count(distinct a.service) from app_private.accounts a where a.id=any(c.accounts)) distinct_services,
 (select count(*) from app_private.account_assignments a where a.account_id=any(c.accounts)) manual_assignments,
 (select count(*) from app_private.fa_rows a join app_private.import_scopes s on s.active_batch_id=a.batch_id
  where a.account_id=any(c.accounts)) active_fa_assignments,
 (select count(*) from rate_checks r where r.candidate=c.candidate and r.enabled_rates>1) overlapping_rate_quarters,
 (select count(*) from rate_checks r where r.candidate=c.candidate and r.distinct_rates>1) conflicting_rate_quarters,
 (select count(*) from app_private.commission_events e
  where e.result->>'account_id' in (select id::text from unnest(c.accounts) id)) commission_events
from candidates c order by c.candidate;
