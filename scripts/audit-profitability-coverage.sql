-- Sólo lectura. Reproduce el universo anterior y calcula disponibilidad esperada
-- de la cobertura observada sobre los mismos hechos, sin llamar al RPC nuevo.
-- psql -v report_year=2025 -f scripts/audit-profitability-coverage.sql
with
params as (select make_date(:'report_year'::integer,1,1) first_month),
q as (
 select start::date as quarter,(current_timestamp at time zone 'America/Argentina/Buenos_Aires')::date >= start+interval '3 months' closed
 from params cross join lateral generate_series(first_month,first_month+interval '9 months',interval '3 months') start
),
a as materialized (
 select account_id,period,count(*) rows,count(value_usd) vals,sum(value_usd) stock,
  array_agg(import_row_id order by import_row_id) origins
 from app_private.aum_current,params where period between (first_month-interval '1 month')::date and (first_month+interval '11 months')::date
 group by 1,2
),
r as materialized (
 select account_id,period,count(*) rows,count(payout_broker_usd) vals,sum(payout_broker_usd) income,
  array_agg(import_row_id order by import_row_id) origins
 from app_private.revenue_current,params where period between (first_month-interval '1 month')::date and (first_month+interval '11 months')::date
 group by 1,2
),
u as (
 select distinct q.quarter,q.closed,obs.account_id
 from q join (select account_id,period from a union select account_id,period from r) obs
 on obs.period between q.quarter-interval '1 month' and q.quarter+interval '2 months'
),
v as (
 select distinct on (account_id,quarter) id,account_id,quarter,annual_rate,source_event_id
 from app_private.roa_rate_versions order by account_id,quarter,revision desc
),
account_quarters as (
 select u.quarter,u.closed,u.account_id,ac.custodian_id,
  case when ac.service in ('Advisory','Brokerage') then ac.service else 'sin_clasificar' end service,
  count(*) filter(where a.rows=1 and a.vals=1) aum_months,
  count(*) filter(where r.rows>0 and r.rows=r.vals) revenue_months,
  count(*) filter(where a.rows is null) missing_aum,count(*) filter(where r.rows is null) missing_revenue,
  sum(coalesce(r.rows-r.vals,0)) null_revenue,
  sum(coalesce(a.rows,0)) aum_rows,sum(coalesce(r.rows,0)) revenue_rows,
  sum(a.stock) stock,sum(r.income) income,bool_or(a.stock<0) negative,
  v.annual_rate is not null and i.source_event_id is null fee_valid,
  md5(jsonb_agg(jsonb_build_array(m, a.origins, a.stock, r.origins, r.income) order by m)::text) source_revision,
  v.id rate_version,v.annual_rate
 from u join app_private.accounts ac on ac.id=u.account_id
 cross join lateral generate_series(u.quarter,u.quarter+interval '2 months','1 month') m
 left join a on a.account_id=u.account_id and a.period=m
 left join r on r.account_id=u.account_id and r.period=m
 left join v on v.account_id=u.account_id and v.quarter=u.quarter
 left join app_private.roa_rate_invalidations i on i.source_event_id=v.source_event_id
 group by u.quarter,u.closed,u.account_id,ac.custodian_id,ac.service,v.annual_rate,i.source_event_id,v.id
),
identity_revisions as (
 select account_id,md5(jsonb_agg(jsonb_build_array(source,namespace,custodian_id,value_original) order by id)::text) aliases_revision
 from app_private.account_identifiers where resolution_status='resolved'
 group by account_id
),
service_coverage as (
 select c.quarter,c.service,count(*) observed_accounts,sum(c.revenue_rows) revenue_rows,
  count(*) filter(where not eligible) outside_matched_roa,
  count(*) filter(where eligible) matched_accounts,
  count(*) filter(where eligible and c.service='Advisory' and c.fee_valid) fee_accounts,
  count(*) filter(where eligible and c.service='Advisory' and not c.fee_valid) matched_advisory_without_fee,
  count(*) filter(where eligible and c.service='Advisory' and c.fee_valid and c.income*12>=c.stock*c.annual_rate) fee_at_or_above,
  count(*) filter(where eligible and c.service='Advisory' and c.fee_valid
   and (c.income*12-c.stock*c.annual_rate)*10000 between -5*c.stock and 0
   and c.income*12<c.stock*c.annual_rate) fee_below_within_five_bps,
  count(*) filter(where eligible and c.service='Advisory' and c.fee_valid
   and (c.income*12-c.stock*c.annual_rate)*10000<-5*c.stock) fee_below_five_bps,
  md5(string_agg(md5(to_jsonb(c)::text||coalesce(i.aliases_revision,'')),'' order by c.account_id)) source_revision
 from account_quarters c
 left join identity_revisions i using(account_id)
 cross join lateral (select coalesce(c.closed and c.aum_months=3 and c.revenue_months=3 and c.stock>0 and not c.negative,false) eligible) e
 where c.aum_rows+c.revenue_rows>0
 group by c.quarter,c.service
),
by_quarter as (
 select quarter,count(*) diagnostic_accounts,count(*) filter(where aum_rows+revenue_rows>0) observed_accounts,
  sum(aum_rows) aum_rows,sum(revenue_rows) revenue_rows,
  sum(missing_aum) missing_aum,sum(missing_revenue) missing_revenue,sum(null_revenue) null_revenue,
  bool_and(aum_months=3) strict_aum,bool_and(closed and aum_months=3 and revenue_months=3) and sum(stock)>0 strict_roa,
  count(*) filter(where closed and aum_months=3 and revenue_months=3 and stock>0 and not negative) matched_accounts,
  count(*) filter(where closed and aum_months=3 and revenue_months=3 and stock>0 and not negative and fee_valid and service='Advisory') fee_accounts
 from account_quarters group by quarter
),
year_accounts as (
 select account_id,service,count(*) filter(where aum_rows>0) with_aum,count(*) filter(where revenue_rows>0) with_revenue
 from account_quarters group by account_id,service
),
monthly as (
 select a.period,count(*) photos,sum(a.stock) stock
 from a,params where period>=first_month group by a.period
),
identity_collisions as (
 select source,namespace,custodian_id,lower(btrim(value_original)) normalized
 from app_private.account_identifiers where resolution_status='resolved'
 group by 1,2,3,4 having count(distinct account_id)>1
)
select (select jsonb_agg(to_jsonb(z) order by quarter) from by_quarter z) quarters,
 (select jsonb_agg(to_jsonb(z) order by quarter,service) from service_coverage z) service_coverage,
 (select count(*) from monthly where stock is not null) aum_months,
 (select count(*) from year_accounts where with_aum+with_revenue>0) observed_accounts,
 (select count(*) from year_accounts where with_aum>0 and with_revenue>0) linked_across_sources,
 (select count(*) from year_accounts where with_aum>0 and with_revenue=0) aum_only,
 (select count(*) from year_accounts where with_aum=0 and with_revenue>0) revenue_only,
 (select count(*) from year_accounts where with_aum+with_revenue>0 and service='sin_clasificar') unclassified,
 (select count(*) from year_accounts where with_aum+with_revenue=0 and service='sin_clasificar') prior_only_unclassified,
 (select count(*) from identity_collisions) trim_case_collision_keys,
 (select count(*) from a where rows>1) duplicate_aum_account_months,
 (select sum(stock) from monthly) is not distinct from (select sum(stock) from account_quarters) aum_conserved,
 (select sum(income) from r,params where period>=first_month) is not distinct from (select sum(income) from account_quarters) revenue_conserved,
 (select count(distinct account_id) from account_quarters where closed and aum_months=3 and revenue_months=3 and stock>0 and not negative) matched_annual_accounts,
 (select count(distinct account_id) from account_quarters where closed and aum_months=3 and revenue_months=3 and stock>0 and not negative and fee_valid and service='Advisory') fee_annual_accounts;
