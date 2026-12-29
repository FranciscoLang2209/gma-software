import { importPeriod, textSearchKey } from "../data/normalization.ts";
import type { Book, RawRow } from "./contracts.ts";
import { decimal, sumDecimals } from "./decimal.ts";
import { ADDEPAR_HEADERS, prepareHeaders } from "./validate.ts";

export type AddeparOptions = {
  institutions: { name: string; code: string }[];
  withoutInstitution: { holding: string; code: string }[];
  confirmed: boolean;
  keepPending?: boolean;
};

export function unallocatedBalance(row: RawRow) {
  return row.cells[0]?.value === "No Holding Account" && !row.cells[1]?.value && !row.cells[3]?.value;
}

export function addeparReport(book: Book) {
  const sheet = book.sheets[0];
  if (book.sheets.length !== 1 || sheet.name !== "Portfolio View")
    throw new Error("El reporte debe contener solo Portfolio View.");
  const [view, range, portfolio, header, ...body] = sheet.rows;
  const date = /^(\d{2})-01-(\d{4}) to (\d{2})-(\d{2})-(\d{4})$/.exec(range?.cells[1]?.value ?? "");
  const period = date && importPeriod(date[1], date[2]);
  if (!period || date[1] !== date[3] || date[2] !== date[5] ||
      Number(date[4]) !== new Date(Date.UTC(+date[2], +date[1], 0)).getUTCDate() ||
      view?.cells[0]?.value !== "View Name:" || range.cells[0]?.value !== "Date Range:" ||
      portfolio?.cells[0]?.value !== "Portfolio:" || [view, range, portfolio].some(r => r.cells.slice(2).some(c => c.value)))
    throw new Error("Revisá el encabezado y el rango de un mes completo de Addepar.");
  const checked = prepareHeaders(header, ADDEPAR_HEADERS);
  if (checked.errors.length || checked.headers.length !== 4 || checked.headers.some((h, i) => h.canonical !== ADDEPAR_HEADERS[i]))
    throw new Error("Se requieren las cuatro columnas de Acc AUMs en la fila 4, en el orden original.");
  const total = body.pop();
  if (!total || total.cells[0]?.value !== "Total" || total.cells[1]?.value || total.cells[3]?.value ||
      total.cells[2]?.kind !== "n" || total.cells.length !== 4 || !body.length)
    throw new Error("Se requiere una única fila Total al final del reporte.");
  const amounts = body.map(row => {
    if (row.cells.length !== 4 || row.cells[2].kind !== "n" || !row.cells[2].value ||
        row.cells.some(c => c.formula !== undefined) || row.cells[1].kind === "n" ||
        textSearchKey(row.cells[0].value ?? "") === "total")
      throw new Error(`Fila ${row.number}: revisá las columnas, el importe y los subtotales.`);
    return decimal(row.cells[2].value, "undefined", true);
  });
  const reported = decimal(total.cells[2].value!, "undefined", true);
  const sum = sumDecimals(amounts)!;
  if (cents(reported) !== cents(sum)) throw new Error("La suma de los saldos no coincide al centavo con el Total de Addepar.");
  return { header, rows: body, period, total, reported, sum };
}

function cents(value: string) {
  const [whole, fraction = ""] = value.replace("-", "").split(".");
  const digits = fraction.padEnd(3, "0");
  const rounded = BigInt(whole + digits.slice(0, 2)) + (digits[2] >= "5" ? 1n : 0n);
  return value.startsWith("-") ? -rounded : rounded;
}

export function addeparCustodian(row: RawRow, mapping: AddeparOptions) {
  const holding = row.cells[0].value ?? "";
  const name = row.cells[1].value ?? "";
  if (!holding.trim() || textSearchKey(holding) === "no holding account") return "";
  if (!name.trim()) return mapping.withoutInstitution.find(item => item.holding === holding)?.code ?? "";
  return mapping.institutions.find(item => item.name === name)?.code ?? "";
}
