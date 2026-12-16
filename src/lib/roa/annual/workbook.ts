import { strToU8, zipSync } from "fflate";
import { ANNUAL_DIMENSIONS, displayedMetric, includesAdvisory, metricCoverage, metricStatus, reportQuarters, type AnnualReport } from "./contracts.ts";

const xml = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const column = (index: number): string => index < 26 ? String.fromCharCode(65 + index) : column(Math.floor(index / 26) - 1) + column(index % 26);
// Traslado decimal textual: únicamente formato de exportación; no recalcula ratios.
export function percentageFraction(value: string) {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  const digits = whole.padStart(3, "0");
  return `${negative ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}${fraction}`;
}
type Cell = { value: string | null; numeric?: boolean; style?: number };
const textCell = (value: string): Cell => ({ value });
const numberCell = (value: string | number | null, style = 0): Cell => ({ value: value === null ? null : String(value), numeric: true, style });
const percentCell = (value: string | null): Cell => numberCell(value === null ? null : percentageFraction(value), 3);
function rowsXml(rows: Cell[][]) {
  return rows.map((cells, row) => `<row r="${row + 1}">${cells.map((c, col) => {
    const attr = `r="${column(col)}${row + 1}" s="${c.style ?? 0}"`;
    if (c.numeric) return c.value === null ? `<c ${attr}/>` : `<c ${attr}><v>${xml(c.value)}</v></c>`;
    return `<c ${attr} t="inlineStr"><is><t xml:space="preserve">${xml(c.value ?? "N/D")}</t></is></c>`;
  }).join("")}</row>`).join("");
}
function worksheet(rows: Cell[][], extra = "", frozenRows = 0, firstColumnWidth = 44) {
  const pane = frozenRows ? `<pane xSplit="1" ySplit="${frozenRows}" topLeftCell="B${frozenRows + 1}" activePane="bottomRight" state="frozen"/>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><cols><col min="1" max="1" width="${firstColumnWidth}" customWidth="1"/><col min="2" max="32" width="26" customWidth="1"/></cols><sheetData>${rowsXml(rows)}</sheetData>${extra}</worksheet>`;
}
const flatSheet = (headers: string[], rows: Cell[][], firstColumnWidth?: number) => worksheet(
  [headers.map(value => ({ value, style: 1 })), ...rows],
  `<autoFilter ref="A1:${column(headers.length - 1)}${rows.length + 1}"/>`, 1, firstColumnWidth,
);
const colorStyle = { gray: 6, red: 7, amber: 8, green: 9 } as const;

function accountSheets(report: AnnualReport) {
  const detail = report.account_detail;
  if (!detail?.movements) return {};
  const accountQuarter = report.rows.flatMap(account => reportQuarters(report).map(q => {
    const metric = account.quarters[q - 1];
    const shown = displayedMetric(metric);
    const values = [shown.aum_average_usd, shown.revenue_usd, shown.roa_percent, shown.fee_percent, shown.difference_bps];
    return [
      textCell(account.label), textCell(account.key), numberCell(report.year), textCell(`Q${q}`),
      numberCell(shown.aum_average_usd, 2), numberCell(shown.revenue_usd, 2),
      percentCell(shown.roa_percent), percentCell(shown.fee_percent), numberCell(shown.difference_bps, 4),
      textCell(metricStatus(metric)), textCell(shown.classification), numberCell(metric.account_months),
      numberCell(metric.aum_months ?? null), numberCell(metric.revenue_months ?? null),
      ...values.map(value => textCell(value ?? "")),
    ];
  }));
  const rateStatuses = { vigente: "Publicada", obsoleta: "Obsoleta", ausente: "Sin tasa", no_aplica: "No aplica" };
  const byAccountMonth = new Map(detail.months.map(m => [`${m.account_id}/${m.period}`, m]));
  const accountMonthly = detail.months.map(m => [
    textCell(m.account_number ?? ""), textCell(m.custodian), textCell(m.period.slice(0, 7)),
    textCell(m.team ?? "Sin asignar"), textCell(m.advisor ?? "Sin asignar"), textCell(m.client ?? "Sin asignar"),
    textCell(m.service ?? "Sin clasificar"), numberCell(m.aum_usd, 2), numberCell(m.revenue_usd, 2),
    numberCell(m.aum_rows), numberCell(m.aum_values), numberCell(m.revenue_rows), numberCell(m.revenue_values),
    numberCell(m.annual_rate, 3), textCell(rateStatuses[m.rate_status]), textCell(m.account_id), textCell(m.aum_batch_id ?? ""),
    textCell(m.aum_usd ?? ""), textCell(m.revenue_usd ?? ""), textCell(m.annual_rate ?? ""),
  ]);
  const movements = detail.movements.map(m => {
    const month = byAccountMonth.get(`${m.account_id}/${m.period}`);
    return [
      textCell(month?.account_number ?? ""), textCell(month?.custodian ?? ""), textCell(m.period.slice(0, 7)),
      numberCell(m.payout_usd, 2), textCell(m.payout_usd ?? ""), textCell(m.account_id), textCell(m.id), textCell(m.batch_id),
    ];
  });
  return {
    "Por cuenta y trimestre": flatSheet([
      "Cuenta", "ID cuenta", "Año", "Trimestre", "AUM promedio USD", "Revenue USD", "ROA anualizado", "Advisory Fee anual",
      "Desvío bps", "Estado ROA", "Clasificación", "Cuenta-meses", "Meses con AUM", "Meses con Revenue",
      "AUM promedio exacto USD", "Revenue exacto USD", "ROA exacto %", "Fee exacto %", "Desvío exacto bps",
    ], accountQuarter),
    "Por cuenta y mes": flatSheet([
      "Número de cuenta", "Custodio", "Mes", "Equipo", "FA", "Cliente", "Servicio", "AUM USD", "Revenue USD",
      "Fotos AUM", "Fotos con importe", "Movimientos Revenue", "Movimientos con importe", "Tasa anual Advisory", "Estado de la tasa",
      "ID cuenta", "ID importación AUM", "AUM exacto USD", "Revenue exacto USD", "Tasa anual exacta (decimal)",
    ], accountMonthly, 24),
    "Movimientos de Revenue": flatSheet([
      "Número de cuenta", "Custodio", "Mes", "Payout broker USD", "Payout broker exacto USD", "ID cuenta", "ID movimiento", "ID importación Revenue",
    ], movements, 24),
  };
}

export function buildAnnualWorkbook(report: AnnualReport) {
  const quarters = reportQuarters(report);
  const fee = includesAdvisory(report) && (report.services?.length ?? 1) === 1;
  const metrics = ["aum_average_usd", "revenue_usd", "roa_percent", ...(fee ? ["fee_percent", "difference_bps"] : [])] as (keyof ReturnType<typeof displayedMetric>)[];
  const labels = ["AUM promedio · USD", "Revenue · USD", "ROA anualizado", ...(fee ? ["Advisory Fee anual", "Desvío · bps"] : [])];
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
    ["Metodología", "AUM trimestral comparable = suma de stocks mensuales consolidados /3; Revenue = SUM(Payout broker); ROA trimestral % = Revenue ×1200 / suma de stocks; Fee % = SUM(AUM × tasa anual) ×100 / SUM(AUM); desvío bps = (ROA% − Fee%) ×100."].map(textCell),
    ["Período anualizado", report.filters.quarter ? `Q${report.filters.quarter} ${report.year}` : `${report.period_months} meses desde Q1. Revenue conocido incluye los cuatro trimestres y puede ser parcial.`].map(textCell),
    ["Cobertura parcial", "AUM observado = promedio de los meses con stock conocido. El ROA parcial usa cuentas comparables con tres meses válidos por trimestre. El Fee compara con el ROA de las cuentas que además tienen tasa publicada."].map(textCell),
    ["Tasas", "Versiones publicadas por cuenta/trimestre. Sin historia intratrimestral; no se aplica retroactivamente una tasa actual sin evidencia. Cobertura de cuentas = con alguna tasa en el período; la cobertura por AUM considera cada mes."].map(textCell),
    ["Calidad", "Cobertura esperada sin certificar; datos observados provisionales. Payout broker pendiente de validación económica. Ausencia no es cero. Conjuntos mixtos no comparan ROA total contra Fee Advisory."].map(textCell),
    ["Precisión Excel", "Excel puede limitar los números a 15 dígitos significativos. La hoja Decimales exactos conserva como texto todos los valores SQL sin pérdida; los formatos visuales no cambian los cálculos."].map(textCell),
  ];
  if (report.account_detail) {
    info.push(["Detalle por cuenta", "ID cuenta vincula las hojas y conserva las cuentas de distintos custodios separadas. La hoja mensual contiene fotos AUM y Revenue conocido. Sumá Revenue por período; compará AUM mes a mes."].map(textCell));
    info.push(["Movimientos de Revenue", "Una fila por registro publicado de Payout broker, con repetidos legítimos. Importe vacío indica un faltante. Las columnas exactas conservan los valores textuales. La tasa anual exacta se expresa como proporción decimal."].map(textCell));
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
    info.push([entity.label, v.aum_average_usd ?? "N/D", v.revenue_usd ?? "N/D", v.roa_percent ?? "N/D", v.fee_percent ?? "N/D", v.difference_bps ?? "N/D", metricStatus(m)].map(textCell));
  }
  info.push(["Entidad", "Período", "Base comparable", "Cuentas", "Cuenta-meses excluidos", "AUM promedio USD", "Revenue USD", "ROA %", "Fee %", "Desvío bps", "AUM observado cubierto %"].map(textCell));
  for (const entity of [...entities, ...(report.services ?? [])]) {
    const periods = quarters.map(q => [`Q${q}`, entity.quarters[q - 1]] as const);
    for (const [label, m] of report.filters.quarter ? periods : [...periods, ["Anualizado", entity.annual] as const]) {
      for (const [basis, c] of [["ROA parcial", m.matched_roa], ["Advisory con tasa", m.matched_fee]] as const) {
        if (c) info.push([entity.label, label, basis, String(c.accounts), String(c.excluded_account_months), c.aum_average_usd, c.revenue_usd, c.roa_percent, c.fee_percent ?? "N/D", c.difference_bps ?? "N/D", c.observed_aum_coverage_percent ?? "N/D"].map(textCell));
      }
    }
  }
  info.push(["Mes", "AUM observado USD", "Revenue conocido USD", "Cuentas con AUM válido", "Cuentas sin AUM completo", "Cuentas sin Revenue completo"].map(textCell));
  for (const m of report.monthly ?? []) info.push([m.period, m.aum_usd ?? "N/D", m.revenue_usd ?? "N/D", String(m.aum_accounts), String(m.missing_aum), String(m.missing_revenue)].map(textCell));
  info.push(["Publicaciones observadas", "Custodio UUID", "Fuente", "Estado"].map(textCell));
  for (const item of report.coverage) info.push([item.period, item.custodian_id, item.source, item.published ? "Publicada · completitud sin confirmar" : "Faltante"].map(textCell));
  const styles = `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;USD &quot;#,##0.00;[Red]-&quot;USD &quot;#,##0.00"/><numFmt numFmtId="165" formatCode="0.00%"/><numFmt numFmtId="166" formatCode="0.00 &quot;bps&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${["FF204C6B", "FFF1F5F9", "FFFEE2E2", "FFFEF3C7", "FFDCFCE7"].map(c => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`).join("")}</fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10">${[[0,0,0],[0,1,2],[164,0,0],[165,0,0],[166,0,0],[0,0,0],[165,0,3],[165,0,4],[165,0,5],[165,0,6]].map(([num,font,fill]) => `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>`).join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const sheets = Object.entries({
    Rentabilidad: worksheet(rows, merges ? `<mergeCells count="${labels.length}">${merges}</mergeCells>` : "", 3),
    "Cobertura y método": worksheet(info),
    "Decimales exactos": worksheet(exact),
    ...accountSheets(report),
  });
  const parts: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map(([name], i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": styles,
    ...Object.fromEntries(sheets.map(([, content], i) => [`xl/worksheets/sheet${i + 1}.xml`, content])),
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([path, value]) => [path, strToU8(value)])), { level: 6 });
}
