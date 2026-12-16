import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AnnualParameters, AnnualReport } from "./contracts.ts";

export async function queryAnnualRoa(supabase: SupabaseClient, parameters: AnnualParameters, includeAccountDetail = false) {
  const { data, error } = await supabase.rpc("annual_roa_report", includeAccountDetail
    ? { ...parameters, filters: { ...parameters.filters, account_detail: true } }
    : parameters);
  return { data: data as AnnualReport | null, error };
}
