import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AnnualParameters, AnnualReport } from "./contracts.ts";

export async function queryAnnualRoa(supabase: SupabaseClient, parameters: AnnualParameters, detail?: "published" | "with-source") {
  const { data, error } = await (detail ? supabase.rpc("annual_roa_export", {
    report_year: parameters.report_year,
    filters: detail === "with-source" ? { ...parameters.filters, revenue_source_columns: true } : parameters.filters,
    group_by: parameters.group_by,
    sort_by: parameters.sort_by,
    sort_direction: parameters.sort_direction,
    expected_revision: parameters.expected_revision,
    tolerance_bps: parameters.tolerance_bps,
  }) : supabase.rpc("annual_roa_report", parameters));
  return { data: data as AnnualReport | null, error };
}
