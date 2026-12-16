// QA solo contra el arnés local y datos SINTÉTICOS, en Chrome real.
import assert from 'node:assert/strict';
import {join} from 'node:path';
export async function verifyAnnualRoaBrowser({page,appOrigin,artifacts}) {
 assert.equal(new URL(appOrigin).hostname,'127.0.0.1');
 const base='/rentabilidad?anio=2024&agrupar=account';
 await page.goto(appOrigin+base);await page.waitForLoadState('networkidle');
 await page.getByRole('heading',{name:'Análisis de rentabilidad trimestral',exact:true}).waitFor();
 assert.equal(await page.getByRole('combobox',{name:'Base de equipo, FA y cliente',exact:true}).count(),0);
 assert.equal(await page.locator('.annual-matrix thead tr').count(),2);
 assert.ok(await page.locator('.annual-matrix tbody tr').count()>=2);
 assert.ok(await page.locator('.annual-charts svg.recharts-surface').count()>=2);
 for(const width of [1440,390]) {
  await page.setViewportSize({width,height:1000});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'anual sin overflow '+width);
  await page.screenshot({path:join(artifacts,'annual-dashboard-'+width+'.png'),fullPage:true});
  const matrix=page.locator('.annual-matrix');await matrix.scrollIntoViewIfNeeded();
  const before=await matrix.locator('tbody th').first().boundingBox();
  await matrix.evaluate(el=>el.scrollLeft=el.scrollWidth);
  const after=await matrix.locator('tbody th').first().boundingBox();
  assert.ok(Math.abs(before.x-after.x)<2,'primera columna fija');
  await matrix.screenshot({path:join(artifacts,'annual-matrix-'+width+'.png')});
  await matrix.evaluate(el=>el.scrollLeft=0);
 }
 await page.setViewportSize({width:1440,height:1000});
 await page.getByRole('button',{name:'Comparar entidades',exact:true}).click();
 assert.ok(await page.locator('.annual-comparison-list li').count()>0);
 await page.getByLabel('Comparar por',{exact:true}).selectOption('revenue_usd');
 assert.match(await page.locator('.annual-comparison-list li').first().textContent(),/USD/);
 await page.getByRole('button',{name:'Revenue trimestral',exact:true}).click();
 await page.getByRole('link',{name:'Ordenar AUM promedio · USD Q1',exact:true}).click();
 await page.waitForURL(url=>url.searchParams.get('orden')==='aum_q1');await page.waitForLoadState('networkidle');
 await page.locator('.annual-matrix th[aria-sort="ascending"]').waitFor();
 const downloadEvent=page.waitForEvent('download');
 await page.getByRole('link',{name:'Exportar Excel completo por cuenta',exact:true}).click();
 const download=await downloadEvent;assert.equal(download.suggestedFilename(),'gma-rentabilidad-2024-por-cuenta.xlsx');
 const teamChoice=page.locator('.annual-filter').filter({has:page.getByText('Equipo comercial',{exact:true})});
 await page.setViewportSize({width:390,height:1000});
 await teamChoice.locator('summary').click();
 await teamChoice.getByRole('checkbox',{name:/Equipo (A )?REF SINTETICO/}).check();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'filtro abierto sin overflow');
 await page.getByRole('button',{name:'Aplicar filtros',exact:true}).click();
 await page.waitForURL(url=>url.searchParams.get('base')==='referencia'&&url.searchParams.get('equipo')==='1');
 assert.ok(new URL(page.url()).searchParams.has('foto_ref'));
 await page.getByRole('link',{name:/Quitar Equipo (A )?REF SINTETICO/}).waitFor();
 await page.waitForFunction(()=>document.querySelectorAll('.annual-matrix tbody tr').length===1);
 await page.setViewportSize({width:1440,height:1000});
 await page.goto(appOrigin+base);await page.waitForLoadState('networkidle');
 // Selector múltiple dependiente, aplicación y drill-down conservan el año.
 const accountChoice=page.locator('.annual-filter').filter({has:page.locator('label[id]',{hasText:'Cuenta'})});
 await accountChoice.locator('summary').click();
 await accountChoice.locator('input[type="checkbox"]').first().check();
 await page.waitForResponse(r=>r.url().includes('/api/rentabilidad/anual')&&r.request().method()==='GET');
 await page.getByRole('button',{name:'Aplicar filtros',exact:true}).click();
 await page.waitForURL(url=>url.searchParams.getAll('cuenta').length===1);await page.waitForLoadState('networkidle');
 await page.waitForFunction(()=>document.querySelectorAll('.annual-matrix tbody tr').length===1);
 await page.getByRole('combobox',{name:'Agrupar por',exact:true}).click();
 await page.getByRole('option',{name:'Custodio',exact:true}).click();
 await page.getByRole('button',{name:'Aplicar filtros',exact:true}).click();
 await page.waitForURL(url=>url.searchParams.get('agrupar')==='custodian');await page.waitForLoadState('networkidle');
 assert.equal(new URL(page.url()).searchParams.get('anio'),'2024');
 assert.equal(new URL(page.url()).searchParams.getAll('cuenta').length,1);
 // Brokerage muestra referencias, oculta Fee en matriz/XLSX (ver pruebas de archivo).
 await page.goto(appOrigin+'/rentabilidad?anio=2025&periodo=2&servicio=Brokerage');await page.waitForLoadState('networkidle');
 await page.locator('.annual-matrix').waitFor();
 assert.equal(await page.locator('.annual-matrix thead tr:first-child th').count(),4);
 assert.equal(await page.locator('.annual-matrix thead tr:nth-child(2) th').count(),3);
 await page.getByRole('link',{name:'Quitar Brokerage',exact:true}).click();
 await page.waitForURL(url=>!url.searchParams.has('servicio'));await page.waitForLoadState('networkidle');
 assert.equal(new URL(page.url()).searchParams.get('periodo'),'2');
 await page.getByText('ROA parcial',{exact:true}).first().waitFor();
 await page.screenshot({path:join(artifacts,'partial-coverage-1440.png'),fullPage:true});
 await page.goto(appOrigin+'/rentabilidad?anio=1900');await page.waitForLoadState('networkidle');
 await page.getByRole('heading',{name:'Sin datos publicados para el año',exact:true}).waitFor();
 console.log('OK navegador anual: 1440/390, gráficos, matriz fija, orden, descarga, multiselección, agrupación, año, Brokerage y vacío. Capturas: '+artifacts);
}
