import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { readSheet } from "read-excel-file/node";
import { HEADERS } from "../src/lib/imports/contracts.ts";
import { annualHref, annualScreenSearch, annualSearch, parseAnnualParameters, type AnnualReport, type AnnualMetric } from "../src/lib/roa/annual/contracts.ts";
import { buildAnnualWorkbook, percentageFraction } from "../src/lib/roa/annual/workbook.ts";

const id = "20000000-0000-0000-0000-000000000001", other = "20000000-0000-0000-0000-000000000002";
test("ROA anual: múltiples selecciones, agrupación independiente y tolerancia validada", () => {
  const p = parseAnnualParameters(new URLSearchParams(`anio=2024&cuenta=${id}&cuenta=${other}&servicio=Advisory&servicio=Brokerage&agrupar=custodian&tolerancia=4.25`));
  assert.deepEqual(p.filters.account, [id, other]); assert.equal(p.group_by, "custodian"); assert.equal(p.tolerance_bps, "4.25");
  assert.equal(p.report_year, 2024); assert.equal(p.page_offset, 0); assert.equal(p.filters.basis, "historica");
  assert.deepEqual(parseAnnualParameters(new URLSearchParams(`anio=2024&cuenta=${id}&cuenta=${id}`)).filters.account, [id]);
  assert.equal(parseAnnualParameters(new URLSearchParams("anio=2024&equipo=sin_asignar")).filters.team?.[0], "sin_asignar");
  const ref = parseAnnualParameters(new URLSearchParams(`anio=2024&base=referencia&equipo=1&equipo=3&foto_ref=${id}`));
  assert.deepEqual(ref.filters.team, ["1", "3"]); assert.equal(ref.filters.reference_snapshot, id);
});
test("ROA anual: parámetros desconocidos, filtros inválidos y revisión obsoleta no se ignoran", () => {
  for (const query of ["", "anio=0", "anio=2024&anio=2025", "anio=2024&trimestre=1", "anio=2024&agrupar=constructor", "anio=2024&__proto__=x", "anio=2024&agrupar=invalid", "anio=2024&servicio=Otro", "anio=2024&cuenta=00123", "anio=2024&base=referencia&equipo=1", "anio=2024&orden=roa_q5", "anio=2024&direccion=invalid", "anio=2024&tolerancia=-1", "anio=2024&tolerancia=100.01", "anio=2024&tolerancia=NaN", "anio=2024&limite=10000", "anio=2024&offset=25", "anio=2024&revision=x", "anio=2024&formato=csv"]) assert.throws(() => parseAnnualParameters(new URLSearchParams(query)), query);
});
test("ROA anual: enlaces preservan selección múltiple y reinician paginación/orden", () => {
  const params = annualSearch({ anio: "2024", cuenta: [id, other], offset: "25", revision: "a".repeat(32) });
  const href = annualHref(params, { agrupar: "custodian" });
  const p = new URL(href, "https://synthetic.invalid").searchParams;
  assert.deepEqual(p.getAll("cuenta"), [id, other]); assert.equal(p.get("agrupar"), "custodian"); assert.equal(p.has("revision"), false); assert.equal(p.has("offset"), false);
  assert.equal(params.get("offset"), "25");
  assert.equal(new URL(annualHref(params, { revision: "b".repeat(32), formato: "xlsx" }, "/api/rentabilidad/anual"), "https://synthetic.invalid").searchParams.get("revision"), "b".repeat(32));
});
test("ROA anual: la pantalla usa REF y limpia identificadores incompatibles de enlaces históricos", () => {
  assert.equal(annualScreenSearch({ anio: "2024" }).get("base"), "referencia");
  assert.equal(annualScreenSearch({}).get("base"), "referencia");
  for (const base of [undefined, "historica"]) {
    const legacy = parseAnnualParameters(annualScreenSearch({ anio: "2024", base, equipo: id, comercial: other, cliente: id, cuenta: id, offset: "25", revision: "a".repeat(32) }));
    assert.deepEqual(legacy.filters, { basis: "referencia", account: [id] });
    assert.equal(legacy.page_offset, 0);
    assert.equal(legacy.expected_revision, null);
  }
  const ref = parseAnnualParameters(annualScreenSearch({ anio: "2024", base: "referencia", equipo: "1", foto_ref: id, offset: "25", revision: "a".repeat(32) }));
  assert.deepEqual(ref.filters, { basis: "referencia", team: ["1"], reference_snapshot: id });
  assert.equal(ref.page_offset, 25);
  assert.equal(annualScreenSearch({ anio: "2024", base: "referencia", foto_ref: id }).has("foto_ref"), false);
});
export function syntheticAnnualReport(): AnnualReport {
  const m: AnnualMetric = { aum_sum_usd: "30000000.123456789123456789", aum_average_usd: "10000000.041152263041152263", revenue_usd: "12500", roa_percent: "0.5", fee_percent: "0.58", difference_bps: "-8", status: "calculable", color: "red", classification: "Bajo objetivo", comparison: "Advisory", months: 3, accounts: 1, account_months: 3, aum_rows: 3, revenue_rows: 4, missing_aum: 0, missing_revenue: 0, null_aum: 0, null_revenue: 0, unassigned_team: 0, unassigned_advisor: 0, unassigned_client: 0, advisory_accounts: 1, rate_accounts: 1, rate_account_coverage_percent: "100", rate_aum_coverage_percent: "100", missing_rate: 0, obsolete_rate: 0, has_negative_aum: false };
  const total = { key: "total", label: "Consolidado", quarters: [m, { ...m, revenue_usd: "0", roa_percent: "0" }, { ...m, status: "incomplete" as const, aum_average_usd: null, roa_percent: null, fee_percent: null, color: "gray" as const, missing_aum: 1 }, m], annual: m };
  return { revision: "a".repeat(32), formula_version: "annual_roa_v1", year: 2024, filters: { basis: "historica", service: ["Advisory"] }, basis: "historica", reference_snapshot: null, group_by: "account", tolerance_bps: "5", period_months: 12, total, year_revenue_usd: "37500", options: {}, rows: [{ ...total, key: id, label: '=Cliente SINTÉTICO <A&B> "000123"' }], row_count: 1, offset: 0, limit: 25, sort_by: "label", sort_direction: "asc", quality: { state: "observed", unclassified_accounts: 0, expected_coverage: "unconfirmed", rate_basis: "published", dimension_basis: "month_end" }, coverage: [] };
}
test("XLSX: matriz, cuatro trimestres, totales, formatos, colores, cobertura y decimales exactos", async () => {
  const report = syntheticAnnualReport(), buffer = Buffer.from(buildAnnualWorkbook(report));
  const files = unzipSync(buffer), sheet = strFromU8(files["xl/worksheets/sheet1.xml"]), styles = strFromU8(files["xl/styles.xml"]);
  assert.match(sheet, /state="frozen"/); assert.match(sheet, /B2:E2/); assert.match(sheet, /mergeCells count="5"/);
  assert.match(sheet, /s="7"><v>0.005<\/v>/); assert.match(sheet, /t="inlineStr".*?=Cliente/); assert.ok(!sheet.includes("<f>"));
  assert.match(styles, /0.00%/); assert.match(styles, /FFFFE2E2|FFFEE2E2/);
  assert.match(strFromU8(files["xl/worksheets/sheet2.xml"]), /Sin base comparable/);
  const exact = await readSheet(buffer, "Decimales exactos");
  assert.equal(exact[1][2], report.rows[0].quarters[0].aum_average_usd); assert.equal(exact[1][4], "0.5");
  const matrix = await readSheet(buffer, "Rentabilidad");
  assert.equal(matrix[3][0], report.rows[0].label); assert.equal(matrix[3][6], 0); assert.equal(matrix[3][11], "N/D");
  assert.equal(matrix[4][0], "Total consolidado · todas las entidades"); assert.equal(matrix[3][9], 0.005);
  assert.equal(percentageFraction("-0.08"), "-0.0008"); assert.equal(percentageFraction("123.456"), "1.23456");
});
test("XLSX Brokerage oculta Fee y desvío; consolidado único sin doble suma", async () => {
  const report = syntheticAnnualReport(); report.filters.service = ["Brokerage"]; report.group_by = "total"; report.rows = [report.total];
  const bytes = Buffer.from(buildAnnualWorkbook(report)), matrix = await readSheet(bytes, "Rentabilidad");
  assert.equal(matrix[1].length, 13); assert.equal(matrix.length, 4); assert.equal(matrix[3][0], "Total consolidado · todas las entidades");
});

test("XLSX por cliente conserva las columnas de origen como texto y deja los importes ausentes vacíos", async () => {
  const report = syntheticAnnualReport();
  report.group_by = "client";
  report.rows = [{ ...report.rows[0], key: "1" }];
  const columns = HEADERS.revenue.map((header) => `${header} SINTÉTICO`);
  columns[3] = "000123";
  columns[15] = "=1+1";
  columns[18] = "000000000000000001234";
  columns[23] = "N/D";
  report.account_detail = { includes_source_columns: true, months: [{
    period: "2024-01-01", account_id: id, account_number: columns[3], custodian: "Custodio SINTÉTICO",
    team: null, advisor: null, client: report.rows[0].label, client_key: "1", service: "Advisory",
    aum_usd: "0", revenue_usd: null, aum_rows: 1, aum_values: 1, revenue_rows: 1, revenue_values: 0,
    annual_rate: null, rate_status: "ausente", aum_batch_id: other,
  }], movements: [{ id: "SINTÉTICO", account_id: id, period: "2024-01-01", payout_usd: null, batch_id: other, source_columns: columns }] };
  const bytes = Buffer.from(buildAnnualWorkbook(report));
  const [headers, row] = await readSheet(bytes, "Columnas de origen de Revenue");
  assert.deepEqual(headers.slice(0, 29), HEADERS.revenue);
  assert.deepEqual(row.slice(0, 29), columns);
  assert.equal(row[30], null);
  const [, month] = await readSheet(bytes, "Por cuenta y mes");
  assert.deepEqual([month[0], month[7], month[8], month[20]], ["000123", 0, null, "1"]);
  const files = unzipSync(bytes);
  assert.match(strFromU8(files["xl/tables/table1.xml"]), /<autoFilter ref="A1:AB5"/);
  assert.match(strFromU8(files["xl/worksheets/sheet1.xml"]), /<tablePart .*?r:id="rId1"/);
  assert.doesNotMatch(strFromU8(files["xl/worksheets/sheet4.xml"]), /<f[\s>]/);
});

test("Matriz Excel: ROA parcial, desvío sobre base con tasa y ceros numéricos", async () => {
  const report = syntheticAnnualReport();
  const entity = report.rows[0];
  const base = {
    accounts: 2, excluded_accounts: 1, account_months: 6, excluded_account_months: 3,
    aum_average_usd: "100000", revenue_usd: "125", roa_percent: "0.5",
    observed_aum_coverage_percent: "50", fee_percent: null, difference_bps: null,
    color: "gray" as const, classification: "Sin comparación",
  };
  entity.quarters[0] = {
    ...entity.quarters[0], status: "incomplete", aum_average_usd: null, observed_aum_average_usd: "200000",
    revenue_usd: "500", roa_percent: null, fee_percent: null, difference_bps: null,
    has_negative_aum: true, matched_roa: { ...base, observed_aum_coverage_percent: null }, matched_fee: { ...base, accounts: 1, aum_average_usd: "50000", revenue_usd: "75",
      roa_percent: "0.6", fee_percent: "0.58", difference_bps: "2", color: "green", classification: "En objetivo" },
  };
  const bytes = Buffer.from(buildAnnualWorkbook(report, true));
  const files = unzipSync(bytes);
  const summary = strFromU8(files["xl/worksheets/sheet4.xml"]);
  assert.match(summary, /<f>.*?V2\/T2\)<\/f><v>0.005<\/v>/);
  assert.match(summary, /<f>.*?U2\*4\)<\/f><v>500<\/v>/);
  assert.match(summary, /<f>.*?\(W2-H2\)\*10000.*?<\/f><v>2<\/v>/);
  const coverage = await readSheet(bytes, "Cobertura y método");
  assert.ok(coverage.some(row => row[0] === "Cobertura de AUM" && String(row[1]).includes("saldos negativos")));
  const [, partial, zero, missing] = await readSheet(bytes, "Por cuenta y trimestre");
  assert.deepEqual(partial.slice(4, 9), [200000, 500, 0.005, 0.0058, 2]);
  assert.deepEqual(partial.slice(19, 28), [100000, 125, 500, 0.006, "Parcial", 2, 3, "100000", "125"]);
  assert.equal(zero[6], 0);
  assert.equal(zero[21], 0);
  assert.equal(missing[6], null);
  assert.equal(missing[19], null);
  assert.equal(missing[21], null);
  const matrix = await readSheet(bytes, "Rentabilidad");
  assert.deepEqual([matrix[3][1], matrix[3][5], matrix[3][9]], [200000, 500, 0.005]);
});
