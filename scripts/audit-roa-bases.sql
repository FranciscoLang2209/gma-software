-- Auditoría de solo lectura. psql -X -v report_year=2025 -f scripts/audit-roa-bases.sql
-- El universo financiero excluye antecedentes sin hechos en el trimestre.
with params as (select make_date(:'report_year'::int,1,1) start_date),
a as (
 select account_id,period,count(*) n,count(value_usd) vals,sum(value_usd) stock,bool_or(value_usd<0) negative
 from app_private.aum_current,params where period>=start_date and period<start_date+interval '1 year'
 group by 1,2
), r as (
 select account_id,period,count(*) n,count(payout_broker_usd) vals,sum(payout_broker_usd) income
 from app_private.revenue_current,params where period>=start_date and period<start_date+interval '1 year'
 group by 1,2
), facts as materialized (
 select account_id,period,date_trunc('quarter',period)::date q,ac.custodian_id,
  case when ac.service in ('Advisory','Brokerage') then ac.service else 'sin_clasificar' end service,
  a.n an,r.n rn,a.stock,r.income,a.negative,coalesce(r.n-r.vals,0) nulls,
  a.n=1 and a.vals=1 and not a.negative valid_stock
 from a full join r using(account_id,period)
 join app_private.accounts ac on ac.id=account_id
), rates as (
 select distinct on(account_id,quarter) account_id,quarter,annual_rate,source_event_id
 from app_private.roa_rate_versions order by account_id,quarter,revision desc
), quarters as (
 select q,account_id,service,custodian_id,sum(stock) stock,sum(income) income,
  count(*) filter(where valid_stock) photos,count(*) filter(where rn>0) movements,
  sum(nulls) nulls
 from facts group by 1,2,3,4
), eligible as (
 select t.*,v.annual_rate,service='Advisory' and v.annual_rate is not null and i.source_event_id is null rated,
  coalesce(t.photos=3 and t.stock>0 and t.income is not null and t.nulls=0 and
  t.q+interval '3 months'<=(current_timestamp at time zone 'America/Argentina/Buenos_Aires')::date and
  (select count(*) from app_private.import_scopes s
   where s.custodian_id=t.custodian_id and s.source='revenue' and s.active_batch_id is not null
    and s.period>=t.q and s.period<t.q+interval '3 months')=3,false) matched
 from quarters t left join rates v on v.account_id=t.account_id and v.quarter=t.q
 left join app_private.roa_rate_invalidations i on i.source_event_id=v.source_event_id
), reasons as (
 select e.*,array_remove(array[
  case when photos<>3 then 'missing_or_invalid_aum' end,
  case when photos=3 and stock<=0 then 'non_positive_stock' end,
  case when movements=0 then 'no_movements' end,
  case when nulls>0 then 'missing_payout' end,
  case when movements>0 and nulls=0 and photos=3 and stock>0 and not matched then 'quarter_or_scope_not_closed' end,
  case when matched and service='Advisory' and not rated then 'missing_or_invalidated_rate' end,
  case when service not in ('Advisory','Brokerage') then 'missing_service' end
 ],null) issues
 from eligible e
), bases as (
 select q,service,count(distinct account_id) accounts,count(*) account_quarters,
  count(*) filter(where matched) included,count(distinct account_id) filter(where matched) included_accounts,
  count(*) filter(where matched and rated) rated,count(*) filter(where matched and movements=3) strict_matched,
  count(*) filter(where not matched) excluded, sum(income) filter(where not matched) excluded_income,
  count(*) filter(where matched and not rated and service='Advisory') missing_comparable_rate,
  count(*) filter(where photos<3) missing_stock,count(*) filter(where movements=0) no_income,
  count(*) filter(where nulls>0) missing_amount,
  count(*) filter(where 'quarter_or_scope_not_closed'=any(issues)) missing_scope_or_open,
  count(*) filter(where 'non_positive_stock'=any(issues)) non_positive_stock,
  sum(stock) stock,sum(income) income,sum(stock) filter(where matched) matched_stock,
  sum(income) filter(where matched) matched_income,
  sum(stock) filter(where matched and rated) fee_stock,sum(income) filter(where matched and rated) fee_income,
  sum(stock*annual_rate) filter(where matched and rated) weighted,
  count(distinct q) filter(where matched) quarters,count(distinct q) filter(where matched and rated) fee_quarters
 from reasons group by grouping sets ((q,service),(q),(service),())
), months as (
 select period,sum(an) photos,sum(rn) movements,count(*) filter(where an>0 and rn>0) paired,
  count(*) filter(where an>0 and rn is null) only_aum,count(*) filter(where rn>0 and an is null) only_revenue,
  count(*) filter(where an>1) duplicates,sum(nulls) absent,sum(stock) stock,sum(income) income
 from facts group by period
)
\if :{?records}
-- Solo para revisión privada del administrador. La salida contiene UUID e importes.
select q,account_id,custodian_id,service,issues,matched,rated,photos,movements,
 stock::text stock_sum_usd,income::text known_revenue_usd,
 array(select i.row_number from app_private.revenue_current r
  join app_private.import_rows i on i.id=r.import_row_id and i.batch_id=r.batch_id
  where r.account_id=e.account_id and r.period>=q and r.period<q+interval '3 months'
   and r.payout_broker_usd is null order by i.row_number) missing_payout_rows
from reasons e where cardinality(issues)>0 order by q,account_id;
\else
select (select jsonb_agg(to_jsonb(m)||jsonb_build_object('stock',stock::text,'income',income::text) order by period) from months m) months,
 (select jsonb_agg(to_jsonb(b)||jsonb_build_object('income',income::text,'matched_income',matched_income::text,'stock',stock::text,'matched_stock',matched_stock::text,'fee_income',fee_income::text,'fee_stock',fee_stock::text,'weighted',weighted::text,
  'aum',(stock/nullif((select count(distinct period) from facts f where f.an>0 and (b.q is null or b.q=f.q)
   and (b.service is null or b.service=f.service)),0))::text,
  'excluded_income',excluded_income::text,
  'matched_aum',(matched_stock/nullif(quarters*3,0))::text,
  'roa',(matched_income*1200/nullif(matched_stock,0))::text,
  'fee',(weighted*100/nullif(fee_stock,0))::text,
  'fee_roa',(fee_income*1200/nullif(fee_stock,0))::text,
  'bps',((fee_income*1200-weighted*100)*100/nullif(fee_stock,0))::text) order by q,service) from bases b) bases,
 (select count(distinct account_id) from facts where service='sin_clasificar' and account_id in
   (select account_id from app_private.reference_current)) unclassified_with_ref,
 (select count(distinct account_id) from facts where service='sin_clasificar' and account_id in
   (select account_id from rates)) unclassified_with_rate;
\endif
