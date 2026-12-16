import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AnnualParameters, AnnualReport } from "./contracts.ts";

export async function queryAnnualRoa(supabase: SupabaseClient, parameters: AnnualParameters, detail?: "published" | "with-source") {
  const { data, error } = await supabase.rpc("annual_roa_report", detail
    ? { ...parameters, filters: { ...parameters.filters, account_detail: true, ...(detail === "with-source" && { revenue_source_columns: true }) } }
    : parameters);
  return { data: data as AnnualReport | null, error };
}
