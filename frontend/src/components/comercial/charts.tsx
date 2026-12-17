"use client";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { formatMonth } from "@/lib/dates";
import { formatMoney } from "@/lib/decimal";
import type { Dec } from "@/lib/types";
import { cn } from "@/lib/utils";

/*
 * Color (método dataviz): forma de ÉNFASIS, un tono de marca + gris de contexto.
 * «Contratado» lleva el teal de marca; «Ofertado» es el contexto en gris azulado.
 * Validado con validate_palette.js sobre superficie blanca: ΔE CVD 22,6 y ΔE normal 25,9 entre ambos.
 * El gris no llega a 3:1 contra el fondo, por eso hay leyenda, tooltip con cifras y vista de tabla.
 */
const COLOR_CONTEXT = "#AEB9C6";
const COLOR_ACCENT = "#287C72";

/** Solo para geometría (alturas y anchos): las cifras mostradas salen siempre de la cadena del servidor. */
const toNumber = (value: Dec | null | undefined) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

function niceScale(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const rough = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? 10 * magnitude;
  const count = Math.ceil(max / step);
  return { top: step * count, ticks: Array.from({ length: count + 1 }, (_, index) => index * step) };
}

/** Etiqueta compacta de eje (valores redondos de la escala, no datos). */
function axisLabel(value: number, compact: boolean): string {
  if (value === 0) return "0";
  if (!compact) return new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0, useGrouping: "always" }).format(value);
  if (value >= 1_000_000) return `${new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 }).format(value / 1_000_000)} M`;
  return `${new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 }).format(value / 1000)} mil`;
}

function LegendKey({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
      <span className="size-2.5 rounded-[3px]" style={{ background: color }} aria-hidden />
      {label}
    </span>
  );
}

export interface MonthPoint {
  month: string;
  offered: Dec;
  contracted: Dec;
}

/** Columnas agrupadas por mes: importe ofertado (contexto) frente a contratado (énfasis). */
export function MonthlyChart({ data }: { data: MonthPoint[] }) {
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const titleId = useId();

  const width = 720;
  const height = 240;
  const margin = { top: 12, right: 8, bottom: 26, left: 52 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;

  const max = Math.max(0, ...data.flatMap((point) => [toNumber(point.offered), toNumber(point.contracted)]));
  const { top, ticks } = niceScale(max);
  const compact = top >= 10_000;
  const band = plotWidth / Math.max(data.length, 1);
  const barWidth = Math.min(16, Math.max(4, (band - 14) / 2));
  const gap = 2;
  const y = (value: number) => margin.top + plotHeight - (value / top) * plotHeight;

  const bar = (x: number, value: number, color: string) => {
    const h = (value / top) * plotHeight;
    if (h <= 0) return null;
    const visible = Math.max(h, 2);
    const r = Math.min(4, visible, barWidth / 2);
    const yTop = margin.top + plotHeight - visible;
    const yBase = margin.top + plotHeight;
    // Extremo de dato redondeado (4 px), base cuadrada anclada al eje.
    const d = `M${x},${yBase}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + barWidth - r}Q${x + barWidth},${yTop} ${x + barWidth},${yTop + r}V${yBase}Z`;
    return <path d={d} fill={color} />;
  };

  const activePoint = active !== null ? data[active] : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-4">
          <LegendKey color={COLOR_CONTEXT} label="Ofertado" />
          <LegendKey color={COLOR_ACCENT} label="Contratado" />
        </div>
        <Button variant="ghost" size="sm" onClick={() => setAsTable((value) => !value)} aria-pressed={asTable}>
          {asTable ? "Ver gráfico" : "Ver tabla"}
        </Button>
      </div>

      {asTable ? (
        <div className="overflow-x-auto rounded-lg border border-line">
          <Table>
            <thead>
              <tr>
                <Th>Mes</Th>
                <Th className="text-right">Ofertado</Th>
                <Th className="text-right">Contratado</Th>
              </tr>
            </thead>
            <tbody>
              {data.map((point) => (
                <Tr key={point.month}>
                  <Td className="capitalize">{formatMonth(point.month)}</Td>
                  <Td className="num text-right">{formatMoney(point.offered)}</Td>
                  <Td className="num text-right">{formatMoney(point.contracted)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </div>
      ) : (
        <div className="relative" onPointerLeave={() => setActive(null)}>
          <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="group" aria-labelledby={titleId}>
            <title id={titleId}>Importe ofertado y contratado por mes, en euros sin impuestos</title>
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={margin.left} x2={width - margin.right} y1={y(tick)} y2={y(tick)} stroke="#e3e8ee" strokeWidth={1} />
                <text x={margin.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="num fill-ink-faint text-[10px]">
                  {axisLabel(tick, compact)}
                </text>
              </g>
            ))}
            {data.map((point, index) => {
              const center = margin.left + band * index + band / 2;
              const label = `${formatMonth(point.month)}: ofertado ${formatMoney(point.offered)}, contratado ${formatMoney(point.contracted)}`;
              return (
                <g key={point.month}>
                  {active === index && (
                    <rect x={margin.left + band * index + 1} y={margin.top} width={band - 2} height={plotHeight} rx={4} fill="#172b42" opacity={0.05} />
                  )}
                  {bar(center - barWidth - gap / 2, toNumber(point.offered), COLOR_CONTEXT)}
                  {bar(center + gap / 2, toNumber(point.contracted), COLOR_ACCENT)}
                  <text x={center} y={height - 8} textAnchor="middle" className="fill-ink-faint text-[10px]">
                    {formatMonth(point.month)}
                  </text>
                  {/* Zona de interacción: toda la banda del mes, mayor que las barras. */}
                  <rect
                    x={margin.left + band * index}
                    y={margin.top}
                    width={band}
                    height={plotHeight + margin.bottom}
                    fill="transparent"
                    tabIndex={0}
                    role="img"
                    aria-label={label}
                    className="cursor-default outline-none"
                    onPointerEnter={() => setActive(index)}
                    onPointerMove={() => setActive(index)}
                    onFocus={() => setActive(index)}
                    onBlur={() => setActive(null)}
                  />
                </g>
              );
            })}
            <line x1={margin.left} x2={width - margin.right} y1={y(0)} y2={y(0)} stroke="#cfd7e0" strokeWidth={1} />
          </svg>
          {activePoint && active !== null && (
            <div
              role="status"
              className={cn(
                "pointer-events-none absolute top-0 z-10 min-w-44 rounded-lg border border-line bg-surface px-3 py-2 shadow-pop",
                active > data.length / 2 ? "-translate-x-full" : "",
              )}
              style={{
                left: `${((margin.left + band * active + (active > data.length / 2 ? 0 : band)) / width) * 100}%`,
              }}
            >
              <p className="text-[11px] font-medium capitalize text-ink-faint">{formatMonth(activePoint.month)}</p>
              <TooltipRow color={COLOR_CONTEXT} label="Ofertado" value={formatMoney(activePoint.offered)} />
              <TooltipRow color={COLOR_ACCENT} label="Contratado" value={formatMoney(activePoint.contracted)} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TooltipRow({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <p className="mt-1 flex items-center justify-between gap-4 text-xs">
      <span className="inline-flex items-center gap-1.5 text-ink-soft">
        <span className="h-0.5 w-3 rounded-full" style={{ background: color }} aria-hidden />
        {label}
      </span>
      <span className="num font-semibold text-ink">{value}</span>
    </p>
  );
}

export interface StatusBarRow {
  key: string;
  label: string;
  count: number;
  amount: Dec;
}

/** Lista de medidores: una fila por estado, barra proporcional al número de presupuestos (un solo tono). */
export function StatusBars({ rows }: { rows: StatusBarRow[] }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <ul className="space-y-3.5">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className={cn("truncate", row.count ? "text-ink" : "text-ink-faint")}>{row.label}</span>
            <span className="num shrink-0 text-ink-soft">
              <span className={cn("font-semibold", row.count ? "text-ink" : "text-ink-faint")}>{row.count}</span>
              {row.count > 0 && <span className="ml-2 text-xs">{formatMoney(row.amount)}</span>}
            </span>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-midnight/8" aria-hidden>
            {row.count > 0 && <div className="h-full rounded-full bg-midnight" style={{ width: `${Math.max((row.count / max) * 100, 2)}%` }} />}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Medidor fino para una tasa (0–100 %). El valor se muestra siempre como texto junto a él. */
export function RateMeter({ value, className }: { value: Dec | null | undefined; className?: string }) {
  if (value === null || value === undefined) return null;
  const pct = Math.min(Math.max(toNumber(value), 0), 100);
  return (
    <div className={cn("h-1 w-16 rounded-full bg-teal-soft", className)} aria-hidden>
      <div className="h-full rounded-full bg-teal" style={{ width: `${pct}%` }} />
    </div>
  );
}
