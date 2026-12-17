"use client";

import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogBody, DialogContent } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Label, Select, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatFactor, formatMoney, formatPercent, formatQuantity, formatUnitPrice, sameDecimal } from "@/lib/decimal";
import { useAll, useDraft } from "@/lib/hooks";
import { RESOURCE_TYPE_LABELS, responsibleLabels, UNIT_LABELS } from "@/lib/meta";
import type { Assignments, QuoteState, Resource, Responsible, StateItem, StateResource } from "@/lib/types";
import { cn } from "@/lib/utils";

import type { QuoteEditor } from "./use-quote-editor";

const COST_SOURCE_LABELS: Record<string, string> = {
  resources: "Descomposición en recursos",
  manual: "Coste unitario manual",
  estimated: "Coste estimado de la tarifa",
  children: "Suma de las partidas incluidas",
  none: "Sin coste definido",
};

function Block({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-b border-line py-4 first:pt-0 last:border-b-0">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Texto que se guarda al salir del campo (autoguardado). */
function CommitText({
  value, onCommit, multiline, disabled, placeholder, ariaLabel,
}: {
  value: string | null;
  onCommit: (value: string) => void;
  multiline?: boolean;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel: string;
}) {
  const [text, setText] = useDraft(value ?? "");
  const props = {
    value: text,
    disabled,
    placeholder,
    "aria-label": ariaLabel,
    onChange: (event: { target: { value: string } }) => setText(event.target.value),
    onBlur: () => text.trim() !== (value ?? "").trim() && onCommit(text.trim()),
  };
  return multiline ? (
    <Textarea rows={2} {...props} />
  ) : (
    <input className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm focus:border-teal focus:outline-none focus:ring-2 focus:ring-teal/20 disabled:bg-canvas" {...props} />
  );
}

interface ItemDrawerProps {
  editor: QuoteEditor;
  state: QuoteState;
  item: StateItem | undefined;
  onClose: () => void;
}

/** Panel de detalle de una partida: precio, coeficientes, ajustes, coste y responsables de recursos. */
export function ItemDrawer({ editor, state, item, onClose }: ItemDrawerProps) {
  return (
    <Dialog open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      {item && <DrawerContent editor={editor} state={state} item={item} />}
    </Dialog>
  );
}

function DrawerContent({ editor, state, item }: { editor: QuoteEditor; state: QuoteState; item: StateItem }) {
  const { user, can } = useAuth();
  const editable = state.can.edit && !editor.readOnly;
  const showCosts = state.can.view_costs;
  const canEditResources = editable && showCosts;
  const labels = responsibleLabels(user?.company_name);
  const chapter = state.chapters.find((row) => row.id === item.chapter_id);
  const notices = state.notices.filter((notice) => notice.item_id === item.id);
  const hasDuplicateNotice = notices.some((notice) => notice.code === "DUPLICATE_ITEM" || notice.code === "ALREADY_IN_BASE");

  const patch = (body: Record<string, unknown>) => editor.mutate((lock) => api.patch<QuoteState>(editor.path(`/items/${item.id}`), body, { lock }));

  const setOverrides = (next: Assignments) =>
    editor.mutate((lock) => api.put<QuoteState>(editor.path(`/items/${item.id}/materials`), { assignments: next }, { lock }));

  const setOverride = (key: string, value: string) => {
    const next: Assignments = { ...item.overrides };
    if (value) next[key] = value as Responsible;
    else delete next[key];
    void setOverrides(next);
  };

  const saveResources = (lines: Partial<StateResource>[]) =>
    editor.mutate((lock) =>
      api.put<QuoteState>(
        editor.path(`/items/${item.id}/resources`),
        lines.map((line) => ({
          id: line.id ?? null,
          resource_id: line.resource_id ?? null,
          code: line.code ?? null,
          name: line.name ?? null,
          type: line.type ?? null,
          unit: line.unit ?? null,
          quantity_per_unit: line.quantity_per_unit ?? "0",
          unit_cost: line.unit_cost ?? null,
        })),
        { lock },
      ),
    );

  const factorField = (label: string, key: "factor_volume" | "factor_floors" | "factor_difficulty" | "factor_location") => (
    <div>
      <Label className="text-xs font-normal text-ink-soft">{label}</Label>
      <DecimalInput
        value={item[key]}
        disabled={!editable || item.included_in_base}
        aria-label={`Coeficiente de ${label.toLowerCase()}`}
        onCommit={(value) => value !== null && !sameDecimal(value, item[key]) && void patch({ [key]: value })}
      />
    </div>
  );

  return (
    <DialogContent
      side
      className="max-w-2xl"
      title={
        <span className="flex items-center gap-2">
          {item.code && <span className="num text-xs font-medium text-ink-faint">{item.code}</span>}
          <span className="truncate">{item.description}</span>
        </span>
      }
      description={chapter ? `Capítulo: ${chapter.name}` : undefined}
    >
      <DialogBody>
        {notices.length > 0 && (
          <div className="mb-4 space-y-2">
            {notices.map((notice, index) => (
              <Alert key={index} tone={notice.severity === "blocking" ? "danger" : notice.severity === "warning" ? "warn" : "info"}>
                {notice.message}
              </Alert>
            ))}
          </div>
        )}

        <Block title="Partida">
          <div className="space-y-3">
            <CommitText multiline ariaLabel="Descripción" value={item.description} disabled={!editable} onCommit={(value) => value && void patch({ description: value })} />
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>Medición</Label>
                <DecimalInput value={item.quantity} disabled={!editable} suffix={UNIT_LABELS[item.unit]} onCommit={(value) => value !== null && void patch({ quantity: value })} />
              </div>
              <div>
                <Label>Unidad</Label>
                <Select value={item.unit} disabled={!editable || Boolean(item.catalog_item_id)} onChange={(event) => void patch({ unit: event.target.value })}>
                  {Object.entries(UNIT_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>Capítulo</Label>
                <Select value={item.chapter_id} disabled={!editable} onChange={(event) => void patch({ chapter_id: event.target.value })}>
                  {state.chapters.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <Label>Nota de medición</Label>
              <CommitText ariaLabel="Nota de medición" placeholder="Origen o criterio de la medición" value={item.measurement_note} disabled={!editable} onCommit={(value) => void patch({ measurement_note: value || null })} />
            </div>
            <label className="flex items-start gap-2.5 text-[13px] text-ink">
              <Checkbox className="mt-0.5" checked={item.included_in_base} disabled={!editable} onCheckedChange={(value) => void patch({ included_in_base: Boolean(value) })} />
              <span>
                Trabajo ya incluido en el precio base
                <span className="block text-xs text-ink-faint">Figura en la oferta como incluido y no suma importe: evita cobrarlo dos veces.</span>
              </span>
            </label>
            {(hasDuplicateNotice || item.duplicate_ack) && (
              <label className="flex items-start gap-2.5 text-[13px] text-ink">
                <Checkbox className="mt-0.5" checked={item.duplicate_ack} disabled={!editable} onCheckedChange={(value) => void patch({ duplicate_ack: Boolean(value) })} />
                <span>He revisado esta partida y no duplica un trabajo ya presupuestado</span>
              </label>
            )}
          </div>
        </Block>

        {!item.included_in_base && (
          <Block
            title="Precio"
            aside={
              <span className="flex items-center gap-1.5">
                <Badge tone={item.price_source === "tariff" ? "teal" : "info"}>{item.price_source === "tariff" ? "Precio de tarifa" : "Precio manual"}</Badge>
                {editable && item.catalog_item_id && item.price_source !== "tariff" && (
                  <Button size="sm" variant="ghost" onClick={() => void patch({ restore_tariff: true })}>
                    <RotateCcw /> Recuperar tarifa
                  </Button>
                )}
              </span>
            }
          >
            {item.tariff_warning && (
              <Alert tone={item.tariff_status === "ok" ? "info" : "warn"} className="mb-3" action={
                editable && item.tariff_status === "expired" && item.base_unit_price !== null ? (
                  <Button size="sm" variant="outline" onClick={() => void patch({ confirm_price: true })}>
                    Mantener como precio manual
                  </Button>
                ) : undefined
              }>
                {item.tariff_warning}
              </Alert>
            )}
            {item.price_status === "missing" && !item.tariff_warning && (
              <Alert tone="danger" className="mb-3">
                Esta partida no tiene precio. No se inventa ninguno: introdúzcalo o cree la tarifa correspondiente.
              </Alert>
            )}
            <div className="grid grid-cols-5 gap-3">
              <div className="col-span-5 sm:col-span-1">
                <Label className="text-xs font-normal text-ink-soft">Precio base</Label>
                <DecimalInput
                  value={item.base_unit_price}
                  disabled={!editable}
                  placeholder="Sin precio"
                  aria-label="Precio base"
                  onCommit={(value) => value !== null && !sameDecimal(value, item.base_unit_price) && void patch({ base_unit_price: value })}
                />
              </div>
              {factorField("Volumen", "factor_volume")}
              {factorField("Plantas", "factor_floors")}
              {factorField("Dificultad", "factor_difficulty")}
              {factorField("Ubicación", "factor_location")}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-soft">
              <span className="num">
                {formatUnitPrice(item.base_unit_price)} × {formatFactor(item.combined_factor)} = <strong className="font-semibold text-ink">{formatUnitPrice(item.unit_price)}</strong> / {UNIT_LABELS[item.unit]}
              </span>
              {item.factors_manual && editable && (
                <Button size="sm" variant="ghost" onClick={() => void patch({ factors_manual: false })}>
                  <RotateCcw /> Coeficientes automáticos
                </Button>
              )}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <Label>Adicionales</Label>
                <DecimalInput value={item.extras_amount} disabled={!editable} suffix="€" aria-label="Importe adicional" onCommit={(value) => void patch({ extras_amount: value ?? "0" })} />
              </div>
              <div>
                <Label>Concepto del adicional</Label>
                <CommitText ariaLabel="Concepto del adicional" value={item.extras_note} disabled={!editable} onCommit={(value) => void patch({ extras_note: value || null })} />
              </div>
              <div>
                <Label>Descuento %</Label>
                <DecimalInput value={item.discount_pct} disabled={!editable} suffix="%" aria-label="Descuento en porcentaje" onCommit={(value) => void patch({ discount_pct: value ?? "0" })} />
              </div>
              <div>
                <Label>Descuento en importe</Label>
                <DecimalInput value={item.discount_amount} disabled={!editable} suffix="€" aria-label="Descuento en importe" onCommit={(value) => void patch({ discount_amount: value ?? "0" })} />
              </div>
            </div>

            <dl className="num mt-4 space-y-1 rounded-xl bg-canvas px-3.5 py-3 text-[13px]">
              <div className="flex justify-between text-ink-soft">
                <dt>
                  {formatQuantity(item.quantity)} {UNIT_LABELS[item.unit]} × {formatUnitPrice(item.unit_price)}
                </dt>
                <dd>{formatMoney(item.base_amount)}</dd>
              </div>
              {!sameDecimal(item.extras_amount, "0") && (
                <div className="flex justify-between text-ink-soft">
                  <dt>Adicionales</dt>
                  <dd>+{formatMoney(item.extras_amount)}</dd>
                </div>
              )}
              {!sameDecimal(item.discount, "0") && (
                <div className="flex justify-between text-ink-soft">
                  <dt>Descuentos</dt>
                  <dd>−{formatMoney(item.discount)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t border-line pt-1.5 font-semibold text-ink">
                <dt>Importe de la partida</dt>
                <dd>{formatMoney(item.final_amount)}</dd>
              </div>
            </dl>
          </Block>
        )}

        <Block
          title={showCosts ? "Coste y recursos · interno" : "Recursos"}
          aside={showCosts && item.cost_source ? <Badge tone={item.cost_source === "none" ? "warn" : "neutral"}>{COST_SOURCE_LABELS[item.cost_source] ?? item.cost_source}</Badge> : undefined}
        >
          {showCosts && (
            <div className="mb-3 grid grid-cols-2 gap-3">
              <div>
                <Label>Coste unitario manual</Label>
                <DecimalInput
                  value={item.manual_unit_cost ?? null}
                  disabled={!editable}
                  suffix="€"
                  placeholder={item.estimated_unit_cost ? `Estimado: ${formatUnitPrice(item.estimated_unit_cost)}` : "No definido"}
                  aria-label="Coste unitario manual"
                  onCommit={(value) => void patch({ manual_unit_cost: value })}
                />
                <p className="mt-1 text-xs text-ink-faint">Solo se usa si la partida no tiene recursos.</p>
              </div>
              <label className="flex items-start gap-2.5 pt-6 text-[13px] text-ink">
                <Checkbox className="mt-0.5" checked={item.is_subcontract} disabled={!editable} onCheckedChange={(value) => void patch({ is_subcontract: Boolean(value) })} />
                Partida subcontratada
              </label>
            </div>
          )}

          <ResourcesTable
            item={item}
            labels={labels}
            showCosts={showCosts}
            editable={editable}
            canEditResources={canEditResources}
            canPickResources={canEditResources && can("resources.read")}
            onSave={saveResources}
            onOverride={setOverride}
          />

          {showCosts && (
            <dl className="num mt-3 grid grid-cols-3 gap-3 rounded-xl bg-canvas px-3.5 py-3 text-[13px]">
              <div>
                <dt className="text-xs text-ink-faint">Coste imputable</dt>
                <dd className="font-semibold text-ink">{formatMoney(item.imputable_cost)}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-faint">Beneficio</dt>
                <dd className="font-semibold text-ink">{formatMoney(item.profit)}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-faint">Margen sobre venta</dt>
                <dd className="font-semibold text-ink">{formatPercent(item.margin_pct)}</dd>
              </div>
              {!sameDecimal(item.client_supplied_value ?? "0", "0") && (
                <div className="col-span-3 text-xs text-ink-soft">
                  Recursos a cargo del cliente: {formatMoney(item.client_supplied_value)} (no imputados al coste).
                </div>
              )}
            </dl>
          )}
        </Block>

        <Block title="Notas">
          <CommitText multiline ariaLabel="Notas de la partida" placeholder="Notas de la partida" value={item.notes} disabled={!editable} onCommit={(value) => void patch({ notes: value || null })} />
        </Block>
      </DialogBody>
    </DialogContent>
  );
}

interface ResourcesTableProps {
  item: StateItem;
  labels: Record<string, string>;
  showCosts: boolean;
  editable: boolean;
  canEditResources: boolean;
  canPickResources: boolean;
  onSave: (lines: Partial<StateResource>[]) => Promise<boolean>;
  onOverride: (key: string, value: string) => void;
}

function ResourcesTable({ item, labels, showCosts, editable, canEditResources, canPickResources, onSave, onOverride }: ResourcesTableProps) {
  const { data: masters, isLoading } = useAll<Resource>("/resources", { is_active: true, sort: "code" }, { enabled: canPickResources });
  const used = useMemo(() => new Set(item.resources.map((line) => line.resource_id).filter(Boolean)), [item.resources]);
  const options = useMemo(
    () =>
      (masters ?? [])
        .filter((resource) => !used.has(resource.id))
        .map((resource) => ({
          value: resource.id,
          label: `${resource.code} · ${resource.name}`,
          hint: `${RESOURCE_TYPE_LABELS[resource.type]} · ${formatUnitPrice(resource.unit_cost)}/${UNIT_LABELS[resource.unit]}`,
        })),
    [masters, used],
  );

  const update = (id: string, changes: Partial<StateResource>) => void onSave(item.resources.map((line) => (line.id === id ? { ...line, ...changes } : line)));

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <Label className="mb-0 text-xs font-normal text-ink-soft">Todos los recursos de esta partida a cargo de</Label>
        <div className="w-48">
          <Select aria-label="Responsable de todos los recursos de la partida" value={item.overrides["*"] ?? ""} disabled={!editable} onChange={(event) => onOverride("*", event.target.value)} className="h-8 text-[13px]">
            <option value="">Según configuración global</option>
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {item.resources.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line-strong px-3 py-4 text-center text-[13px] text-ink-soft">
          Partida sin descomposición en recursos.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="bg-canvas/70 text-left text-[10.5px] uppercase tracking-wide text-ink-faint">
                <th className="px-2.5 py-1.5 font-medium">Recurso</th>
                <th className="px-2 py-1.5 text-right font-medium">Cant./ud</th>
                {showCosts && <th className="px-2 py-1.5 text-right font-medium">Coste ud</th>}
                {showCosts && <th className="px-2 py-1.5 text-right font-medium">Importe</th>}
                <th className="px-2 py-1.5 font-medium">A cargo de</th>
                {canEditResources && <th className="w-8" />}
              </tr>
            </thead>
            <tbody>
              {item.resources.map((line) => {
                const overrideKey = `resource:${line.id}`;
                const notImputed = line.responsible !== "livanza" && line.responsible !== "subcontractor" && line.responsible !== "pending";
                return (
                  <tr key={line.id} className="border-t border-line">
                    <td className="px-2.5 py-1.5">
                      <p className="font-medium text-ink">{line.name}</p>
                      <p className="text-[11px] text-ink-faint">
                        {RESOURCE_TYPE_LABELS[line.type]} · {formatQuantity(line.total_quantity)} {UNIT_LABELS[line.unit]} en total
                      </p>
                    </td>
                    <td className="w-24 px-1 py-1.5 text-right">
                      {canEditResources ? (
                        <DecimalInput bare aria-label={`Cantidad por unidad de ${line.name}`} value={line.quantity_per_unit} onCommit={(value) => value !== null && update(line.id, { quantity_per_unit: value })} />
                      ) : (
                        <span className="num">{formatQuantity(line.quantity_per_unit, 6)}</span>
                      )}
                    </td>
                    {showCosts && (
                      <td className="w-24 px-1 py-1.5 text-right">
                        {canEditResources ? (
                          <DecimalInput bare aria-label={`Coste unitario de ${line.name}`} value={line.unit_cost ?? null} onCommit={(value) => value !== null && update(line.id, { unit_cost: value })} />
                        ) : (
                          <span className="num">{formatUnitPrice(line.unit_cost)}</span>
                        )}
                      </td>
                    )}
                    {showCosts && (
                      <td className={cn("num whitespace-nowrap px-2 py-1.5 text-right", notImputed && "text-ink-faint line-through decoration-ink-faint/60")} title={notImputed ? "No se imputa al coste de la empresa" : undefined}>
                        {formatMoney(line.amount)}
                      </td>
                    )}
                    <td className="w-40 px-1 py-1.5">
                      <Select
                        aria-label={`Responsable de ${line.name}`}
                        value={item.overrides[overrideKey] ?? ""}
                        disabled={!editable}
                        onChange={(event) => onOverride(overrideKey, event.target.value)}
                        className={cn("h-8 text-[12.5px]", line.responsible === "pending" && "border-danger/60")}
                      >
                        <option value="">
                          {item.overrides[overrideKey]
                            ? "Quitar excepción"
                            : `${labels[line.responsible]} · ${line.responsible_source === "item" ? "partida" : line.responsible_source === "global" ? "global" : "por defecto"}`}
                        </option>
                        {Object.entries(labels).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    </td>
                    {canEditResources && (
                      <td className="pr-1">
                        <Button variant="ghost" size="icon" className="size-7" aria-label={`Quitar ${line.name}`} onClick={() => void onSave(item.resources.filter((row) => row.id !== line.id))}>
                          <Trash2 />
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canPickResources && (
        <div className="mt-2 max-w-sm">
          <Combobox
            value={null}
            options={options}
            loading={isLoading}
            placeholder="Añadir recurso…"
            searchPlaceholder="Buscar recurso…"
            className="h-8 border-dashed text-[13px]"
            onChange={(resourceId) => resourceId && void onSave([...item.resources, { resource_id: resourceId, quantity_per_unit: "1" }])}
          />
        </div>
      )}
      {canEditResources && !canPickResources && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-faint">
          <Plus className="size-3.5" aria-hidden /> Para añadir recursos necesita permiso para ver el maestro de recursos.
        </p>
      )}
    </div>
  );
}
