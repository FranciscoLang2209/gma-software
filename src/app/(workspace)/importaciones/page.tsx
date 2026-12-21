import { requireAccess } from "@/lib/auth/access";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { ImportModes } from "@/components/import-modes";
import { UUID } from "@/lib/imports/contracts";
import Link from "next/link";
export const metadata: Metadata = { title: "Importaciones" };
export default async function ImportsPage({ searchParams }: { searchParams: Promise<{ carga?: string; modo?: string; archivo?: string }> }) {
  const { supabase } = await requireAccess(true);
  const [custodians, batches, historical] = await Promise.all([
    supabase
      .from("admin_custodians")
      .select("id,code,name")
      .order("name")
      .limit(200),
    supabase
      .from("admin_import_batches")
      .select("id,source,period,status,custodian_id,file_name_original,created_at")
      .is("upload_id", null)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("admin_import_uploads")
      .select("id,file_name,status,created_at")
      .order("created_at", { ascending: false }).limit(50),
  ]);
  if (custodians.error || batches.error)
    throw new Error("No se pudieron consultar las importaciones.");
  const params = await searchParams;
  return (
    <>
      <PageHeader
        eyebrow="ORIGEN Y TRAZABILIDAD"
        title="Importaciones"
        description="Cargá, validá y publicá archivos privados. Los tableros se actualizan cuando confirmás la publicación."
      />
      <ImportModes
        initialHistoricalId={UUID.test(params.carga ?? "") ? params.carga : undefined}
        initialMode={params.modo === "master" ? "master" : params.modo === "historical" ? "historical" : "monthly"}
        initialMasterId={UUID.test(params.archivo ?? "") ? params.archivo : undefined}
        custodians={custodians.data ?? []}
        batches={batches.data ?? []}
        historical={historical.data}
      />
      <section className="panel import-panel">
        <h2>Actualización mensual y cuentas nuevas</h2>
        <p>Prepará AUM y Revenue por mes y custodio. Si el archivo abarca varios meses o custodios, usá la carga histórica. Revisá el alcance y las diferencias con la versión vigente antes de publicar.</p>
        <p>Para una cuenta nueva, revisá su custodio y sus identificadores en <Link href="/correspondencias">Correspondencias</Link>. En AUM histórico, el REF adjunto acredita el vínculo entre los números de cuenta. Los filtros de cliente, FA y equipo de Rentabilidad usan la última foto REF publicada por el operador.</p>
      </section>
    </>
  );
}
