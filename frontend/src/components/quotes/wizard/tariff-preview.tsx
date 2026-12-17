"use client";

import { ArrowRight } from "lucide-react";

import { Badge, PendingBadge } from "@/components/ui/badge";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { ApiError } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import { formatFactor, formatMoney, formatQuantity, formatUnitPrice, mulDecimal, sameDecimal } from "@/lib/decimal";
import { useGet } from "@/lib/hooks";
import { SCOPE_LABELS, UNIT_LABELS } from "@/lib/meta";
import type { TariffResolution, Unit } from "@/lib/types";

import { pricingQuery, type WizardState } from "./types";

/** Tarifa que aplicaría el servidor a una partida con las condiciones actuales del asistente. */
export function useTariffResolution(state: WizardState, catalogItemId: string | null) {
  const query = useGet<TariffResolution>(catalogItemId ? "/tariffs/resolve" : null, { catalog_item_id: catalogItemId, ...pricingQuery(state) }, { staleTime: 30_000 });
  const forbidden = query.error instanceof ApiError && query.error.status === 403;
  return { ...query, forbidden };
}

const FACTORS: { key: keyof Pick<TariffResolution, "factor_volume" | "factor_floors" | "factor_difficulty" | "factor_location">; label: string }[] = [
  { key: "factor_volume", label: "Volumen" },
  { key: "factor_floors", label: "Plantas" },
  { key: "factor_difficulty", label: "Dificultad" },
  { key: "factor_location", label: "Ubicación" },
];

/** Desglose del precio base: tarifa encontrada, coeficientes y precio ajustado. Nunca propone un precio si no hay tarifa. */
export function TariffPreview({ state, catalogItemId, unit, quantity }: { state: WizardState; catalogItemId: string; unit: Unit; quantity: string | null }) {
  const { data, isLoading, error, forbidden } = useTariffResolution(state, catalogItemId);

  if (forbidden) {
    return <Alert tone="info">No tiene permiso para consultar tarifas. El precio se aplicará automáticamente al crear el presupuesto.</Alert>;
  }
  if (isLoading) return <Skeleton className="h-28 w-full" />;
  if (error || !data) return <Alert tone="warn">No se ha podido consultar la tarifa. Se aplicará al crear el presupuesto.</Alert>;

  if (data.status === "missing" || !data.tariff) {
    return (
      <Alert tone="warn" title="No hay tarifa para esta partida">
        El presupuesto se creará sin precio en esta línea y tendrá que indicarlo a mano o dar de alta la tarifa. STRUCTIA no propone precios que no estén en sus tarifas.
      </Alert>
    );
  }

  const unitLabel = UNIT_LABELS[unit] ?? unit;
  const amount = data.adjusted_unit_price && quantity ? mulDecimal(quantity, data.adjusted_unit_price) : null;
  const applied = FACTORS.filter((factor) => !sameDecimal(data[factor.key], "1"));

  return (
    <div className="rounded-xl border border-line bg-canvas/60 p-4">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-soft">
        <span className="font-medium text-ink">{data.tariff.name}</span>
        <Badge tone="outline">{SCOPE_LABELS[data.tariff.scope] ?? data.tariff.scope}</Badge>
        {data.status === "expired" && <Badge tone="danger">Caducada</Badge>}
        {data.tariff.pending_validation && <PendingBadge />}
        <span>
          Vigente desde {formatDate(data.tariff.valid_from)}
          {data.tariff.valid_to ? ` hasta ${formatDate(data.tariff.valid_to)}` : ""}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-x-3 gap-y-2">
        <Figure label="Precio base" value={`${formatUnitPrice(data.tariff.base_price)}/${unitLabel}`} />
        {applied.map((factor) => (
          <Figure key={factor.key} label={factor.label} value={`× ${formatFactor(data[factor.key])}`} muted />
        ))}
        <ArrowRight className="mb-1.5 size-4 text-ink-faint" aria-hidden />
        <Figure label="Precio ajustado" value={`${formatUnitPrice(data.adjusted_unit_price)}/${unitLabel}`} strong />
        {amount && (
          <>
            <span className="mb-1 text-ink-faint" aria-hidden>
              ·
            </span>
            <Figure label={`Importe estimado · ${formatQuantity(quantity)} ${unitLabel}`} value={formatMoney(amount)} strong />
          </>
        )}
      </div>
      {applied.length === 0 && <p className="mt-2 text-xs text-ink-faint">Sin coeficientes aplicables a estas condiciones: se usa el precio base.</p>}

      {data.warnings.length > 0 && (
        <ul className="mt-3 space-y-1 text-[13px] text-warn">
          {data.warnings.map((warning) => (
            <li key={warning}>· {warning}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Figure({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">{label}</p>
      <p className={`num ${strong ? "text-lg font-semibold text-ink" : muted ? "text-sm text-ink-soft" : "text-sm font-medium text-ink"}`}>{value}</p>
    </div>
  );
}

/** Estado de tarifa compacto para una fila de partida. */
export function TariffCell({ state, catalogItemId, unit }: { state: WizardState; catalogItemId: string; unit: Unit }) {
  const { data, isLoading, forbidden, error } = useTariffResolution(state, catalogItemId);
  if (forbidden) return <span className="text-xs text-ink-faint">Según tarifa</span>;
  if (isLoading) return <Skeleton className="ml-auto h-4 w-20" />;
  if (error || !data) return <span className="text-xs text-ink-faint">—</span>;
  if (data.status === "missing" || !data.adjusted_unit_price) return <Badge tone="warn">Sin tarifa</Badge>;
  return (
    <span className="num inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] text-ink">
      {data.status === "expired" && <Badge tone="danger">Caducada</Badge>}
      {formatUnitPrice(data.adjusted_unit_price)}/{UNIT_LABELS[unit] ?? unit}
    </span>
  );
}
