import { strToU8, zipSync } from "fflate";
import { HEADERS } from "../../imports/contracts.ts";
import { sumDecimals } from "../../imports/decimal.ts";
import { ACCOUNT_COHORT_STATUS, ANNUAL_DIMENSIONS, roaBasis, serviceLabel, MONTH_STATES, accountCoverage, displayedMetric, matrixMetrics, metricCoverage, metricStatus, reportQuarters, roaPeriodLabel, type AnnualAccountMonth, type AnnualReport, type AnnualRoaExclusions } from "./contracts.ts";

const xml = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const column = (index: number): string => index < 26 ? String.fromCharCode(65 + index) : column(Math.floor(index / 26) - 1) + column(index % 26);
// Traslado decimal textual: únicamente formato de exportación; no recalcula ratios.
export function percentageFraction(value: string) {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  const digits = whole.padStart(3, "0");
  return `${negative ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}${fraction}`;
}
type Cell = { value: string | null; numeric?: boolean; style?: number; formula?: string };
const textCell = (value: string): Cell => ({ value });
const numberCell = (value: string | number | null, style = 0): Cell => ({ value: value === null ? null : String(value), numeric: true, style });
const percentCell = (value: string | null): Cell => numberCell(value === null ? null : percentageFraction(value), 3);
// Las fórmulas solo reciben referencias de celda generadas aquí. El valor
// decimal queda disponible también para lectores de XLSX que no recalculan.
const calculated = (cell: Cell, formula: string): Cell => cell.value === null ? cell : { ...cell, formula };
const wrapTextStyle = 5;
function rowsXml(rows: Cell[][]) {
  return rows.map((cells, row) => {
    const lines = Math.max(1, ...cells.filter(c => c.style === wrapTextStyle).map(c => c.value?.split("\n").length ?? 1));
    return `<row r="${row + 1}"${lines > 1 ? ` ht="${15 * lines}" customHeight="1"` : ""}>${cells.map((c, col) => {
      const attr = `r="${column(col)}${row + 1}" s="${c.style ?? 0}"`;
      if (c.numeric) {
        if (c.value === null) return `<c ${attr}/>`;
        const formula = c.formula ? `<f>${xml(c.formula)}</f>` : "";
        return `<c ${attr}>${formula}<v>${xml(c.value)}</v></c>`;
      }
      return `<c ${attr} t="inlineStr"><is><t xml:space="preserve">${xml(c.value ?? "N/D")}</t></is></c>`;
    }).join("")}</row>`;
  }).join("");
}
function worksheet(rows: Cell[][], extra = "", frozenRows = 0, firstColumnWidth = 44, columns = 32, widths?: number[]) {
  const pane = frozenRows ? `<pane xSplit="1" ySplit="${frozenRows}" topLeftCell="B${frozenRows + 1}" activePane="bottomRight" state="frozen"/>` : "";
  const columnDefinitions = widths?.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")
    ?? `<col min="1" max="1" width="${firstColumnWidth}" customWidth="1"/><col min="2" max="${columns}" width="26" customWidth="1"/>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><cols>${columnDefinitions}</cols><sheetData>${rowsXml(rows)}</sheetData>${extra}</worksheet>`;
}
type Sheet = string | { xml: string; table: { name: string; headers: string[]; ref: string } };
function flatSheet(headers: string[], rows: Cell[][], firstColumnWidth?: number, widths?: number[], tableName?: string): Sheet {
  const ref = `A1:${column(headers.length - 1)}${rows.length + 1}`;
  const table = tableName && rows.length ? { name: tableName, headers, ref } : null;
  const extra = table
    ? '<tableParts count="1"><tablePart xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></tableParts>'
    : `<autoFilter ref="${ref}"/>`;
  const data = worksheet([headers.map(value => ({ value, style: 1 })), ...rows], extra, 1, firstColumnWidth, headers.length, widths);
  return table ? { xml: data, table } : data;
}
const colorStyle = { gray: 6, red: 7, amber: 8, green: 9 } as const;

function quarterlySheets(report: AnnualReport) {
  const quarterlySheet = {
    total: "Consolidado por trimestre", team: "Por equipo y trimestre", custodian: "Por custodio y trimestre",
    advisor: "Por FA y trimestre", account: "Por cuenta y trimestre", client: "Por cliente y trimestre",
  }[report.group_by];
  const entities = report.group_by === "total" ? [report.total] : report.rows;
  const quarters = reportQuarters(report);
  const entityQuarters = entities.flatMap((entity, index) => quarters.map((q, offset) => {
    const row = index * quarters.length + offset + 2;
    const metric = entity.quarters[q - 1];
    const shown = displayedMetric(metric);
    // El ROA parcial y el desvío con tasa pueden usar poblaciones distintas.
    const base = roaBasis(metric);
    const comparable = metric.difference_bps !== null ? metric : metric.matched_fee;
    const revenue = base?.revenue_usd ?? null;
    const values = [shown.aum_average_usd, shown.revenue_usd, shown.roa_percent, shown.fee_percent, shown.difference_bps];
    return [
      textCell(entity.label), textCell(entity.key), numberCell(report.year), textCell(`Q${q}`),
      numberCell(shown.aum_average_usd, 2), numberCell(shown.revenue_usd, 2),
      calculated(percentCell(shown.roa_percent), `IF(OR(T${row}<=0,V${row}=""),"",V${row}/T${row})`),
      percentCell(shown.fee_percent),
      calculated(numberCell(shown.difference_bps, 4), `IF(COUNT(W${row},H${row})=2,(W${row}-H${row})*10000,"")`),
      textCell(metricStatus(metric)), textCell(shown.classification), numberCell(metric.account_months),
      numberCell(metric.aum_months ?? null), numberCell(metric.revenue_months ?? null),
      ...values.map(value => textCell(value ?? "")),
      numberCell(base?.aum_average_usd ?? null, 2), numberCell(revenue, 2),
      calculated(numberCell(revenue === null ? null : sumDecimals([revenue, revenue, revenue, revenue]), 2), `IF(U${row}="","",U${row}*4)`),
      comparable === metric ? calculated(percentCell(metric.roa_percent), `G${row}`) : percentCell(comparable?.roa_percent ?? null),
      textCell(metric.roa_percent !== null ? "Completa" : metric.matched_roa ? "Parcial" : "Sin base"),
      numberCell(base?.accounts ?? null), numberCell(metric.roa_percent !== null ? 0 : metric.matched_roa?.excluded_account_months ?? null),
      textCell(base?.aum_average_usd ?? ""), textCell(revenue ?? ""),
    ];
  }));
  const headers = [
    report.group_by === "total" ? "Entidad" : ANNUAL_DIMENSIONS[report.group_by],
    report.group_by === "account" ? "ID cuenta" : report.group_by === "client" ? "ID cliente del reporte" : "ID entidad",
    "Año", "Trimestre", "AUM promedio USD", "Revenue USD", "ROA anualizado", "Advisory Fee anual",
    "Desvío bps", "Estado ROA", "Clasificación", "Cuenta-meses", "Meses con AUM", "Meses con Revenue",
    "AUM promedio exacto USD", "Revenue exacto USD", "ROA exacto %", "Fee exacto %", "Desvío exacto bps",
    "AUM promedio base ROA USD", "Revenue base ROA USD", "Revenue anualizado base ROA USD",
    "ROA comparable con Fee", "Base ROA", "Cuentas en base ROA", "Cuenta-meses fuera de base ROA",
    "AUM exacto base ROA USD", "Revenue exacto base ROA USD",
  ];
  const widths = [44, 38, 10, 15, ...headers.slice(4).map(h => Math.max(23, h.length + 5))];
  return { [quarterlySheet]: flatSheet(headers, entityQuarters, 44, widths, "RentabilidadTrimestral") };
}

function detailSheets(report: AnnualReport) {
  const detail = report.account_detail;
  if (!detail?.movements) return {};
  const rateStatuses = { vigente: "Publicada", obsoleta: "Obsoleta", ausente: "Sin tasa", no_aplica: "No aplica" };
  const byAccountMonth = new Map(detail.months.map(m => [`${m.account_id}/${m.period}`, m]));
  const accountMonthly = detail.months.map(m => [
    textCell(m.account_number ?? ""), textCell(m.custodian), textCell(m.period.slice(0, 7)),
    textCell(m.team ?? "Sin asignar"), textCell(m.advisor ?? "Sin asignar"), textCell(m.client ?? "Sin asignar"),
    textCell(serviceLabel(m.service)), numberCell(m.aum_usd, 2), numberCell(m.revenue_usd, 2),
    numberCell(m.aum_rows), numberCell(m.aum_values), numberCell(m.revenue_rows), numberCell(m.revenue_values),
    numberCell(m.annual_rate, 3), textCell(rateStatuses[m.rate_status]), textCell(m.account_id), textCell(m.aum_batch_id ?? ""),
    textCell(m.aum_usd ?? ""), textCell(m.revenue_usd ?? ""), textCell(m.annual_rate ?? ""),
    textCell(m.client_key),
    textCell(m.aum_state ? MONTH_STATES[m.aum_state] : ""), textCell(m.revenue_state ? MONTH_STATES[m.revenue_state] : ""),
  ]);
  const movements = detail.movements.map(m => {
    const month = byAccountMonth.get(`${m.account_id}/${m.period}`);
    return [
      textCell(month?.account_number ?? ""), textCell(month?.custodian ?? ""), textCell(m.period.slice(0, 7)),
      numberCell(m.payout_usd, 2), textCell(m.payout_usd ?? ""), textCell(m.account_id), textCell(m.id), textCell(m.batch_id),
      textCell(month?.client ?? "Sin asignar"), textCell(month?.team ?? "Sin asignar"), textCell(month?.advisor ?? "Sin asignar"),
      textCell(serviceLabel(month?.service ?? null)), textCell(month?.client_key ?? ""),
    ];
  });
  const sheets: Record<string, Sheet> = {
    "Por cuenta y mes": flatSheet([
      "Número de cuenta", "Custodio", "Mes", "Equipo", "FA", "Cliente", "Servicio", "AUM USD", "Revenue USD",
      "Fotos AUM", "Fotos con importe", "Movimientos Revenue", "Movimientos con importe", "Tasa anual Advisory", "Estado de la tasa",
      "ID cuenta", "ID importación AUM", "AUM exacto USD", "Revenue exacto USD", "Tasa anual exacta (decimal)",
      "ID cliente del reporte", "Estado AUM", "Estado Revenue",
    ], accountMonthly, 24),
    "Movimientos de Revenue": flatSheet([
      "Número de cuenta", "Custodio", "Mes", "Payout broker USD", "Payout broker exacto USD", "ID cuenta", "ID movimiento", "ID importación Revenue",
      "Cliente", "Equipo", "FA", "Servicio", "ID cliente del reporte",
    ], movements, 24),
  };
  if (detail.diagnostics) {
    const accountQuarters = new Map<string, AnnualAccountMonth[]>();
    for (const month of detail.months) {
      const q = Math.ceil(Number(month.period.slice(5, 7)) / 3);
      const key = `${month.account_id}/${q}`;
      const months = accountQuarters.get(key) ?? [];
      months.push(month);
      accountQuarters.set(key, months);
    }
    sheets["Bases ROA y Fee por cuenta"] = flatSheet([
      "Cuenta", "ID cuenta", "Año", "Trimestre", "Servicio", "Meses en la selección",
      "Base ROA", "Motivos ROA", "Base Fee", "Motivos Fee", "Estado de la tasa",
      "Custodio", "Cliente", "ID cliente del reporte", "Equipo", "FA", "Tasa anual Advisory",
      "Suma AUM mensual base ROA USD", "Revenue base ROA USD", "Suma AUM exacta base ROA USD", "Revenue exacto base ROA USD",
    ], detail.diagnostics.map(d => {
      const reasons = accountCoverage(d);
      const months = accountQuarters.get(`${d.account_id}/${d.q}`) ?? [];
      const first = months[0];
      // Una asignación puede cambiar dentro del trimestre. Evitar atribuir todo el saldo al último FA.
      const assignment = (field: "team" | "advisor") => months.every(m => m[field] === first?.[field])
        ? first?.[field] ?? "Sin asignar" : "Varios en el trimestre";
      const included = d.roa_status === "incluido";
      const aum = included ? sumDecimals(months.flatMap(m => m.aum_usd ?? [])) : null;
      const revenue = included ? sumDecimals(months.flatMap(m => m.revenue_usd ?? [])) : null;
      return [
        textCell(d.label), textCell(d.account_id), numberCell(report.year), textCell(`Q${d.q}`),
        textCell(serviceLabel(d.service)), numberCell(d.months),
        textCell(ACCOUNT_COHORT_STATUS[d.roa_status]), { value: reasons.roa.join("\n"), style: wrapTextStyle },
        textCell(ACCOUNT_COHORT_STATUS[d.fee_status]), { value: reasons.fee.join("\n"), style: wrapTextStyle }, textCell(rateStatuses[d.rate_status]),
        textCell(first?.custodian ?? ""), textCell(first?.client ?? "Sin asignar"), textCell(first?.client_key ?? ""),
        textCell(assignment("team")), textCell(assignment("advisor")), numberCell(first?.annual_rate ?? null, 3),
        numberCell(aum, 2), numberCell(revenue, 2), textCell(aum ?? ""), textCell(revenue ?? ""),
      ];
    }), undefined, [32, 38, 10, 15, 20, 26, 19, 56, 19, 42, 24, 26, 36, 38, 30, 30, 26, 36, 26, 38, 38], "BasesPorCuenta");
  }
  if (detail.includes_source_columns) {
    sheets["Columnas de origen de Revenue"] = flatSheet([
      ...HEADERS.revenue, "Cliente del reporte", "Payout broker USD", "ID cliente del reporte", "ID cuenta", "ID movimiento", "ID importación Revenue",
    ], detail.movements.map(m => {
      const month = byAccountMonth.get(`${m.account_id}/${m.period}`);
      return [
        ...HEADERS.revenue.map((_, index) => textCell(m.source_columns?.[index] ?? "")),
        textCell(month?.client ?? "Sin asignar"), numberCell(m.payout_usd, 2), textCell(month?.client_key ?? ""),
        textCell(m.account_id), textCell(m.id), textCell(m.batch_id),
      ];
    }), 24);
  }
  return sheets;
}

export function buildAnnualWorkbook(report: AnnualReport, matrixOnly = false) {
  const quarters = reportQuarters(report);
  const columns = matrixMetrics(report);
  const metrics = columns.map(m => m.key);
  const labels = columns.map(m => m.label);
  const headers = [textCell("Entidad"), ...labels.flatMap(label => quarters.map((_, i) => textCell(i === 0 ? label : "")))];
  const subheaders = [textCell(ANNUAL_DIMENSIONS[report.group_by]), ...labels.flatMap(() => quarters.map(q => textCell(`Q${q}`)))];
  headers.forEach(c => c.style = 1); subheaders.forEach(c => c.style = 1);
  const entities = [...report.rows.filter(row => row.key !== "total" || report.group_by !== "total"), { ...report.total, label: "Total consolidado · todas las entidades" }];
  const rows: Cell[][] = [[textCell(`GMA · Rentabilidad trimestral ${report.year}`)], headers, subheaders];
  for (const entity of entities) {
    rows.push([textCell(entity.label), ...metrics.flatMap(key => quarters.map(q => {
      const m = displayedMetric(entity.quarters[q - 1]);
      const raw = m[key];
      const percent = key === "roa_percent" || key === "fee_percent";
      return { value: percent && raw !== null ? percentageFraction(raw) : raw, numeric: raw !== null,
        style: key === "roa_percent" ? colorStyle[m.color] : percent ? 3 : key === "difference_bps" ? 4 : 2 };
    }))]);
  }
  const merges = quarters.length < 2 ? "" : labels.map((_, i) => `<mergeCell ref="${column(1 + i * 4)}2:${column(4 + i * 4)}2"/>`).join("");
  const info: Cell[][] = [
    ["Reporte", String(report.year), ANNUAL_DIMENSIONS[report.group_by]].map(textCell),
    ["Revisión", report.revision].map(textCell),
    ["AUM promedio observado de la selección · USD", report.observed_aum_average_usd ?? "N/D"].map(textCell),
    ["Revenue conocido de la selección · USD", report.year_revenue_usd ?? "N/D"].map(textCell),
    ["Filtros (identificadores y base)", JSON.stringify(report.filters)].map(textCell),
    ["Atribución", report.basis === "referencia" ? "REF actual; etiquetas, sin identidades ni vigencias históricas" : "FA/equipo al cierre mensual; cliente y servicio actuales"].map(textCell),
    ["Tolerancia Advisory provisional · bps", report.tolerance_bps, "Pendiente de validación del negocio"].map(textCell),
    ["Brokerage", "Bajo < 0,40 % · Correcto de 0,40 % a 0,60 % inclusive · Muy bueno > 0,60 %.", "Solo cuentas clasificadas como Brokerage."].map(textCell),
    ["Metodología", "AUM trimestral comparable = suma de stocks mensuales consolidados /3; Revenue = SUM(Payout broker); ROA trimestral % = Revenue ×1200 / suma de stocks; Fee % = SUM(AUM × tasa anual) ×100 / SUM(AUM); desvío bps = (ROA% − Fee%) ×100."].map(textCell),
    ["Período anualizado", report.filters.quarter ? `Q${report.filters.quarter} ${report.year}` : `${report.period_months} meses desde Q1. Revenue conocido incluye los cuatro trimestres y puede ser parcial.`].map(textCell),
    ["Cobertura parcial", ["annual_roa_v3", "annual_roa_v4"].includes(report.formula_version)
      ? "El ROA parcial exige tres fotos válidas y tres publicaciones de Revenue del custodio. Usa el Revenue observado del trimestre, con al menos un movimiento y todos los importes presentes. Los meses sin movimientos siguen visibles. El Fee usa además una tasa publicada."
      : "AUM observado = promedio de los meses con stock conocido. El ROA parcial usa cuentas comparables con tres meses válidos por trimestre. El Fee compara con el ROA de las cuentas que además tienen tasa publicada."].map(textCell),
    ["Tasas", "Versiones publicadas por cuenta/trimestre. Sin historia intratrimestral; no se aplica retroactivamente una tasa actual sin evidencia. Cobertura de cuentas = con alguna tasa en el período; la cobertura por AUM considera cada mes."].map(textCell),
    ["Calidad", "Cobertura esperada sin certificar; datos observados provisionales. Payout broker pendiente de validación económica. Ausencia no es cero. Conjuntos mixtos no comparan ROA total contra Fee Advisory."].map(textCell),
    ["Precisión Excel", "Excel puede limitar los números a 15 dígitos significativos. La hoja Decimales exactos conserva como texto todos los valores SQL sin pérdida; los formatos visuales no cambian los cálculos."].map(textCell),
  ];
  if (report.filters.matrix_client || report.filters.matrix_red || report.filters.matrix_search) {
    info.push(["Filtros de matriz", "La búsqueda, el cliente y el semáforo filtran las filas de la hoja trimestral. El consolidado y el detalle de cuenta y movimiento siguen los filtros generales."].map(textCell));
  }
  if (report.account_detail || matrixOnly) {
    info.push(["Tabla dinámica", "Usá RentabilidadTrimestral con un trimestre por columna. El ROA es la suma de Revenue anualizado base ROA USD dividida por la suma de AUM promedio base ROA USD. Los porcentajes y las filas de totales de la matriz se consultan por separado."].map(textCell));
    info.push(["Cálculo del ROA", "La base completa usa los importes de la matriz. En el ROA parcial se usan solo los importes comparables. Para el desvío se usa el ROA de la base con tasa. La clasificación y las cifras exactas corresponden a la revisión exportada."].map(textCell));
  }
  if (report.account_detail) {
    info.push(["Detalle de la selección", "ID cuenta vincula las hojas y conserva las cuentas de distintos custodios separadas. Al agrupar por Cliente, el ID cliente vincula los trimestres con los cuenta-meses y movimientos de esta revisión."].map(textCell));
    info.push(["Unidad de análisis", "La hoja mensual contiene una fila por cuenta y mes. Sumá Revenue por período y compará AUM mes a mes. Para análisis trimestral usá los indicadores calculados en la primera hoja."].map(textCell));
    if (report.account_detail.diagnostics) info.push(["Bases ROA y Fee por cuenta", "Para agrupar por cuenta, cliente, equipo, FA o custodio usá BasesPorCuenta. Por trimestre, dividí 12 × la suma de Revenue base ROA USD por la suma de AUM mensual base ROA USD. Las cuentas excluidas tienen bases vacías. Esta tabla sigue los filtros generales."].map(textCell));
    info.push(["Movimientos de Revenue", "Una fila por registro publicado de Payout broker, con repetidos legítimos. Importe vacío indica un faltante. Las columnas exactas conservan los valores textuales. La tasa anual exacta se expresa como proporción decimal."].map(textCell));
    if (report.account_detail.includes_source_columns) info.push(["Columnas de origen de Revenue", "Las 29 columnas del movimiento publicado se conservan como texto. Usá Payout broker USD para operar en Excel y Payout broker exacto USD de la hoja Movimientos para la precisión completa."].map(textCell));
  }
  info.push(["Entidad", "Trimestre", "Estado", "Cobertura y relaciones", "Cobertura cuentas %", "Cobertura AUM %"].map(textCell));
  const exact: Cell[][] = [["Entidad", "Trimestre", ...metrics, "Estado"].map(textCell)];
  for (const entity of entities) for (const q of quarters) {
    const m = entity.quarters[q - 1], displayed = displayedMetric(m);
    info.push([entity.label, `Q${q}`, metricStatus(m), metricCoverage(m), m.rate_account_coverage_percent ?? "N/D", m.rate_aum_coverage_percent ?? "N/D"].map(textCell));
    exact.push([entity.label, `Q${q}`, ...metrics.map(key => displayed[key] ?? "N/D"), metricStatus(m)].map(textCell));
  }
  info.push(["Indicador del período", "AUM promedio USD", "Revenue USD", "ROA %", "Fee %", "Desvío bps", "Estado"].map(textCell));
  for (const entity of [report.total, ...(report.services ?? [])]) {
    const m = report.filters.quarter ? entity.quarters[report.filters.quarter - 1] : entity.annual;
    const v = displayedMetric(m);
    info.push([serviceLabel(entity.label), v.aum_average_usd ?? "N/D", v.revenue_usd ?? "N/D", v.roa_percent ?? "N/D", v.fee_percent ?? "N/D", v.difference_bps ?? "N/D", metricStatus(m)].map(textCell));
  }
  if (report.total.annual.has_negative_aum || report.total.quarters.some(q => q.has_negative_aum)) {
    info.push(["Cobertura de AUM", "Los saldos negativos se conservan en el AUM observado. Si están presentes, el porcentaje de cobertura de esa base queda en N/D."].map(textCell));
  }
  info.push(["Entidad", "Período", "Base comparable", "Cuentas", "Cuenta-meses excluidos", "AUM promedio USD", "Revenue USD", "ROA %", "Fee %", "Desvío bps", "AUM observado cubierto %"].map(textCell));
  for (const entity of [...entities, ...(report.services ?? [])]) {
    const periods = quarters.map(q => [`Q${q}`, entity.quarters[q - 1]] as const);
    for (const [label, m] of report.filters.quarter ? periods : [...periods, ["Anualizado", entity.annual] as const]) {
      for (const [basis, c] of [["ROA parcial", m.matched_roa], ["Advisory con tasa", m.matched_fee]] as const) {
        if (c) info.push([serviceLabel(entity.label), label, basis, String(c.accounts), String(c.excluded_account_months), c.aum_average_usd, c.revenue_usd, c.roa_percent, c.fee_percent ?? "N/D", c.difference_bps ?? "N/D", c.observed_aum_coverage_percent ?? "N/D"].map(textCell));
      }
    }
  }
  info.push(["Mes", "AUM observado USD", "Revenue conocido USD", "Cuentas con AUM válido", "Cuentas sin AUM completo", "Cuentas sin Revenue completo", "Movimientos sin importe"].map(textCell));
  for (const m of report.monthly ?? []) info.push([m.period, m.aum_usd ?? "N/D", m.revenue_usd ?? "N/D", String(m.aum_accounts), String(m.missing_aum), String(m.missing_revenue), String(m.missing_revenue_amounts ?? "N/D")].map(textCell));
  info.push(["Publicaciones observadas", "Custodio UUID", "Fuente", "Estado"].map(textCell));
  for (const item of report.coverage) info.push([item.period, item.custodian_id, item.source, item.published ? "Publicada · completitud sin confirmar" : "Faltante"].map(textCell));
  const sheets = {
    Rentabilidad: worksheet(rows, merges ? `<mergeCells count="${labels.length}">${merges}</mergeCells>` : "", 3),
    "Cobertura y método": worksheet(info),
    "Decimales exactos": worksheet(exact),
  };
  if (matrixOnly) return packWorksheets({ ...sheets, ...quarterlySheets(report) });
  if (report.account_detail) return packWorksheets({ ...quarterlySheets(report), ...detailSheets(report), ...sheets });
  return packWorksheets(sheets);
}

export function buildRoaExclusionsWorkbook(report: AnnualRoaExclusions) {
  const rows = report.rows.map(row => [
    textCell(row.label), textCell(row.account_id), textCell(`Q${row.q} ${report.year}`),
    { value: accountCoverage(row).roa.join("\n"), style: wrapTextStyle },
    textCell(serviceLabel(row.service)), numberCell(row.revenue_usd ?? null, 2), textCell(row.revenue_usd ?? ""),
  ]);
  return packWorksheets({
    "Cuentas excluidas del ROA": flatSheet(["Cuenta", "ID cuenta", "Trimestre", "Motivos de exclusión", "Servicio", "Revenue conocido USD", "Revenue exacto USD"], rows, undefined, [36, 38, 15, 60, 20, 23, 35]),
    "Período y filtros": worksheet([
      ["Período", roaPeriodLabel(report)].map(textCell),
      ["Revisión", report.revision].map(textCell),
      ["Foto REF publicada", report.reference_snapshot ?? ""].map(textCell),
      ["Filtros (identificadores y base)", JSON.stringify(report.filters)].map(textCell),
    ], "", 0, 38, 2, [38, 85]),
  });
}

function packWorksheets(content: Record<string, Sheet>) {
  const styles = `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;USD &quot;#,##0.00;[Red]-&quot;USD &quot;#,##0.00"/><numFmt numFmtId="165" formatCode="0.00%"/><numFmt numFmtId="166" formatCode="0.00 &quot;bps&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${["FF204C6B", "FFF1F5F9", "FFFEE2E2", "FFFEF3C7", "FFDCFCE7"].map(c => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`).join("")}</fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10">${[[0,0,0],[0,1,2],[164,0,0],[165,0,0],[166,0,0],[0,0,0],[165,0,3],[165,0,4],[165,0,5],[165,0,6]].map(([num,font,fill], i) => i === wrapTextStyle ? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' : `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>`).join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const sheets = Object.entries(content);
  const tableTypes: string[] = [];
  const worksheets: Record<string, string> = {};
  sheets.forEach(([, sheet], index) => {
    const filename = `sheet${index + 1}.xml`;
    worksheets[`xl/worksheets/${filename}`] = typeof sheet === "string" ? sheet : sheet.xml;
    if (typeof sheet === "string") return;
    const { name, headers, ref } = sheet.table;
    const id = tableTypes.length + 1;
    const path = `tables/table${id}.xml`;
    const columns = headers.map((header, i) => `<tableColumn id="${i + 1}" name="${xml(header)}"/>`).join("");
    tableTypes.push(`<Override PartName="/xl/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`);
    worksheets[`xl/worksheets/_rels/${filename}.rels`] = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../${path}"/></Relationships>`;
    worksheets[`xl/${path}`] = `<?xml version="1.0"?><table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${id}" name="${name}" displayName="${name}" ref="${ref}" totalsRowShown="0"><autoFilter ref="${ref}"/><tableColumns count="${headers.length}">${columns}</tableColumns><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>`;
  });
  const parts: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}${tableTypes.join("")}</Types>`,
    "_rels/.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map(([name], i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": styles,
    ...worksheets,
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([path, value]) => [path, strToU8(value)])), { level: 6 });
}
