# Reporte anual de rentabilidad — auditoría y plan, 2026-12-11

## Hallazgos

- `/rentabilidad` ya tiene comparación T1–T4, detalle de un trimestre y Recharts 3.10.1. Falta matriz, filtros múltiples, clasificación Advisory por desvío y XLSX.
- Los hechos publicados son `aum_current` y `revenue_current`; sus punteros versionados excluyen candidatos/reemplazados. AUM es único por cuenta/mes; Revenue admite filas repetidas. Las fuentes se agregan antes de relacionarlas.
- Cuenta y custodio tienen FK obligatoria. Cliente es opcional. FA/asignación y membresía de equipo se resuelven al cierre mensual con vigencias y prioridad FA sobre manual. Cliente/servicio son actuales, sin historia.
- REF publicado conserva etiquetas por UUID de cuenta; no acredita identidades ni historia. Se ofrecerá una base REF explícita, separada de la atribución fechada, para poder analizar esas referencias sin inventar asignaciones.
- `roa_rate_versions` conserva tasa anual proporcional por cuenta/trimestre, revisión, fuente y evidencia; las invalidaciones excluyen referencias obsoletas. Master fue confirmado para un rango de trimestres; no existe un historial intratrimestral que permita inventar prorrateos.
- La normalización de importación conserva literales y relaciones ambiguas pendientes. No se cambiarán originales, tasas ni correspondencias desde el reporte. Las etiquetas se usan para presentación, nunca para unir hechos.
- Se reutilizan Auth SSR, ejecutor privado NOLOGIN/NOBYPASSRLS, RLS, respuestas privadas sin caché, Recharts, CSS/UI y `fflate` para empaquetar XLSX. Sin dependencias nuevas.

## Plan

1. RPC anual de una lectura: fuentes por cuenta/mes, atribución existente, filtros OR dentro de dimensión y AND entre dimensiones; opciones dependientes; agrupación independiente; cuatro trimestres, consolidado y paginación/orden con revisión.
2. Fórmula común decimal SQL, clasificación Advisory con tolerancia provisional configurable de 5 bps y Brokerage 0,40%/0,60%; cobertura y estados distintos. Indicador anual recalculado desde bases de meses, sin promedio de ratios.
3. Extender la ruta ROA con dashboard anual, matriz fija y gráficos; conservar enlaces trimestrales anteriores como profundización.
4. Exportar todas las páginas a XLSX con revisión consistente, cifras SQL, agrupación/colores y hoja de cobertura/metodología.
5. Pruebas unitarias, SQL, HTTP, QA visual sintético, lint/typecheck/build. Documentar resultados y límites. Migración local sin aplicar a producción.

## Fuentes técnicas consultadas

[Funciones Supabase](https://supabase.com/docs/guides/database/functions), [snapshot de funciones STABLE, PostgreSQL 17](https://www.postgresql.org/docs/17/xfunc-volatility.html), [Recharts ComposedChart](https://recharts.github.io/en-US/api/ComposedChart/). Se conserva el lockfile existente.

## Implementación y contrato

`/rentabilidad?anio=2024` abre el reporte anual, integrado en el módulo existente.
Los enlaces que incluyen `trimestre` conservan el detalle trimestral anterior y
su API; no se cambia el AUM al cierre de Resumen, Análisis ni Cuentas.
No se introducen servicios, dependencias, modelos de identidad ni datos de demo
en el runtime. Una base caída o una migración ausente producen indisponibilidad.

`GET /api/rentabilidad/anual` llama `public.annual_roa_report` con el cliente SSR
del usuario. Wrapper invoker STABLE y ejecutor privado sujeto a RLS, sin login,
sin bypass, sin cambios de permisos de tablas. Una consulta agrega las fuentes
independientemente por cuenta/mes y resuelve la atribución por conjuntos. Los
aliases sólo eligen una etiqueta de presentación. No hay solicitudes por cuenta.
Se reutilizan los índices existentes; la prueba de capacidad no justifica agregar
índices nuevos. No hay caché financiera: consultas dinámicas y API privada no-store.
La revisión cambia al publicar/corregir datos, tasas, referencias u opciones.

| Parámetro URL | Regla |
| --- | --- |
| `anio` | Obligatorio, 1900–9998. Sin año la pantalla invita a elegirlo. |
| `custodio`, `equipo`, `comercial`, `cuenta`, `cliente`, `servicio` | Hasta 100 selecciones por dimensión, repitiendo el parámetro; OR dentro de dimensión y AND entre dimensiones. |
| `base` | La pantalla usa automáticamente `referencia` con la última versión publicada del REF, incluido `Grupo` para equipo. La API conserva `historica` como valor predeterminado, con equipo y FA al cierre mensual y cliente actual. |
| `foto_ref` | UUID de foto REF; obligatorio al seleccionar equipo/FA/cliente en esa base. Cambio de foto devuelve 409. |
| Valores de entidades | UUID internos en base histórica; `sin_asignar` para equipo/FA/cliente. REF usa representantes de etiqueta de la foto publicada. Cuenta y custodio siempre UUID. Identificadores externos siguen como texto de presentación. |
| `servicio` | Advisory, Brokerage o sin_clasificar. Ausencia incluye todas las etiquetas y cuentas sin clasificar. |
| `agrupar` | total, team, custodian, advisor, account, client; independiente de filtros. |
| `orden`, `direccion` | label o aum/revenue/roa/fee/difference_q1–q4; asc/desc. Orden decimal global, nulos al final, desempate por clave. |
| `limite`, `offset`, `revision` | 25/0 por defecto, límite UI/API 250; páginas siguientes requieren revisión. Los totales no dependen de la página. |
| `tolerancia` | 0–100 bps, dos decimales; inicial 5, provisional y configurable por consulta. Se incluye en revisión, UI y Excel. |
| `formato=xlsx` | Exporta todas las entidades en un solo snapshot SQL, hasta 10.000. Con `agrupar=account` incluye también el detalle mensual y hasta 100.000 movimientos de Revenue. Si se supera un límite, devuelve 413 y pide acotar filtros. |
| `formato=xlsx-completo` | Descarga la base publicada de la selección para cualquier agrupación. Incluye hasta 10.000 entidades y cuentas y hasta 100.000 movimientos. Para administradores agrega las 29 columnas de origen de los movimientos publicados. |
| `formato=xlsx-matriz` | Descarga la matriz y su cálculo trimestral para todas las páginas, hasta 10.000 entidades. Usa la consulta del reporte, incluso al agrupar por cuenta. |

Se conservan también filtros REF heredados (`ref_snapshot`, `ref_cliente`,
`ref_comercial`, `ref_equipo`). Las opciones excluyen su propio filtro para permitir
ampliar la selección, y respetan las demás dimensiones y el año. Al abrir un
enlace de la base histórica, la pantalla quita sus selecciones de equipo, FA y
cliente y vuelve a la primera página. Si se publica un REF nuevo, un enlace
filtrado con la versión anterior permite reiniciar los filtros de clasificación.
Los errores se muestran en la pantalla.

La matriz tiene dos niveles de encabezados, primera columna y encabezados fijos,
scroll horizontal y vertical, orden por indicador/trimestre, paginación y total
calculado desde las bases. La fila permite filtrar una entidad y, para cuentas,
abrir el detalle mensual existente. Gráficos y tooltips usan las mismas métricas
SQL que la matriz. La comparación de entidades identifica explícitamente que
muestra la página actual; todas las entidades se incluyen en totales y Excel.

## Fórmulas y decisiones financieras

Sea `S` la suma de stocks mensuales consolidados, `R` la suma de Payout broker,
y `W = SUM(AUM cuenta/mes × tasa anual publicada para su trimestre)`.

- Trimestre: `AUM promedio = S/3`; `ROA % = 1200 × R/S`.
- Fee anual ponderado: `Fee % = 100 × W/S` sobre la misma población Advisory.
- Desvío: `bps = 100 × (1200 × R − 100 × W)/S`.
- Advisory: verde si desvío ≥ 0; amarillo entre −tolerancia y 0; rojo por debajo.
- Brokerage: rojo <0,40%; amarillo 0,40%–0,60% inclusive; verde >0,60%. Sin Fee.
- Anual: Q1 hasta el último trimestre cerrado con registros financieros filtrados.
  Con `N` meses: `AUM = S/N`, `ROA % = R × 12/N ÷ (S/N) × 100 = 1200 × R/S`.
  Doce meses se identifica como anual; menos, anualizado del período explícito.
  Huecos, importes ausentes y cobertura insuficiente impiden el ratio; no se
  seleccionan sólo trimestres convenientes ni se promedian porcentajes.
- Revenue conocido del año incluye Q1–Q4, también trimestres abiertos, y se
  identifica como subtotal posiblemente parcial. El indicador del período usa
  únicamente su alcance cerrado explícito.

`annual_roa_metric` centraliza cálculo y clasificación. Todas las operaciones son
numeric PostgreSQL; la API transmite decimales como strings/null. Los colores se
calculan con productos cruzados antes de redondear. Number sólo posiciona píxeles.
AUM faltante no se divide entre menos meses ni se arrastra; cero, negativo, nulo,
sin datos, incompleto y trimestre abierto tienen estados distintos. Revenue cero
requiere registros explícitos; su ausencia no se certifica como cero movimientos.

Las tasas se seleccionan por cuenta y trimestre y última revisión publicada,
respetando invalidaciones. No hay fallback a una tasa actual ni a otra versión
obsoleta. Master puede aportar referencias confirmadas para un rango de trimestres;
esto no acredita cambios intratrimestrales. No existe historia intratrimestral
modelada: se informa esa limitación, sin inventar un prorrateo. Una tasa ausente
no equivale a 0%. Si faltan tasas o bases, el Fee/desvío quedan N/D; no se compara
el ROA total con el Fee de un subconjunto. Conjuntos mixtos conservan su ROA,
pero no reciben semáforo Advisory/Brokerage ni comparación de Fee global.

Cobertura de cuentas = cuentas con alguna tasa en el período / cuentas Advisory.
Cobertura de AUM = exposición mensual Advisory con tasa / exposición Advisory;
se informa N/D si faltan fotos o hay bases negativas. Los cuenta-meses sin tasa
u obsoletos se muestran por separado. Para un trimestre la tasa es constante por
cuenta; para el anual la cobertura de AUM contempla cada trimestre disponible.

## Exportación

XLSX OOXML empaquetado con fflate. Las fórmulas de cálculo se generan en el
exportador con referencias locales. Los textos de origen se tratan como literales.
Hojas: Rentabilidad (encabezados agrupados, formatos USD/%, bps, colores,
paneles inmovilizados y total), Cobertura y método (año/base/filtros/agrupación,
revisión, período, tolerancia, estados por entidad/trimestre y publicaciones
fuente/mes/custodio) y Decimales exactos (strings SQL sin pérdida). Las etiquetas,
incluso las que comienzan con `=`, se escriben como texto. Excel puede limitar
sus celdas numéricas a 15 dígitos significativos; la tercera hoja conserva el valor
original del reporte. Los ceros se exportan como números y N/D como texto.
La descarga enlazada desde UI exige su revisión; si cambian datos devuelve 409.

**Descargar matriz en Excel** abre el libro en Rentabilidad y agrega la tabla
trimestral, Cobertura y método y Decimales exactos. Conserva el orden, los
filtros de matriz y el consolidado de los filtros generales. El libro omite
el detalle mensual, los movimientos y las columnas de origen.

Ambas descargas de la pantalla incluyen la tabla de Excel
`RentabilidadTrimestral`. Cada fila corresponde a una entidad y un trimestre.
El consolidado aparece en esa tabla únicamente al elegir Consolidado general.
Las columnas T y U contienen el AUM promedio y el Revenue de la base de ROA.
En el ROA parcial corresponden a la población comparable. La columna V
anualiza el Revenue de la base multiplicándolo por cuatro. G divide V por T.
El desvío en I usa el ROA comparable con Fee de W y la tasa de H. Los
resultados publicados se guardan junto con las fórmulas. La clasificación y
los decimales exactos corresponden a la revisión descargada.

Para una tabla dinámica, usá Trimestre en columnas y la entidad en filas.
El campo calculado de ROA divide la suma de Revenue anualizado base ROA USD
por la suma de AUM promedio base ROA USD en cada trimestre. Para desglosar
la selección general por cuenta, cliente, custodio, equipo o FA, la base
completa ofrece `BasesPorCuenta`. El ROA por trimestre se obtiene con
12 × suma de Revenue base ROA USD / suma de AUM mensual base ROA USD.
Las cuentas fuera de la base tienen esos importes vacíos. Los cambios de
equipo o FA dentro del trimestre figuran como «Varios en el trimestre».

**Exportar Excel con la base completa** conserva la agrupación, el año o trimestre,
los filtros aplicados y la revisión de la pantalla. El archivo incluye todas las
páginas. Sus hojas de datos tienen un solo encabezado fijo y filtros de Excel.

- **Por cliente y trimestre** abre el archivo cuando la agrupación es Cliente.
  Incluye una fila por cliente y trimestre con AUM promedio, Revenue, ROA, Fee
  Advisory, desvío y estado. Para otras agrupaciones, la primera hoja toma la
  entidad seleccionada. Los indicadores sin base comparable quedan vacíos.
- **Por cuenta y mes** incluye las etiquetas de la base activa, el servicio,
  la foto AUM y el Revenue conocido, recuentos de valores, tasa si aplica e ID
  de importación de AUM cuando hay una foto publicada.
- **Movimientos de Revenue** incluye una fila por Payout broker publicado con
  mes, importe, cliente, equipo, FA, servicio, ID de movimiento e ID de
  importación. Conserva repeticiones.
- **Columnas de origen de Revenue**, disponible para administradores, contiene
  las 29 columnas por movimiento publicado como texto, más Payout broker USD
  numérico e identificadores para relacionar el movimiento con el resto del libro.

El ID de cuenta relaciona la hoja mensual con los movimientos. En la agrupación
Cliente, el ID cliente del reporte enlaza esos datos con la hoja trimestral. Para
REF su valor es específico de la foto publicada. El número externo se escribe
como texto para preservar ceros iniciales. Las celdas numéricas faltantes quedan
vacías y los valores exactos se incluyen en columnas de texto. El detalle sale de
los mismos cuenta-meses del reporte bajo la misma revisión. El ejecutor y RLS
aplican los permisos de datos publicados, y PostgreSQL exige rol administrador
para solicitar las columnas de origen. Archivos, filas en preparación y payloads
privados quedan fuera del libro. La descarga requiere las migraciones
`20261216150917`, `20261216151705` y `20261216152656`. Los movimientos se leen
por cuenta, período y lote activo. La RPC de descarga tiene un presupuesto de
30 segundos. El reporte paginado usa la RPC habitual.

## Integridad y pendientes del negocio

Hallazgos del esquema y documentación existente, sin nueva consulta a producción:
cuentas requieren custodio por FK; los Revenue publicados requieren cuenta. Lo
pendiente de relacionar en preparación permanece fuera de publicados y no se
convierte automáticamente en un hecho válido. Clientes, equipos y FA pueden
estar ausentes en cuentas publicadas y se conservan en el consolidado y Sin asignar.
Los dos pares ambiguos y la cobertura histórica documentados anteriormente no se
repararon en esta etapa. No se editaron originales ni se deduplicó Revenue.

Siguen pendientes: validar económicamente Payout broker para estos servicios,
universo esperado/altas-bajas y cero movimientos; aprobar tolerancia inicial de
5 bps; aportar historia si se necesitan tasas intratrimestrales o clasificación
histórica de cliente/servicio. El cálculo sigue siendo provisional observado.

## Archivos y validación

| Área | Archivos principales |
| --- | --- |
| SQL y permisos | `supabase/migrations/20261211135239_annual_roa_report.sql` |
| Contrato y acceso | `src/lib/roa/annual/contracts.ts`, `server.ts`; `src/app/api/rentabilidad/anual/route.ts` |
| Excel | `src/lib/roa/annual/workbook.ts` |
| Interfaz | `src/components/roa-annual-{screen,filters,chart}.tsx`; integración en `roa-screen.tsx`, página ROA y `globals.css` |
| Unitarias | `tests/annual-roa.test.ts` |
| SQL | `tests/database/annual-roa.test.sql`, ampliaciones de `quarterly-roa-capacity.test.sql` y `managed-migrations.test.sql`; `scripts/test-database.sh` |
| HTTP/navegador | `scripts/test-annual-roa-{http,browser}.mjs`, integrados en `test-dashboard.mjs` y `test-quality-browser.mjs`; actualización del vacío anual en `test-roa-http.mjs` |

Verificaciones locales con Node 24.22.3 y PostgreSQL 17.12:

- `npm test`: 103/103, incluidas multiselección, parámetros/revisión, fórmulas
  como texto, lectura XLSX por biblioteca independiente, formatos/colores,
  N/D/cero, texto con apariencia de fórmula y ocultación de Fee Brokerage.
- `npm run lint`, `npm run typecheck`, `npm run build`: correctos.
- `npm run test:db`: suite completa correcta, incluidas migraciones bajo operador
  sin SUPERUSER, permisos, concurrencia y restauración. Prueba anual específica
  adicional correcta tras ampliar combinaciones de FA/equipos. Comprueba las seis
  agrupaciones, tasas ponderadas/faltantes/obsoletas, unidades/umbrales exactos,
  cero legítimo, AUM cero, huecos, trimestre abierto y equivalencia con el motor
  trimestral previo para sus métricas comunes.
- Capacidad: 800 cuentas × 12 meses, 19.200 hechos financieros sintéticos; consulta
  anual paginada ~470 ms y exportación de todas las entidades ~503 ms en una
  ejecución local, ambas bajo el timeout de 8 s. No promete latencia remota.
- `node scripts/test-dashboard.mjs`: circuito integral Next → PostgreSQL correcto,
  con Auth/PostgREST/Storage sintéticos, incluyendo los módulos anteriores y
  nuevo contrato anual, permisos y Excel con valores idénticos a API/UI.
- Chrome real mediante `node scripts/test-dashboard.mjs --browser --annual-only`:
  administrador y lector, 1440/390 px, gráficos, encabezados/columna fija, ausencia
  de overflow global, ordenamiento, descarga, multiselección, agrupación, año,
  Brokerage y vacío; cero errores JavaScript. No certifica uso remoto ni una
  auditoría manual con lector de pantalla. Se utilizan playwright-core y Chrome
  disponibles en el entorno, sin agregarlos al lockfile de la aplicación.

Logs locales: `/tmp/gma-annual-{unit,typecheck,lint,build,db,http,browser}.log`.
Las capturas contienen exclusivamente datos sintéticos. Ruta persistente de
entrega de capturas: se registra en `progress.md` al cerrar el QA.

La migración se aplicó en GMA con autorización del dueño. Supabase registró
`20261211135239`. El SQL registrado coincide con el local y los recuentos y
huellas de AUM, Revenue, tasas y punteros publicados coinciden antes y después.
La verificación de permisos y los pasos de entrega están en [progress.md](progress.md).
La conciliación económica con los Excel reales sigue pendiente.
