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
  const excel = params.get("formato") === "xlsx";
  if (excel) { parameters.page_size = 10000; parameters.page_offset = 0; }
  try {
    const { data, error } = await queryAnnualRoa(access.supabase, parameters);
    if (error || !data) {
      const failure = roaFailure(error?.code);
      return reply({ error: failure.message }, failure.status);
    }
    if (!excel) return reply(data);
    if (data.row_count > data.rows.length) return reply({ error: "La exportación supera 10.000 entidades. Acotá los filtros para exportar el conjunto completo." }, 413);
    return new Response(Buffer.from(buildAnnualWorkbook(data)), { headers: { ...privateHeaders,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="gma-rentabilidad-${data.year}.xlsx"`,
    } });
  } catch { return reply({ error: "No se pudo generar el reporte anual. Reintentá." }, 503); }
}
