-- SINTÉTICO: mismos permisos y fuentes publicados, sin muestras reales ni accesos remotos.
\ir query-fixture.sql
update app_private.accounts set service=case when id in ('20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002') then 'Advisory' else 'Brokerage' end;
do $$ declare m date; begin
 for m in select d::date from generate_series(date '2024-01-01',date '2024-12-01',interval '1 month') d loop
  perform pg_temp.seed('aum',m,1,jsonb_build_array(jsonb_build_array(1,case when m<date '2024-04-01' then '100000' else '200000' end),jsonb_build_array(2,'300000')));
  perform pg_temp.seed('revenue',m,1,'[[1,"25"],[1,"25"],[2,"100"]]');
 end loop;
end $$;
set local role authenticated;
select public.annual_roa_report(2024,filters=>'{"service":["Advisory"]}',group_by=>'account') annual \gset
select pg_temp.assert_true(jsonb_array_length(:'annual'::jsonb->'total'->'quarters')=4,'cuatro trimestres sin detalle histórico en cliente');
select pg_temp.assert_true((:'annual'::jsonb#>>'{total,quarters,0,aum_average_usd}')::numeric=400000,'promedio de stocks consolidados, no promedio de filas');
select pg_temp.assert_true(:'annual'::jsonb#>>'{total,quarters,0,revenue_usd}'='450','múltiples ingresos idénticos legítimos, sin multiplicar por AUM/aliases');
select pg_temp.assert_true((:'annual'::jsonb#>>'{total,quarters,0,roa_percent}')::numeric=0.45,'ROA trimestral anualizado');
select pg_temp.assert_true((:'annual'::jsonb#>>'{total,annual,aum_average_usd}')::numeric=475000,'promedio anual de doce stocks, no cierre ni suma');
select pg_temp.assert_true((:'annual'::jsonb#>>'{total,annual,roa_percent}')::numeric=1800*100/475000::numeric,'ROA anual recalculado, no promedio de cuatro ROA');
select pg_temp.assert_true(:'annual'::jsonb->>'period_months'='12' and :'annual'::jsonb->>'year_revenue_usd'='1800','período anual e ingresos');
select pg_temp.assert_true((select sum((x#>>'{quarters,0,revenue_usd}')::numeric) from jsonb_array_elements(:'annual'::jsonb->'rows')x)=450,'total desde bases subyacentes');
-- Equivalencia con el motor trimestral previo, preservado para sus clientes.
do $$ declare q integer; old jsonb; new jsonb; begin
 for q in 1..4 loop
  old:=public.quarterly_roa_report(2024,q,service_filter=>'Advisory');
  new:=public.annual_roa_report(2024,filters=>'{"service":["Advisory"]}')->'total'->'quarters'->(q-1);
  perform pg_temp.assert_true((new->>'aum_average_usd')::numeric=(old#>>'{total,aum_average_usd}')::numeric,'promedio igual al trimestral');
  perform pg_temp.assert_true((new->>'roa_percent')::numeric=(old#>>'{total,roa_percent}')::numeric,'ROA igual al trimestral');
 end loop;
end $$;
-- Todas las agrupaciones y filtros combinados.
do $$ declare dimension text; report jsonb; begin
 foreach dimension in array array['total','custodian','team','advisor','client','account'] loop
  report:=public.annual_roa_report(2024,group_by=>dimension,page_size=>250);
  perform pg_temp.assert_true((select sum((x#>>'{quarters,0,aum_sum_usd}')::numeric) from jsonb_array_elements(report->'rows')x)=1200000,'AUM aditivo por '||dimension);
  perform pg_temp.assert_true((select sum((x#>>'{quarters,0,revenue_usd}')::numeric) from jsonb_array_elements(report->'rows')x)=450,'Revenue aditivo por '||dimension);
 end loop;
end $$;
select pg_temp.assert_true(public.annual_roa_report(2024,filters=>'{"account":["20000000-0000-0000-0000-000000000001","20000000-0000-0000-0000-000000000002"],"custodian":["10000000-0000-0000-0000-000000000001"],"client":["40000000-0000-0000-0000-000000000001"]}')->'total'->'quarters'->0->>'revenue_usd'='450','OR en dimensión; AND entre dimensiones');
select pg_temp.assert_true(public.annual_roa_report(2024,filters=>'{"custodian":["10000000-0000-0000-0000-000000000002"]}')->'quality'->>'state'='no_filter_matches','filtro sin coincidencias');
select pg_temp.assert_true(public.annual_roa_report(1900)->'quality'->>'state'='no_published_data','año sin datos distinto de filtro vacío');
select pg_temp.assert_true(jsonb_array_length(public.annual_roa_report(2024,filters=>'{"account":["20000000-0000-0000-0000-000000000001"]}')->'options'->'custodian')=1,'opciones dependientes');
select pg_temp.assert_true(jsonb_array_length(public.annual_roa_report(2024,filters=>'{"account":["20000000-0000-0000-0000-000000000001"]}')->'options'->'account')=2,'opciones excluyen solo su propio filtro');
select pg_temp.assert_true(public.annual_roa_report(2026,filters=>'{"team":["50000000-0000-0000-0000-000000000001"],"advisor":["30000000-0000-0000-0000-000000000001"],"client":["40000000-0000-0000-0000-000000000001"],"account":["20000000-0000-0000-0000-000000000001"],"custodian":["10000000-0000-0000-0000-000000000001"],"service":["Advisory"]}')#>'{total,quarters,0}' @>
 '{"aum_sum_usd":"100","revenue_usd":"10","account_months":1,"missing_aum":0}','FA y equipo al cierre mensual, seis filtros combinados, mes excluido no se imputa faltante');
select pg_temp.assert_true(public.annual_roa_report(2026,filters=>'{"team":["50000000-0000-0000-0000-000000000001","50000000-0000-0000-0000-000000000002"],"account":["20000000-0000-0000-0000-000000000001"]}')#>'{total,quarters,0}' @>
 '{"aum_sum_usd":"220","revenue_usd":"22","account_months":2}','múltiples equipos respetan vigencias sin multiplicar hechos');
select public.annual_roa_report(2024,group_by=>'account',page_size=>1,sort_by=>'aum_q1',sort_direction=>'desc') page \gset
select pg_temp.assert_true(:'page'::jsonb#>>'{rows,0,key}'='20000000-0000-0000-0000-000000000002','orden decimal global antes de paginación');
select pg_temp.assert_true((select count(*)=4 and bool_and(d->>'account_id'=(:'page'::jsonb#>>'{rows,0,key}') and d->>'roa_status'='incluido' and d->>'fee_status'='excluido' and d->>'rate_status'='ausente')
 from jsonb_array_elements(:'page'::jsonb->'account_diagnostics')d),'diagnósticos de la página; ROA comparable con Fee sin tasa');
select pg_temp.assert_true(public.annual_roa_report(2026,filters=>'{"quarter":1,"team":["50000000-0000-0000-0000-000000000001"],"account":["20000000-0000-0000-0000-000000000001"]}',group_by=>'account')#>'{account_diagnostics,0}'
 @> '{"months":1,"roa_status":"excluido","missing_months":null}','vigencia de equipo: un mes coincide y dos quedan fuera del filtro');
select pg_temp.assert_true(public.annual_roa_report(2024,group_by=>'account',page_size=>1,page_offset=>1,sort_by=>'aum_q1',sort_direction=>'desc',expected_revision=>:'page'::jsonb->>'revision')->'total'=:'page'::jsonb->'total','totales independientes de página');
select pg_temp.expect_error($q$select public.annual_roa_report(2024,expected_revision=>'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')$q$,'40001');
select pg_temp.expect_error($q$select public.annual_roa_report(2024,filters=>'{"unknown":[]}')$q$,'22023');
select pg_temp.expect_error($q$select public.annual_roa_report(2024,filters=>'{"account":[null]}')$q$,'22023');
select pg_temp.expect_error($q$select public.annual_roa_report(2024,filters=>'{"basis":"referencia","team":["1"]}')$q$,'22023');
reset role;
-- Helper decimal: exactitud a ambos lados de todos los umbrales, tolerancia configurable.
select pg_temp.assert_true(app_private.annual_roa_metric('{"s":300000,"revenue":112.5,"account_months":3,"aum_rows":3,"revenue_rows":1,"advisory_only":true,"weighted_rate":1500}',3,true,5) @>
 '{"color":"amber","classification":"Dentro de tolerancia"}','-5 bps inclusivo');
select pg_temp.assert_true(app_private.annual_roa_metric('{"s":300000,"revenue":112.49999999999999999999999,"account_months":3,"aum_rows":3,"revenue_rows":1,"advisory_only":true,"weighted_rate":1500}',3,true,5)->>'color'='red','menos de -5 bps sin redondear');
select pg_temp.assert_true(app_private.annual_roa_metric('{"s":300000,"revenue":125,"account_months":3,"aum_rows":3,"revenue_rows":1,"advisory_only":true,"weighted_rate":1500}',3,true,5)->>'color'='green','igual al Fee verde');
select pg_temp.assert_true(app_private.annual_roa_metric('{"s":300000,"revenue":112.5,"account_months":3,"aum_rows":3,"revenue_rows":1,"advisory_only":true,"weighted_rate":1500}',3,true,4)->>'color'='red','tolerancia configurable cambia clasificación');
do $$ declare v numeric; expected text; metric jsonb; begin
 for v,expected in select * from (values(99.99999999999999999999999::numeric,'red'),(100::numeric,'amber'),(150::numeric,'amber'),(150.00000000000000000000001::numeric,'green'),(0::numeric,'red'),(-10::numeric,'red'))t(v,c) loop
  metric:=app_private.annual_roa_metric(jsonb_build_object('s',300000,'revenue',v,'account_months',3,'aum_rows',3,'revenue_rows',1,'brokerage_only',true),3,true,5);
  perform pg_temp.assert_true(metric->>'color'=expected,'clasificación Brokerage decimal '||v);
 end loop;
end $$;
reset role;
create function pg_temp.rate_input(a integer,rate text default '0.005') returns jsonb language sql as $$
 select jsonb_build_object('account_id',('20000000-0000-0000-0000-00000000000'||a),'custodian_id','10000000-0000-0000-0000-000000000001',
 'component_key','base','quarter','2024-01-01','cutoff','2023-12-31','cutoff_evidence','SINTÉTICO: foto aplicable Q1',
 'broker','Broker SINTETICO','owner','Beneficiario SINTETICO','fee_type','Advisory SINTETICO','basis','gross','balance','100000','annual_rate',rate,
 'rate_evidence_status','confirmed_for_quarter','rate_evidence','SINTÉTICO Q1 completo','fee_rule','balance_annual_div4_v1','fee_rule_evidence','SINTÉTICO',
 'eligibility_confirmed',true,'source_file','SINTETICO.xlsx','source_sheet','SINTETICO','source_row',1,'file_sha256',repeat('a',64),
 'balance_header','Balance','normalization_evidence','SINTÉTICO proporción anual','account_evidence','SINTÉTICO UUID/custodio','reason','Revisión SINTÉTICA',
 'original_cells',jsonb_build_object('Balance','100000','Adv Fee / Retro',rate,'Owner Name payout','Beneficiario SINTETICO','Broker','Broker SINTETICO',
 'Fee type','Advisory SINTETICO','Gross anua USD',null,'ACCOUNT','000001','IP',null,'IP Des',null,'NAME','SINTETICO','Status','SINTETICO',
 'Net annual USD',null,'Payout final REP',null,'Final REP',null));
$$;

set local role authenticated;
select public.manage_commission('90000000-0000-0000-0000-000000000001','expected','91000000-0000-0000-0000-000000000001',pg_temp.rate_input(1));
select public.manage_commission('90000000-0000-0000-0000-000000000002','expected','91000000-0000-0000-0000-000000000002',pg_temp.rate_input(2,'0.01'));
select public.publish_roa_rate('92000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001',null,'SINTETICO tasa comparable Q1');
select pg_temp.assert_true(public.annual_roa_report(2024)->'total'->'quarters'->0 @> '{"fee_percent":null,"difference_bps":null,"rate_accounts":1,"missing_rate":3}', 'tasa parcial no compara subconjunto con total');
select pg_temp.assert_true((public.annual_roa_report(2024)#>>'{total,quarters,0,matched_fee,difference_bps}')::numeric=10
 and (public.annual_roa_report(2024)#>>'{total,quarters,0,matched_fee,roa_percent}')::numeric=0.6
 and public.annual_roa_report(2024)#>>'{total,quarters,0,matched_fee,revenue_usd}'='150',
 'Fee parcial usa el ROA del mismo subconjunto con tasa');
select public.publish_roa_rate('92000000-0000-0000-0000-000000000002','90000000-0000-0000-0000-000000000002',null,'SINTETICO tasa comparable Q1');
select public.annual_roa_report(2024) fee_report \gset
select pg_temp.assert_true((:'fee_report'::jsonb#>>'{total,quarters,0,fee_percent}')::numeric=0.875,'Fee ponderado por AUM, no promedio simple 0.75');
select pg_temp.assert_true((:'fee_report'::jsonb#>>'{total,quarters,0,difference_bps}')::numeric=-42.5,'desvío exacto en bps');
select pg_temp.assert_true(:'fee_report'::jsonb#>>'{total,quarters,0,color}'='red' and :'fee_report'::jsonb#>>'{total,quarters,1,fee_percent}' is null,'clasificación Advisory y sin arrastre de tasas Q1 a Q2');
select pg_temp.assert_true(:'fee_report'::jsonb#>>'{total,quarters,0,rate_aum_coverage_percent}'='100.0000000000000000','cobertura de AUM con tasa');
select public.manage_commission('90000000-0000-0000-0000-000000000003','expected','91000000-0000-0000-0000-000000000001',pg_temp.rate_input(1,'0.006')||'{"previous_id":"90000000-0000-0000-0000-000000000001"}');
select pg_temp.assert_true(public.annual_roa_report(2024)->'total'->'quarters'->0 @> '{"fee_percent":null,"difference_bps":null,"obsolete_rate":3,"color":"gray"}','tasa invalidada sin fallback');
select pg_temp.expect_error(format('select public.annual_roa_report(2024,expected_revision=>%L)',:'fee_report'::jsonb->>'revision'),'40001');
reset role;
-- Base REF: agrupación de etiquetas explícita, no identidad ni historia inventada.
insert into app_private.import_uploads(id,file_name,file_hash,file_size,storage_object_path,options,manifest,created_by)
values('93000000-0000-0000-0000-000000000001','SINTETICO.xlsx',repeat('a',64),1,'SINTETICO','{}','{}',auth.uid());
insert into app_private.reference_snapshots(id,upload_id,file_hash,payload_hash,source_sheet,source_uploader,approval_evidence)
values('94000000-0000-0000-0000-000000000001','93000000-0000-0000-0000-000000000001',repeat('a',64),'SINTETICO','SINTETICO',auth.uid(),'SINTETICO: foto revisada');
insert into app_private.reference_snapshot_rows(snapshot_id,source_row,account_id,custodian_id,client_label,advisor_label,team_label,group_error)
select '94000000-0000-0000-0000-000000000001',i,('20000000-0000-0000-0000-00000000000'||i)::uuid,
'10000000-0000-0000-0000-000000000001','Cliente REF SINTETICO','FA REF SINTETICO',case when i=1 then 'Equipo A REF SINTETICO' else 'Equipo B REF SINTETICO' end,false from generate_series(1,2)i;
insert into app_private.reference_snapshot_head values(true,'94000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.annual_roa_report(2024,filters=>'{"basis":"referencia","team":["1"],"reference_snapshot":"94000000-0000-0000-0000-000000000001"}',group_by=>'custodian') ref_report \gset
select pg_temp.assert_true(:'ref_report'::jsonb#>>'{total,quarters,0,revenue_usd}'='150','equipo REF filtra UUID explícitos; sin joins por etiqueta a hechos');
select pg_temp.assert_true(jsonb_array_length(:'ref_report'::jsonb#>'{options,account}')=1,'opciones combinadas REF y cuenta');
select pg_temp.assert_true(public.annual_roa_report(2024,filters=>'{"basis":"referencia","client":["1"],"reference_snapshot":"94000000-0000-0000-0000-000000000001"}',group_by=>'client')->>'row_count'='1','agrupa etiquetas cliente REF separado de UUID');
select pg_temp.expect_error($q$select public.annual_roa_report(2024,filters=>'{"basis":"referencia","reference_snapshot":"94000000-0000-0000-0000-000000000002"}')$q$,'40001');
select public.annual_roa_report(2024,filters=>'{"basis":"referencia","quarter":1,"team":["1"],"reference_snapshot":"94000000-0000-0000-0000-000000000001"}',group_by=>'account') account_page \gset
select public.annual_roa_report(2024,
 filters=>('{"account_detail":true}'::jsonb||(:'account_page'::jsonb->'filters')),group_by=>'account',
 expected_revision=>:'account_page'::jsonb->>'revision') account_export \gset
select pg_temp.assert_true(not (:'account_page'::jsonb ? 'account_detail')
 and :'account_export'::jsonb-'account_detail'=:'account_page'::jsonb-'account_diagnostics'
 and :'account_export'::jsonb#>'{account_detail,diagnostics}'=:'account_page'::jsonb->'account_diagnostics',
 'detalle opt-in conserva filtros, revisión, agregados y filas de la consulta');
select pg_temp.assert_true(:'account_page'::jsonb#>'{account_diagnostics,0}' @>
 '{"q":1,"roa_status":"incluido","fee_status":"excluido","rate_status":"obsoleta","missing_months":null}',
 'tasa invalidada excluye Fee pero conserva ROA bajo el filtro REF');
select pg_temp.assert_true(jsonb_array_length(:'account_export'::jsonb#>'{account_detail,months}')=3
 and :'account_export'::jsonb#>'{account_detail,months,0}' @>
 '{"period":"2024-01-01","team":"Equipo A REF SINTETICO","aum_usd":"100000","revenue_usd":"50","aum_rows":1,"revenue_rows":2,"annual_rate":null,"rate_status":"obsoleta"}',
 'detalle mensual aplica filtro REF y trimestre, preserva stock, sumas, conteos y tasa invalidada');
select pg_temp.assert_true((select count(*)=6 and count(distinct x->>'id')=6
 and sum((x->>'payout_usd')::numeric)=150 and bool_and(x->>'payout_usd'='25')
 from jsonb_array_elements(:'account_export'::jsonb#>'{account_detail,movements}')x),
 'seis movimientos repetidos legítimos, sin fan-out ni otras cuentas o períodos');
select pg_temp.assert_true(not (public.annual_roa_report(2024,filters=>'{"account_detail":true}',group_by=>'account',page_size=>1) ? 'account_detail'),
 'si no entran todas las cuentas no se entrega detalle parcial');
select public.annual_roa_report(2024,filters=>:'account_page'::jsonb->'filters',group_by=>'client') client_page \gset
select public.annual_roa_report(2024,
 filters=>('{"account_detail":true,"revenue_source_columns":true}'::jsonb||(:'client_page'::jsonb->'filters')),group_by=>'client',
 expected_revision=>:'client_page'::jsonb->>'revision') client_export \gset
select pg_temp.assert_true(:'client_export'::jsonb-'account_detail'=:'client_page'::jsonb
 and :'client_export'::jsonb#>>'{account_detail,months,0,client_key}'=:'client_page'::jsonb#>>'{rows,0,key}',
 'agrupación cliente conserva revisión y comparte la clave con el detalle mensual');
select pg_temp.assert_true(:'client_export'::jsonb#>>'{account_detail,includes_source_columns}'='true'
 and (select count(*)=6 and bool_and(jsonb_array_length(x->'source_columns')=29 and x#>>'{source_columns,23}'='25')
      from jsonb_array_elements(:'client_export'::jsonb#>'{account_detail,movements}')x)
 and position('SECRETO' in :'client_export')=0,
 'administrador obtiene las 29 columnas de los movimientos publicados sin payload privado');
reset role;
-- Un mes ausente bloquea promedio y ROA; no contamina otros trimestres.
select pg_temp.seed('aum','2024-02-01',1,'[[2,"300000"]]');
set local role authenticated;
select public.annual_roa_report(2024,filters=>'{"account":["20000000-0000-0000-0000-000000000001"]}') missing \gset
select pg_temp.assert_true(:'missing'::jsonb#>'{total,quarters,0}' @> '{"aum_average_usd":null,"roa_percent":null,"missing_aum":1,"status":"incomplete"}','mes intermedio faltante no es cero');
select pg_temp.assert_true((:'missing'::jsonb#>>'{total,quarters,0,observed_aum_average_usd}')::numeric=100000
 and :'missing'::jsonb#>'{total,quarters,0}' @> '{"aum_months":2,"matched_roa":null}', 'dos fotos quedan visibles y no alcanzan para un ROA trimestral');
select pg_temp.assert_true(:'missing'::jsonb#>>'{total,quarters,1,status}'='calculable' and :'missing'::jsonb#>>'{total,annual,status}'='incomplete','trimestre completo conservado; anual no oculta hueco');
select pg_temp.assert_true(public.annual_roa_report(2026,filters=>'{"account":["20000000-0000-0000-0000-000000000003"]}')->'total'->'quarters'->0 @> '{"aum_average_usd":null,"revenue_usd":"15","status":"incomplete"}','solo Revenue conservado');
select pg_temp.assert_true(public.annual_roa_report(2026,filters=>'{"account":["20000000-0000-0000-0000-000000000005"]}')->'total'->'quarters'->0->>'roa_percent' is null,'importe nulo no se convierte en cero');
select public.annual_roa_report(2026,filters=>'{"account_detail":true,"quarter":1,"account":["20000000-0000-0000-0000-000000000005","20000000-0000-0000-0000-000000000006"]}',group_by=>'account') missing_export \gset
select pg_temp.assert_true((:'missing_export'::jsonb#>'{account_detail,months}') @>
 '[{"account_id":"20000000-0000-0000-0000-000000000005","period":"2026-01-01","aum_usd":null,"revenue_usd":null,"aum_rows":1,"revenue_rows":1,"aum_state":"sin_importe","revenue_state":"sin_importe"},
   {"account_id":"20000000-0000-0000-0000-000000000006","period":"2026-01-01","aum_usd":"0","revenue_usd":"0","aum_state":"cero","revenue_state":"cero"}]',
 'detalle diferencia cero real de importe ausente');
select pg_temp.assert_true(:'missing_export'::jsonb#>'{account_detail,diagnostics}' @>
 '[{"account_id":"20000000-0000-0000-0000-000000000006","roa_status":"excluido","fee_status":"no_aplica",
    "missing_months":[{"period":"2026-03-01","aum":"sin_publicacion","revenue":"sin_publicacion"}]}]',
 'causas trimestrales diferencian publicación ausente y falta de importe');
reset role;
select pg_temp.seed('aum','2023-01-01',1,'[[1,"0"]]');
select pg_temp.seed('aum','2023-02-01',1,'[[1,"0"]]');
select pg_temp.seed('aum','2023-03-01',1,'[[1,"0"]]');
select pg_temp.seed('revenue','2023-01-01',1,'[[1,"0"]]');
select pg_temp.seed('revenue','2023-02-01',1,'[[1,"0"]]');
select pg_temp.seed('revenue','2023-03-01',1,'[[1,"0"]]');
set local role authenticated;
select pg_temp.assert_true(public.annual_roa_report(2023)->'total'->'quarters'->0 @> '{"status":"zero_aum","revenue_usd":"0","roa_percent":null}','cero legítimo con AUM cero no calculable');
select public.annual_roa_report(2023) partial \gset
select pg_temp.assert_true(:'partial'::jsonb->>'period_months'='3','último trimestre cerrado observado');
reset role;
-- Revenue cero sobre AUM positivo sí produce ROA 0, sin confundir con ausencia.
reset role;
do $$ declare m date; begin
 for m in select d::date from generate_series(date '2023-01-01',date '2023-03-01',interval '1 month')d loop
  perform pg_temp.seed('aum',m,1,'[[1,"100000"]]');
 end loop;
end $$;
set local role authenticated;
select pg_temp.assert_true(public.annual_roa_report(2023)->'total'->'quarters'->0 @> '{"status":"calculable","revenue_usd":"0"}'
 and (public.annual_roa_report(2023)#>>'{total,quarters,0,roa_percent}')::numeric=0,'cero observado calculable');
-- La comparación de roles usa el nuevo snapshot, no el anterior a la corrección.
select public.annual_roa_report(2023) partial \gset
reset role;
do $$ declare m date; begin
 for m in select d::date from generate_series(date '2022-07-01',date '2022-09-01',interval '1 month')d loop
  perform pg_temp.seed('aum',m,1,'[[1,"100000"]]');
  perform pg_temp.seed('revenue',m,1,'[[1,"0"]]');
 end loop;
 for m in select d::date from generate_series(make_date(extract(year from current_date)::integer+1,1,1),make_date(extract(year from current_date)::integer+1,3,1),interval '1 month')d loop
  perform pg_temp.seed('aum',m,1,'[[1,"100000"]]');
  perform pg_temp.seed('revenue',m,1,'[[1,"0"]]');
 end loop;
end $$;
set local role authenticated;
select pg_temp.assert_true(public.annual_roa_report(2022)#>'{total,annual}' @> '{"status":"incomplete","roa_percent":null,"aum_average_usd":null}','Q3 completo sin Q1/Q2 no anualiza ignorando el hueco');
select pg_temp.assert_true(public.annual_roa_report(2022)#>'{total,annual,matched_roa}'='null'::jsonb,'cohorte anual exige base en cada trimestre incluido');
select pg_temp.assert_true(public.annual_roa_report(extract(year from current_date)::integer+1)#>'{total,quarters,0}' @> '{"status":"open_quarter","roa_percent":null,"color":"gray"}','trimestre abierto aunque se carguen tres meses por adelantado');
select pg_temp.assert_true(public.annual_roa_report(extract(year from current_date)::integer+1,
 filters=>'{"roa_exclusions":true}') @> '{"period_months":0,"row_count":0,"rows":[]}',
 'un trimestre futuro queda fuera del período efectivo de la tarjeta anual');
select pg_temp.assert_true(public.annual_roa_report(extract(year from current_date)::integer+1,
 filters=>'{"roa_exclusions":true,"quarter":1}')#>'{rows,0}' @> '{"q":1,"roa_status":"trimestre_abierto"}',
 'el detalle del trimestre seleccionado explica el bloqueo por fecha');
-- Mismo contrato publicado para lector, sin fuentes/payloads privados.
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
set local request.jwt.claims='{"session_id":"00000000-0000-0000-0000-000000000002"}';
set local role authenticated;
select pg_temp.assert_true(public.annual_roa_report(2023)=:'partial'::jsonb,'lector recibe misma proyección publicada');
select pg_temp.assert_true(position('SECRETO' in public.annual_roa_report(2023)::text)=0,'sin payload privado');
select pg_temp.expect_error($q$select public.annual_roa_report(2024,filters=>'{"account_detail":true,"revenue_source_columns":true}',group_by=>'client')$q$,'42501');
select pg_temp.assert_true((select count(*)=6 and bool_and(not (x ? 'source_columns'))
 from jsonb_array_elements(public.annual_roa_report(2024,
  filters=>('{"account_detail":true}'::jsonb||(:'client_page'::jsonb->'filters')),group_by=>'client')#>'{account_detail,movements}') x),
 'lector recibe los movimientos publicados del cliente con la proyección autorizada');
reset role;
select pg_temp.assert_true(not has_function_privilege('anon','public.annual_roa_report(integer,jsonb,text,integer,integer,text,text,text,numeric)','EXECUTE'),'anónimo sin RPC');
select pg_temp.assert_true(not has_function_privilege('service_role','public.annual_roa_report(integer,jsonb,text,integer,integer,text,text,text,numeric)','EXECUTE'),'sin uso de service_role');
select pg_temp.assert_true(not has_function_privilege('authenticated','app_private.annual_roa_metric(jsonb,integer,boolean,numeric)','EXECUTE'),'helper interno');
select pg_temp.assert_true(not has_function_privilege('authenticated','app_private.roa_account_month(date,date)','EXECUTE'),'base mensual interna');
set local request.jwt.claims='{"session_id":"ffffffff-ffff-ffff-ffff-ffffffffffff"}';
set local role authenticated;
select pg_temp.expect_error($q$select public.annual_roa_report(2024)$q$,'42501');
reset role;

-- Caso financiero obligatorio, con Revenue repetido y un ajuste preservado.
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
set local request.jwt.claims='{"session_id":"00000000-0000-0000-0000-000000000001"}';
update app_private.accounts set service='Brokerage' where id='20000000-0000-0000-0000-000000000001';
update app_private.accounts set service='sin_clasificar' where id in (
 '20000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000005');
select pg_temp.seed('aum','2019-12-01',1,'[[5,"500"]]'); -- Sólo antecedente, fuera de la cifra anual observada.
select pg_temp.seed('aum','2020-01-01',1,'[[1,"900000"]]');
select pg_temp.seed('aum','2020-02-01',1,'[[1,"1000000"]]');
select pg_temp.seed('aum','2020-03-01',1,'[[1,"1100000"]]');
select pg_temp.seed('revenue','2020-01-01',1,'[[1,"400"],[1,"400"],[1,"-50"],[3,"9000"]]');
select pg_temp.seed('revenue','2020-02-01',1,'[[1,"250"]]');
select pg_temp.seed('revenue','2020-03-01',1,'[[1,"250"]]');
set local role authenticated;
select public.annual_roa_report(2020,filters=>'{"quarter":1}') partial_q \gset
select pg_temp.assert_true((:'partial_q'::jsonb#>>'{total,quarters,0,observed_aum_average_usd}')::numeric=1000000
 and (:'partial_q'::jsonb#>>'{total,quarters,0,matched_roa,roa_percent}')::numeric=0.50
 and :'partial_q'::jsonb#>'{total,quarters,0,matched_roa}' @> '{"accounts":1,"excluded_accounts":2,"revenue_usd":"1250"}'
 and :'partial_q'::jsonb->>'year_revenue_usd'='10250','ROA parcial alinea fuentes y preserva el Revenue de cuenta sin AUM en el total');
select pg_temp.assert_true(:'partial_q'::jsonb#>>'{quality,unclassified_accounts}'='1'
 and jsonb_array_length(:'partial_q'::jsonb->'monthly')=3,'clasificación cuenta sólo hechos observados y trimestre acota series');
select pg_temp.assert_true(public.quarterly_roa_report(2020,1)#>'{total,matched_roa}'=:'partial_q'::jsonb#>'{total,quarters,0,matched_roa}',
 'misma población y decimales en los dos endpoints');
select public.annual_roa_report(2020,filters=>'{"quarter":1,"roa_exclusions":true}',
 expected_revision=>:'partial_q'::jsonb->>'revision') exclusions \gset
select pg_temp.assert_true(:'exclusions'::jsonb @> '{"filters":{"quarter":1},"row_count":2}'
 and not (:'exclusions'::jsonb->'filters' ? 'roa_exclusions')
 and :'exclusions'::jsonb->'revision'=:'partial_q'::jsonb->'revision'
 and (select count(*)=2 and bool_and(d->>'roa_status'='excluido' and d->>'account_id'<>'20000000-0000-0000-0000-000000000001')
 from jsonb_array_elements(:'exclusions'::jsonb->'rows') d),
 'el detalle usa la revisión de la tarjeta y sólo incluye las dos exclusiones de su base');
select pg_temp.assert_true(public.annual_roa_report(2020,filters=>'{"quarter":1,"roa_exclusions":true}',page_size=>1,
 page_offset=>1,expected_revision=>:'exclusions'::jsonb->>'revision')->'rows'=jsonb_build_array(:'exclusions'::jsonb#>'{rows,1}'),
 'paginación aplica sobre la lista excluida antes de cortar por tamaño');
select pg_temp.expect_error($q$select public.annual_roa_report(2020,filters=>'{"roa_exclusions":false}')$q$,'22023');
select pg_temp.expect_error($q$select public.annual_roa_report(2020,filters=>'{"roa_exclusions":true,"account_detail":true}')$q$,'22023');
select public.annual_roa_report(2020,filters=>'{"service":["sin_clasificar"]}') pending_q \gset
select pg_temp.assert_true(:'pending_q'::jsonb->>'year_revenue_usd'='9000'
 and :'pending_q'::jsonb#>>'{total,quarters,0,matched_roa}' is null
 and :'pending_q'::jsonb#>>'{quality,observed_accounts}'='1','pendientes visibles, sin clasificación comercial');
select public.annual_roa_report(2020,filters=>'{"service":["Brokerage"]}') brokerage_q \gset
select pg_temp.assert_true((:'brokerage_q'::jsonb#>>'{total,quarters,0,matched_roa,aum_average_usd}')::numeric=1000000
 and (:'brokerage_q'::jsonb#>>'{total,quarters,0,matched_roa,roa_percent}')::numeric=0.50
 and :'brokerage_q'::jsonb#>'{total,quarters,0,matched_roa}' @> '{"revenue_usd":"1250","classification":"Correcto","color":"amber"}'
 and  :'brokerage_q'::jsonb->>'year_revenue_usd'='1250',
 'Brokerage solo incluye la cuenta clasificada y aplica la banda de 0,50 %');
select pg_temp.assert_true(not has_function_privilege('authenticated','app_private.roa_brokerage_band(numeric,numeric)','EXECUTE')
 and not has_function_privilege('authenticated','app_private.roa_comparable(bigint,boolean,boolean,numeric,numeric)','EXECUTE'),'helpers privados');
select pg_temp.assert_true(not has_function_privilege('authenticated','app_private.annual_roa_observed_cohort(jsonb,bigint,bigint,boolean,boolean,numeric)','EXECUTE'),'cohorte interna');
select pg_temp.expect_error($q$select public.annual_roa_report(2020,filters=>'{"quarter":null}')$q$,'22023');
reset role;

-- Payout trimestral intermitente: dos meses con movimientos y tres alcances publicados.
update app_private.accounts set service='Brokerage' where id='20000000-0000-0000-0000-000000000001';
select pg_temp.seed('aum','2020-04-01',1,'[[1,"900000"]]');
select pg_temp.seed('aum','2020-05-01',1,'[[1,"1000000"]]');
select pg_temp.seed('aum','2020-06-01',1,'[[1,"1100000"]]');
select pg_temp.seed('revenue','2020-04-01',1,'[[1,"400"],[1,"400"],[1,"-50"]]');
select pg_temp.seed('revenue','2020-05-01',1,'[[3,"9"]]');
set local role authenticated;
select pg_temp.assert_true(public.annual_roa_report(2020,filters=>'{"quarter":2,"service":["Brokerage"]}')
 #>'{total,quarters,1,matched_roa}'='null','mayo sin fila y junio sin publicación: ROA N/D');
reset role;
select pg_temp.seed('revenue','2020-06-01',1,'[[1,"500"]]');
set local role authenticated;
select public.annual_roa_report(2020,filters=>'{"quarter":2,"service":["Brokerage"],"matrix_client":"40000000-0000-0000-0000-000000000001"}',group_by=>'client',page_size=>1) feedback \gset
select pg_temp.assert_true(:'feedback'::jsonb @> '{"row_count":1,"formula_version":"annual_roa_v4"}'
 and :'feedback'::jsonb#>'{rows,0,quarters,1}' @> '{"roa_percent":null,"missing_revenue":1,"matched_roa":{"revenue_gap_months":1,"revenue_usd":"1250","color":"amber"}}'
 and (:'feedback'::jsonb#>>'{rows,0,quarters,1,matched_roa,roa_percent}')::numeric=0.50
 and :'feedback'::jsonb->>'year_revenue_usd'='1250','ROA parcial sobre Revenue observado y filtros de matriz previos a paginación');
select pg_temp.assert_true(public.annual_roa_report(2020,filters=>:'feedback'::jsonb->'filters'||'{"brokerage_target":"0.65","matrix_red":true}',group_by=>'client') @>
 '{"row_count":0,"comparison_entity":{"quarters":[{},{"matched_roa":{"color":"amber","classification":"Correcto"}}]}}',
 'el objetivo de enlaces anteriores no altera las bandas ni el filtro rojo');
select pg_temp.assert_true(public.annual_roa_report(2020,filters=>:'feedback'::jsonb->'filters'||'{"roa_exclusions":true}',group_by=>'client',expected_revision=>:'feedback'::jsonb->>'revision')
 ->>'row_count'='0',
 'la cuenta con Revenue intermitente participa en la base y sale del listado de exclusiones');
reset role;
select pg_temp.seed('revenue','2020-05-01',1,'[[1,null],[3,"9"]]');
set local role authenticated;
select pg_temp.assert_true(public.annual_roa_report(2020,filters=>'{"quarter":2}')
 #>'{total,quarters,1,matched_roa}'='null','un movimiento con importe faltante sigue bloqueando la base comparable');
reset role;
rollback;
\o
\echo 'OK ROA anual: cuatro trimestres, promedio, ratios, filtros, opciones, grupos, orden, revisión, estados, umbrales y permisos.'
