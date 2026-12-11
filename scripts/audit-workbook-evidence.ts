// Sólo lectura. Compara originales locales y emite recuentos, sin identificadores ni importes.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { calculateGrossAdvisory } from "../src/lib/commissions/advisory.ts";
import { textSearchKey } from "../src/lib/data/normalization.ts";
import { type Cell, type RawRow, type Source } from "../src/lib/imports/contracts.ts";
import { decimal } from "../src/lib/imports/decimal.ts";
import { historicalHeader, referencePairs } from "../src/lib/imports/historical.ts";
import { prepareMaster } from "../src/lib/imports/master.ts";
import { HISTORICAL_LIMITS, readBook } from "../src/lib/imports/read.ts";
import { periodFromCells } from "../src/lib/imports/validate.ts";

type Pair = { pair: number; revenue_keys: string[]; aum_holding_keys: string[] };
const digest = (value: string) => createHash("md5").update(value).digest("hex");
const revenueKey = (custodian: string, account: string) => digest(textSearchKey(custodian) + "\x1f" + account);
const blank: Cell = { value: null, kind: "empty" };

function numeric(cell: Cell) {
  if (!cell.value?.trim() || !["n", "s", "str", "inlineStr", "text"].includes(cell.kind) || (cell.formula && !cell.cached)) return null;
  try { return decimal(cell.value, "undefined", cell.kind === "n"); }
  catch { return null; }
}

function table(book: Awaited<ReturnType<typeof readBook>>, source: Source) {
  const sheet = book.sheets[0], header = historicalHeader(sheet, source);
  const columns = new Map(header.cells.map((cell, index) => [textSearchKey(cell.value ?? ""), index]));
  return {
    rows: sheet.rows.filter(row => row.number > header.number),
    cell: (row: RawRow, name: string) => row.cells[columns.get(textSearchKey(name)) ?? -1] ?? blank,
  };
}

async function run() {
  const [year, quarter, aumPath, revenuePath, referencePath, masterPath, keysPath] = process.argv.slice(2);
  if (!/^\d{4}$/.test(year ?? "") || !/^[1-4]$/.test(quarter ?? "") ||
    !aumPath || !revenuePath || !referencePath || !masterPath || !keysPath)
    throw new Error("Uso: año trimestre AUM.xlsx REV.xlsx REF.xlsx MASTER.xlsx huellas.json");
  const pairs = JSON.parse(await readFile(keysPath, "utf8")) as Pair[];
  if (!Array.isArray(pairs) || !pairs.every(p => Number.isSafeInteger(p.pair) && p.revenue_keys.length === 2
    && [...p.revenue_keys, ...p.aum_holding_keys].every(key => /^[a-f0-9]{32}$/.test(key))))
    throw new Error("Huellas de cuenta inválidas");
  const [aumBook, revenueBook, refBook] = await Promise.all(
    [aumPath, revenuePath, referencePath].map(async path =>
      readBook(await readFile(path), basename(path), ",", HISTORICAL_LIMITS)),
  );
  const master = await prepareMaster(await readFile(masterPath), basename(masterPath), "", "undefined");
  const aum = table(aumBook, "aum"), revenue = table(revenueBook, "revenue");
  const refs = referencePairs(refBook, refBook.sheets[0].name, {
    numericIdentifiersAsWritten: true, missingRevenueAsUnknown: false, metadataErrorsAsWarnings: false,
    reason: "Revisión de originales ya publicados en GMA",
  });
  if (refs.errors.length) throw new Error("Revisá controles de REF");

  const identity = pairs.map(({ pair, revenue_keys, aum_holding_keys }) => {
    const holdings = new Set(aum_holding_keys);
    const foundRefs = refs.pairs.filter(row => holdings.has(digest(row.holding)));
    const rawAum = aum.rows.filter(row => holdings.has(digest(aum.cell(row, "Holding Account Number").value ?? "")));
    const revenueRowsByKey = revenue_keys.map(key => revenue.rows.filter(row =>
      revenueKey(revenue.cell(row, "CUSTODIO").value ?? "", revenue.cell(row, "ACCOUNT").value ?? "") === key));
    const variants = revenue_keys.map((key, index) => {
      const exactRevenue = revenueRowsByKey[index];
      const sameHoldingRef = foundRefs.filter(row => revenueKey(row.custodianCode, row.account) === key);
      const linkedAum = rawAum.filter(row => {
        const holding = aum.cell(row, "Holding Account Number").value;
        const account = aum.cell(row, "Account Number bd_REV").value;
        return account !== null && foundRefs.some(ref => ref.holding === holding && revenueKey(ref.custodianCode, account) === key);
      });
      const exactMaster = master.rows.filter(row => revenueKey(row.cells.Broker ?? "", row.account) === key);
      return { exactRevenueRows: exactRevenue.length, sameHoldingRefRows: sameHoldingRef.length, linkedAumRows: linkedAum.length,
        exactMasterRows: exactMaster.length, uncorroboratedExcelRows: linkedAum.length || sameHoldingRef.length ? [] : exactRevenue.map(r => r.number) };
    });
    const sharesField = (field: string, normalize: (value: string) => string) => {
      const values = revenueRowsByKey.map(rows => new Set(rows
        .map(row => normalize(revenue.cell(row, field).value ?? "")).filter(Boolean)));
      return values.length === 2 && [...values[0]].some(value => values[1].has(value));
    };
    return { pair, aumRowsForKnownHolding: rawAum.length, refRowsForKnownHolding: foundRefs.length,
      sharedHolderLabel: sharesField("NAME", textSearchKey),
      sharedTicketFields: ["TICKET", "TICKET (O)"].filter(field => sharesField(field, value => value)), variants };
  });

  const first = (Number(quarter) - 1) * 3 + 1;
  const months = new Set([first, first + 1, first + 2].map(month => `${year}-${String(month).padStart(2, "0")}-01`));
  const quarterRows = revenue.rows.filter(row => months.has(periodFromCells(revenue.cell(row, "MES"), revenue.cell(row, "AÑO")) ?? ""));
  const payoutColumn = "Payout broker";
  const payout = quarterRows.map(row => numeric(revenue.cell(row, payoutColumn)));
  const alternatives = ["GROSS", "TOTAL", "Payout Medina base", "Payout Medina", "NET Payout REP"].map(name => {
    let compared = 0, equal = 0;
    for (const [index, row] of quarterRows.entries()) {
      const alternative = numeric(revenue.cell(row, name));
      if (payout[index] === null || alternative === null) continue;
      compared++;
      if (payout[index] === alternative) equal++;
    }
    return { name, compared, equal };
  });

  const masterAdvisory = master.rows.filter(row => textSearchKey(row.cells["Fee type"] ?? "") === "advisory");
  const masterHeaders = Object.keys(master.rows[0].cells);
  const grossIndex = masterHeaders.indexOf("Gross anua USD");
  const col = (name: string) => String.fromCharCode(65 + masterHeaders.indexOf(name));
  let comparableGross = 0, annualCalculationMatches = 0, grossFormulasUsingBalanceAndRate = 0;
  for (const row of masterAdvisory) {
    const grossCell = row.original[grossIndex] ?? blank;
    const references = new Set((grossCell.formula ?? "").match(/\$?[A-Z]{1,3}\$?[0-9]+/g)?.map(value => value.replaceAll("$", "")));
    if (references.has(col(master.balanceHeader) + row.row) && references.has(col("Adv Fee / Retro") + row.row))
      grossFormulasUsingBalanceAndRate++;
    const originalGross = numeric(grossCell);
    if (originalGross === null || row.balance === null || row.annualRate === null) continue;
    comparableGross++;
    // Prueba de consistencia aritmética del snapshot anual, sin ejecutar fórmulas Excel.
    const model = calculateGrossAdvisory({ assetsBilledOn: row.balance, annualRate: row.annualRate,
      periodDays: "365", rounding: { decimals: 2, mode: "half-away-from-zero" } });
    if (!model.grossFeeExact) continue;
    const [whole, fraction = ""] = originalGross.split(".");
    const excelScale = 10n ** BigInt(fraction.length);
    const denominator = BigInt(model.grossFeeExact.denominator);
    const difference = BigInt(model.grossFeeExact.numerator) * excelScale - BigInt(whole + fraction) * denominator;
    if ((difference < 0n ? -difference : difference) * 100n <= denominator * excelScale) annualCalculationMatches++;
  }
  console.log(JSON.stringify({
    identity,
    revenue: { quarterRows: quarterRows.length, knownPayout: payout.filter(value => value !== null).length,
      negativePayout: payout.filter(value => value?.startsWith("-")).length,
      payoutFormulaCells: quarterRows.filter(row => !!revenue.cell(row, payoutColumn).formula).length, alternatives },
    master: { advisoryRows: masterAdvisory.length, comparableGross, annualCalculationMatches, grossFormulasUsingBalanceAndRate },
  }));
}

await run().catch(error => {
  console.error(error instanceof Error && error.message.startsWith("Uso:") ? error.message
    : "No se pudo revisar la evidencia. Verificá los cuatro libros, el período y las huellas de cuenta.");
  process.exitCode = 1;
});
