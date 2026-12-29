import type { SupabaseClient } from "@supabase/supabase-js";
import { monthLabel, usdRounded } from "@/lib/queries/presentation";
import { sumDecimals } from "@/lib/imports/decimal";

// El saldo sin cuenta es global. Una selección de cuentas o custodios no
// tiene una porción atribuible de esta partida.
export async function AddeparPending({ supabase, months }: {
  supabase: SupabaseClient;
  months: { period: string; aum_usd?: string | null }[];
}) {
  if (!months.length) return null;
  const { data, error } = await supabase.rpc("published_addepar_pending", {
    first_month: months[0].period, last_month: months.at(-1)!.period,
  });
  if (error || !Array.isArray(data)) return <p role="alert">No se pudo consultar el saldo pendiente de asignar de Addepar.</p>;
  if (!data.length) return null;
  return <section aria-label="Saldos de Addepar sin cuenta">
    <h3>AUM pendiente de asignar</h3>
    <p>El AUM observado y el ROA usan las cuentas identificadas. El saldo pendiente se incluye en el total de Addepar de cada mes.</p>
    <div className="table-scroll"><table className="data-table">
      <thead><tr><th>Mes</th><th>En cuentas</th><th>Sin asignar</th><th>Total de Addepar</th></tr></thead>
      <tbody>{data.map(({ period, amount }: { period: string; amount: string }) => {
        const known = months.find(m => m.period === period)?.aum_usd;
        return <tr key={period}><th scope="row">{monthLabel(period)}</th><td>{usdRounded(known)}</td>
          <td>{usdRounded(amount)}</td><td>{usdRounded(known ? sumDecimals([known, amount]) : null)}</td></tr>;
      })}</tbody>
    </table></div>
  </section>;
}
