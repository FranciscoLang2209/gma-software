"use client";

import Link from "next/link";
import { LayoutDashboard, ChartNoAxesCombined, Wallet, Upload, GitCompareArrows, Settings2, ChevronRight } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";

const sections = [
  ["/", "Resumen", LayoutDashboard],
  ["/analisis-comercial", "Análisis comercial", ChartNoAxesCombined],
  ["/rentabilidad", "Rentabilidad / ROA", ChartNoAxesCombined],
  ["/cuentas", "Cuentas", Wallet],
  ["/comisiones", "Comisiones", GitCompareArrows],
] as const;
const dataSections = [
  ["/importaciones", "Importaciones", Upload],
  ["/correspondencias", "Correspondencias", GitCompareArrows],
  ["/calidad-datos", "Calidad de datos", GitCompareArrows],
  ["/configuracion", "Configuración", Settings2],
] as const;

export function Navigation({ role }: { role: "admin" | "reader" }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const filters = new URLSearchParams();
  for (const key of ["desde", "hasta", "custodio", "equipo", "comercial", "cliente", "cuenta", "servicio"]) {
    const value = search.get(key);
    if (value) filters.set(key, value);
  }
  const roaFilters = new URLSearchParams();
  for (const key of ["anio", "periodo", "trimestre", "custodio", "equipo", "comercial", "cliente", "cuenta", "base", "foto_ref"]) {
    for (const value of search.getAll(key)) roaFilters.append(key, value);
  }
  for (const service of search.getAll("servicio")) {
    if (["Advisory", "Brokerage", "sin_clasificar"].includes(service)) roaFilters.append("servicio", service);
  }
  const links = (items: ReadonlyArray<(typeof sections)[number] | (typeof dataSections)[number]>) =>
    items.filter(([href]) => role === "admin" || ["/", "/analisis-comercial", "/rentabilidad", "/cuentas", "/configuracion"].includes(href))
        .map(([href, label, Icon]) => (
          <Link
            key={href}
            href={href === "/rentabilidad" ? `${href}${roaFilters.size ? `?${roaFilters}` : ""}` : (href === "/" || href === "/analisis-comercial" || href === "/cuentas") && filters.size ? `${href}?${filters}` : href}
            aria-current={(pathname === href || (href === "/cuentas" && pathname.startsWith("/cuentas/"))) ? "page" : undefined}
          >
            <Icon size={18} aria-hidden="true" strokeWidth={1.7} />
            <span>{label}</span><ChevronRight size={14} className="nav-chevron" aria-hidden="true" />
          </Link>
        ));
  return (
    <nav aria-label="Navegación principal" className="navigation">
      <div className="navigation-group" role="group" aria-label="Análisis del negocio">
        <span className="navigation-group-title" aria-hidden="true">Análisis del negocio</span>
        {links(sections)}
      </div>
      <div className="navigation-group" role="group" aria-label="Administración de datos">
        <span className="navigation-group-title" aria-hidden="true">Administración de datos</span>
        {links(dataSections)}
      </div>
    </nav>
  );
}
