"use client";


import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Alert } from "@/components/ui/feedback";
import { Label, Textarea } from "@/components/ui/input";
import { Stat } from "@/components/ui/page";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { api } from "@/lib/api";
import { compareDecimal, decimalSign, formatMoney, formatPercent } from "@/lib/decimal";
import { useDraft } from "@/lib/hooks";
import { RESOURCE_TYPE_LABELS } from "@/lib/meta";
import type { QuoteState, Scenario } from "@/lib/types";
import { cn } from "@/lib/utils";

import type { QuoteEditor } from "./use-quote-editor";

const SCENARIO_LABEL: Record<Scenario["status"], { label: string; tone: "teal" | "warn" | "danger" }> = {
  ok: { label: "Dentro de límites", tone: "teal" },
  approval: { label: "Requiere aprobación", tone: "warn" },
  below_min: { label: "Bajo el mínimo", tone: "danger" },
  loss: { label: "Pérdidas", tone: "danger" },
};

interface EconomicsTabProps {
  editor: QuoteEditor;
  state: QuoteState;
  onOpenItem: (id: string) => void;
}

/** Resumen económico interno: costes, márgenes y simulación de negociación. Confidencial. */
export function EconomicsTab({ editor, state, onOpenItem }: EconomicsTabProps) {
  const { economics, version, totals, can } = state;
  const [notes, setNotes] = useDraft(version.notes_internal ?? "");

  if (!economics) {
    return (
      <div className="p-6">
        <Alert tone="warn" title="Información confidencial">
          No tiene permiso para ver costes y márgenes.
        </Alert>
      </div>
    );
  }

  const editable = can.edit && !editor.readOnly;
  const canSetLimits = editable && can.approve;
  const patchVersion = (body: Record<string, unknown>) => editor.mutate((lock) => api.patch<QuoteState>(editor.path(), body, { lock }));

  const costRows = Object.entries(economics.cost_by_type).filter(([, amount]) => decimalSign(amount) !== 0);
  // Anchos de barra: solo proporciones visuales.
  const maxCost = Math.max(...costRows.map(([, amount]) => Number(amount)), 1);
  const ranked = state.items.filter((item) => !item.included_in_base && item.margin_pct !== null && item.margin_pct !== undefined).sort((a, b) => compareDecimal(a.margin_pct, b.margin_pct));

  const marginTone = economics.margin_pct === null ? "default" : economics.below_min_price ? "danger" : version.target_margin_pct && compareDecimal(economics.margin_pct, version.target_margin_pct) < 0 ? "warn" : "teal";

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        <Card>
          <CardBody className="grid grid-cols-2 gap-x-6 gap-y-5 pt-5 lg:grid-cols-5">
            <Stat label="Precio de venta (base imponible)" value={formatMoney(totals.taxable_base)} />
            <Stat label="Coste total imputable" value={formatMoney(economics.total_cost)} />
            <Stat label="Beneficio" value={formatMoney(economics.profit)} tone={decimalSign(economics.profit) < 0 ? "danger" : "default"} />
            <Stat label="Margen sobre venta" value={formatPercent(economics.margin_pct)} tone={marginTone} hint="Beneficio ÷ venta" />
            <Stat label="Recargo sobre coste" value={formatPercent(economics.markup_pct)} hint="Beneficio ÷ coste" />
          </CardBody>
          {!economics.cost_complete && (
            <div className="px-5 pb-4">
              <Alert tone="warn">Hay partidas con precio pero sin coste definido: el coste total está incompleto y el margen real puede ser menor.</Alert>
            </div>
          )}
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Composición del coste" description="Solo recursos imputables a la empresa." />
            <CardBody>
              <ul className="space-y-2.5">
                {costRows.map(([type, amount]) => (
                  <li key={type}>
                    <div className="flex items-baseline justify-between gap-3 text-[13px]">
                      <span className="text-ink">{RESOURCE_TYPE_LABELS[type] ?? type}</span>
                      <span className="num text-ink-soft">{formatMoney(amount)}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-midnight/8">
                      <div className="h-full rounded-full bg-midnight" style={{ width: `${(Number(amount) / maxCost) * 100}%` }} />
                    </div>
                  </li>
                ))}
                {costRows.length === 0 && <li className="text-[13px] text-ink-soft">Sin costes imputados todavía.</li>}
              </ul>
              <dl className="num mt-4 space-y-1 border-t border-line pt-3 text-[13px]">
                <div className="flex justify-between">
                  <dt className="text-ink-soft">Costes directos</dt>
                  <dd>{formatMoney(economics.direct_cost)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ink-soft">Subcontrataciones</dt>
                  <dd>{formatMoney(economics.subcontract_cost)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ink-soft">Indirectos ({formatPercent(version.indirect_cost_pct)} sobre directos y subcontratas)</dt>
                  <dd>{formatMoney(economics.indirect_cost)}</dd>
                </div>
                <div className="flex justify-between border-t border-line pt-1.5 font-semibold text-ink">
                  <dt>Coste total</dt>
                  <dd>{formatMoney(economics.total_cost)}</dd>
                </div>
              </dl>
              <dl className="num mt-3 space-y-1 rounded-xl bg-canvas px-3 py-2.5 text-xs text-ink-soft">
                <div className="flex justify-between">
                  <dt>No imputado · a cargo del cliente</dt>
                  <dd>{formatMoney(economics.client_supplied_value)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>No imputado · no incluido</dt>
                  <dd>{formatMoney(economics.excluded_value)}</dd>
                </div>
                {decimalSign(economics.pending_value) !== 0 && (
                  <div className="flex justify-between text-danger">
                    <dt>Pendiente de asignar (imputado por prudencia)</dt>
                    <dd>{formatMoney(economics.pending_value)}</dd>
                  </div>
                )}
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Límites de esta oferta" description={canSetLimits ? "Parten de los parámetros de empresa y pueden ajustarse para esta oferta." : "Solo dirección puede modificar márgenes y límites."} />
            <CardBody>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Margen objetivo</Label>
                  <DecimalInput value={version.target_margin_pct ?? null} suffix="%" disabled={!canSetLimits} onCommit={(value) => value !== null && void patchVersion({ target_margin_pct: value })} />
                </div>
                <div>
                  <Label>Margen mínimo autorizado</Label>
                  <DecimalInput value={version.min_margin_pct ?? null} suffix="%" disabled={!canSetLimits} onCommit={(value) => value !== null && void patchVersion({ min_margin_pct: value })} />
                </div>
                <div>
                  <Label>Descuento máx. sin aprobación</Label>
                  <DecimalInput value={version.max_discount_pct ?? null} suffix="%" disabled={!canSetLimits} onCommit={(value) => value !== null && void patchVersion({ max_discount_pct: value })} />
                </div>
                <div>
                  <Label>Costes indirectos</Label>
                  <DecimalInput value={version.indirect_cost_pct ?? null} suffix="%" disabled={!editable} onCommit={(value) => value !== null && void patchVersion({ indirect_cost_pct: value })} />
                </div>
              </div>
              <dl className="num mt-4 space-y-1 border-t border-line pt-3 text-[13px]">
                <div className="flex justify-between">
                  <dt className="text-ink-soft">Precio objetivo · coste ÷ (1 − margen objetivo)</dt>
                  <dd className="font-medium">{formatMoney(economics.target_price)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ink-soft">Precio mínimo · coste ÷ (1 − margen mínimo)</dt>
                  <dd className="font-medium">{formatMoney(economics.min_price)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ink-soft">Descuento máximo hasta el margen mínimo</dt>
                  <dd className="font-medium">{formatPercent(economics.max_discount_pct_for_min_margin)}</dd>
                </div>
              </dl>
            </CardBody>
          </Card>
        </div>

        <Card>
          <CardHeader title="Simulador de negociación" description="Efecto de un descuento adicional sobre el precio actual. No modifica la oferta." />
          <div className="overflow-x-auto border-t border-line">
            <Table>
              <thead>
                <tr>
                  <Th className="text-right">Descuento</Th>
                  <Th className="text-right">Precio</Th>
                  <Th className="text-right">Beneficio</Th>
                  <Th className="text-right">Margen s/ venta</Th>
                  <Th className="text-right">Recargo s/ coste</Th>
                  <Th>Situación</Th>
                </tr>
              </thead>
              <tbody>
                {economics.scenarios.map((scenario) => {
                  const info = SCENARIO_LABEL[scenario.status] ?? SCENARIO_LABEL.ok;
                  return (
                    <Tr key={scenario.discount_pct}>
                      <Td className="num text-right font-medium">{formatPercent(scenario.discount_pct)}</Td>
                      <Td className="num text-right">{formatMoney(scenario.price)}</Td>
                      <Td className={cn("num text-right", decimalSign(scenario.profit) < 0 && "text-danger")}>{formatMoney(scenario.profit)}</Td>
                      <Td className="num text-right">{formatPercent(scenario.margin_pct)}</Td>
                      <Td className="num text-right text-ink-soft">{formatPercent(scenario.markup_pct)}</Td>
                      <Td>
                        <Badge tone={info.tone}>{info.label}</Badge>
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Rentabilidad por capítulo" />
            <div className="overflow-x-auto border-t border-line">
              <Table>
                <thead>
                  <tr>
                    <Th>Capítulo</Th>
                    <Th className="text-right">Venta</Th>
                    <Th className="text-right">Coste</Th>
                  </tr>
                </thead>
                <tbody>
                  {state.chapters.map((chapter) => (
                    <Tr key={chapter.id}>
                      <Td className="font-medium">{chapter.name}</Td>
                      <Td className="num text-right">{formatMoney(chapter.subtotal)}</Td>
                      <Td className="num text-right text-ink-soft">{formatMoney(chapter.cost)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </Card>
          <Card>
            <CardHeader title="Partidas por margen" description="De menor a mayor margen sobre venta." />
            <div className="max-h-80 overflow-auto border-t border-line">
              <Table>
                <thead className="sticky top-0">
                  <tr>
                    <Th>Partida</Th>
                    <Th className="text-right">Importe</Th>
                    <Th className="text-right">Margen</Th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.map((item) => (
                    <Tr key={item.id} className="cursor-pointer hover:bg-canvas/70" onClick={() => onOpenItem(item.id)}>
                      <Td className="max-w-0 truncate font-medium">{item.description}</Td>
                      <Td className="num whitespace-nowrap text-right">{formatMoney(item.final_amount)}</Td>
                      <Td className={cn("num whitespace-nowrap text-right", version.min_margin_pct && compareDecimal(item.margin_pct, version.min_margin_pct) < 0 && "font-medium text-danger")}>
                        {formatPercent(item.margin_pct)}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </Card>
        </div>

        <Card>
          <CardHeader title="Notas internas" description="No aparecen en la oferta ni las ven los usuarios sin permiso de costes." />
          <CardBody>
            <Textarea
              rows={3}
              aria-label="Notas internas"
              value={notes}
              disabled={!editable}
              onChange={(event) => setNotes(event.target.value)}
              onBlur={() => notes.trim() !== (version.notes_internal ?? "").trim() && void patchVersion({ notes_internal: notes.trim() || null })}
            />
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
