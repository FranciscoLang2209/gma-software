import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addeparReport, unallocatedBalance, type AddeparOptions } from "./addepar.ts";
import type { Custodian } from "./historical";
import type { Book } from "./contracts";
import { sha256 } from "./read.ts";

// La propuesta se basa en las cuentas ya acreditadas. El administrador
// confirma la relación institución/custodio para cada archivo.
export async function addeparRouting(supabase: SupabaseClient, book: Book, custodians: Custodian[], bytes: Uint8Array) {
  const report = addeparReport(book);
  const codes = new Map(custodians.map(c => [c.id, c.code]));
  const holdings = new Map<string, string[]>();
  const wanted = new Set(report.rows.map(r => r.cells[0].value));
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from("admin_account_identifiers")
      .select("value_original,custodian_id").eq("source", "aum").eq("namespace", "Holding Account Number")
      .eq("resolution_status", "resolved").order("id").range(offset, offset + 499);
    if (error || !data) throw new Error("No se pudieron consultar las cuentas AUM.");
    for (const row of data) {
      if (!wanted.has(row.value_original)) continue;
      const matches = holdings.get(row.value_original) ?? [];
      matches.push(codes.get(row.custodian_id) ?? "");
      holdings.set(row.value_original, matches);
    }
    if (data.length < 500) break;
  }
  const { data: previous, error } = await supabase.from("admin_import_uploads")
    .select("options").eq("status", "published").eq("manifest->>parserVersion", "4")
    .order("published_at", { ascending: false }).limit(1);
  if (error) throw new Error("No se pudieron consultar las equivalencias anteriores.");
  const saved: AddeparOptions["institutions"] = previous?.[0]?.options.addepar?.institutions ?? [];
  const groups = new Map<string, { count: number; known: Set<string> }>();
  const withoutInstitution: AddeparOptions["withoutInstitution"] = [];
  const unresolved: { row: number; amount: string; eligible?: boolean }[] = [];
  for (const row of report.rows) {
    const [holding, institution, value] = row.cells.map(c => c.value ?? "");
    const matches = holdings.get(holding) ?? [];
    if (!holding.trim() || holding.trim().toLowerCase() === "no holding account") {
      unresolved.push({ row: row.number, amount: value, eligible: unallocatedBalance(row) && row.number === report.total.number - 1 });
    } else if (!institution.trim()) {
      if (matches.length === 1 && matches[0]) withoutInstitution.push({ holding, code: matches[0] });
      else unresolved.push({ row: row.number, amount: value });
    } else {
      const group = groups.get(institution) ?? { count: 0, known: new Set<string>() };
      group.count++;
      if (matches.length === 1) group.known.add(matches[0]);
      groups.set(institution, group);
    }
  }
  const institutions = [...groups].map(([name, group]) => {
    const prior = saved.find(item => item.name === name)?.code;
    const suggested = group.known.size === 1 ? [...group.known][0] : prior;
    const code = group.known.size <= 1 && custodians.some(c => c.code === suggested) ? suggested ?? "" : "";
    return { name, count: group.count, code };
  });
  return { institutions, withoutInstitution, unresolved, period: report.period, total: report.sum, hash: sha256(bytes) };
}

export type AddeparPreview = Awaited<ReturnType<typeof addeparRouting>>;

export function confirmRouting(preview: AddeparPreview, raw: AddeparOptions & { hash: string }, custodians: Custodian[]): AddeparOptions {
  if (raw.confirmed !== true || raw.hash !== preview.hash || !Array.isArray(raw.institutions) ||
      raw.institutions.length !== preview.institutions.length || raw.institutions.length > 200)
    throw new Error("Volvé a analizar el archivo y confirmá las instituciones.");
  const institutions = preview.institutions.map(({ name }) => {
    const matches = raw.institutions.filter(item => item.name === name);
    if (matches.length !== 1 || !custodians.some(c => c.code === matches[0].code))
      throw new Error("Elegí un custodio registrado para cada institución.");
    return { name, code: matches[0].code };
  });
  if (raw.keepPending && !preview.unresolved.some(row => row.eligible))
    throw new Error("Solo se puede conservar como pendiente el saldo No Holding Account al final del reporte.");
  return { institutions, withoutInstitution: preview.withoutInstitution, confirmed: true, ...(raw.keepPending === true ? { keepPending: true } : {}) };
}
