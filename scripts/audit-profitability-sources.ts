// Auditoría privada. Sólo emite recuentos y huellas, sin exportar originales.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { prepareHistorical, referencePairs, type Custodian } from "../src/lib/imports/historical.ts";
import { HISTORICAL_LIMITS, readBook } from "../src/lib/imports/read.ts";
import { textSearchKey } from "../src/lib/data/normalization.ts";

async function audit() {
  const [year, aum, revenue, ref, configPath] = process.argv.slice(2);
  if (!/^\d{4}$/.test(year ?? "") || !aum || !revenue || !ref || !configPath)
    throw new Error("Uso: año archivo_AUM archivo_REV archivo_REF configuración_privada.json");
  const config = JSON.parse(await readFile(configPath, "utf8")) as {
    custodians: Custodian[];
    aum: { sheet: string; excludedRows: number[] };
    revenue: { sheet: string; excludedRows: number[] };
    ref: string;
  };
  const books = await Promise.all([aum, revenue, ref].map(async path => {
    const bytes = await readFile(path);
    const filename = basename(path);
    return { filename, hash: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length,
      book: await readBook(bytes, filename, ",", HISTORICAL_LIMITS) };
  }));
  const reason = "Auditoría del manifiesto revisado para esta publicación";
  const refs = referencePairs(books[2].book, config.ref, {
    reason, numericIdentifiersAsWritten: true, missingRevenueAsUnknown: false, metadataErrorsAsWarnings: false,
  });
  const auditScopes = (["aum", "revenue"] as const).flatMap((source, i) => {
    const original = books[i];
    const { partitions, manifest } = prepareHistorical(original.book, {
      source, multiCustodian: true, custodians: config.custodians, custodianId: config.custodians[0].id,
      custodianCode: config.custodians[0].code, numericFormat: "undefined", delimiter: ",", ...config[source],
      exclusionReason: reason, sourceReview: { reason, numericIdentifiersAsWritten: true,
        missingRevenueAsUnknown: source === "revenue", metadataErrorsAsWarnings: source === "revenue" },
      references: source === "aum" ? { ...refs, fileName: books[2].filename, fileHash: books[2].hash, fileSize: books[2].bytes } : undefined,
    });
    if (manifest.errors.length || manifest.unroutable.length || partitions.some(p => p.report.blockingErrors))
      throw new Error(`El parser encontró bloqueos en ${source}. Verificá el manifiesto y la configuración privada.`);
    return partitions.filter(p => p.period.startsWith(`${year}-`)).map(p => ({
      source, period: p.period, custodian_key: textSearchKey(p.custodianCode), file_hash: original.hash,
      rows: p.report.rows.length, values: p.report.valueCount,
      total_hash: p.report.total === null ? null : createHash("md5").update(p.report.total).digest("hex"),
      row_hash: createHash("md5").update(p.report.rows.slice().sort((a, b) => a.row_number - b.row_number)
        .map(r => `${r.row_number}:${r.cell_metadata.amount ?? "N/D"}:${r.cell_metadata.fingerprint}`).join("\n")).digest("hex"),
    }));
  });
  process.stdout.write(JSON.stringify(auditScopes));
}

await audit().catch(error => {
  // No imprimir excepciones del parser con valores de una celda.
  console.error(error.message.startsWith("Uso:") || error.message.startsWith("El parser encontró") ? error.message : "No se pudo leer la configuración o los libros privados.");
  process.exitCode = 1;
});
