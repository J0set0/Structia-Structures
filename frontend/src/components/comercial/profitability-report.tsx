"use client";

import { ChevronDown, ChevronRight, HardHat } from "lucide-react";
import { Fragment, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { decimalSign, formatMoney, formatPercent } from "@/lib/decimal";
import { useGet } from "@/lib/hooks";
import { PROJECT_STATUS_LABELS, RESOURCE_TYPE_LABELS } from "@/lib/meta";
import type { Dec, ProfitabilityRow } from "@/lib/types";
import { cn } from "@/lib/utils";

import { isForbidden, NoAccess } from "./no-access";

/** Desviación de coste: positiva = sobrecoste (desfavorable), negativa = ahorro. Siempre con signo y texto. */
function Deviation({ amount, pct }: { amount: Dec | null; pct?: Dec | null }) {
  if (amount === null) return <span className="text-ink-faint">—</span>;
  const sign = decimalSign(amount);
  return (
    <span className={cn("whitespace-nowrap", sign > 0 ? "text-danger" : sign < 0 ? "text-teal-dark" : "text-ink-soft")}>
      {sign > 0 ? "+" : ""}
      {formatMoney(amount)}
      {pct !== null && pct !== undefined && (
        <span className="block text-xs">
          ({sign > 0 ? "+" : ""}
          {formatPercent(pct)})
        </span>
      )}
      <span className="sr-only">{sign > 0 ? " sobrecoste" : sign < 0 ? " ahorro" : ""}</span>
    </span>
  );
}

export function ProfitabilityReport() {
  const { can, status } = useAuth();
  const allowed = can("costs.view");
  const { data, error, refetch } = useGet<ProfitabilityRow[]>("/reports/profitability", undefined, { enabled: allowed });
  const [open, setOpen] = useState<Set<string>>(new Set());

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (status === "authenticated" && !allowed) {
    return (
      <Card>
        <NoAccess description="La rentabilidad incluye costes y márgenes, que son información confidencial. Su rol no permite consultarla." />
      </Card>
    );
  }

  return (
    <Card>
      {error ? (
        isForbidden(error) ? (
          <NoAccess description="La rentabilidad incluye costes y márgenes, que son información confidencial. Su rol no permite consultarla." />
        ) : (
          <div className="p-5">
            <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />
          </div>
        )
      ) : !data ? (
        <div className="space-y-3 p-5">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-9 w-full" />
          ))}
        </div>
      ) : data.length === 0 ? (
        <EmptyState
          icon={HardHat}
          title="Todavía no hay obras que analizar"
          description="Aparecerán aquí las obras adjudicadas a partir de una oferta aceptada y las que tengan costes reales registrados."
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th className="w-8 !pr-0" />
                  <Th>Obra</Th>
                  <Th className="text-right">Contrato</Th>
                  <Th className="text-right">Coste previsto</Th>
                  <Th className="text-right">Coste real</Th>
                  <Th className="text-right" title="Coste real − coste previsto">
                    Desviación
                  </Th>
                  <Th className="text-right" title="Beneficio / precio de venta, con el coste previsto en la oferta aceptada">
                    Margen s/ venta
                    <span className="block font-normal normal-case tracking-normal text-ink-faint">previsto</span>
                  </Th>
                  <Th className="text-right" title="Beneficio / precio de venta, con el coste real imputado hasta hoy">
                    Margen s/ venta
                    <span className="block font-normal normal-case tracking-normal text-ink-faint">real hasta hoy</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {data.map((row) => {
                  const expanded = open.has(row.project_id);
                  const expandable = row.by_category.length > 0;
                  return (
                    <Fragment key={row.project_id}>
                      <Tr className={cn(expandable && "cursor-pointer hover:bg-canvas/70")} onClick={expandable ? () => toggle(row.project_id) : undefined}>
                        <Td className="!pr-0">
                          {expandable && (
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-label={`${expanded ? "Ocultar" : "Ver"} desglose por categoría de ${row.name}`}
                              className="rounded p-0.5 text-ink-faint hover:text-ink"
                              onClick={(event) => {
                                event.stopPropagation();
                                toggle(row.project_id);
                              }}
                            >
                              {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                            </button>
                          )}
                        </Td>
                        <Td className="min-w-48">
                          <p className="flex items-center gap-2 font-medium text-ink">
                            <span className="truncate">{row.name}</span>
                            <Badge tone="neutral">{PROJECT_STATUS_LABELS[row.status] ?? row.status}</Badge>
                          </p>
                          <p className="truncate text-xs text-ink-soft">
                            {row.code} · {row.client_name}
                            {row.quote_number ? ` · oferta ${row.quote_number}` : ""}
                          </p>
                        </Td>
                        <Td className="num whitespace-nowrap text-right font-medium">{formatMoney(row.contract_amount)}</Td>
                        <Td className="num whitespace-nowrap text-right">{formatMoney(row.estimated_cost)}</Td>
                        <Td className="num whitespace-nowrap text-right">{formatMoney(row.actual_cost)}</Td>
                        <Td className="num text-right">
                          <Deviation amount={row.cost_deviation} pct={row.cost_deviation_pct} />
                        </Td>
                        <Td className="num whitespace-nowrap text-right text-ink-soft">{formatPercent(row.estimated_margin_pct)}</Td>
                        <Td className={cn("num whitespace-nowrap text-right font-medium", row.actual_margin_pct !== null && decimalSign(row.actual_margin_pct) < 0 && "text-danger")}>
                          {formatPercent(row.actual_margin_pct)}
                        </Td>
                      </Tr>
                      {expanded && (
                        <tr>
                          <td colSpan={8} className="border-b border-line bg-canvas/50 px-5 py-3 pl-14">
                            <table className="w-full max-w-2xl text-[13px]">
                              <thead>
                                <tr className="text-left text-[11px] uppercase tracking-wide text-ink-faint">
                                  <th scope="col" className="pb-1.5 font-medium">Categoría</th>
                                  <th scope="col" className="pb-1.5 text-right font-medium">Previsto</th>
                                  <th scope="col" className="pb-1.5 text-right font-medium">Real</th>
                                  <th scope="col" className="pb-1.5 text-right font-medium">Desviación</th>
                                </tr>
                              </thead>
                              <tbody>
                                {row.by_category.map((category) => (
                                  <tr key={category.category} className="border-t border-line">
                                    <td className="py-1.5 text-ink">{RESOURCE_TYPE_LABELS[category.category] ?? category.category}</td>
                                    <td className="num py-1.5 text-right text-ink-soft">{formatMoney(category.estimated)}</td>
                                    <td className="num py-1.5 text-right">{formatMoney(category.actual)}</td>
                                    <td className="num py-1.5 text-right">
                                      <Deviation amount={category.deviation} />
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </Table>
          </div>
          <p className="border-t border-line px-5 py-2.5 text-xs leading-relaxed text-ink-faint">
            El coste previsto procede de la versión exacta de la oferta aceptada. Margen sobre venta = (contrato − coste) / contrato; no es el recargo sobre
            coste (beneficio / coste). El margen real refleja solo los costes imputados hasta hoy: en obras en curso irá bajando a medida que se registren.
          </p>
        </>
      )}
    </Card>
  );
}
