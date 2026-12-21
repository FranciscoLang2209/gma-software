"use client";
import { Tabs } from "@radix-ui/themes";
import { ImportPreparation } from "./import-preparation";
import { MasterImport } from "./master-import";
import { HistoricalImport } from "./historical-import";
import type { ComponentProps } from "react";
export function ImportModes({ initialHistoricalId, initialMasterId, initialMode = "monthly", historical, ...props }: ComponentProps<typeof ImportPreparation> & { initialHistoricalId?: string; initialMasterId?: string; initialMode?: "monthly" | "historical" | "master"; historical: ComponentProps<typeof HistoricalImport>["recent"] }) {
  return <Tabs.Root defaultValue={initialHistoricalId ? "historical" : initialMode}>
    <Tabs.List aria-label="Modo de importación"><Tabs.Trigger value="monthly">Mensual</Tabs.Trigger><Tabs.Trigger value="historical">Histórica</Tabs.Trigger><Tabs.Trigger value="master">Master Owners / Fee</Tabs.Trigger></Tabs.List>
    <Tabs.Content value="monthly"><ImportPreparation {...props} /></Tabs.Content>
    <Tabs.Content value="master"><MasterImport custodians={props.custodians} initialId={initialMasterId} /></Tabs.Content>
    <Tabs.Content value="historical"><HistoricalImport custodians={props.custodians} initialId={initialHistoricalId} recent={historical} /></Tabs.Content>
  </Tabs.Root>;
}
