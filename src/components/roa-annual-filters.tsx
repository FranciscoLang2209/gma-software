"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@radix-ui/themes";
import { Select } from "./ui/select";
import { ANNUAL_DIMENSIONS, ANNUAL_FILTERS, ANNUAL_REFERENCE_FILTERS, DEFAULT_TOLERANCE_BPS, FILTER_LABELS, annualHref, mergeAnnualOptions, type AnnualReport } from "@/lib/roa/annual/contracts";
import { textSearchKey } from "@/lib/data/normalization";

function MultiChoice({ name, options, selected, emptyLabel, onChange, disabled }: { name: keyof typeof ANNUAL_FILTERS; options: { id: string; label: string }[]; selected: string[]; emptyLabel?: string; onChange: (value: string[]) => void; disabled?: boolean }) {
  const [search, setSearch] = useState("");
  const id = useId();
  const all = [...options, ...selected.filter(s => !options.some(o => o.id === s)).map(s => ({ id: s, label: `Selección sin coincidencias · ${s}` }))];
  const matches = all.filter(o => selected.includes(o.id) || textSearchKey(o.label).includes(textSearchKey(search)));
  return <div className="annual-filter"><label id={id}>{FILTER_LABELS[name]}</label><details className="annual-multiselect"><summary aria-labelledby={id}>{selected.length ? `${selected.length} seleccionados` : "Todos"}</summary><div className="annual-choices">
    <input aria-label={`Buscar ${FILTER_LABELS[name]}`} type="search" placeholder="Buscar opciones…" value={search} onChange={e => setSearch(e.target.value)} />
    <button type="button" className="text-action" disabled={disabled} onClick={() => onChange([])}>Seleccionar todos · limpiar selección</button>
    <div className="annual-choice-list">{matches.map(o => <label key={o.id}><input type="checkbox" name={name} value={o.id} checked={selected.includes(o.id)} disabled={disabled} onChange={e => onChange(e.target.checked ? [...selected, o.id] : selected.filter(s => s !== o.id))} />{o.label}</label>)}</div>
    {!matches.length && <small>{search ? "Sin resultados para esta búsqueda." : emptyLabel ?? "Sin opciones compatibles con los filtros."}</small>}
    {name === "equipo" && options.length === 1 && options[0].id === "sin_asignar" && <small>{emptyLabel}</small>}
  </div></details></div>;
}

function pinReferenceSelection(params: URLSearchParams, snapshot: string | null) {
  const hasReferenceSelection = [...ANNUAL_REFERENCE_FILTERS, "cliente_matriz"].some(key => params.has(key));
  if (hasReferenceSelection && snapshot && !params.has("foto_ref")) params.set("foto_ref", snapshot);
  if (!hasReferenceSelection) params.delete("foto_ref");
}

export function AnnualRoaFilters({ query, report }: { query: string; report?: AnnualReport }) {
  const router = useRouter();
  const [params, setParams] = useState(() => new URLSearchParams(query));
  const [years, setYears] = useState(() => [params.getAll("comparar")[0] ?? "", params.getAll("comparar")[1] ?? ""]);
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
        const annualQueries = [p.get("anio")!, ...p.getAll("comparar").filter(year => /^\d{4}$/.test(year) && year !== p.get("anio"))];
        const [main, ...others] = await Promise.all([...new Set(annualQueries)].map(async year => {
          const request = new URLSearchParams(p);
          request.set("anio", year);
          request.delete("comparar");
          const result = await fetch(`/api/rentabilidad/anual?${request}`, { signal: controller.signal });
          const data = await result.json();
          if (!result.ok) throw new Error(data.error ?? "No se pudieron consultar las opciones.");
          return data as AnnualReport;
        }));
        setOptions(mergeAnnualOptions([main, ...others.filter(other => other.reference_snapshot === main.reference_snapshot)]));
        setSnapshot(main.reference_snapshot); setMessage("");
      } catch (error) { if (!controller.signal.aborted) { setOptions({}); setMessage(error instanceof Error ? error.message : "Opciones no disponibles."); } }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [signature]);
  const update = (key: string, value: string | string[]) => {
    const next = new URLSearchParams(params); next.delete(key);
    for (const entry of Array.isArray(value) ? value : [value]) if (entry) next.append(key, entry);
    if (key === "cliente") next.delete("cliente_matriz");
    next.delete("offset"); next.delete("revision"); next.delete("formato");
    if (key === "anio" && !/^\d{4}$/.test(next.get("anio") ?? "")) setOptions({});
    pinReferenceSelection(next, snapshot);
    setParams(next);
  };
  const teamEmpty = !/^\d{4}$/.test(params.get("anio") ?? "") ? "Elegí un año para ver los equipos disponibles."
    : !snapshot ? "Todavía no hay una foto REF publicada."
    : "No hay equipos en el REF para esta selección.";
  const filter = (name: keyof typeof ANNUAL_FILTERS) => {
    const available = !snapshot && ANNUAL_REFERENCE_FILTERS.includes(name) ? [] : options[ANNUAL_FILTERS[name]] ?? [];
    return <MultiChoice name={name} options={available} selected={params.getAll(name)} emptyLabel={name === "equipo" && !message ? teamEmpty : undefined} onChange={entries => update(name, entries)} />;
  };
  return <section className="panel report-filters annual-filters" aria-label="Filtros del reporte anual"><form className="import-form" onSubmit={event => {
    event.preventDefault(); const next = new URLSearchParams(params); next.delete("offset"); next.delete("revision");
    pinReferenceSelection(next, snapshot);
    startTransition(() => router.push(`/rentabilidad?${next}`));
  }}>
    <label>Año<input name="anio" type="number" required min={1900} max={9998} value={params.get("anio") ?? ""} onChange={e => update("anio", e.target.value)} placeholder="Seleccionar año" /></label>
    <label>Trimestre<Select aria-label="Trimestre" name="periodo" value={params.get("periodo") ?? ""} onChange={e => update("periodo", e.target.value)}><option value="">Todos</option>{[1, 2, 3, 4].map(q => <option key={q} value={q}>Q{q}</option>)}</Select></label>
    <details className="annual-advanced" open={params.has("comparar") || undefined}>
      <summary>Comparar años{params.has("comparar") ? ` · ${params.getAll("comparar").join(", ")}` : ""}</summary>
      <div className="annual-advanced-fields">{years.map((year, index) => <label key={index}>
        {index === 0 ? "Año de comparación" : "Otro año (opcional)"}
        <input name="comparar" type="number" min={1900} max={9998} value={year} onChange={event => {
          const next = years.map((current, i) => i === index ? event.target.value : current);
          setYears(next);
          update("comparar", next);
        }} />
      </label>)}</div>
      <small>Los años comparten trimestre y filtros generales.</small>
    </details>
    {filter("servicio")}
    {filter("custodio")}
    {filter("equipo")}
    <details className="annual-advanced">
      <summary>Más filtros</summary>
      <div className="annual-advanced-fields">
        {filter("cuenta")}
        {filter("cliente")}
        {filter("comercial")}
        <div>
          <label>Tolerancia Advisory · bps<input name="tolerancia" type="number" min="0" max="100" step="0.01" value={params.get("tolerancia") ?? DEFAULT_TOLERANCE_BPS} onChange={e => update("tolerancia", e.target.value)} /></label>
          <small>Margen de comparación con el Fee anual.</small>
        </div>
      </div>
      <small>Las selecciones de un mismo filtro se combinan con O, y entre filtros con Y. Equipo, FA y cliente usan la foto REF de la consulta.</small>
    </details>
    <div className="report-actions"><Button type="submit" disabled={pending} highContrast>{pending ? "Consultando…" : "Aplicar filtros"}</Button><a href="/rentabilidad">Limpiar filtros</a></div>
  </form><p className="annual-filter-status" role="status">{message}</p>
  {report && <div className="annual-filter-chips" aria-label="Filtros activos">
    {report.filters.quarter && <Link href={annualHref(new URLSearchParams(query), { periodo: null })} aria-label="Quitar trimestre">Q{report.filters.quarter} ×</Link>}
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

export function AnnualRoaGrouping({ query, report }: { query: string; report: AnnualReport }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const params = new URLSearchParams(query);
  const group = report.group_by;
  const clients = report.reference_snapshot
    ? (report.options.client ?? []).filter(client => !report.filters.client || report.filters.client.includes(client.id))
    : [];
  const navigate = (changes: Record<string, string | null>) => {
    const href = annualHref(params, changes);
    startTransition(() => router.push(href + "#matriz"));
  };
  return <div className="annual-matrix-controls" aria-busy={pending}><label className="annual-grouping">
    Agrupar por
    <Select aria-label="Agrupar por" value={group} disabled={pending} onChange={event => {
      const next = event.target.value;
      navigate({ agrupar: next, buscar_matriz: null, ...(next !== "client" ? { cliente_matriz: null } : {}), ...(next === "total" ? { fuera_objetivo: null } : {}) });
    }}>
      {Object.entries(ANNUAL_DIMENSIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </Select>
  </label>
  {group !== "total" && <form className="annual-search" onSubmit={event => {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("buscar_matriz") ?? "").trim();
    navigate({ buscar_matriz: value || null });
  }}>
    <input type="search" aria-label="Buscar en la matriz" placeholder="Buscar en la matriz" name="buscar_matriz" maxLength={100} defaultValue={report.filters.matrix_search} />
    <button type="submit" disabled={pending}>Buscar</button>
    {report.filters.matrix_search && <button type="button" disabled={pending} onClick={() => navigate({ buscar_matriz: null })}>Limpiar</button>}
  </form>}
  <MultiChoice name="cliente" options={clients} disabled={pending} emptyLabel={report.reference_snapshot ? undefined : "Todavía no hay una foto REF publicada."} selected={report.filters.matrix_client ? [report.filters.matrix_client] : []} onChange={entries => {
    navigate({ agrupar: "client", buscar_matriz: null, cliente_matriz: entries.at(-1) ?? null, ...(report.reference_snapshot ? { foto_ref: report.reference_snapshot } : {}) });
  }} />
  <label className="annual-target-filter"><input type="checkbox" checked={params.has("fuera_objetivo")} disabled={pending}
    onChange={event => navigate({ agrupar: group === "total" ? "client" : group, fuera_objetivo: event.target.checked ? "1" : null })} /> Solo bajo objetivo</label>
  </div>;
}
