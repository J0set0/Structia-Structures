"use client";

import { PackageCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { Select } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatQuantity } from "@/lib/decimal";
import { RESOURCE_TYPE_LABELS, responsibleLabels, UNIT_LABELS } from "@/lib/meta";
import type { Assignments, QuoteState, ResourceType, Responsible } from "@/lib/types";

import type { QuoteEditor } from "./use-quote-editor";

const TYPES: ResourceType[] = ["material", "labor", "machinery", "consumable", "transport", "subcontract"];

const RESPONSIBLE_TONE: Record<string, "teal" | "info" | "warn" | "danger" | "neutral"> = {
  livanza: "teal",
  client: "info",
  subcontractor: "neutral",
  pending: "danger",
  not_included: "warn",
};

interface MaterialsTabProps {
  editor: QuoteEditor;
  state: QuoteState;
  onOpenItem: (id: string) => void;
}

/** Materiales mixtos: quién aporta cada tipo de recurso en la obra y qué partidas son excepción. */
export function MaterialsTab({ editor, state, onOpenItem }: MaterialsTabProps) {
  const { user } = useAuth();
  const labels = responsibleLabels(user?.company_name);
  const editable = state.can.edit && !editor.readOnly;
  const global = state.global_assignments;
  const exceptions = state.items.filter((item) => Object.keys(item.overrides).length > 0);
  const hasPending = state.items.some((item) => item.resources.some((resource) => resource.responsible === "pending"));

  const setGlobal = (key: string, value: string) => {
    const next: Assignments = { ...global };
    if (value) next[key] = value as Responsible;
    else delete next[key];
    void editor.mutate((lock) => api.put<QuoteState>(editor.path("/materials"), { assignments: next }, { lock }));
  };

  const describe = (key: string, value: string) => {
    if (key === "*") return `Todos los recursos → ${labels[value]}`;
    if (key.startsWith("type:")) return `${RESOURCE_TYPE_LABELS[key.slice(5)] ?? key} → ${labels[value]}`;
    return `Un recurso → ${labels[value]}`;
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto grid max-w-6xl gap-5 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Configuración global de la obra" description="Quién aporta cada tipo de recurso. Se aplica a todas las partidas salvo excepción." />
            <CardBody className="space-y-2.5">
              <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
                <span className="text-[13px] font-medium text-ink">Por defecto</span>
                <div className="w-60">
                  <Select aria-label="Responsable por defecto" value={global["*"] ?? ""} disabled={!editable} onChange={(event) => setGlobal("*", event.target.value)}>
                    <option value="">{labels.livanza} (predeterminado)</option>
                    {Object.entries(labels)
                      .filter(([value]) => value !== "livanza")
                      .map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                  </Select>
                </div>
              </div>
              {TYPES.map((type) => (
                <div key={type} className="flex items-center justify-between gap-3">
                  <span className="text-[13px] text-ink">{RESOURCE_TYPE_LABELS[type]}</span>
                  <div className="w-60">
                    <Select aria-label={`Responsable de ${RESOURCE_TYPE_LABELS[type]}`} value={global[`type:${type}`] ?? ""} disabled={!editable} onChange={(event) => setGlobal(`type:${type}`, event.target.value)}>
                      <option value="">Según valor por defecto</option>
                      {Object.entries(labels).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              ))}
              <p className="pt-2 text-xs leading-relaxed text-ink-faint">
                Los recursos a cargo del cliente o no incluidos <strong className="font-medium text-ink-soft">no se imputan al coste</strong> de la empresa, pero se conservan como obligaciones
                contractuales y aparecen en la oferta. «Pendiente» impide emitir hasta que se decida.
              </p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Excepciones por partida" description="Prevalecen sobre la configuración global." />
            {exceptions.length === 0 ? (
              <EmptyState title="Sin excepciones" description="Abra una partida para asignar un responsable distinto a sus recursos." className="py-8" />
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {exceptions.map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => onOpenItem(item.id)} className="w-full px-5 py-2.5 text-left transition-colors hover:bg-canvas/70">
                      <p className="truncate text-[13px] font-medium text-ink">
                        {item.code && <span className="num mr-1.5 text-[11px] text-ink-faint">{item.code}</span>}
                        {item.description}
                      </p>
                      <p className="mt-0.5 flex flex-wrap gap-1">
                        {Object.entries(item.overrides).map(([key, value]) => (
                          <Badge key={key} tone={RESPONSIBLE_TONE[value] ?? "neutral"}>
                            {describe(key, value)}
                          </Badge>
                        ))}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="self-start">
          <CardHeader title="Obligaciones fuera del alcance de la empresa" description="Recursos que aporta el cliente, que no se incluyen o que están pendientes de asignar. Figuran en la oferta." />
          {hasPending && (
            <div className="px-5 pb-3">
              <Alert tone="danger">Hay recursos con responsable «Pendiente». Decida quién los aporta antes de emitir la oferta.</Alert>
            </div>
          )}
          {state.obligations.length === 0 ? (
            <EmptyState icon={PackageCheck} title="Todos los recursos corren a cargo de la empresa" description="Cambie la configuración global o añada excepciones para repartir responsabilidades." className="py-10" />
          ) : (
            <div className="overflow-x-auto border-t border-line">
              <Table>
                <thead>
                  <tr>
                    <Th>Recurso</Th>
                    <Th>Tipo</Th>
                    <Th className="text-right">Cantidad</Th>
                    <Th>A cargo de</Th>
                  </tr>
                </thead>
                <tbody>
                  {state.obligations.map((row, index) => (
                    <Tr key={`${row.name}-${row.responsible}-${index}`}>
                      <Td className="font-medium">{row.name}</Td>
                      <Td className="text-ink-soft">{RESOURCE_TYPE_LABELS[row.type]}</Td>
                      <Td className="num whitespace-nowrap text-right">
                        {formatQuantity(row.quantity)} {UNIT_LABELS[row.unit]}
                      </Td>
                      <Td>
                        <Badge tone={RESPONSIBLE_TONE[row.responsible] ?? "neutral"}>{labels[row.responsible] ?? row.responsible_label}</Badge>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
