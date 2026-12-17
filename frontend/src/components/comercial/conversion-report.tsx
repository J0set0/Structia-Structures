"use client";

import { ChartNoAxesColumn } from "lucide-react";
import { useState } from "react";

import { Card } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Select } from "@/components/ui/input";
import { Toolbar } from "@/components/ui/page";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorMessage } from "@/lib/api";
import { formatMonth } from "@/lib/dates";
import { formatMoney, formatPercent } from "@/lib/decimal";
import { useGet } from "@/lib/hooks";
import type { ConversionRow } from "@/lib/types";

import { RateMeter } from "./charts";
import { isForbidden, NoAccess } from "./no-access";
import { DEFAULT_PERIOD, PeriodSelect, periodQuery, type Period } from "./period";

const GROUPS = { client: "Cliente", owner: "Responsable", month: "Mes", province: "Provincia" } as const;
type GroupBy = keyof typeof GROUPS;

export function ConversionReport() {
  const [period, setPeriod] = useState<Period>(DEFAULT_PERIOD);
  const [groupBy, setGroupBy] = useState<GroupBy>("client");
  const { data, error, refetch } = useGet<ConversionRow[]>("/reports/conversion", { ...periodQuery(period), group_by: groupBy });

  // El margen solo llega a quien tiene permiso de costes.
  const showMargin = Boolean(data?.some((row) => row.margin_pct !== null && row.margin_pct !== undefined));

  return (
    <Card>
      <Toolbar>
        <PeriodSelect value={period} onChange={setPeriod} />
        <div className="w-52">
          <Select aria-label="Agrupar por" value={groupBy} onChange={(event) => setGroupBy(event.target.value as GroupBy)}>
            {Object.entries(GROUPS).map(([value, label]) => (
              <option key={value} value={value}>
                Por {label.toLowerCase()}
              </option>
            ))}
          </Select>
        </div>
        <p className="ml-auto text-xs text-ink-faint">Presupuestos creados en el periodo. Importes sin impuestos.</p>
      </Toolbar>

      {error ? (
        isForbidden(error) ? (
          <NoAccess />
        ) : (
          <div className="p-5">
            <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />
          </div>
        )
      ) : !data ? (
        <div className="space-y-3 p-5">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-8 w-full" />
          ))}
        </div>
      ) : data.length === 0 ? (
        <EmptyState icon={ChartNoAxesColumn} title="Sin presupuestos en el periodo" description="Pruebe con un periodo más amplio." />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <thead>
              <tr>
                <Th>{GROUPS[groupBy]}</Th>
                <Th className="text-right">Presupuestos</Th>
                <Th className="text-right">Ofertas</Th>
                <Th className="text-right">Ganadas</Th>
                <Th className="text-right">Perdidas</Th>
                <Th className="text-right">Importe ofertado</Th>
                <Th className="text-right">Importe ganado</Th>
                <Th className="text-right" title="Ganadas / ofertas resueltas (ganadas + rechazadas + caducadas)">
                  Conversión
                </Th>
                {showMargin && (
                  <Th className="text-right" title="Beneficio / precio de venta de lo ofertado. No es el recargo sobre coste.">
                    Margen s/ venta
                  </Th>
                )}
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <Tr key={row.key}>
                  <Td className="max-w-72 truncate font-medium">{groupBy === "month" ? <span className="capitalize">{formatMonth(row.label)}</span> : row.label}</Td>
                  <Td className="num text-right text-ink-soft">{row.quotes}</Td>
                  <Td className="num text-right">{row.offered}</Td>
                  <Td className="num text-right">{row.won}</Td>
                  <Td className="num text-right text-ink-soft">{row.lost}</Td>
                  <Td className="num whitespace-nowrap text-right">{formatMoney(row.offered_amount)}</Td>
                  <Td className="num whitespace-nowrap text-right font-medium">{formatMoney(row.won_amount)}</Td>
                  <Td className="num whitespace-nowrap text-right">
                    <span className="inline-flex items-center justify-end gap-2">
                      <RateMeter value={row.conversion_rate} />
                      <span className="w-16">{formatPercent(row.conversion_rate)}</span>
                    </span>
                  </Td>
                  {showMargin && <Td className="num whitespace-nowrap text-right">{formatPercent(row.margin_pct)}</Td>}
                </Tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {data && data.length > 0 && (
        <p className="border-t border-line px-5 py-2.5 text-xs leading-relaxed text-ink-faint">
          Conversión = ofertas ganadas / ofertas resueltas (ganadas, rechazadas y caducadas); «—» indica que aún no hay ofertas resueltas.
          {showMargin && " Margen sobre venta = beneficio / precio de venta de lo ofertado; no debe confundirse con el recargo sobre coste (beneficio / coste)."}
        </p>
      )}
    </Card>
  );
}
