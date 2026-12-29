"use client";
import { dateLabel, exact } from "@/lib/queries/presentation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button, Table } from "@radix-ui/themes";
import { Select } from "./ui/select";
import type { prepareHistorical, HistoricalOptions } from "@/lib/imports/historical";
import type { PreparedRow } from "@/lib/imports/contracts";

import type { AddeparPreview } from "@/lib/imports/addepar-routing";

type Manifest = ReturnType<typeof prepareHistorical>["manifest"];
type Detail = {
  upload: { id: string; file_name: string; status: string; options: HistoricalOptions; manifest: Manifest; review: { token: string } | null };
  children: { id: string; period: string; version: number; custodian_id: string; status: string; processed: number; rows: number; errors: number;
    comparison: { active: { id: string; version: number; rows: number; total: string | null } | null;
      candidate: { rows: number; total: string | null }; same_file: boolean; pending?: boolean; row_changes: { added: number | null; removed: number | null } } }[];
};
const states: Record<string, string> = { preparing: "Preparación", uploaded: "Original registrado", validating: "Validando", needs_resolution: "Correspondencias pendientes", ready: "Revisada", failed: "Errores bloqueantes", published: "Publicada", superseded: "Reemplazada" };
async function api(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "No se pudo completar la operación.");
  return data;
}
export function HistoricalImport({ custodians, initialId = "", recent }: { custodians: { id: string; code: string; name: string }[]; initialId?: string; recent: { id: string; file_name: string; status: string; created_at: string }[] | null }) {
  const [source, setSource] = useState<"aum" | "revenue">("aum");
  const [addepar, setAddepar] = useState(false);
  const [preview, setPreview] = useState<AddeparPreview | null>(null);
  const [multiple, setMultiple] = useState(true);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [openId, setOpenId] = useState(initialId);
  const [busy, setBusy] = useState(false), [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const requestId = useRef<string | null>(null), paused = useRef(false), inFlight = useRef(false);
  useEffect(() => () => { paused.current = true; }, []);
  const url = (id: string) => `/api/importaciones/historicas/${id}`;
  async function load(id: string) {
    const data: Detail = await api(url(id)); setDetail(data); setOpenId(id); return data;
  }
  async function run(work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (e) { setError((e as Error).message); }
    finally { inFlight.current = false; setBusy(false); setProcessing(false); }
  }
  async function upload(event: FormEvent<HTMLFormElement>, restore = false) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    await run(async () => {
      if (restore && detail) {
        form.set("requestId", detail.upload.id);
        form.set("options", JSON.stringify(detail.upload.options));
      } else {
        const custodian = custodians.find((c) => c.id === form.get("custodian"));
        if (!multiple && !custodian) throw new Error("Elegí un custodio.");
        requestId.current ??= crypto.randomUUID();
        form.set("requestId", requestId.current);
        form.set("options", JSON.stringify({ source, custodianId: custodian?.id, custodianCode: custodian?.code,
          ...(addepar ? { addepar: preview ? { hash: preview.hash, confirmed: form.get("confirmInstitutions") === "on",
            keepPending: form.get("keepPending") === "on",
            institutions: preview.institutions.map(({ name }, i) => ({ name, code: form.get(`institution-${i}`) })) } : { preview: true } } : {}),
          ...(multiple ? { multiCustodian: true, headerRow: Number(form.get("headerRow") || 0), referenceSheet: form.get("referenceSheet"),
            excludedRows: String(form.get("excludedRows") || "").split(",").filter((n) => n.trim()).map(Number), exclusionReason: form.get("exclusionReason") } : {}),
          ...(multiple ? { sourceReview: { missingRevenueAsUnknown: form.get("missingRevenueAsUnknown") === "on",
            numericIdentifiersAsWritten: form.get("numericIdentifiersAsWritten") === "on",
            metadataErrorsAsWarnings: form.get("metadataErrorsAsWarnings") === "on", reason: String(form.get("reviewReason") || "") } } : {}),
          sheet: form.get("sheet"), numericFormat: form.get("numericFormat"), delimiter: form.get("delimiter") }));
      }
      const data = await api("/api/importaciones/historicas", { method: "POST", body: form });
      if (data.preview) {
        setPreview(data.preview);
        setDetail(null);
        return;
      }
      if (!restore) setPreview(null);
      requestId.current = null; await load(data.id);
    });
  }
  async function process() {
    if (!detail) return;
    await run(async () => {
      setProcessing(true); paused.current = false;
      let state = await load(detail.upload.id);
      let done = false;
      while (!done && !paused.current) {
        const result = await api(url(state.upload.id), { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operation: "prepare", input: {} }) });
        done = result.done;
        const updates = new Map<string, { processed: number; status: string }>(result.children.map((c: { id: string; processed: number; status: string }) => [c.id, c]));
        state = { ...state, children: state.children.map((c) => ({ ...c, ...updates.get(c.id) })) };
        setDetail(state);
      }
      await load(state.upload.id);
      setNotice(paused.current ? "Pausa confirmada. Podés retomar desde los cursores guardados." : "Validación finalizada. Resolvé y conciliá cada período antes de revisar la carga completa.");
    });
  }
  async function manage(operation: string, input: object) {
    if (!detail) return;
    await api(url(detail.upload.id), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation, input }) });
    await load(detail.upload.id);
  }
  async function resolveAccounts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const evidence = String(new FormData(event.currentTarget).get("evidence") ?? "");
    if (!detail) return;
    await run(async () => {
      paused.current = false; setProcessing(true);
      const state = await load(detail.upload.id);
      let completed = 0;
      for (const child of state.children) {
        if (child.status !== "needs_resolution") continue;
        let done = false;
        while (!done && !paused.current) {
          const result = await api(url(state.upload.id), { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ operation: "resolve", input: { child_id: child.id, evidence, confirm_exact: true } }) });
          done = result.done;
          setNotice(`Correspondencias: ${completed} alcances completos; bloque actual ${result.processed} / ${result.total} filas. No se publicaron datos.`);
        }
        if (paused.current) break;
        completed++;
      }
      await load(state.upload.id);
      setNotice(paused.current ? "Correspondencias pausadas. Podés retomar sin duplicar cuentas ni filas." : "Correspondencias exactas resueltas. Revisá el archivo y conciliá los alcances antes de publicar.");
    });
  }
  async function reconcileScopes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    await run(async () => {
      paused.current = false; setProcessing(true);
      const state = await load(detail.upload.id);
      let completed = 0;
      for (const child of state.children) {
        if (paused.current) break;
        if (child.status !== "needs_resolution") continue;
        await api(`/api/importaciones/${child.id}/gestion`, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operation: "review", input: { complete_scope: true, period: child.period, custodian_id: child.custodian_id,
            expected_active_id: child.comparison.active?.id ?? null } }) });
        completed++;
        setNotice(`Conciliación: ${completed} alcances completos. No se publicaron datos.`);
      }
      await load(state.upload.id);
      setNotice(paused.current ? "Conciliación pausada. Los alcances ya revisados se conservan." : "Conciliación terminada. Revisá la comparación de todos los alcances antes de publicar.");
    });
  }
  async function downloadErrors() {
    if (!detail) return;
    const errors: unknown[] = [...detail.upload.manifest.errors, ...detail.upload.manifest.unroutable,
      ...(detail.upload.manifest.exceptionSummary ?? []).filter((e) => e.severity === "error")];
    for (const child of detail.children) {
      if (!child.errors && !detail.upload.manifest.partitions.find((p) => p.period === child.period && p.custodianId === child.custodian_id)?.summary.blockingErrors) continue;
      let page = 0, count = 1;
      while (page * 25 < count) {
        const result = await api(`/api/importaciones/${child.id}?page=${page}&errors=1`);
        errors.push(...result.batch.errors, ...result.rows.map((r: PreparedRow) => ({ period: child.period, ...r })));
        count = result.rowMatches; page++;
      }
    }
    const href = URL.createObjectURL(new Blob([JSON.stringify(errors, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = href; link.download = `errores-historicos-${detail.upload.id}.json`; link.click(); URL.revokeObjectURL(href);
  }
  const manifest = detail?.upload.manifest;
  const isAddepar = !!detail?.upload.options.addepar;
  const totalRows = manifest?.partitions.reduce((n, p) => n + p.summary.rowCount, 0) ?? 0;
  const processed = detail?.children.reduce((n, c) => n + c.processed, 0) ?? 0;
  const blocked = !!manifest && (manifest.errors.length > 0 || manifest.unroutable.length > 0 || manifest.partitions.some((p) => p.summary.blockingErrors > 0));
  const canReview = !!detail?.children.length && detail.children.every((c) => c.status === "ready" && !c.comparison.pending) && !blocked;
  return <section className="panel import-panel">
    <h2>Importación histórica de AUM y Revenue</h2>
    <h3>Archivos históricos recientes</h3>
    {recent === null ? <p role="status">El historial no está disponible. Podés abrir una carga por UUID.</p> : <>
      <ul className="import-history-list">{recent.map(item => <li key={item.id}>
        <button type="button" className="import-history" disabled={busy} onClick={() => void run(async () => { await load(item.id); })}>
          <strong>{item.file_name}</strong> {dateLabel(item.created_at)} · {states[detail?.upload.id === item.id ? detail.upload.status : item.status] ?? item.status}
        </button>
      </li>)}</ul>
      {!recent.length && <p>Sin archivos históricos registrados.</p>}
    </>}
    <p>Archivo → Análisis → Períodos detectados → Validación → Correspondencias → Comparación → Publicación → Resultado.</p>
    <p>Cargá el archivo completo con todos sus custodios y meses. Para bd_AUM adjuntá REF. En Addepar revisá los custodios por institución y adjuntá REF si está disponible. Revenue usa CUSTODIO de cada fila. No se crean asignaciones comerciales ni se rellenan meses ausentes.</p>
    <p>Hasta 2 MiB por archivo, 25.000 filas de hoja (incluye encabezados), 32 MiB descomprimidos y 1.024 alcances mes/custodio. Máximo 5.000 filas por alcance. Cada archivo financiero se revisa y publica como una unidad.</p>
    {!custodians.length && <p role="alert">Primero registrá los custodios en <Link href="/configuracion?entidad=custodians">Configuración</Link>.</p>}
    <form className="import-form" onSubmit={(e) => void upload(e)} onChange={() => { requestId.current = null; }}>
      <label>Fuente<Select name="source" value={addepar ? "addepar" : source} disabled={busy} onChange={(e) => {
        requestId.current = null; setPreview(null); setAddepar(e.target.value === "addepar");
        setSource(e.target.value === "revenue" ? "revenue" : "aum");
        if (e.target.value !== "aum") setMultiple(true);
      }}><option value="aum">AUM</option><option value="addepar">AUM mensual de Addepar</option><option value="revenue">Revenue (REV)</option></Select></label>
      <label><input type="checkbox" checked={multiple} disabled={busy || source === "revenue" || addepar} onChange={(e) => setMultiple(e.target.checked)} /> El archivo contiene varios custodios</label>
      {!multiple && <label>Custodio<Select name="custodian" required disabled={busy}><option value="">Elegí custodio</option>{custodians.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}</Select></label>}
      {!addepar && <label>Hoja XLSX (vacío si hay una sola)<input name="sheet" maxLength={100} disabled={busy} /></label>}
      {multiple && !addepar && <label>Fila de encabezados (vacío para detectar)<input type="number" min="1" max="100" name="headerRow" disabled={busy} /></label>}
      {multiple && source === "aum" && <>
        <label>Archivo REF de correspondencias{addepar && " (opcional)"}<input type="file" name="references" accept=".xlsx,.csv" required={!addepar} disabled={busy} /></label>
        <label>Hoja REF (vacío si hay una sola)<input name="referenceSheet" maxLength={100} disabled={busy} /></label>
      </>}
      {multiple && !addepar && <details><summary>Anotaciones o subtotales que no son datos</summary>
        <p>Primero analizá el archivo. Si hay anotaciones sin cuenta, período ni importe, podés volver a cargarlo indicando sus filas y el motivo. No se permite excluir movimientos o fotos financieras.</p>
        <label>Filas a excluir, separadas por coma<input name="excludedRows" maxLength={1000} placeholder="Ej.: 200, 201" disabled={busy} /></label>
        <label>Motivo de exclusión<textarea name="exclusionReason" maxLength={2000} disabled={busy} /></label>
      </details>}
      {multiple && <details><summary>Revisión de datos cargados a mano</summary>
        <p>Las decisiones se conservan con esta carga y requieren publicación revisada. El original no cambia y no se descartan movimientos.</p>
        <label><input type="checkbox" name="numericIdentifiersAsWritten" disabled={busy} /> Confirmo las cuentas numéricas del archivo y del REF adjunto tal como están escritas, dentro de cada custodio, sin agregar ceros. Solo enteros de hasta 15 dígitos, sin fórmulas ni notación científica.</label>
        {source === "revenue" && <>
          <label><input type="checkbox" name="missingRevenueAsUnknown" disabled={busy} /> Conservar Payout broker vacío como N/D y publicar la suma conocida con cobertura incompleta.</label>
          <label><input type="checkbox" name="metadataErrorsAsWarnings" disabled={busy} /> Conservar errores de Excel en columnas descriptivas de REV como advertencias. Cuenta, custodio, período e importe siguen protegidos.</label>
        </>}
        <label>Motivo de las decisiones<textarea name="reviewReason" maxLength={2000} disabled={busy} /></label>
      </details>}
      {!addepar && <label>Formato de importes<Select name="numericFormat" defaultValue="undefined" disabled={busy}><option value="undefined">Sin definir</option><option value="dot">1,234.56 — punto decimal</option><option value="comma">1.234,56 — coma decimal</option></Select></label>}
      {!addepar && <label>Delimitador CSV<Select name="delimiter" defaultValue="," disabled={busy}><option value=",">Coma</option><option value=";">Punto y coma</option><option value={"\t"}>Tabulación</option></Select></label>}
      <label>{addepar ? "Excel de Addepar · Portfolio View" : "Original XLSX sin macros o CSV UTF-8"}<input key={addepar ? "addepar" : "original"} name="file" type="file" accept={addepar ? ".xlsx" : ".xlsx,.csv"} onChange={() => setPreview(null)} required disabled={busy} /></label>
      {multiple && !addepar && source === "aum" && <label><input type="checkbox" required disabled={busy} /> Revisé REF: Broker identifica al custodio y los pares ACC # Addepar / ACCOUNT corresponden a las referencias de AUM. No autorizo asignaciones comerciales históricas con este archivo.</label>}
      {addepar && preview && <section aria-label="Custodios de Addepar">
        <h3>Revisá los custodios de {preview.period.slice(0, 7)}</h3>
        <p>Saldo del archivo USD {exact(preview.total)}. Confirmá cada institución. Las propuestas se basan en cuentas verificadas y cargas anteriores.</p>
        {preview.institutions.map(({ name, count, code }, i) => <label key={name}>{name} · {count} filas
          <Select aria-label={name} name={`institution-${i}`} required defaultValue={code} disabled={busy}>
            <option value="">Elegí custodio</option>
            {custodians.map(c => <option value={c.code} key={c.id}>{c.code} · {c.name}</option>)}
          </Select></label>)}
        {!!preview.withoutInstitution.length && <p>Sin institución, con identidad acreditada en AUM: {preview.withoutInstitution.map(item => `${item.holding} · ${item.code}`).join(", ")}.</p>}
        {preview.unresolved.map(r => r.eligible ? <label key={r.row}>
          <input type="checkbox" name="keepPending" disabled={busy} /> Conservar No Holding Account (fila {r.row} · USD {exact(r.amount)}) como saldo pendiente de asignar, separado de las cuentas y del cálculo de ROA.
        </label> : <p key={r.row} role="alert">Fila {r.row} · USD {exact(r.amount)}. Falta identificar la cuenta o su custodio. Corregí el original antes de publicar.</p>)}
        <label><input type="checkbox" required name="confirmInstitutions" disabled={busy} /> Confirmo los custodios por institución y las cuentas acreditadas. Si adjunté REF, confirmo sus pares y custodios.</label>
      </section>}
      <Button disabled={busy || !custodians.length}>{addepar && !preview ? "Analizar instituciones" : "Analizar y guardar original"}</Button>
    </form>
    <form className="import-form" onSubmit={(e) => { e.preventDefault(); void run(async () => { await load(openId); }); }}>
      <label>Retomar carga por UUID<input value={openId} onChange={(e) => setOpenId(e.target.value)} required disabled={busy} /></label>
      <Button disabled={busy || !openId}>Abrir carga</Button>
    </form>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {detail && manifest && <>
      <h3>{detail.upload.file_name} · {states[detail.upload.status]}</h3>
      <p>Operación: {detail.upload.id}. Original único privado, particiones y versiones vinculadas. Conservá este UUID para retomar.</p>
      <p><a href={`${url(detail.upload.id)}?original=1`}>Descargar original privado</a></p>
      {detail.upload.options.references && <p>REF conservado: {detail.upload.options.references.fileName} · {detail.upload.options.references.pairs.length} pares · <a href={`${url(detail.upload.id)}?original=1&reference=1`}>Descargar REF privado</a>. Sólo se usa para identidad y custodio; no se aplican Grupo ni Owner al pasado.</p>}
      {detail.upload.status === "preparing" && <details><summary>Recuperar una carga cuyo original no llegó a Storage</summary>
        <form className="import-form" onSubmit={(e) => void upload(e, true)}>
          <p>Seleccioná exactamente el mismo archivo. Se verifican nombre, bytes, configuración y manifiesto; se conserva esta operación y sus cursores.</p>
          <label>Original pendiente<input type="file" name="file" accept=".xlsx,.csv" required disabled={busy} /></label>
          {detail.upload.options.references && <label>El mismo REF<input type="file" name="references" accept=".xlsx,.csv" required disabled={busy} /></label>}
          <Button disabled={busy}>Verificar / reponer original</Button>
        </form>
      </details>}
      <p>Hoja incluida: {manifest.sheet}. Encabezados en fila {manifest.headerRow ?? 1}. Filas excluidas con motivo: {manifest.excludedRows?.length ?? 0}. Hojas excluidas: {manifest.excludedSheets.join(", ") || "ninguna"}. Filas vacías: {manifest.blankRows}. Filas sin alcance válido: {manifest.unroutable.length}.</p>
      {manifest.addepar && <p>Addepar · {manifest.addepar.period.slice(0, 7)} · {manifest.addepar.rowCount} filas. Saldo USD {exact(manifest.addepar.sum)}. Total de control en fila {manifest.addepar.total.number}, conciliado al centavo.</p>}
      {manifest.addepar?.pending && <p role="status">No Holding Account · fila {manifest.addepar.pending.number} · USD {exact(manifest.addepar.pending.cells[2].value)} pendiente de asignar. Se conserva en el total del archivo, separado de las cuentas y del ROA.</p>}
      {detail.upload.options.addepar && <details><summary>Instituciones y custodios confirmados</summary>
        <ul>{detail.upload.options.addepar.institutions.map(item => <li key={item.name}>{item.name} → {item.code}</li>)}</ul>
      </details>}
      {manifest.errors.map((e, i) => <p role="alert" key={i}>{e.row && `Fila ${e.row} · `}{e.column && `${e.column}: `}{e.message}</p>)}
      {!!manifest.warnings?.length && <details><summary>Advertencias del REF ({manifest.warnings.length})</summary>
        <ul>{manifest.warnings.map((e, i) => <li key={i}>Fila {e.row} · {e.column}: {e.message}</li>)}</ul>
      </details>}
      {!!manifest.unroutable.length && <details open><summary>Filas sin mes/custodio válido ({manifest.unroutable.length})</summary>
        <ul>{[...new Set(manifest.unroutable.map((r) => r.errors[0].message))].slice(0, 50).map((message) => <li key={message}>{message}</li>)}</ul>
        <p>Primeras filas: {manifest.unroutable.slice(0, 25).map((r) => r.row).join(", ")}. Descargá los errores para revisar el detalle. Si falta un custodio, registralo en Configuración y volvé a analizar los mismos originales.</p>
      </details>}
      {manifest.exceptionSummary && <section aria-label="Resumen de excepciones">
        <h3>Errores y advertencias agrupados</h3>
        <p>Importes conocidos: {manifest.partitions.reduce((n, p) => n + p.summary.valueCount, 0)} / {totalRows} {detail.upload.options.source === "aum" ? "saldos" : "movimientos"}. Importes N/D: {manifest.partitions.reduce((n, p) => n + p.summary.missingValues, 0)}. La suma de importes conocidos no representa un total completo si hay faltantes.</p>
        {manifest.sourceReview && <p>Decisiones de esta carga: {manifest.sourceReview.reason || "Sin excepciones autorizadas."}</p>}
        <ul>{manifest.exceptionSummary.map((e) => <li key={`${e.severity}/${e.code}/${e.column}`}>
          {e.severity === "error" ? "Bloqueante" : "Advertencia"}: {e.column || "Fila"} · {e.count} incidencias · {e.accounts} cuentas por custodio. {e.message} Primeras filas: {e.rows.join(", ")}.
        </li>)}</ul>
      </section>}
      {blocked && <p role="alert">Hay errores bloqueantes. Ningún período se publicará parcialmente. Revisá el resumen y volvé a analizar con decisiones explícitas o con una copia corregida del original.</p>}
      <p role="status">Preparación persistida: {processed} / {totalRows} filas · {detail.children.length} alcances mes/custodio detectados.</p>
      <progress value={processed} max={Math.max(totalRows, 1)} aria-label="Filas preparadas" />
      {(detail.upload.options.source === "revenue" || !!detail.upload.options.references || isAddepar) && detail.upload.status === "preparing" && !blocked
        && detail.children.every((c) => ["needs_resolution", "ready"].includes(c.status)) && <section aria-label="Correspondencias por bloques">
        <h3>Resolver y conciliar {detail.upload.options.source === "aum" ? isAddepar ? "AUM de Addepar" : "AUM con REF" : "Revenue"} por bloques</h3>
        <p>{detail.upload.options.source === "aum" ? isAddepar ? "Se reutiliza la cuenta exacta de AUM en el custodio. Sin un par REF acreditado, las cuentas nuevas quedan solo en AUM." : "REF acredita el par literal Holding Account Number / Account Number bd_REV y su custodio. Se reutiliza la cuenta REV exacta o se crea una cuenta sólo AUM si no existe; se registran sus equivalencias con evidencia. Un par ambiguo o UUID contradictorio detiene el bloque. No se suman fotos duplicadas ni se asignan comerciales." : "Se reutiliza o crea una cuenta UUID por ACCOUNT exacto y custodio dentro de Revenue. Se conservan ceros y filas repetidas. Cuentas sin REF permanecen como sólo Revenue; no se vinculan AUM, clientes ni comerciales por nombre."}</p>
        <form className="import-form" onSubmit={(e) => void resolveAccounts(e)}>
          <label>Evidencia para las correspondencias<textarea name="evidence" required minLength={10} maxLength={detail.upload.options.source === "aum" ? 1500 : 2000} disabled={busy} /></label>
          <label><input type="checkbox" required disabled={busy} /> {detail.upload.options.source === "aum" ? isAddepar ? "Confirmo la cuenta de Addepar y su custodio. Solo autorizo vincular Revenue con un par REF acreditado." : "Confirmo los pares literales y custodios de este REF, y la equivalencia acreditada entre Account Number bd_REV y ACCOUNT de Revenue. No autorizo uniones por nombre ni historia comercial." : "Confirmo la identidad por ACCOUNT exacto y custodio de este REV, sin inferir equivalencias entre fuentes."}</label>
          <Button disabled={busy}>{detail.upload.options.source === "aum" ? isAddepar ? "Resolver cuentas de Addepar" : "Resolver cuentas con REF" : "Resolver cuentas exactas"}</Button>
        </form>
        <form className="import-form" onSubmit={(e) => void reconcileScopes(e)}>
          <label><input type="checkbox" required disabled={busy} /> Revisé todos los alcances mes/custodio del archivo, sus importes conocidos, faltantes y omisiones para conciliarlos.</label>
          <Button disabled={busy}>Conciliar alcances de {detail.upload.options.source === "aum" ? "AUM" : "REV"}</Button>
        </form>
        <p>Ambos pasos se pueden retomar. Un conflicto detiene el proceso y conserva los bloques completados; ninguna de estas acciones publica datos.</p>
      </section>}
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Períodos y comparación histórica">
        <Table.Root className="data-table"><Table.Header><Table.Row>{["Año / mes", "Custodio", "Cuentas", "Importe USD (archivo)", "Errores", "Duplicados de cuenta", "Progreso", "Estado / versión", "Versión activa / USD", "Comparación / correspondencias"].map((h) => <Table.ColumnHeaderCell key={h}>{h}</Table.ColumnHeaderCell>)}</Table.Row></Table.Header>
          <Table.Body>{detail.children.map((child) => {
            const p = manifest.partitions.find((p) => p.period === child.period && (p.custodianId ?? detail.upload.options.custodianId) === child.custodian_id)!;
            return <Table.Row key={child.id}><Table.Cell>{child.period.slice(0, 7)}</Table.Cell><Table.Cell>{p.custodianCode ?? detail.upload.options.custodianCode}</Table.Cell><Table.Cell>{p.summary.distinctAccounts}</Table.Cell><Table.Cell>{exact(p.summary.total)}{p.summary.missingValues > 0 && <p>Suma conocida · {p.summary.missingValues} importes N/D</p>}</Table.Cell><Table.Cell>{p.summary.blockingErrors}</Table.Cell><Table.Cell>{p.summary.duplicateAccounts}</Table.Cell><Table.Cell>{child.processed} / {p.summary.rowCount}</Table.Cell><Table.Cell>{states[child.status]} · v{child.version}</Table.Cell><Table.Cell>{child.comparison.active ? `v${child.comparison.active.version} · ${exact(child.comparison.active.total)}` : "Sin versión publicada"}{child.comparison.same_file && " · Mismo archivo"}</Table.Cell><Table.Cell><Link href={`/correspondencias?lote=${child.id}`}>Resolver y conciliar</Link>{child.comparison.pending ? <p>Comparación pendiente: revisá las correspondencias y conciliá este alcance. Si cambió la versión activa, volvé a revisarlo.</p> : <p>{child.comparison.row_changes.added} agregadas / {child.comparison.row_changes.removed} retiradas según revisión. Candidata: {exact(child.comparison.candidate.total)} USD.</p>}</Table.Cell></Table.Row>;
          })}</Table.Body>
        </Table.Root>
      </div>
      <div className="pagination-controls">
        <Button disabled={busy || !detail.children.some((c) => ["uploaded", "validating"].includes(c.status))} onClick={() => void process()}>Validar / retomar bloques</Button>
        {processing && <Button variant="soft" onClick={() => { paused.current = true; }}>Pausar al confirmar bloque</Button>}
        <Button variant="soft" disabled={busy} onClick={() => void run(async () => { await load(detail.upload.id); })}>Recargar estado</Button>
        <Button variant="soft" disabled={busy} onClick={() => void run(downloadErrors)}>Descargar errores JSON</Button>
      </div>
      {detail.upload.status !== "published" && <form className="import-form" onSubmit={(e) => { e.preventDefault(); void run(async () => { await manage("review", { confirm_all: true }); setNotice("Carga completa revisada. Confirmá la publicación conjunta."); }); }}>
        <label><input type="checkbox" required disabled={busy || !canReview} /> Confirmo todos los alcances mensuales completos de cada custodio; revisé los períodos, correspondencias, omisiones y cada reemplazo. Un archivo parcial debe completarse antes de reemplazar una foto existente.</label>
        <Button disabled={busy || !canReview}>Revisar toda la carga</Button>
      </form>}
      {detail.upload.status === "ready" && <form className="import-form publish-confirmation" key={detail.upload.review?.token} onSubmit={(e) => { e.preventDefault(); void run(async () => { await manage("publish", { token: detail.upload.review?.token }); setNotice("Publicación conjunta confirmada. Las versiones anteriores se conservaron."); }); }}>
        <label><input type="checkbox" required disabled={busy} /> Autorizo publicar todos los períodos y reemplazar únicamente las versiones activas indicadas en esta comparación.</label>
        <Button disabled={busy}>Publicar carga completa</Button>
      </form>}
      {detail.upload.status === "published" && <p role="status">Resultado: {detail.children.length} alcances publicados conjuntamente, {totalRows} filas conservadas con su procedencia. {detail.children.filter((c) => c.status === "superseded").length} períodos fueron reemplazados posteriormente; esta carga no se reactiva al reintentar. El AUM de un rango sigue siendo el cierre de su último mes.</p>}
    </>}
  </section>;
}
