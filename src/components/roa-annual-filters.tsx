"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@radix-ui/themes";
import { Select } from "./ui/select";
import { ANNUAL_DIMENSIONS, ANNUAL_FILTERS, DEFAULT_ANNUAL_SCREEN_BASIS, DEFAULT_TOLERANCE_BPS, FILTER_LABELS, annualHref, type AnnualReport } from "@/lib/roa/annual/contracts";
import { textSearchKey } from "@/lib/data/normalization";

const referenceFilters = ["equipo", "comercial", "cliente"];

function MultiChoice({ name, options, selected, emptyLabel, onChange }: { name: keyof typeof ANNUAL_FILTERS; options: { id: string; label: string }[]; selected: string[]; emptyLabel?: string; onChange: (value: string[]) => void }) {
  const [search, setSearch] = useState("");
  const id = useId();
  const all = [...options, ...selected.filter(s => !options.some(o => o.id === s)).map(s => ({ id: s, label: `Selección sin coincidencias · ${s}` }))];
  const matches = all.filter(o => selected.includes(o.id) || textSearchKey(o.label).includes(textSearchKey(search)));
  return <div className="annual-filter"><label id={id}>{FILTER_LABELS[name]}</label><details className="annual-multiselect"><summary aria-labelledby={id}>{selected.length ? `${selected.length} seleccionados` : "Todos"}</summary><div className="annual-choices">
    <input aria-label={`Buscar ${FILTER_LABELS[name]}`} type="search" placeholder="Buscar opciones…" value={search} onChange={e => setSearch(e.target.value)} />
    <button type="button" className="text-action" onClick={() => onChange([])}>Seleccionar todos · limpiar selección</button>
    <div className="annual-choice-list">{matches.map(o => <label key={o.id}><input type="checkbox" name={name} value={o.id} checked={selected.includes(o.id)} onChange={e => onChange(e.target.checked ? [...selected, o.id] : selected.filter(s => s !== o.id))} />{o.label}</label>)}</div>
    {!matches.length && <small>{search ? "Sin resultados para esta búsqueda." : emptyLabel ?? "Sin opciones compatibles con los filtros."}</small>}
    {name === "equipo" && options.length === 1 && options[0].id === "sin_asignar" && <small>{emptyLabel}</small>}
  </div></details></div>;
}

function pinReferenceSelection(params: URLSearchParams, snapshot: string | null) {
  const hasReferenceSelection = params.get("base") === "referencia" && referenceFilters.some(key => params.has(key));
  if (hasReferenceSelection && snapshot && !params.has("foto_ref")) params.set("foto_ref", snapshot);
  if (!hasReferenceSelection) params.delete("foto_ref");
}

export function AnnualRoaFilters({ query, report }: { query: string; report?: AnnualReport }) {
  const router = useRouter();
  const [params, setParams] = useState(() => {
    const initial = new URLSearchParams(query);
    if (!initial.has("base")) initial.set("base", DEFAULT_ANNUAL_SCREEN_BASIS);
    return initial;
  });
  const [options, setOptions] = useState(report?.options ?? {});
  const [snapshot, setSnapshot] = useState(report?.reference_snapshot ?? null);
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const mounted = useRef(false);
  const signature = params.toString();
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    const p = new URLSearchParams(signature);
    if (!/^\d{4}$/.test(p.get("anio") ?? "")) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setMessage("Actualizando opciones compatibles…");
      p.delete("offset"); p.delete("revision"); p.delete("formato");
      try {
        const result = await fetch(`/api/rentabilidad/anual?${p}`, { signal: controller.signal });
        const data = await result.json();
        if (!result.ok) throw new Error(data.error ?? "No se pudieron consultar las opciones.");
        setOptions(data.options); setSnapshot(data.reference_snapshot); setMessage("");
      } catch (error) { if (!controller.signal.aborted) { setOptions({}); setMessage(error instanceof Error ? error.message : "Opciones no disponibles."); } }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [signature]);
  const update = (key: string, value: string | string[]) => {
    const next = new URLSearchParams(params); next.delete(key);
    for (const entry of Array.isArray(value) ? value : [value]) if (entry) next.append(key, entry);
    next.delete("offset"); next.delete("revision"); next.delete("formato");
    if (key === "base") {
      for (const dimension of [...referenceFilters, "foto_ref"]) next.delete(dimension);
      setOptions({});
    }
    if (key === "anio" && !/^\d{4}$/.test(next.get("anio") ?? "")) setOptions({});
    pinReferenceSelection(next, snapshot);
    setParams(next);
  };
  const reference = params.get("base") === "referencia";
  const referenceUnavailable = reference && !snapshot;
  const teamEmpty = !/^\d{4}$/.test(params.get("anio") ?? "") ? "Elegí un año para ver los equipos disponibles."
    : referenceUnavailable ? "Todavía no hay una foto REF publicada."
    : reference ? "No hay grupos REF para esta selección."
      : "No hay equipos con vigencia para esta selección. Podés consultar las referencias REF actuales.";
  return <section className="panel report-filters annual-filters" aria-label="Filtros del reporte anual"><form className="import-form" onSubmit={event => {
    event.preventDefault(); const next = new URLSearchParams(params); next.delete("offset"); next.delete("revision");
    pinReferenceSelection(next, snapshot);
    startTransition(() => router.push(`/rentabilidad?${next}`));
  }}>
    <label>Año<input name="anio" type="number" required min={1900} max={9998} value={params.get("anio") ?? ""} onChange={e => update("anio", e.target.value)} placeholder="Seleccionar año" /></label>
    <label>Trimestre<Select aria-label="Trimestre" name="periodo" value={params.get("periodo") ?? ""} onChange={e => update("periodo", e.target.value)}><option value="">Todos</option>{[1, 2, 3, 4].map(q => <option key={q} value={q}>Q{q}</option>)}</Select></label>
    <label>Base de equipo, FA y cliente<Select aria-label="Base de equipo, FA y cliente" name="base" value={params.get("base") ?? DEFAULT_ANNUAL_SCREEN_BASIS} onChange={e => update("base", e.target.value)}><option value="referencia">Referencias REF actuales</option><option value="historica">Asignaciones con vigencia</option></Select></label>
    {Object.entries(ANNUAL_FILTERS).map(([name, dimension]) => {
      const available = referenceUnavailable && referenceFilters.includes(name) ? [] : options[dimension] ?? [];
      return <MultiChoice key={`${name}-${params.get("base")}`} name={name as keyof typeof ANNUAL_FILTERS} options={available} selected={params.getAll(name)} emptyLabel={name === "equipo" && !message ? teamEmpty : undefined} onChange={entries => update(name, entries)} />;
    })}
    <label>Agrupar por<Select aria-label="Agrupar por" name="agrupar" value={params.get("agrupar") ?? "total"} onChange={e => update("agrupar", e.target.value)}>{Object.entries(ANNUAL_DIMENSIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></label>
    <details className="annual-advanced"><summary>Parámetros de comparación</summary><label>Tolerancia Advisory · bps<input name="tolerancia" type="number" min="0" max="100" step="0.01" value={params.get("tolerancia") ?? DEFAULT_TOLERANCE_BPS} onChange={e => update("tolerancia", e.target.value)} /></label><small>5 bps provisional; pendiente de validación.</small></details>
    <div className="report-actions"><Button type="submit" disabled={pending} highContrast>{pending ? "Consultando…" : "Aplicar filtros"}</Button><a href="/rentabilidad">Limpiar filtros</a></div>
  </form><p role="status" aria-live="polite">{message || "Los filtros seleccionan el universo. Agrupar por cambia las filas. Selecciones de una misma dimensión se combinan con O; entre dimensiones, con Y."}</p>
  <small>{reference ? "Equipo comercial usa la columna Grupo de la última foto REF publicada. Equipo, FA y cliente son etiquetas actuales, sin vigencia histórica." : "Equipo y FA al cierre de cada mes. Cliente y servicio actuales, sin historia fechada."}</small>
  {report && <div className="annual-filter-chips" aria-label="Filtros activos">
    {Object.entries(ANNUAL_FILTERS).flatMap(([name, dimension]) => {
      const applied = new URLSearchParams(query);
      const ids = applied.getAll(name);
      return ids.map(id => {
        const label = report.options[dimension]?.find(o => o.id === id)?.label ?? id;
        return <Link key={`${name}-${id}`} href={annualHref(applied, { [name]: ids.filter(value => value !== id) })} aria-label={`Quitar ${label}`}>{label} ×</Link>;
      });
    })}
  </div>}
  {params.has("ref_snapshot") && <p>También se conserva una selección REF heredada del enlace. Limpiar filtros elimina esa selección.</p>}
  </section>;
}
