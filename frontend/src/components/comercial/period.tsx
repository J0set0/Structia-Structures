"use client";

import { Select } from "@/components/ui/input";

export type PeriodKey = "year" | "90d" | "12m";

export interface Period {
  key: PeriodKey;
  /** Fechas ISO (AAAA-MM-DD). Sin fechas, el servidor aplica «este año» hasta hoy. */
  date_from?: string;
  date_to?: string;
}

export const PERIOD_LABELS: Record<PeriodKey, string> = {
  year: "Este año",
  "90d": "Últimos 90 días",
  "12m": "Últimos 12 meses",
};

export const DEFAULT_PERIOD: Period = { key: "year" };

const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Calcula las fechas del periodo. Llamar SOLO desde manejadores de eventos (lee el reloj). */
export function computePeriod(key: PeriodKey): Period {
  if (key === "year") return { key };
  const today = new Date();
  const from = new Date(today);
  if (key === "90d") from.setDate(from.getDate() - 90);
  else from.setFullYear(from.getFullYear() - 1);
  return { key, date_from: iso(from), date_to: iso(today) };
}

export function periodQuery(period: Period): { date_from?: string; date_to?: string } {
  return { date_from: period.date_from, date_to: period.date_to };
}

export function PeriodSelect({ value, onChange, className }: { value: Period; onChange: (period: Period) => void; className?: string }) {
  return (
    <div className={className ?? "w-48"}>
      <Select aria-label="Periodo" value={value.key} onChange={(event) => onChange(computePeriod(event.target.value as PeriodKey))}>
        {Object.entries(PERIOD_LABELS).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </Select>
    </div>
  );
}
