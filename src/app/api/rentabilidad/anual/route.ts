import { getAccess } from "@/lib/auth/access";
import { privateHeaders, reply } from "@/lib/imports/server";
import { parseAnnualParameters } from "@/lib/roa/annual/contracts";
import { queryAnnualRoa } from "@/lib/roa/annual/server";
import { buildAnnualWorkbook } from "@/lib/roa/annual/workbook";
import { roaFailure } from "@/lib/roa/server";

export const runtime = "nodejs";
export async function GET(request: Request) {
  const access = await getAccess().catch(() => null);
  if (!access || access.status === "unavailable") return reply({ error: "No se pudo verificar el acceso." }, 503);
  if (access.status !== "authorized") return reply({ error: "Acceso no autorizado." }, access.status === "anonymous" ? 401 : 403);
  const params = new URL(request.url).searchParams;
  let parameters;
  try { parameters = parseAnnualParameters(params); }
  catch (error) { return reply({ error: error instanceof Error ? error.message : "Filtros inválidos." }, 400); }
  const format = params.get("formato");
  const complete = format === "xlsx-completo";
  const excel = complete || format === "xlsx";
  const byAccount = excel && parameters.group_by === "account";
  const detail = complete && access.role === "admin" ? "with-source" : complete || byAccount ? "published" : undefined;
  if (excel) { parameters.page_size = 10000; parameters.page_offset = 0; }
  try {
    const { data, error } = await queryAnnualRoa(access.supabase, parameters, detail);
    if (error || !data) {
      const failure = roaFailure(error?.code);
      return reply({ error: failure.message }, failure.status);
    }
    if (!excel) return reply(data);
    if (data.row_count > data.rows.length) return reply({ error: "La exportación supera 10.000 entidades. Acotá los filtros para exportar el conjunto completo." }, 413);
    if (detail) {
      if (data.account_detail === null) return reply({ error: "La base supera 10.000 cuentas. Acotá los filtros para descargar el detalle completo." }, 413);
      if (!data.account_detail) return reply({ error: "El detalle por cuenta no está disponible." }, 503);
      if (data.account_detail.movements === null) return reply({ error: "La exportación supera 100.000 movimientos de Revenue. Acotá los filtros para descargar el detalle completo." }, 413);
      if (detail === "with-source" && !data.account_detail.includes_source_columns) return reply({ error: "Las columnas de origen no están disponibles." }, 503);
    }
    const workbook = new Blob([Buffer.from(buildAnnualWorkbook(data))]);
    return new Response(workbook.stream(), { headers: { ...privateHeaders,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="gma-rentabilidad-${data.year}${complete ? "-base-completa" : byAccount ? "-por-cuenta" : ""}.xlsx"`,
    } });
  } catch { return reply({ error: "No se pudo generar el reporte anual. Reintentá." }, 503); }
}
