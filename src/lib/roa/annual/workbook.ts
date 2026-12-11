import { strToU8, zipSync } from "fflate";
import { ANNUAL_DIMENSIONS, metricCoverage, STATUS_LABELS, type AnnualMetric, type AnnualReport } from "./contracts.ts";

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
function rowsXml(rows: Cell[][]) {
  return rows.map((cells, row) => `<row r="${row + 1}">${cells.map((c, col) => {
    const attr = `r="${column(col)}${row + 1}" s="${c.style ?? 0}"`;
    return c.numeric && c.value !== null ? `<c ${attr}><v>${xml(c.value)}</v></c>` : `<c ${attr} t="inlineStr"><is><t xml:space="preserve">${xml(c.value ?? "N/D")}</t></is></c>`;
  }).join("")}</row>`).join("");
}
const worksheet = (rows: Cell[][], extra = "", freeze = false) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${freeze ? '<pane xSplit="1" ySplit="3" topLeftCell="B4" activePane="bottomRight" state="frozen"/>' : ""}</sheetView></sheetViews><cols><col min="1" max="1" width="44" customWidth="1"/><col min="2" max="30" width="22" customWidth="1"/></cols><sheetData>${rowsXml(rows)}</sheetData>${extra}</worksheet>`;
const colorStyle = { gray: 6, red: 7, amber: 8, green: 9 } as const;
export function buildAnnualWorkbook(report: AnnualReport) {
  const fee = report.filters.service?.length === 1 && report.filters.service[0] === "Brokerage" ? false : true;
  const metrics = ["aum_average_usd", "revenue_usd", "roa_percent", ...(fee ? ["fee_percent", "difference_bps"] : [])] as (keyof AnnualMetric)[];
  const labels = ["AUM promedio · USD", "Revenue · USD", "ROA anualizado", ...(fee ? ["Advisory Fee anual", "Desvío · bps"] : [])];
  const headers = [textCell("Entidad"), ...labels.flatMap(label => [textCell(label), textCell(""), textCell(""), textCell("")])];
  const subheaders = [textCell(ANNUAL_DIMENSIONS[report.group_by]), ...labels.flatMap(() => [1, 2, 3, 4].map(q => textCell(`Q${q}`)))];
  headers.forEach(c => c.style = 1); subheaders.forEach(c => c.style = 1);
  const entities = [...report.rows.filter(row => row.key !== "total" || report.group_by !== "total"), { ...report.total, label: "Total consolidado · todas las entidades" }];
  const rows: Cell[][] = [[textCell(`GMA · Rentabilidad trimestral ${report.year}`)], headers, subheaders];
  for (const entity of entities) {
    rows.push([textCell(entity.label), ...metrics.flatMap(key => entity.quarters.map(m => {
      const raw = m[key] as string | null;
      const percent = key === "roa_percent" || key === "fee_percent";
      return { value: percent && raw !== null ? percentageFraction(raw) : raw, numeric: raw !== null,
        style: key === "roa_percent" ? colorStyle[m.color] : percent ? 3 : key === "difference_bps" ? 4 : 2 };
    }))]);
  }
  const merges = labels.map((_, i) => `<mergeCell ref="${column(1 + i * 4)}2:${column(4 + i * 4)}2"/>`).join("");
  const info: Cell[][] = [
    ["Reporte", String(report.year), ANNUAL_DIMENSIONS[report.group_by]].map(textCell),
    ["Revisión", report.revision].map(textCell),
    ["Filtros (identificadores y base)", JSON.stringify(report.filters)].map(textCell),
    ["Atribución", report.basis === "referencia" ? "REF actual; etiquetas, sin identidades ni vigencias históricas" : "FA/equipo al cierre mensual; cliente y servicio actuales"].map(textCell),
    ["Tolerancia Advisory provisional · bps", report.tolerance_bps, "Pendiente de validación del negocio"].map(textCell),
    ["Metodología", "AUM = suma de stocks mensuales consolidados /3; Revenue = SUM(Payout broker); ROA trimestral % = Revenue ×1200 / suma de stocks; Fee % = SUM(AUM × tasa anual) ×100 / SUM(AUM); desvío bps = (ROA% − Fee%) ×100."].map(textCell),
    ["Período anualizado", `${report.period_months} meses desde Q1; bases subyacentes, sin promediar ROA. Huecos impiden calcular. Revenue conocido anual incluye los cuatro trimestres y puede ser parcial.`].map(textCell),
    ["Tasas", "Versiones publicadas por cuenta/trimestre. Sin historia intratrimestral; no se aplica retroactivamente una tasa actual sin evidencia. Cobertura de cuentas = con alguna tasa en el período; la cobertura por AUM considera cada mes."].map(textCell),
    ["Calidad", "Cobertura esperada sin certificar; datos observados provisionales. Payout broker pendiente de validación económica. Ausencia no es cero. Conjuntos mixtos no comparan ROA total contra Fee Advisory."].map(textCell),
    ["Precisión Excel", "Excel puede limitar los números a 15 dígitos significativos. La hoja Decimales exactos conserva como texto todos los valores SQL sin pérdida; los formatos visuales no cambian los cálculos."].map(textCell),
    ["Entidad", "Trimestre", "Estado", "Cobertura y relaciones", "Cobertura cuentas %", "Cobertura AUM %"].map(textCell),
  ];
  const exact: Cell[][] = [["Entidad", "Trimestre", ...metrics, "Estado"].map(textCell)];
  for (const entity of entities) for (const [index, m] of entity.quarters.entries()) {
    info.push([entity.label, `Q${index + 1}`, STATUS_LABELS[m.status], metricCoverage(m), m.rate_account_coverage_percent ?? "N/D", m.rate_aum_coverage_percent ?? "N/D"].map(textCell));
    exact.push([entity.label, `Q${index + 1}`, ...metrics.map(key => String(m[key] ?? "N/D")), STATUS_LABELS[m.status]].map(textCell));
  }
  info.push(["Indicador del período", "AUM promedio USD", "Revenue USD", "ROA %", "Fee %", "Desvío bps", "Estado"].map(textCell));
  const annual = report.total.annual;
  info.push(["Consolidado", annual.aum_average_usd ?? "N/D", annual.revenue_usd ?? "N/D", annual.roa_percent ?? "N/D", annual.fee_percent ?? "N/D", annual.difference_bps ?? "N/D", STATUS_LABELS[annual.status]].map(textCell));
  info.push(["Publicaciones observadas", "Custodio UUID", "Fuente", "Estado"].map(textCell));
  for (const item of report.coverage) info.push([item.period, item.custodian_id, item.source, item.published ? "Publicada · completitud sin confirmar" : "Faltante"].map(textCell));
  const styles = `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;USD &quot;#,##0.00;[Red]-&quot;USD &quot;#,##0.00"/><numFmt numFmtId="165" formatCode="0.00%"/><numFmt numFmtId="166" formatCode="0.00 &quot;bps&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${["FF204C6B", "FFF1F5F9", "FFFEE2E2", "FFFEF3C7", "FFDCFCE7"].map(c => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`).join("")}</fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10">${[[0,0,0],[0,1,2],[164,0,0],[165,0,0],[166,0,0],[0,0,0],[165,0,3],[165,0,4],[165,0,5],[165,0,6]].map(([num,font,fill]) => `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>`).join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const parts: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${[1,2,3].map(n => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Rentabilidad" sheetId="1" r:id="rId1"/><sheet name="Cobertura y método" sheetId="2" r:id="rId2"/><sheet name="Decimales exactos" sheetId="3" r:id="rId3"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[1,2,3].map(n => `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`).join("")}<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": styles,
    "xl/worksheets/sheet1.xml": worksheet(rows, `<mergeCells count="${labels.length}">${merges}</mergeCells>`, true),
    "xl/worksheets/sheet2.xml": worksheet(info),
    "xl/worksheets/sheet3.xml": worksheet(exact),
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([path, value]) => [path, strToU8(value)])), { level: 6 });
}
