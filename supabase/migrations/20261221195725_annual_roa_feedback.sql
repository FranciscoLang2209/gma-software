begin;
grant app_papa_executor to current_user with inherit true, set true;
grant create on schema app_private to app_papa_executor;

create or replace function app_private.annual_roa_metric(stats jsonb, divisor integer, closed boolean, tolerance_bps numeric)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare
 s numeric:=(stats->>'s')::numeric; r numeric:=(stats->>'revenue')::numeric;
 w numeric:=(stats->>'weighted_rate')::numeric; roa numeric; fee numeric; diff numeric;
 state text; color text:='gray'; advisory boolean:=coalesce((stats->>'advisory_only')::boolean,false);
 brokerage boolean:=coalesce((stats->>'brokerage_only')::boolean,false);
 n bigint:=coalesce((stats->>'account_months')::bigint,0);
 ma bigint:=coalesce((stats->>'missing_aum')::bigint,0); mr bigint:=coalesce((stats->>'missing_revenue')::bigint,0);
 na bigint:=coalesce((stats->>'null_aum')::bigint,0); nr bigint:=coalesce((stats->>'null_revenue')::bigint,0);
 gap boolean:=coalesce((stats->>'period_gap')::boolean,false);
 label text:='Sin comparación';
begin
 state:=case when coalesce((stats->>'aum_rows')::bigint,0)+coalesce((stats->>'revenue_rows')::bigint,0)=0 then 'no_data'
  when not closed then 'open_quarter' when gap or ma+mr+na+nr>0 then 'incomplete'
  when s=0 then 'zero_aum' when s<0 then 'negative_aum' else 'calculable' end;
 if state='calculable' then roa:=r*1200/s; end if;
 if advisory and n>0 and not gap and ma+na=0 and s>0 and not coalesce((stats->>'negative_aum')::boolean,false)
  and coalesce((stats->>'missing_rate')::bigint,0)=0 and coalesce((stats->>'obsolete_rate')::bigint,0)=0 then fee:=w*100/s; end if;
 if roa is not null and fee is not null then
  diff:=(r*1200-w*100)*100/s;
  -- Productos cruzados: no clasificar el cociente previamente redondeado.
  if r*1200-w*100>=0 then color:='green'; label:='En objetivo';
  elsif (r*1200-w*100)*100 >= -tolerance_bps*s then color:='amber'; label:='Dentro de tolerancia';
  else color:='red'; label:='Bajo objetivo'; end if;
 elsif roa is not null and brokerage then
  if stats ? 'brokerage_target' then
   if r*1200<(stats->>'brokerage_target')::numeric*s then color:='red'; label:='Bajo objetivo';
   else color:='green'; label:='En objetivo'; end if;
  elsif r*1200<0.40*s then color:='red'; label:='Bajo';
  elsif r*1200<=0.60*s then color:='amber'; label:='OK';
  else color:='green'; label:='Muy bien'; end if;
 end if;
 return jsonb_build_object(
  'aum_sum_usd',s::text,'aum_average_usd',case when n>0 and not gap and ma+na=0 then (s/nullif(divisor,0))::text end,
  'revenue_usd',r::text,'roa_percent',roa::text,'fee_percent',fee::text,'difference_bps',diff::text,
  'status',state,'color',color,'classification',label,'months',divisor,
  'accounts',coalesce((stats->>'accounts')::bigint,0),'account_months',n,
  'aum_rows',coalesce((stats->>'aum_rows')::bigint,0),'revenue_rows',coalesce((stats->>'revenue_rows')::bigint,0),
  'missing_aum',ma,'missing_revenue',mr,'null_aum',na,'null_revenue',nr,
  'unassigned_team',coalesce((stats->>'unassigned_team')::bigint,0),
  'unassigned_advisor',coalesce((stats->>'unassigned_advisor')::bigint,0),
  'unassigned_client',coalesce((stats->>'unassigned_client')::bigint,0),
  'advisory_accounts',coalesce((stats->>'advisory_accounts')::bigint,0),
  'rate_accounts',coalesce((stats->>'rate_accounts')::bigint,0),
  'rate_account_coverage_percent',case when (stats->>'advisory_accounts')::bigint>0 then
   ((stats->>'rate_accounts')::numeric*100/(stats->>'advisory_accounts')::numeric)::text end,
  'rate_aum_coverage_percent',case when ma+na=0 and not gap and not coalesce((stats->>'negative_aum')::boolean,false)
   and (stats->>'advisory_aum')::numeric>0 then ((stats->>'covered_rate_aum')::numeric*100/(stats->>'advisory_aum')::numeric)::text end,
  'missing_rate',coalesce((stats->>'missing_rate')::bigint,0),'obsolete_rate',coalesce((stats->>'obsolete_rate')::bigint,0),
  'has_negative_aum',coalesce((stats->>'negative_aum')::boolean,false),
  'comparison',case when advisory then 'Advisory' when brokerage then 'Brokerage' else 'mixed' end);
end $$;

create or replace function app_private.annual_roa_report(
 report_year integer, filters jsonb default '{}', group_by text default 'total',
 page_size integer default 25, page_offset integer default 0, sort_by text default 'label',
 sort_direction text default 'asc', expected_revision text default null, tolerance_bps numeric default 5
) returns jsonb language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_variable
declare
 first_month date; last_month date; answer jsonb; filter_dimension text; val text; ref_population uuid[];
 include_account_detail boolean:=false; include_revenue_source boolean:=false;
 include_roa_exclusions boolean:=false;
 brokerage_target numeric:=0.65; matrix_client text; matrix_red boolean:=false;
 access_level text:=app_private.current_access();
 basis text:=coalesce(filters->>'basis','historica'); ref_head uuid; selected_quarter integer;
 allowed text[]:=array['custodian','team','advisor','client','account','service'];
begin
 if coalesce(access_level,'') not in ('admin','reader') then raise insufficient_privilege; end if;
 -- La proyección de descarga conserva los mismos filtros y la misma revisión.
 if filters ? 'account_detail' then
  if filters->'account_detail' is distinct from 'true'::jsonb or page_offset is distinct from 0 then
   raise invalid_parameter_value;
  end if;
  include_account_detail:=true;
  if filters ? 'revenue_source_columns' then
   if access_level<>'admin' then raise insufficient_privilege; end if;
   if filters->'revenue_source_columns' is distinct from 'true'::jsonb then raise invalid_parameter_value; end if;
   include_revenue_source:=true;
  end if;
  filters:=filters-array['account_detail','revenue_source_columns'];
 end if;
 -- La vista es una proyección de la misma revisión y conserva los filtros originales.
 if filters ? 'roa_exclusions' then
  if filters->'roa_exclusions' is distinct from 'true'::jsonb or include_account_detail then
   raise invalid_parameter_value;
  end if;
  include_roa_exclusions:=true;
  filters:=filters-'roa_exclusions';
 end if;
 if report_year is null or report_year not between 1900 and 9998
  or filters is null or jsonb_typeof(filters)<>'object'
  or exists(select 1 from jsonb_object_keys(filters) k where k<>all(allowed||array['basis','reference','reference_snapshot','quarter','brokerage_target','matrix_client','matrix_red']))
  or (filters ? 'quarter' and (jsonb_typeof(filters->'quarter')<>'number' or filters->>'quarter' not in ('1','2','3','4')))
  or basis not in ('historica','referencia')
  or group_by is null or group_by not in ('total','custodian','team','advisor','account','client')
  or page_size is null or page_size not between 1 and 10000 or page_offset is null or page_offset not between 0 and 1000000
  or sort_by is null or sort_by not in ('label','aum_q1','aum_q2','aum_q3','aum_q4','revenue_q1','revenue_q2','revenue_q3','revenue_q4',
    'roa_q1','roa_q2','roa_q3','roa_q4','fee_q1','fee_q2','fee_q3','fee_q4','difference_q1','difference_q2','difference_q3','difference_q4')
  or sort_direction is null or sort_direction not in ('asc','desc')
  or tolerance_bps is null or tolerance_bps<0 or tolerance_bps>100 or tolerance_bps::text in ('NaN','Infinity','-Infinity')
  or (page_offset>0 and expected_revision is null)
  or (expected_revision is not null and expected_revision !~ '^[a-f0-9]{32}$') then raise invalid_parameter_value; end if;
 foreach filter_dimension in array allowed loop
  if not filters ? filter_dimension then continue; end if;
  if jsonb_typeof(filters->filter_dimension)<>'array' or jsonb_array_length(filters->filter_dimension) not between 1 and 100 then raise invalid_parameter_value; end if;
  if exists(select 1 from jsonb_array_elements(filters->filter_dimension) x where jsonb_typeof(x)<>'string') then raise invalid_parameter_value; end if;
  for val in select jsonb_array_elements_text(filters->filter_dimension) loop
   if val is null then raise invalid_parameter_value; end if;
   if filter_dimension='service' then
    if val not in ('Advisory','Brokerage','sin_clasificar') then raise invalid_parameter_value; end if;
   elsif val='sin_asignar' and filter_dimension in ('team','advisor','client') then null;
   elsif basis='referencia' and filter_dimension in ('team','advisor','client') then
    if val !~ '^[1-9][0-9]{0,8}$' then raise invalid_parameter_value; end if;
   elsif val !~* '^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$' then raise invalid_parameter_value;
   end if;
  end loop;
 end loop;
 if filters ? 'brokerage_target' then
  if jsonb_typeof(filters->'brokerage_target') is distinct from 'string'
   or (filters->>'brokerage_target') !~ '^(0|[1-9][0-9]?|100)([.][0-9]{1,2})?$' then raise invalid_parameter_value; end if;
  brokerage_target:=(filters->>'brokerage_target')::numeric;
  if brokerage_target>100 then raise invalid_parameter_value; end if;
 end if;
 if filters ? 'matrix_client' then
  matrix_client:=filters->>'matrix_client';
  if group_by<>'client' or jsonb_typeof(filters->'matrix_client') is distinct from 'string'
   or (matrix_client<>'sin_asignar' and (case when basis='referencia' then matrix_client !~ '^[1-9][0-9]{0,8}$'
    else matrix_client !~ '^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$' end)) then raise invalid_parameter_value; end if;
 end if;
 if filters ? 'matrix_red' then
  if filters->'matrix_red' is distinct from 'true'::jsonb or group_by='total' then raise invalid_parameter_value; end if;
  matrix_red:=true;
 end if;
 ref_population:=app_private.reference_filter_accounts(coalesce(filters->'reference','{}'));
 select snapshot_id into ref_head from app_private.reference_snapshot_head;
 if filters ? 'reference_snapshot' then
  if jsonb_typeof(filters->'reference_snapshot') is distinct from 'string'
   or (filters->>'reference_snapshot') !~* '^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$' then raise invalid_parameter_value; end if;
  if ref_head is null or (filters->>'reference_snapshot')::uuid <> ref_head then
   raise serialization_failure using message='REF snapshot changed'; end if;
 end if;
 if basis='referencia' and (filters ? 'team' or filters ? 'advisor' or filters ? 'client' or matrix_client is not null) and not filters ? 'reference_snapshot' then
  raise invalid_parameter_value using message='REF snapshot required'; end if;
 selected_quarter:=(filters->>'quarter')::integer;
 first_month:=make_date(report_year,1,1); last_month:=make_date(report_year,12,1);
 with
 quarters as (select q,make_date(report_year,q*3-2,1) start,
  (current_timestamp at time zone 'America/Argentina/Buenos_Aires')::date >= (make_date(report_year,q*3-2,1)+interval '3 months')::date closed
  from generate_series(1,4) q),
 account_months as materialized (
  select * from app_private.roa_account_month((first_month-interval '1 month')::date,last_month)
 ),
 universe as (select distinct o.account_id,q.q,q.start from account_months o join quarters q
  on o.period between (q.start-interval '1 month')::date and (q.start+interval '2 months')::date),
 assignments as materialized (
  select f.account_id,f.advisor_id,f.valid_during,0 priority from app_private.fa_rows f
   join app_private.import_scopes s on s.active_batch_id=f.batch_id where f.account_id in (select account_id from universe)
  union all select x.account_id,x.advisor_id,x.valid_during,1 from app_private.account_assignments x
   where x.is_primary and x.account_id in (select account_id from universe)
 ),
 ref_labels as materialized (
  select account_id,client_label,advisor_label,team_label,
   min(source_row) over(partition by client_label)::text client_key,
   min(source_row) over(partition by advisor_label)::text advisor_key,
   min(source_row) over(partition by team_label)::text team_key
  from app_private.reference_current
 ),
 attributed as materialized (
  select distinct on (u.account_id,m.period) u.account_id,u.q,m.period::date,ac.custodian_id,ac.client_id,ac.service original_service,
   case when ac.service='Advisory' then 'Advisory' else 'Brokerage' end service,
   x.advisor_id,f.aum,f.revenue,coalesce(f.arows,0) arows,coalesce(f.avals,0) avals,
   coalesce(f.rrows,0) rrows,coalesce(f.rvals,0) rvals,coalesce(f.negative_aum,false) negative_aum,
   f.aum_batches,f.revenue_batches
  from universe u cross join lateral generate_series(u.start,u.start+interval '2 months',interval '1 month') m(period)
  join app_private.accounts ac on ac.id=u.account_id
  left join account_months f on f.account_id=u.account_id and f.period=m.period
  left join assignments x on x.account_id=u.account_id and x.valid_during @> ((m.period+interval '1 month')::date-1)
  where (selected_quarter is null or u.q=selected_quarter)
   and (ref_population is null or u.account_id=any(ref_population))
  order by u.account_id,m.period,x.priority nulls last
 ),
 labeled as materialized (
  select x.*,c.name custodian_label,c.name||' · '||coalesce(i.value_original,x.account_id::text) account_label,
   i.value_original account_number,
   case when basis='referencia' then case when ref.team_label is not null then ref.team_key end else gm.group_id::text end team_key,
   case when basis='referencia' then ref.team_label else g.name end team_label,
   case when basis='referencia' then case when ref.advisor_label is not null then ref.advisor_key end else x.advisor_id::text end advisor_key,
   case when basis='referencia' then ref.advisor_label else ad.name end advisor_label,
   case when basis='referencia' then case when ref.client_label is not null then ref.client_key end else x.client_id::text end client_key,
   case when basis='referencia' then ref.client_label else cl.name end client_label
  from attributed x left join app_private.custodians c on c.id=x.custodian_id
  left join lateral (select value_original from app_private.account_identifiers where account_id=x.account_id and resolution_status='resolved'
   order by case source when 'revenue' then 0 when 'aum' then 1 else 2 end,namespace collate "C",value_original collate "C",id limit 1) i on true
  left join app_private.clients cl on cl.id=x.client_id
  left join app_private.commercial_advisors ad on ad.id=x.advisor_id
  left join app_private.advisor_group_memberships gm on gm.advisor_id=x.advisor_id and gm.is_primary
   and gm.valid_during @> ((x.period+interval '1 month')::date-1)
  left join app_private.commercial_groups g on g.id=gm.group_id
  left join ref_labels ref on ref.account_id=x.account_id
 ),
 candidates as materialized (
  select l.*,d.dimension_values,
   (select array_agg(k) from jsonb_each(d.dimension_values) e(k,v) where filters ? k and not (filters->k ? (v#>>'{}'))
    and not (k='service' and filters->k ? 'sin_clasificar' and l.original_service is distinct from 'Advisory'
     and l.original_service is distinct from 'Brokerage')) rejected
  from labeled l cross join lateral (select jsonb_build_object('custodian',custodian_id::text,'team',coalesce(team_key,'sin_asignar'),
   'advisor',coalesce(advisor_key,'sin_asignar'),'client',coalesce(client_key,'sin_asignar'),'account',account_id::text,
   'service',case when service in ('Advisory','Brokerage') then service else 'sin_clasificar' end) dimension_values) d
 ),
 rates as materialized (
  select distinct on (v.account_id,v.quarter) v.* from app_private.roa_rate_versions v
  where v.quarter between first_month and last_month and v.account_id in (select account_id from universe)
  order by v.account_id,v.quarter,v.revision desc
 ),
 filtered as materialized (
  select f.*,v.id rate_version_id,v.annual_rate,inv.source_event_id is not null rate_obsolete,
   case when inv.source_event_id is null then v.annual_rate end effective_rate
  from candidates f left join rates v on v.account_id=f.account_id and v.quarter=date_trunc('quarter',f.period)::date
  left join app_private.roa_rate_invalidations inv on inv.source_event_id=v.source_event_id
  where f.rejected is null
 ),
 keyed as materialized (
  select f.*,case group_by when 'total' then 'total' when 'custodian' then custodian_id::text when 'account' then account_id::text
   when 'team' then coalesce(team_key,'sin_asignar') when 'advisor' then coalesce(advisor_key,'sin_asignar') when 'client' then coalesce(client_key,'sin_asignar') end bucket,
   case group_by when 'total' then 'Consolidado general' when 'custodian' then custodian_label when 'account' then account_label
   when 'team' then coalesce(team_label,'Sin asignar') when 'advisor' then coalesce(advisor_label,'Sin asignar') when 'client' then coalesce(client_label,'Sin asignar') end label
  from filtered f
 ),
 period_end as (select coalesce(max(q.q) filter(where q.closed and exists(select 1 from filtered f where f.q=q.q and f.arows+f.rrows>0)),0) q from quarters q),
 coverage as (
  select m.period::date,u.custodian_id,src.source,s.active_batch_id,b.published_at
  from generate_series(first_month,last_month,interval '1 month') m(period)
  cross join (select distinct custodian_id from filtered) u cross join (values ('aum'),('revenue')) src(source)
  left join app_private.import_scopes s on s.period=m.period and s.custodian_id=u.custodian_id and s.source=src.source
  left join app_private.import_batches b on b.id=s.active_batch_id
  where selected_quarter is null or extract(quarter from m.period)=selected_quarter
 ),
 assessed as materialized (
  select f.*,
   case when f.arows=0 and a.active_batch_id is null then 'sin_publicacion'
    when f.arows=0 then 'sin_filas'
    when f.arows>1 then 'duplicado'
    when f.avals=0 then 'sin_importe'
    when f.negative_aum then 'negativo'
    when f.aum=0 then 'cero' else 'con_importe' end aum_state,
   case when f.rrows=0 and r.active_batch_id is null then 'sin_publicacion'
    when f.rrows=0 then 'sin_filas'
    when f.rvals=0 then 'sin_importe'
    when f.rrows>f.rvals then 'importe_parcial'
    when f.revenue=0 then 'cero' else 'con_importe' end revenue_state,
   case when f.service is distinct from 'Advisory' then 'no_aplica'
    when f.rate_obsolete then 'obsoleta' when f.effective_rate is null then 'ausente' else 'vigente' end rate_status
  from keyed f
  left join coverage a on (a.custodian_id,a.period,a.source)=(f.custodian_id,f.period,'aum')
  left join coverage r on (r.custodian_id,r.period,r.source)=(f.custodian_id,f.period,'revenue')
 ),
 expanded as materialized (
  select k.*,d.kind,d.key,d.title,d.p from assessed k cross join lateral (values
   ('total','total','Consolidado general',k.q),('row',k.bucket,k.label,k.q),
   ('total','total','Consolidado general',0),('row',k.bucket,k.label,0),
   ('service',k.dimension_values->>'service',k.dimension_values->>'service',k.q),
   ('service',k.dimension_values->>'service',k.dimension_values->>'service',0)) d(kind,key,title,p)
  where d.p>0 or k.q<=(select q from period_end)
 ),
 stats as materialized (
  select kind,key,title,p,sum(aum) s,sum(revenue) revenue,count(*) account_months,count(distinct account_id) accounts,
   count(distinct period) filter(where avals>0) aum_months,
   count(distinct period) filter(where rvals>0) revenue_months,
   sum(arows) aum_rows,sum(avals) aum_values,sum(rrows) revenue_rows,sum(rvals) revenue_values,
   count(*) filter(where arows=0) missing_aum,count(*) filter(where rrows=0) missing_revenue,
   count(*) filter(where arows>avals) null_aum,count(*) filter(where rrows>rvals) null_revenue,
   count(*) filter(where advisor_key is null) unassigned_advisor,count(*) filter(where team_key is null) unassigned_team,
   count(*) filter(where client_key is null) unassigned_client,bool_or(negative_aum) negative_aum,
   bool_and(service='Advisory') advisory_only,bool_and(service='Brokerage') brokerage_only,
   count(distinct account_id) filter(where service='Advisory') advisory_accounts,
   count(distinct account_id) filter(where service='Advisory' and effective_rate is not null) rate_accounts,
   count(*) filter(where service='Advisory' and effective_rate is null) missing_rate,
   count(*) filter(where service='Advisory' and rate_obsolete) obsolete_rate,
   sum(aum) filter(where service='Advisory') advisory_aum,
   sum(aum) filter(where service='Advisory' and effective_rate is not null) covered_rate_aum,
   sum(aum*effective_rate) filter(where service='Advisory') weighted_rate,
   (p=0 and count(distinct q)<case when selected_quarter is not null then 1 else (select q from period_end) end) period_gap
  from expanded group by kind,key,title,p
 ),
 -- Una cuenta debe pertenecer al mismo conjunto filtrado durante los tres meses.
 -- En el anual pueden variar las cuentas entre trimestres. Cada trimestre usado debe tener base.
 account_quarter_checks as (
  select kind,key,title,p,q,account_id,sum(aum) s,sum(revenue) revenue,
   count(*) months, bool_and(aum_state in ('cero','con_importe')) valid_aum,
   -- El flujo de un trimestre puede tener meses sin movimientos para la cuenta.
   -- Exigimos las tres publicaciones, ningún importe faltante y algún importe observado.
   bool_and(revenue_state in ('cero','con_importe','sin_filas')) and sum(revenue) is not null valid_revenue,
   count(*) filter(where revenue_state='sin_filas') revenue_gap_months,
   bool_and(rate_status='vigente') rated, sum(aum*effective_rate) weighted_rate,
   min(account_label) label,min(service) service,min(rate_status) rate_status,
   jsonb_agg(jsonb_build_object('period',period,'aum',aum_state,'revenue',revenue_state) order by period)
    filter(where kind='total' and p=q and (group_by='account' or include_account_detail or include_roa_exclusions)
     and (aum_state not in ('cero','con_importe') or revenue_state not in ('cero','con_importe'))) missing_months
  from expanded
  group by kind,key,title,p,q,account_id
 ),
 account_quarters as materialized (
  select aq.*,months=3 and valid_aum and valid_revenue and s>0 comparable from account_quarter_checks aq
 ),
 cohort_stats as (
  select aq.kind,aq.key,aq.title,aq.p,c.basis,sum(aq.s) s,sum(aq.revenue) revenue,
   sum(aq.weighted_rate) weighted_rate,count(distinct aq.q)*3 months,
   count(distinct aq.account_id) accounts,count(*) account_quarters,sum(aq.revenue_gap_months) revenue_gap_months,
   brokerage_target brokerage_target
  from account_quarters aq
  cross join lateral (values('roa'),('fee')) c(basis)
  where aq.comparable and (c.basis='roa' or aq.rated)
  group by aq.kind,aq.key,aq.title,aq.p,c.basis
 ),
 entities as (select distinct bucket key,label from keyed),
 report_periods as (
  select p,case when p=0 and selected_quarter is null then (select q*3 from period_end) else 3 end months,
   case when p=0 then true else (select closed from quarters where q=p) end closed
  from generate_series(0,4) p
 ),
 encoded as materialized (
  select e.kind,e.key,e.label,p.p,strict.metric || jsonb_build_object(
   'observed_aum_average_usd',(st.s/nullif(st.aum_months,0))::text,
   'aum_months',coalesce(st.aum_months,0),'revenue_months',coalesce(st.revenue_months,0),
   'matched_roa',case when p.closed and c.months=p.months then app_private.annual_roa_observed_cohort(
    to_jsonb(c)||jsonb_build_object('observed_stock',case when st.s>0 and not st.negative_aum then st.s end),
    st.accounts,st.account_months,st.brokerage_only,false,tolerance_bps)
     || jsonb_build_object('revenue_gap_months',c.revenue_gap_months) end,
   'matched_fee',case when p.closed and st.advisory_only and fc.months=p.months then app_private.annual_roa_observed_cohort(
    to_jsonb(fc)||jsonb_build_object('observed_stock',case when st.advisory_aum>0 and not st.negative_aum then st.advisory_aum end),
    st.accounts,st.account_months,false,true,tolerance_bps) end
  ) metric
  from (select 'row' kind,key,label from entities union all select 'total','total','Consolidado general'
   union all select distinct 'service',dimension_values->>'service',dimension_values->>'service' from keyed) e
  cross join report_periods p
  left join stats st on (st.kind,st.key,st.p)=(e.kind,e.key,p.p)
  left join cohort_stats c on (c.kind,c.key,c.p,c.basis)=(e.kind,e.key,p.p,'roa')
  left join cohort_stats fc on (fc.kind,fc.key,fc.p,fc.basis)=(e.kind,e.key,p.p,'fee')
  cross join lateral (select app_private.annual_roa_metric(coalesce(to_jsonb(st),'{}')||jsonb_build_object(
   'brokerage_target',brokerage_target,'period_gap',coalesce(st.period_gap,false) or coalesce(st.aum_months,0)<p.months),p.months,p.closed,tolerance_bps) metric) strict
 ),
 matrix as materialized (
  select kind,key,label,jsonb_agg(metric order by p) filter(where p>0) quarters,
   (jsonb_agg(metric) filter(where p=0))->0 annual
  from encoded group by kind,key,label
 ),
 sortable as (
  select m.*,case when sort_by<>'label' then
   (case split_part(sort_by,'_',1)
    when 'aum' then coalesce(q.metric->>'aum_average_usd',q.metric->>'observed_aum_average_usd')
    when 'revenue' then q.metric->>'revenue_usd'
    when 'roa' then coalesce(q.metric->>'roa_percent',q.metric#>>'{matched_roa,roa_percent}')
    when 'fee' then coalesce(q.metric#>>'{matched_fee,fee_percent}',q.metric->>'fee_percent')
    when 'difference' then coalesce(q.metric->>'difference_bps',q.metric#>>'{matched_fee,difference_bps}') end)::numeric end sort_value
  from matrix m cross join lateral (select quarters->(right(sort_by,1)::integer-1) metric) q where kind='row' and (matrix_client is null or m.key=matrix_client)
   and (not matrix_red or exists (
    select 1 from jsonb_array_elements(m.quarters) with ordinality t(metric,quarter_number)
    where (selected_quarter is null or t.quarter_number=selected_quarter)
     and (case when t.metric->>'difference_bps' is not null then t.metric->>'color'
       when t.metric#>>'{matched_fee,difference_bps}' is not null then t.metric#>>'{matched_fee,color}'
       when t.metric->>'roa_percent' is not null then t.metric->>'color'
       else coalesce(t.metric#>>'{matched_roa,color}',t.metric->>'color') end)='red'
   ))
 ),
 ordered as (select *,row_number() over(order by
  case when sort_by='label' and sort_direction='asc' then label end collate "C" asc,
  case when sort_by='label' and sort_direction='desc' then label end collate "C" desc,
  case when sort_direction='asc' then sort_value end asc nulls last,
  case when sort_direction='desc' then sort_value end desc nulls last,key collate "C") n from sortable),
 option_rows as (
  select distinct d.dimension,d.id,d.label from candidates c cross join lateral (values
   ('custodian',c.custodian_id::text,c.custodian_label),('team',coalesce(c.team_key,'sin_asignar'),coalesce(c.team_label,'Sin asignar')),
   ('advisor',coalesce(c.advisor_key,'sin_asignar'),coalesce(c.advisor_label,'Sin asignar')),
   ('client',coalesce(c.client_key,'sin_asignar'),coalesce(c.client_label,'Sin asignar')),
   ('account',c.account_id::text,c.account_label),('service',c.dimension_values->>'service',case when c.dimension_values->>'service'='sin_clasificar' then 'Sin clasificar' else c.dimension_values->>'service' end))d(dimension,id,label)
  where c.rejected is null or c.rejected=array[d.dimension]
 ),
 options as (select dimension,jsonb_agg(jsonb_build_object('id',id,'label',label) order by label collate "C",id) items from option_rows group by dimension),
 monthly as materialized (
  select d.period::date,sum(f.aum) stock,sum(f.aum)::text aum_usd,sum(f.revenue)::text revenue_usd,
   count(*) filter(where f.arows>0 and f.arows=f.avals) aum_accounts,
   count(*) filter(where f.arows=0 or f.arows<>f.avals) missing_aum,
   count(*) filter(where f.rrows=0 or f.rrows<>f.rvals) missing_revenue
  from generate_series(first_month,last_month,interval '1 month') d(period)
  left join filtered f on f.period=d.period
  where selected_quarter is null or extract(quarter from d.period)=selected_quarter group by d.period
 ),
 page as materialized (select * from ordered where n>page_offset and n<=page_offset+page_size),
 account_diagnostics as (
  select aq.q,aq.account_id,aq.label,aq.service,
   case when not q.closed then 'trimestre_abierto'
    when aq.comparable then 'incluido' else 'excluido' end roa_status,
   case when aq.service is distinct from 'Advisory' then 'no_aplica'
    when not q.closed then 'trimestre_abierto'
    when aq.comparable and aq.rated then 'incluido' else 'excluido' end fee_status,
   aq.months, aq.valid_aum and aq.months=3 and aq.s=0 zero_aum,aq.rate_status,aq.missing_months
  from account_quarters aq join quarters q on q.q=aq.q
  where aq.kind='total' and aq.p=aq.q and (include_account_detail or include_roa_exclusions or
   (group_by='account' and aq.account_id::text in (select key from page)))
 ),
 exclusions as materialized (
  select d.* from account_diagnostics d where include_roa_exclusions and d.roa_status<>'incluido'
   and (selected_quarter is not null or d.q<=(select q from period_end))
 ),
 exclusions_page as (
  select * from exclusions order by label collate "C",account_id,q limit page_size offset page_offset
 ),
 export_limits as (
  select count(distinct account_id) accounts,coalesce(sum(rrows),0) movements from filtered
 ),
 diagnostics as (
  select coalesce(jsonb_agg(to_jsonb(d) order by d.label collate "C",d.account_id,d.q),'[]') items from account_diagnostics d
 ),
 revision as (select md5(jsonb_build_object('year',report_year,'filters',filters,'group',group_by,'sort',sort_by,'direction',sort_direction,
  'tolerance_bps',tolerance_bps,'ref_head',ref_head,'formula','annual_roa_v3',
  'quarters',(select jsonb_agg(to_jsonb(q) order by q.q) from quarters q),
  'data',(select md5(string_agg(md5((to_jsonb(f)-'account_number')::text),'' order by period,account_id)) from keyed f),
  'coverage',(select jsonb_agg(to_jsonb(c) order by period,custodian_id,source) from coverage c),
  'options',(select jsonb_object_agg(dimension,items) from options))::text) value)
 select case when include_roa_exclusions then jsonb_build_object(
  'revision',(select value from revision),'year',report_year,
  'filters',filters,'reference_snapshot',ref_head,
  'period_months',case when selected_quarter is not null then 3 else (select q*3 from period_end) end,
  'options',coalesce((select jsonb_object_agg(dimension,items) from options),'{}'),
  'row_count',(select count(*) from exclusions),'offset',page_offset,'limit',page_size,
  'rows',coalesce((select jsonb_agg(to_jsonb(d) order by d.label collate "C",d.account_id,d.q) from exclusions_page d),'[]')
 ) else jsonb_build_object('revision',(select value from revision),'formula_version','annual_roa_v3','year',report_year,
  'filters',filters,'basis',basis,'reference_snapshot',ref_head,'group_by',group_by,'tolerance_bps',tolerance_bps::text,'brokerage_target',brokerage_target::text,
  'period_months',case when selected_quarter is not null then 3 else (select q*3 from period_end) end,'total',(select to_jsonb(m)-'kind' from matrix m where kind='total'),
  'services',coalesce((select jsonb_agg(to_jsonb(m)-'kind' order by key collate "C") from matrix m where kind='service'),'[]'),
  'published_at',(select max(published_at) from coverage),
  'monthly',(select jsonb_agg(to_jsonb(m)-'stock' order by period) from monthly m),
  'observed_aum_average_usd',(select avg(stock)::text from monthly),
  'year_revenue_usd',(select sum(revenue)::text from filtered),
  'options',coalesce((select jsonb_object_agg(dimension,items) from options),'{}'),
  'row_count',(select count(*) from sortable),'offset',page_offset,'limit',page_size,'sort_by',sort_by,'sort_direction',sort_direction,
  'rows',coalesce((select jsonb_agg(to_jsonb(o)-'kind'-'sort_value'-'n' order by n) from page o),'[]'),
  'comparison_entity',case when matrix_client is not null then
   (select to_jsonb(m)-'kind' from matrix m where m.kind='row' and m.key=matrix_client) end,
  'quality',jsonb_build_object('state',case when not exists(select 1 from account_months where period>=first_month and (selected_quarter is null or extract(quarter from period)=selected_quarter))
   then 'no_published_data' when not exists(select 1 from filtered where arows+rrows>0) then 'no_filter_matches' else 'observed' end,
   'unclassified_accounts',(select count(distinct account_id) from candidates where original_service is distinct from 'Advisory' and original_service is distinct from 'Brokerage' and arows+rrows>0 and (rejected is null or rejected=array['service'])),
   'expected_coverage','unconfirmed','rate_basis','published_account_quarter; no_intraperiod_history',
   'dimension_basis','month_end_assignments; current_client_and_service; REF_is_current_reference_only'),
  'coverage',coalesce((select jsonb_agg(jsonb_build_object('period',period,'custodian_id',custodian_id,'source',source,'published',active_batch_id is not null)
   order by period,custodian_id,source) from coverage c where exists(select 1 from filtered f where f.custodian_id=c.custodian_id)),'[]'))
 || case when group_by='account' and not include_account_detail then
  jsonb_build_object('account_diagnostics',(select items from diagnostics)) else '{}'::jsonb end
 || case when include_account_detail and (select count(*) from sortable)<=page_size
   and (expected_revision is null or expected_revision=(select value from revision)) then
  jsonb_build_object('account_detail',case when (select accounts from export_limits)<=10000 then jsonb_build_object(
   'includes_source_columns',include_revenue_source,
   'diagnostics',(select items from diagnostics),
   'months',coalesce((
    select jsonb_agg(jsonb_build_object(
     'period',f.period,'account_id',f.account_id,'account_number',f.account_number,'custodian',f.custodian_label,
     'team',f.team_label,'advisor',f.advisor_label,'client',f.client_label,'client_key',coalesce(f.client_key,'sin_asignar'),
     'service',f.service,
     'aum_usd',f.aum::text,'revenue_usd',f.revenue::text,'aum_rows',f.arows,'aum_values',f.avals,
     'revenue_rows',f.rrows,'revenue_values',f.rvals,'aum_batch_id',f.aum_batches[1],
     'annual_rate',case when f.service='Advisory' then f.effective_rate::text end,
     'rate_status',f.rate_status,'aum_state',f.aum_state,'revenue_state',f.revenue_state
    ) order by f.account_label collate "C",f.account_id,f.period) from assessed f
   ),'[]'),
   'movements',case when (select movements from export_limits)<=100000 then coalesce((
    select jsonb_agg(jsonb_build_object(
     'id',r.id,'account_id',r.account_id,'period',r.period,'payout_usd',r.payout_broker_usd::text,'batch_id',r.batch_id
    ) || case when include_revenue_source then jsonb_build_object(
     'source_columns',jsonb_build_array(
      r.custodian_original,r.month_original,r.year_original,r.account_original,r.name_original,r.advisor_name_original,
      r.adv_name_sec_original,r.rel_2nd_original,r.nacho_gma_original,r.ip_original,r.ip_payment_original,r.pago_ok_original,
      r.buy_sell_original,r.asset_original,r.quantity_original,r.description_original,r.cusip_original,r.price_original,
      r.ticket_original,r.ticket_o_original,r.service_charge_original,r.gross_original,r.total_original,r.payout_broker_original,
      r.payout_medina_base_original,r.final_payout_medina_percent_original,r.payout_medina_original,r.payout_rep_percent_original,r.net_payout_rep_original
     )
    ) else '{}'::jsonb end order by f.account_label collate "C",f.account_id,r.period,r.id)
    from filtered f
    cross join lateral (
     select r.* from app_private.revenue_entries r
     where r.account_id=f.account_id and r.period=f.period and r.batch_id=any(f.revenue_batches)
     offset 0 -- Conserva la búsqueda por cuenta y período en vez de reexpandir la vista publicada.
    ) r
    where f.rrows>0
   ),'[]') end
  ) end)
 else '{}'::jsonb end end into answer;
 if expected_revision is not null and expected_revision is distinct from answer->>'revision' then
  raise serialization_failure using message='Annual report changed; restart'; end if;
 return answer;
end $$;

revoke create on schema app_private from app_papa_executor;
revoke app_papa_executor from current_user granted by current_user;
commit;
