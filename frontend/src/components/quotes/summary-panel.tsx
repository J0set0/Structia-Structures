"use client";

import { CircleAlert, Info, ShieldCheck, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Tooltip } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { compareDecimal, decimalSign, formatMoney, formatPercent } from "@/lib/decimal";
import type { Notice, QuoteState } from "@/lib/types";
import { cn } from "@/lib/utils";

import { ApproveDialog } from "./editor-dialogs";
import type { QuoteEditor } from "./use-quote-editor";

function Row({ label, value, strong, muted, hint }: { label: string; value: string; strong?: boolean; muted?: boolean; hint?: string }) {
  const labelNode = <span className={cn("text-[13px]", muted ? "text-ink-faint" : "text-ink-soft", hint && "cursor-help underline decoration-dotted underline-offset-2")}>{label}</span>;
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      {hint ? <Tooltip content={hint}>{labelNode}</Tooltip> : labelNode}
      <span className={cn("num text-[13px]", strong ? "font-semibold text-ink" : muted ? "text-ink-faint" : "text-ink")}>{value}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4 last:border-b-0">
      <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-ink-faint">{title}</h3>
      {children}
    </section>
  );
}

const NOTICE_STYLE = {
  blocking: { icon: CircleAlert, className: "text-danger" },
  warning: { icon: TriangleAlert, className: "text-warn" },
  info: { icon: Info, className: "text-ink-faint" },
} as const;

/** Escala del margen: marca el mínimo autorizado y el objetivo sobre una barra 0–2×objetivo. */
function MarginGauge({ margin, min, target }: { margin: string; min: string; target: string }) {
  // Solo geometría del indicador (posiciones en %): no es aritmética económica.
  const scaleMax = Math.max(Number(target) * 1.6, Number(min) * 2, 10);
  const position = (value: string) => `${Math.min(Math.max((Number(value) / scaleMax) * 100, 0), 100)}%`;
  const tone = compareDecimal(margin, min) < 0 ? "bg-danger" : compareDecimal(margin, target) < 0 ? "bg-warn" : "bg-teal";
  return (
    <div className="mt-3" aria-hidden>
      <div className="relative h-1.5 rounded-full bg-midnight/8">
        <div className={cn("absolute inset-y-0 left-0 rounded-full", tone)} style={{ width: position(margin) }} />
        <span className="absolute -top-1 h-3.5 w-px bg-danger" style={{ left: position(min) }} />
        <span className="absolute -top-1 h-3.5 w-px bg-midnight" style={{ left: position(target) }} />
      </div>
      <div className="relative mt-1 h-4 text-[10px] text-ink-faint">
        <span className="absolute -translate-x-1/2" style={{ left: position(min) }}>mín. {formatPercent(min, 0)}</span>
        <span className="absolute -translate-x-1/2" style={{ left: position(target) }}>obj. {formatPercent(target, 0)}</span>
      </div>
    </div>
  );
}

interface SummaryPanelProps {
  editor: QuoteEditor;
  state: QuoteState;
  onOpenItem: (id: string) => void;
}

/** Panel lateral: totales de la oferta, rentabilidad (solo con permiso) e incidencias. */
export function SummaryPanel({ editor, state, onOpenItem }: SummaryPanelProps) {
  const { totals, economics, version, approval, notices, can } = state;
  const editable = can.edit && !editor.readOnly;
  const [approveOpen, setApproveOpen] = useState(false);

  const patchVersion = (body: Record<string, unknown>) =>
    editor.mutate((lock) => api.patch<QuoteState>(editor.path(), body, { lock }));

  const ordered = [...notices].sort((a, b) => rank(a) - rank(b));
  const blocking = notices.filter((notice) => notice.severity === "blocking").length;

  return (
    <div>
      <Section title="Oferta">
        <Row label="Suma de partidas" value={formatMoney(totals.subtotal)} />
        <div className="flex items-center justify-between gap-3 py-1">
          <span className="text-[13px] text-ink-soft">Descuento global</span>
          {editable ? (
            <div className="w-24">
              <DecimalInput bare suffix="%" aria-label="Descuento global en porcentaje" value={version.discount_pct} onCommit={(value) => void patchVersion({ discount_pct: value ?? "0" })} />
            </div>
          ) : (
            <span className="num text-[13px]">{formatPercent(version.discount_pct)}</span>
          )}
        </div>
        {decimalSign(totals.discount_total) !== 0 && (
          <Row label={`Descuento total (${formatPercent(totals.discount_effective_pct)})`} value={`−${formatMoney(totals.discount_total)}`} muted />
        )}
        <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-line pt-3">
          <span className="text-[13px] font-medium text-ink">Base imponible</span>
          <span className="num text-xl font-semibold tracking-tight text-ink">{formatMoney(totals.taxable_base)}</span>
        </div>
        <Row label={`${totals.tax_mode_label} (${formatPercent(totals.tax_rate, 2)})`} value={formatMoney(totals.tax_amount)} muted />
        <Row label="Total cliente" value={formatMoney(totals.total)} strong />
        {!version.tax_validated && (
          <p className="mt-1.5 text-xs leading-relaxed text-warn">Tratamiento fiscal sin validar. Revíselo en «Vista comercial».</p>
        )}
      </Section>

      {economics && (
        <Section title="Rentabilidad · interno">
          <div className="flex items-baseline justify-between gap-3">
            <Tooltip content="Beneficio ÷ precio de venta. No confundir con el recargo sobre coste.">
              <span className="cursor-help text-[13px] font-medium text-ink underline decoration-dotted underline-offset-2">Margen sobre venta</span>
            </Tooltip>
            <span
              className={cn(
                "num text-xl font-semibold tracking-tight",
                economics.margin_pct === null
                  ? "text-ink-faint"
                  : economics.below_min_price
                    ? "text-danger"
                    : version.target_margin_pct !== undefined && compareDecimal(economics.margin_pct, version.target_margin_pct) < 0
                      ? "text-warn"
                      : "text-teal",
              )}
            >
              {formatPercent(economics.margin_pct)}
            </span>
          </div>
          {economics.margin_pct !== null && version.min_margin_pct !== undefined && version.target_margin_pct !== undefined && (
            <MarginGauge margin={economics.margin_pct} min={version.min_margin_pct} target={version.target_margin_pct} />
          )}
          <div className="mt-2">
            <Row label="Coste total imputable" value={formatMoney(economics.total_cost)} strong />
            <Row label="Directo" value={formatMoney(economics.direct_cost)} muted />
            {decimalSign(economics.subcontract_cost) !== 0 && <Row label="Subcontratas" value={formatMoney(economics.subcontract_cost)} muted />}
            {decimalSign(economics.indirect_cost) !== 0 && <Row label={`Indirectos (${formatPercent(version.indirect_cost_pct)})`} value={formatMoney(economics.indirect_cost)} muted />}
            <Row label="Beneficio" value={formatMoney(economics.profit)} strong />
            <Row label="Recargo sobre coste" value={formatPercent(economics.markup_pct)} hint="Beneficio ÷ coste total. Siempre es mayor que el margen sobre venta." />
          </div>
          <div className="mt-2 border-t border-line pt-2">
            <Row label="Precio objetivo" value={formatMoney(economics.target_price)} hint={`Coste ÷ (1 − ${formatPercent(version.target_margin_pct)})`} />
            <Row label="Precio mínimo autorizado" value={formatMoney(economics.min_price)} hint={`Coste ÷ (1 − ${formatPercent(version.min_margin_pct)})`} />
            <Row label="Descuento máx. hasta el mínimo" value={formatPercent(economics.max_discount_pct_for_min_margin)} />
          </div>
          {decimalSign(economics.client_supplied_value) !== 0 && (
            <p className="mt-2 rounded-lg bg-canvas px-2.5 py-2 text-xs leading-relaxed text-ink-soft">
              Recursos a cargo del cliente por valor de <span className="num font-medium text-ink">{formatMoney(economics.client_supplied_value)}</span>: no se imputan al coste.
            </p>
          )}
          {!economics.cost_complete && <p className="mt-2 text-xs leading-relaxed text-warn">Hay partidas sin coste: el margen real puede ser menor.</p>}
        </Section>
      )}

      {approval.required && (
        <Section title="Aprobación">
          <div className={cn("rounded-xl border px-3 py-2.5 text-[13px]", approval.status === "approved" ? "border-teal/25 bg-teal-soft" : "border-warn/25 bg-warn-soft")}>
            <p className={cn("flex items-center gap-1.5 font-medium", approval.status === "approved" ? "text-teal-dark" : "text-warn")}>
              <ShieldCheck className="size-4" aria-hidden />
              {approval.status === "approved" ? "Aprobada por dirección" : "Requiere aprobación de dirección"}
            </p>
            <ul className="mt-1 space-y-0.5 text-ink">
              {approval.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
            {approval.status !== "approved" && can.approve && version.status === "draft" && (
              <Button size="sm" className="mt-2.5" onClick={() => setApproveOpen(true)} disabled={editor.status === "conflict"}>
                Aprobar oferta
              </Button>
            )}
          </div>
          <ApproveDialog open={approveOpen} onOpenChange={setApproveOpen} editor={editor} reasons={approval.reasons} />
        </Section>
      )}

      <Section title={blocking ? `Incidencias · ${blocking} impiden emitir` : "Incidencias"}>
        {ordered.length === 0 ? (
          <p className="text-[13px] text-ink-soft">Sin incidencias.</p>
        ) : (
          <ul className="space-y-2">
            {ordered.map((notice, index) => {
              const style = NOTICE_STYLE[notice.severity] ?? NOTICE_STYLE.info;
              const body = (
                <>
                  <style.icon className={cn("mt-0.5 size-3.5 shrink-0", style.className)} aria-hidden />
                  <span className="text-[12.5px] leading-snug text-ink">{notice.message}</span>
                </>
              );
              return (
                <li key={`${notice.code}-${notice.item_id ?? ""}-${index}`}>
                  {notice.item_id ? (
                    <button type="button" onClick={() => onOpenItem(notice.item_id as string)} className="flex w-full items-start gap-2 rounded-md text-left hover:bg-canvas">
                      {body}
                    </button>
                  ) : (
                    <div className="flex items-start gap-2">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}

function rank(notice: Notice): number {
  return notice.severity === "blocking" ? 0 : notice.severity === "warning" ? 1 : 2;
}
