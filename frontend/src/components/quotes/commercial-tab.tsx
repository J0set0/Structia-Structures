"use client";


import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Alert } from "@/components/ui/feedback";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { decimalSign, formatMoney, formatPercent, formatQuantity, formatUnitPrice } from "@/lib/decimal";
import { useDraft } from "@/lib/hooks";
import { DIFFICULTY_LABELS, PROVINCES, QUOTE_MODE_LABELS, responsibleLabels, TAX_MODE_LABELS, UNIT_LABELS, useMeta } from "@/lib/meta";
import type { QuoteState } from "@/lib/types";
import { cn } from "@/lib/utils";

import type { QuoteEditor } from "./use-quote-editor";

/** Área de texto con autoguardado al salir del campo. */
function AutoTextarea({ label, value, disabled, rows = 3, onCommit }: { label: string; value: string | null; disabled: boolean; rows?: number; onCommit: (value: string | null) => void }) {
  const [text, setText] = useDraft(value ?? "");
  return (
    <div>
      <Label>{label}</Label>
      <Textarea rows={rows} value={text} disabled={disabled} aria-label={label} onChange={(event) => setText(event.target.value)} onBlur={() => text.trim() !== (value ?? "").trim() && onCommit(text.trim() || null)} />
    </div>
  );
}

function AutoInput({ label, value, disabled, onCommit, type = "text", list }: { label: string; value: string | null; disabled: boolean; onCommit: (value: string | null) => void; type?: string; list?: string }) {
  const [text, setText] = useDraft(value ?? "");
  return (
    <div>
      <Label>{label}</Label>
      <Input type={type} list={list} value={text} disabled={disabled} aria-label={label} onChange={(event) => setText(event.target.value)} onBlur={() => text.trim() !== (value ?? "").trim() && onCommit(text.trim() || null)} />
    </div>
  );
}

/** Vista comercial: lo que verá el cliente, sin costes, y las condiciones de la oferta. */
export function CommercialTab({ editor, state }: { editor: QuoteEditor; state: QuoteState }) {
  const meta = useMeta();
  const { user } = useAuth();
  const { version, totals, chapters, items, obligations } = state;
  const editable = state.can.edit && !editor.readOnly;
  const labels = responsibleLabels(user?.company_name);
  const patch = (body: Record<string, unknown>) => editor.mutate((lock) => api.patch<QuoteState>(editor.path(), body, { lock }));
  const zeroRateMode = version.tax_mode === "inversion_sujeto_pasivo" || version.tax_mode === "exento";
  const detailed = version.offer_format === "detailed";

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto grid max-w-6xl gap-5 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        {/* Lo que ve el cliente */}
        <div className="space-y-5">
          <Card>
            <CardHeader
              title="Oferta para el cliente"
              description="Sin costes ni márgenes: exactamente lo que se incluirá en el PDF."
              actions={
                <div className="inline-flex rounded-lg border border-line-strong p-0.5 text-[13px]" role="group" aria-label="Formato de la oferta">
                  {(["global", "detailed"] as const).map((format) => (
                    <button
                      key={format}
                      type="button"
                      disabled={!editable}
                      onClick={() => version.offer_format !== format && void patch({ offer_format: format })}
                      aria-pressed={version.offer_format === format}
                      className={cn("rounded-md px-2.5 py-1 font-medium transition-colors", version.offer_format === format ? "bg-midnight text-white" : "text-ink-soft hover:text-ink")}
                    >
                      {format === "global" ? "Global" : "Desglosada"}
                    </button>
                  ))}
                </div>
              }
            />
            <div className="border-t border-line">
              <table className="w-full text-[13px]">
                <tbody>
                  {chapters.map((chapter) => {
                    const chapterItems = items.filter((item) => item.chapter_id === chapter.id).sort((a, b) => a.position - b.position);
                    return (
                      <FragmentRows key={chapter.id}>
                        <tr className="border-b border-line bg-canvas/50">
                          <td className="px-5 py-2 font-semibold text-ink" colSpan={detailed ? 3 : 1}>
                            {chapter.code ? `${chapter.code} · ` : ""}
                            {chapter.name}
                          </td>
                          <td className="num whitespace-nowrap px-5 py-2 text-right font-semibold">{formatMoney(chapter.subtotal)}</td>
                        </tr>
                        {chapterItems.map((item) =>
                          detailed ? (
                            <tr key={item.id} className="border-b border-line">
                              <td className="px-5 py-1.5 text-ink">{item.description}</td>
                              <td className="num whitespace-nowrap px-2 py-1.5 text-right text-ink-soft">
                                {item.included_in_base && decimalSign(item.quantity) <= 0 ? "" : `${formatQuantity(item.quantity)} ${UNIT_LABELS[item.unit]}`}
                              </td>
                              <td className="num whitespace-nowrap px-2 py-1.5 text-right text-ink-soft">{item.included_in_base ? "" : formatUnitPrice(item.unit_price)}</td>
                              <td className="num whitespace-nowrap px-5 py-1.5 text-right">{item.included_in_base ? <span className="text-xs text-ink-faint">incluida</span> : formatMoney(item.final_amount)}</td>
                            </tr>
                          ) : (
                            <tr key={item.id} className="border-b border-line">
                              <td className="px-5 py-1.5 text-ink-soft" colSpan={2}>
                                {item.description}
                                <span className="num text-ink-faint">
                                  {" "}
                                  · {item.included_in_base && decimalSign(item.quantity) <= 0 ? "incluido" : `${formatQuantity(item.quantity)} ${UNIT_LABELS[item.unit]}`}
                                </span>
                              </td>
                            </tr>
                          ),
                        )}
                      </FragmentRows>
                    );
                  })}
                </tbody>
              </table>
              <dl className="num space-y-1 px-5 py-4 text-[13px]">
                {totals.discount_total !== "0.00" && (
                  <>
                    <div className="flex justify-between text-ink-soft">
                      <dt>Suma de partidas</dt>
                      <dd>{formatMoney(totals.subtotal)}</dd>
                    </div>
                    <div className="flex justify-between text-ink-soft">
                      <dt>Descuento ({formatPercent(totals.discount_effective_pct)})</dt>
                      <dd>−{formatMoney(totals.discount_total)}</dd>
                    </div>
                  </>
                )}
                <div className="flex justify-between font-medium text-ink">
                  <dt>Base imponible</dt>
                  <dd>{formatMoney(totals.taxable_base)}</dd>
                </div>
                <div className="flex justify-between text-ink-soft">
                  <dt>
                    {totals.tax_mode_label} ({formatPercent(totals.tax_rate)})
                  </dt>
                  <dd>{formatMoney(totals.tax_amount)}</dd>
                </div>
                <div className="flex justify-between border-t border-line pt-2 text-base font-semibold text-ink">
                  <dt>Total</dt>
                  <dd>{formatMoney(totals.total)}</dd>
                </div>
              </dl>
              {totals.tax_legal_note && <p className="border-t border-line px-5 py-3 text-xs leading-relaxed text-ink-soft">{totals.tax_legal_note}</p>}
            </div>
          </Card>

          {obligations.length > 0 && (
            <Card>
              <CardHeader title="Recursos no aportados por la empresa" description="Se detallan en la oferta como obligaciones del cliente o exclusiones." />
              <ul className="divide-y divide-line border-t border-line text-[13px]">
                {obligations.map((row, index) => (
                  <li key={index} className="flex items-center justify-between gap-3 px-5 py-2">
                    <span className="min-w-0 truncate text-ink">{row.name}</span>
                    <span className="num shrink-0 text-ink-soft">
                      {decimalSign(row.quantity) > 0 ? `${formatQuantity(row.quantity)} ${UNIT_LABELS[row.unit]} · ` : ""}
                      {labels[row.responsible] ?? row.responsible_label}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        {/* Condiciones */}
        <div className="space-y-5">
          <Card>
            <CardHeader title="Tratamiento fiscal" description="Se configura por operación: no todas las obras tributan igual." />
            <CardBody className="space-y-3">
              <div className="grid grid-cols-[1fr_7rem] gap-3">
                <div>
                  <Label>Régimen</Label>
                  <Select value={version.tax_mode} disabled={!editable} aria-label="Régimen fiscal" onChange={(event) => void patch({ tax_mode: event.target.value })}>
                    {Object.entries(meta?.tax_modes ?? TAX_MODE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>Tipo</Label>
                  <DecimalInput value={version.tax_rate} suffix="%" disabled={!editable || zeroRateMode} aria-label="Tipo impositivo" onCommit={(value) => value !== null && void patch({ tax_rate: value })} />
                </div>
              </div>
              {totals.tax_legal_note && <p className="text-xs leading-relaxed text-ink-soft">{totals.tax_legal_note}</p>}
              <label className={cn("flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-[13px]", version.tax_validated ? "border-teal/25 bg-teal-soft/60" : "border-warn/30 bg-warn-soft")}>
                <Checkbox className="mt-0.5" checked={version.tax_validated} disabled={!editable} onCheckedChange={(value) => void patch({ tax_validated: Boolean(value) })} />
                <span className="text-ink">
                  He comprobado que este tratamiento fiscal es el correcto para esta operación
                  <span className="block text-xs text-ink-soft">Obligatorio para emitir. Cualquier cambio fiscal exige validarlo de nuevo.</span>
                </span>
              </label>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Condiciones de la oferta" />
            <CardBody className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Validez (días)</Label>
                  <DecimalInput value={String(version.validity_days)} disabled={!editable} aria-label="Días de validez" onCommit={(value) => value !== null && /^\d+$/.test(value) && void patch({ validity_days: Number(value) })} />
                </div>
                <AutoInput label="Plazo de ejecución" value={version.execution_time} disabled={!editable} onCommit={(value) => void patch({ execution_time: value })} />
              </div>
              <AutoTextarea label="Forma de pago" rows={2} value={version.payment_terms} disabled={!editable} onCommit={(value) => void patch({ payment_terms: value })} />
              <AutoTextarea label="Condiciones" rows={4} value={version.conditions} disabled={!editable} onCommit={(value) => void patch({ conditions: value })} />
              <AutoTextarea label="Exclusiones" rows={3} value={version.exclusions} disabled={!editable} onCommit={(value) => void patch({ exclusions: value })} />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Contexto de precios" description="Determina la tarifa aplicable y los coeficientes. Al cambiarlo se recalculan las partidas con precio de tarifa." />
            <CardBody className="space-y-3">
              {!editable ? null : <Alert tone="info">Los precios manuales y los coeficientes fijados a mano no se modifican.</Alert>}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Modo de presupuesto</Label>
                  <Select value={version.mode} disabled={!editable} aria-label="Modo de presupuesto" onChange={(event) => void patch({ mode: event.target.value })}>
                    {Object.entries(meta?.quote_modes ?? QUOTE_MODE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </div>
                <AutoInput label="Fecha de precios" type="date" value={version.price_date} disabled={!editable} onCommit={(value) => value && void patch({ price_date: value })} />
                <div>
                  <Label>Superficie</Label>
                  <DecimalInput value={version.surface_m2} suffix="m²" disabled={!editable} aria-label="Superficie" onCommit={(value) => void patch({ surface_m2: value })} />
                </div>
                <div>
                  <Label>Plantas</Label>
                  <DecimalInput value={version.floors === null ? null : String(version.floors)} disabled={!editable} aria-label="Número de plantas" onCommit={(value) => (value === null || /^\d+$/.test(value)) && void patch({ floors: value === null ? null : Number(value) })} />
                </div>
                <div>
                  <Label>Dificultad</Label>
                  <Select value={version.difficulty ?? ""} disabled={!editable} aria-label="Dificultad" onChange={(event) => void patch({ difficulty: event.target.value || null })}>
                    <option value="">Sin definir</option>
                    {Object.entries(meta?.difficulties ?? DIFFICULTY_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </div>
                <AutoInput label="Provincia" list="provincias-editor" value={version.province} disabled={!editable} onCommit={(value) => void patch({ province: value })} />
                <datalist id="provincias-editor">
                  {PROVINCES.map((province) => (
                    <option key={province} value={province} />
                  ))}
                </datalist>
              </div>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}

function FragmentRows({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
