import { readFileSync } from "node:fs";
import assert from 'node:assert/strict';
import { readSheet } from 'read-excel-file/node';
import { strFromU8, unzipSync } from 'fflate';

// Next real → Auth/transporte sintético → PostgreSQL efímero real. Nunca GMA remoto.
export async function verifyAnnualRoa({request,appOrigin,sql,keepReference=false}) {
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
 const previousSnapshot=sql('select snapshot_id from app_private.reference_snapshot_head').trim();
 if (!previousSnapshot) {
  const unassignedHTML=await (await request('/rentabilidad?anio=2024&agrupar=team')).text();
  assert.ok(unassignedHTML.includes('Todavía no hay una foto REF publicada.'));
  assert.ok(!unassignedHTML.includes('equipo=sin_asignar'));
 }
 const snapshot='96000000-0000-0000-0000-000000000002';
 sql(`insert into app_private.import_uploads(id,file_name,file_hash,file_size,storage_object_path,options,manifest,created_by)
 values('96000000-0000-0000-0000-000000000001','REF SINTETICO.xlsx',repeat('a',64),1,'REF SINTETICO ANUAL','{}','{}','00000000-0000-0000-0000-000000000001');
 insert into app_private.reference_snapshots(id,upload_id,file_hash,payload_hash,source_sheet,source_uploader,approval_evidence)
 values('${snapshot}','96000000-0000-0000-0000-000000000001',repeat('a',64),'SINTETICO','SINTETICO','00000000-0000-0000-0000-000000000001','SINTETICO: foto anual revisada');
 insert into app_private.reference_snapshot_rows(snapshot_id,source_row,account_id,custodian_id,client_label,advisor_label,team_label,group_error)
 values('${snapshot}',1,'20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Cliente REF SINTETICO','FA REF SINTETICO','Equipo A REF SINTETICO',false),
 ('${snapshot}',2,'20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','Otro cliente REF SINTETICO','Otro FA REF SINTETICO','Equipo B REF SINTETICO',false);
 insert into app_private.reference_snapshot_head values(true,'${snapshot}') on conflict(singleton) do update set snapshot_id=excluded.snapshot_id;`);
 const account='20000000-0000-0000-0000-000000000001';
 const path='/api/rentabilidad/anual?anio=2026&agrupar=account&cuenta='+account;
 assert.equal((await fetch(appOrigin+path,{redirect:'manual'})).status,401);
 const response=await request(path);assert.equal(response.status,200);
 assert.match(response.headers.get('cache-control'),/private, no-store/);
 const report=await response.json();assert.equal(report.total.quarters.length,4);
 assert.equal(report.basis,'historica');
 assert.equal(report.account_detail,undefined);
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
 assert.match(binary.headers.get('content-disposition'),/por-cuenta\.xlsx/);
 const monthly=await readSheet(bytes,'Por cuenta y mes');
 const may=monthly.find(row=>row[2]==='2026-05');
 assert.equal(may[0],'0001');assert.equal(may[17],'100.123456789123456789');assert.equal(may[18],'0.15');
 assert.equal(may[16].length,36);
 const movements=await readSheet(bytes,'Movimientos de Revenue');
 assert.equal(movements.length,8,'siete movimientos activos, fuera las versiones reemplazadas y la candidata');
 assert.deepEqual(movements.filter(row=>row[2]==='2026-02').map(row=>row[4]),['12']);
 const mayMovements=movements.filter(row=>row[2]==='2026-05');
 assert.deepEqual(mayMovements.map(row=>row[4]).sort(),['-0.05','0.1','0.1']);
 assert.equal(new Set(mayMovements.map(row=>row[6])).size,3);
 const exact=await readSheet(bytes,'Decimales exactos');
 assert.equal(exact[1][2],report.rows[0].quarters[0].aum_average_usd??report.rows[0].quarters[0].observed_aum_average_usd??'N/D');
 assert.equal(exact[1][3],report.rows[0].quarters[0].revenue_usd??'N/D');
 const consolidated=exact.filter(row=>row[0]==='Total consolidado · todas las entidades');
 assert.equal(consolidated.length,4);
 assert.equal(consolidated[0][3],report.total.quarters[0].revenue_usd??'N/D');
 const matrix=await readSheet(bytes,'Rentabilidad');assert.ok(matrix.length>=4);
 const uiPath='/rentabilidad?anio=2024&periodo=1&agrupar=account&limite=1';
 const refHTML=await (await request(uiPath)).text();
 assert.ok(refHTML.includes('Equipo A REF SINTETICO')&&refHTML.includes('Equipo B REF SINTETICO'));
 assert.ok(refHTML.includes('Bases de ROA y Fee'));
 assert.match(refHTML,/ROA ·\s*(?:<!-- -->)?Incluida/);
 assert.ok(!refHTML.includes('Base de equipo, FA y cliente'));
 const legacyHTML=await (await request(uiPath+'&base=historica&equipo='+account)).text();
 assert.ok(legacyHTML.includes('Equipo A REF SINTETICO')&&legacyHTML.includes('Se quitaron los filtros de asignaciones con vigencia del enlace'));
 const staleHTML=await (await request(uiPath+'&base=referencia&equipo=1&foto_ref='+account)).text();
 const refreshRef=staleHTML.match(/href="([^"]+)"[^>]*>Volver a consultar con el último REF publicado</)?.[1].replaceAll('&amp;','&');
 assert.ok(refreshRef&&!refreshRef.includes('equipo=')&&!refreshRef.includes('foto_ref='));
 assert.ok((await (await request(refreshRef)).text()).includes('Equipo A REF SINTETICO'));
 const linkedExport=refHTML.match(/href="([^"]+)"[^>]*>Exportar Excel con la base completa</)?.[1].replaceAll('&amp;','&');
 assert.match(linkedExport,/base=referencia/);
 assert.ok(!linkedExport.includes('foto_ref='));
 const refBinary=await request(linkedExport);
 assert.equal(refBinary.status,200);
 const refBook=Buffer.from(await refBinary.arrayBuffer());
 const refQuarters=await readSheet(refBook,'Por cuenta y trimestre');
 const refMonthly=await readSheet(refBook,'Por cuenta y mes');
 const refDiagnostics=await readSheet(refBook,'Bases ROA y Fee por cuenta');
 assert.equal(refDiagnostics.length,3,'la base comparable incluye ambas cuentas aunque la pantalla esté paginada');
 assert.ok(refDiagnostics.slice(1).every(row=>row[3]==='Q1' && row[6]==='Incluida' && row[8]==='Incluida'));
 assert.equal(refQuarters.length,3,'las dos cuentas se exportan aunque la página tenga una');
 assert.equal(refMonthly.length,7);
 assert.deepEqual([...new Set(refMonthly.slice(1).map(row=>row[3]))],['Equipo A REF SINTETICO','Equipo B REF SINTETICO']);
 assert.equal(refMonthly[1][19],'0.0064');
 const filterPath=`/api/rentabilidad/anual?anio=2024&periodo=1&agrupar=account&base=referencia&equipo=1&foto_ref=${snapshot}`;
 const filteredResponse=await request(filterPath);
 assert.equal(filteredResponse.status,200);
 const refFiltered=await filteredResponse.json();
 assert.equal(refFiltered.row_count,1);assert.equal(refFiltered.year_revenue_usd,'150');
 const filteredExport=filterPath+'&formato=xlsx&revision='+refFiltered.revision;
 assert.equal((await fetch(appOrigin+filteredExport)).status,401);
 const readerFile=await request(filteredExport);
 assert.equal(readerFile.status,200);
 const readerBytes=Buffer.from(await readerFile.arrayBuffer());
 const adminFile=await request(filteredExport,true);
 assert.equal(adminFile.status,200);
 const adminBytes=Buffer.from(await adminFile.arrayBuffer());
 const readerMovements=await readSheet(readerBytes,'Movimientos de Revenue');
 assert.equal(readerMovements.length,7);
 assert.deepEqual(await readSheet(adminBytes,'Movimientos de Revenue'),readerMovements,'ambos roles reciben los mismos movimientos publicados');
 assert.deepEqual(await readSheet(adminBytes,'Por cuenta y mes'),await readSheet(readerBytes,'Por cuenta y mes'));
 const clientUI=uiPath.replace('agrupar=account','agrupar=client');
 const clientHTML=await (await request(clientUI)).text();
 assert.ok(clientHTML.includes('Ver bases de ROA y Fee por cuenta'));
 const clientExport=clientHTML.match(/href="([^"]+)"[^>]*>Exportar Excel con la base completa</)?.[1].replaceAll('&amp;','&');
 assert.match(clientExport,/formato=xlsx-completo/);
 assert.match(clientExport,/agrupar=client/);
 assert.equal((await fetch(appOrigin+clientExport)).status,401);
 assert.equal((await request(clientExport.replace(/revision=[a-f\d]+/,'revision='+'a'.repeat(32)))).status,409);
 const clientReader=await request(clientExport), clientAdmin=await request(clientExport,true);
 assert.equal(clientReader.status,200);assert.equal(clientAdmin.status,200);
 assert.match(clientReader.headers.get('cache-control'),/private, no-store/);
 const clientReaderBook=Buffer.from(await clientReader.arrayBuffer()), clientAdminBook=Buffer.from(await clientAdmin.arrayBuffer());
 const clientRows=await readSheet(clientReaderBook,'Por cliente y trimestre');
 assert.equal(clientRows.length,3,'exporta todos los clientes con una sola fila visible');
 assert.deepEqual(clientRows.slice(1).map(row=>[row[1],row[3],row[5],row[15]]),[['1','Q1',150,'150'],['2','Q1',300,'300']]);
 assert.equal(clientRows[1][7],0.0064,'Fee numérico disponible en el resumen por cliente');
 const clientMonthly=await readSheet(clientReaderBook,'Por cuenta y mes');
 assert.equal(clientMonthly.length,7);
 assert.deepEqual([...new Set(clientMonthly.slice(1).map(row=>row[20]))],['1','2']);
 assert.deepEqual(await readSheet(clientReaderBook,'Bases ROA y Fee por cuenta'),await readSheet(clientAdminBook,'Bases ROA y Fee por cuenta'));
 const clientMovements=await readSheet(clientReaderBook,'Movimientos de Revenue');
 assert.equal(clientMovements.length,10);
 assert.equal(clientMovements.slice(1).reduce((sum,row)=>sum+BigInt(row[4]),0n),450n);
 assert.equal(new Set(clientMovements.slice(1).map(row=>row[6])).size,9);
 assert.deepEqual(await readSheet(clientAdminBook,'Movimientos de Revenue'),clientMovements);
 assert.doesNotMatch(strFromU8(unzipSync(clientReaderBook)['xl/workbook.xml']),/Columnas de origen de Revenue/);
 const sourceRows=await readSheet(clientAdminBook,'Columnas de origen de Revenue');
 assert.equal(sourceRows[0].slice(0,29).length,29);
 assert.equal(sourceRows[0][23],'Payout broker');
 assert.equal(sourceRows.length,10);
 assert.deepEqual(sourceRows.slice(1).map(row=>[row[23],row[33]]),clientMovements.slice(1).map(row=>[row[4],row[6]]));
 assert.ok(!JSON.stringify(sourceRows).includes('SECRETO SINTETICO'));
 const filteredClientPath=filterPath.replace('agrupar=account','agrupar=client');
 const filteredClient=await (await request(filteredClientPath)).json();
 const filteredClientFile=await request(filteredClientPath+'&formato=xlsx-completo&revision='+filteredClient.revision);
 assert.equal(filteredClientFile.status,200);
 const filteredClientBook=Buffer.from(await filteredClientFile.arrayBuffer());
 assert.equal((await readSheet(filteredClientBook,'Por cliente y trimestre')).length,2);
 assert.equal((await readSheet(filteredClientBook,'Bases ROA y Fee por cuenta')).length,2);
 assert.equal((await readSheet(filteredClientBook,'Movimientos de Revenue')).length,7);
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
 const q2Accounts=await (await request(quarterPath.replace('agrupar=custodian','agrupar=account'))).json();
 assert.ok(q2Accounts.account_diagnostics.some(d=>d.roa_status==='excluido' && d.missing_months.some(m=>m.aum==='sin_publicacion')));
 assert.equal((await request(quarterPath.replace('periodo=2','periodo=0'))).status,400);
 const quarterBytes=Buffer.from(await (await request(quarterPath+'&formato=xlsx&revision='+q2.revision)).arrayBuffer());
 const quarterExact=await readSheet(quarterBytes,'Decimales exactos');
 const quarterTotal=quarterExact.find(row=>row[0]==='Total consolidado · todas las entidades');
 assert.equal(quarterTotal[1],'Q2');
 assert.equal(quarterTotal[4],q2.total.quarters[1].matched_roa.roa_percent);
 const quarterHTML=await (await request(quarterPath.replace('/api/rentabilidad/anual','/rentabilidad'))).text();
 assert.ok(quarterHTML.includes('ROA parcial')&&quarterHTML.includes('AUM disponible en 3 de 3 meses'));
 if (!keepReference) {
  sql(previousSnapshot
   ? `update app_private.reference_snapshot_head set snapshot_id='${previousSnapshot}' where snapshot_id='${snapshot}'`
   : `delete from app_private.reference_snapshot_head where snapshot_id='${snapshot}'`);
 }
 console.log('OK ROA anual HTTP: roles, cuatro trimestres, filtros múltiples, estados, revisión y Excel con cifras idénticas a API/UI.');
}
