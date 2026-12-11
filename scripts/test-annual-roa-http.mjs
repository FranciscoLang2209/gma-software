import { readFileSync } from "node:fs";
import assert from 'node:assert/strict';
import { readSheet } from 'read-excel-file/node';

// Next real → Auth/transporte sintético → PostgreSQL efímero real. Nunca GMA remoto.
export async function verifyAnnualRoa({request,appOrigin,sql}) {
 const fixture=readFileSync('tests/database/query-fixture.sql','utf8');
 const seed=fixture.slice(fixture.indexOf('create function pg_temp.seed'),fixture.indexOf("select pg_temp.seed('aum'"));
 sql(`set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
 set request.jwt.claims='{"session_id":"00000000-0000-0000-0000-000000000001"}';
 ${seed}
 do $$ declare m date; begin
 for m in select d::date from generate_series(date '2024-01-01',date '2024-12-01',interval '1 month')d loop
 perform pg_temp.seed('aum',m,1,'[[1,"100000"],[2,"300000"]]');
 perform pg_temp.seed('revenue',m,1,'[[1,"25"],[1,"25"],[2,"100"]]');
 perform pg_temp.seed('aum',(m+interval '1 year')::date,2,jsonb_build_array(jsonb_build_array(7,900000+100000*((extract(month from m)::integer-1)%3))));
 perform pg_temp.seed('revenue',(m+interval '1 year')::date,2,'[[7,"400"],[7,"25"]]');
 perform pg_temp.seed('revenue',(m+interval '1 year')::date,1,'[[3,"1200"]]');
 end loop; end $$;`);
 const rateTest=readFileSync('tests/database/quarterly-roa.test.sql','utf8');
 const rateHelper=rateTest.slice(rateTest.indexOf('create function pg_temp.rate_input'),rateTest.indexOf('set local role authenticated;',rateTest.indexOf('create function pg_temp.rate_input')));
 sql(`set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
 set request.jwt.claims='{"session_id":"00000000-0000-0000-0000-000000000001"}';
 update app_private.accounts set service='Advisory' where id in ('20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002');
 update app_private.accounts set service='Brokerage' where id='20000000-0000-0000-0000-000000000007';
 ${rateHelper}
 set role authenticated;
 do $$ declare q integer; a integer; event uuid; quarter date; begin
 for q in 1..4 loop
 quarter:=make_date(2024,q*3-2,1);
 for a in 1..2 loop
 event:=gen_random_uuid();
 perform public.manage_commission(event,'expected',gen_random_uuid(),pg_temp.rate_input(a,case when a=1 then '0.0064' else '0.0048' end)||
 jsonb_build_object('quarter',quarter,'cutoff',quarter-1,'rate_evidence','SINTETICO tasa confirmada para este trimestre'));
 perform public.publish_roa_rate(gen_random_uuid(),event,null,'SINTETICO tasa comparable del trimestre');
 end loop;end loop;end $$;`);
 const account='20000000-0000-0000-0000-000000000001';
 const path='/api/rentabilidad/anual?anio=2026&agrupar=account&cuenta='+account;
 assert.equal((await fetch(appOrigin+path,{redirect:'manual'})).status,401);
 const response=await request(path);assert.equal(response.status,200);
 assert.match(response.headers.get('cache-control'),/private, no-store/);
 const report=await response.json();assert.equal(report.total.quarters.length,4);
 assert.deepEqual(await (await request(path,true)).json(),report);
 const html=await (await request(path.replace('/api/rentabilidad/anual','/rentabilidad'))).text();
 assert.ok(html.includes('Análisis de rentabilidad trimestral')&&html.includes('Matriz de rentabilidad trimestral'));
 assert.ok(html.includes('Exportar Excel')&&html.includes('Agrupar por'));
 assert.ok(!html.includes('SECRETO SINTETICO')&&!html.includes('source_event_id'));
 for(const q of [1,2,3,4])assert.ok(html.includes('Q'+q));
 assert.equal((await request(path+'&revision='+'a'.repeat(32))).status,409);
 assert.equal((await request(path+'&cuenta=bad')).status,400);
 assert.equal((await request(path+'&formato=csv')).status,400);
 const filtered=await (await request('/api/rentabilidad/anual?anio=2026&cuenta='+account+'&cuenta=20000000-0000-0000-0000-000000000003&agrupar=custodian')).json();
 assert.equal(filtered.group_by,'custodian');assert.ok(filtered.total.quarters[0].accounts>=2);
 const binary=await request(path+'&formato=xlsx&revision='+report.revision);
 assert.equal(binary.status,200);assert.match(binary.headers.get('content-type'),/spreadsheetml/);
 const bytes=Buffer.from(await binary.arrayBuffer());
 const exact=await readSheet(bytes,'Decimales exactos');
 assert.equal(exact[1][2],report.rows[0].quarters[0].aum_average_usd??report.rows[0].quarters[0].observed_aum_average_usd??'N/D');
 assert.equal(exact[1][3],report.rows[0].quarters[0].revenue_usd??'N/D');
 const consolidated=exact.filter(row=>row[0]==='Total consolidado · todas las entidades');
 assert.equal(consolidated.length,4);
 assert.equal(consolidated[0][3],report.total.quarters[0].revenue_usd??'N/D');
 const matrix=await readSheet(bytes,'Rentabilidad');assert.ok(matrix.length>=4);
 const noPeriod=await (await request('/rentabilidad')).text();assert.ok(noPeriod.includes('Elegí un año'));
 assert.ok((await (await request('/rentabilidad?anio=1900')).text()).includes('Sin datos publicados para el año'));
 assert.ok((await (await request('/rentabilidad?anio=2026&cuenta=eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee')).text()).includes('Sin datos para los filtros seleccionados'));
 const quarterPath='/api/rentabilidad/anual?anio=2025&periodo=2&agrupar=custodian';
 const q2=await (await request(quarterPath)).json();
 assert.equal(q2.formula_version,'annual_roa_v2');
 assert.equal(q2.monthly.length,3);assert.equal(q2.monthly[0].period,'2025-04-01');
 assert.equal(q2.year_revenue_usd,'4875');
 assert.equal(q2.total.quarters[1].matched_roa.revenue_usd,'1275');
 assert.equal(q2.total.quarters[1].roa_percent,null);
 assert.equal(q2.total.quarters[1].matched_roa.accounts,1);
 assert.equal((await request(quarterPath.replace('periodo=2','periodo=0'))).status,400);
 const quarterBytes=Buffer.from(await (await request(quarterPath+'&formato=xlsx&revision='+q2.revision)).arrayBuffer());
 const quarterExact=await readSheet(quarterBytes,'Decimales exactos');
 const quarterTotal=quarterExact.find(row=>row[0]==='Total consolidado · todas las entidades');
 assert.equal(quarterTotal[1],'Q2');
 assert.equal(quarterTotal[4],q2.total.quarters[1].matched_roa.roa_percent);
 const quarterHTML=await (await request(quarterPath.replace('/api/rentabilidad/anual','/rentabilidad'))).text();
 assert.ok(quarterHTML.includes('ROA parcial')&&quarterHTML.includes('AUM disponible en 3 de 3 meses'));
 console.log('OK ROA anual HTTP: roles, cuatro trimestres, filtros múltiples, estados, revisión y Excel con cifras idénticas a API/UI.');
}
