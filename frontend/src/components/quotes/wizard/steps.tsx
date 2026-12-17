"use client";

import { Building2, Calculator, Layers, ListChecks, Plus, Trash2, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { ClientDialog } from "@/components/maestros/client-dialog";
import { ProvinceInput } from "@/components/maestros/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { formatQuantity } from "@/lib/decimal";
import { useAll, useGet } from "@/lib/hooks";
import { DIFFICULTY_LABELS, RESOURCE_TYPE_LABELS, responsibleLabels, UNIT_LABELS } from "@/lib/meta";
import type { CatalogItem, Client, Difficulty, OfferFormat, Project, QuoteMode, QuoteTemplate, ResourceType, Responsible } from "@/lib/types";
import { cn } from "@/lib/utils";

import { useCatalogOptions } from "../add-item";

import { TariffCell, TariffPreview } from "./tariff-preview";
import { usesBasePrice, usesItems, type WizardErrors, type WizardState } from "./types";

export interface StepProps {
  state: WizardState;
  update: (patch: Partial<WizardState>) => void;
  errors: WizardErrors;
}

/* ------------------------------------------------------------------ Paso 1 · Cliente y obra */

function projectConditions(project: Project): Partial<WizardState> {
  const floors = project.floors_above === null && project.floors_below === null ? null : (project.floors_above ?? 0) + (project.floors_below ?? 0);
  return {
    surface: project.surface_m2 ?? null,
    floors: floors === null ? "" : String(floors),
    difficulty: project.difficulty ?? "",
    province: project.province ?? "",
  };
}

export function ClientStep({ state, update, errors }: StepProps) {
  const { can } = useAuth();
  const clients = useAll<Client>("/clients", { is_active: true, sort: "name" });
  const projects = useAll<Project>("/projects", { client_id: state.clientId, sort: "name" }, { enabled: state.clientId !== null });
  const [clientDialog, setClientDialog] = useState(false);

  const clientOptions = useMemo<ComboOption[]>(
    () => (clients.data ?? []).map((client) => ({ value: client.id, label: client.name, hint: [client.tax_id, client.city ?? client.province].filter(Boolean).join(" · ") || undefined })),
    [clients.data],
  );
  const projectOptions = useMemo<ComboOption[]>(
    () =>
      (projects.data ?? []).map((project) => ({
        value: project.id,
        label: project.name,
        hint: [project.code, project.province, project.surface_m2 ? `${formatQuantity(project.surface_m2)} m²` : null].filter(Boolean).join(" · "),
      })),
    [projects.data],
  );

  const proposeTitle = (name: string) => (state.titleTouched ? {} : { title: name ? `Estructura ${name}` : "" });

  const chooseClient = (clientId: string | null, client?: Client) => {
    const found = client ?? clients.data?.find((row) => row.id === clientId);
    update({
      clientId,
      projectChoice: "none",
      projectId: null,
      newProjectName: "",
      ...(state.province || !found?.province ? {} : { province: found.province }),
      ...proposeTitle(""),
    });
  };

  const chooseProject = (projectId: string | null) => {
    const project = projects.data?.find((row) => row.id === projectId);
    if (!project) {
      update({ projectChoice: "none", projectId: null, ...proposeTitle("") });
      return;
    }
    update({ projectChoice: "existing", projectId: project.id, ...projectConditions(project), ...proposeTitle(project.name) });
  };

  return (
    <div className="space-y-5">
      <Field label="Cliente" error={errors.client}>
        {(field) => (
          <div className="flex gap-2">
            <Combobox
              {...field}
              value={state.clientId}
              onChange={(value) => chooseClient(value)}
              options={clientOptions}
              loading={clients.isLoading}
              placeholder="Seleccionar cliente…"
              searchPlaceholder="Buscar por nombre o NIF…"
              emptyText="Ningún cliente coincide"
              className="flex-1"
            />
            {can("clients.write") && (
              <Button type="button" variant="outline" onClick={() => setClientDialog(true)}>
                <Plus /> Nuevo
              </Button>
            )}
          </div>
        )}
      </Field>

      <div>
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-medium text-ink">
            Obra <span className="ml-1 font-normal text-ink-faint">opcional</span>
          </span>
          {state.clientId && can("projects.write") && (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => (state.projectChoice === "new" ? update({ projectChoice: "none", newProjectName: "", ...proposeTitle("") }) : update({ projectChoice: "new", projectId: null }))}
            >
              {state.projectChoice === "new" ? "Elegir una obra existente" : "Crear obra nueva"}
            </Button>
          )}
        </div>
        <div className="mt-1.5">
          {state.projectChoice === "new" ? (
            <Field label="Nombre de la obra nueva" error={errors.newProjectName} hint="Se dará de alta con las condiciones del paso siguiente al crear el presupuesto.">
              {(field) => (
                <Input
                  {...field}
                  autoFocus
                  maxLength={200}
                  value={state.newProjectName}
                  placeholder="p. ej. Edificio 24 viviendas C/ Mayor"
                  onChange={(event) => update({ newProjectName: event.target.value, ...proposeTitle(event.target.value.trim()) })}
                />
              )}
            </Field>
          ) : (
            <Combobox
              value={state.projectId}
              onChange={chooseProject}
              options={projectOptions}
              loading={projects.isLoading}
              disabled={!state.clientId}
              clearable
              placeholder={state.clientId ? "Sin obra asociada" : "Seleccione primero un cliente"}
              searchPlaceholder="Buscar obra…"
              emptyText="Este cliente no tiene obras"
            />
          )}
        </div>
      </div>

      <Field label="Título del presupuesto" error={errors.title}>
        {(field) => (
          <Input {...field} maxLength={200} value={state.title} placeholder="p. ej. Estructura edificio de viviendas" onChange={(event) => update({ title: event.target.value, titleTouched: true })} />
        )}
      </Field>

      <ClientDialog
        open={clientDialog}
        onOpenChange={setClientDialog}
        onSaved={(client) => chooseClient(client.id, client)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ Paso 2 · Tipo y condiciones */

const MODES: { value: QuoteMode; icon: LucideIcon; title: string; text: string }[] = [
  { value: "quick_m2", icon: Calculator, title: "Rápido por m²", text: "Un precio por m² de estructura con sus coeficientes. La oferta más rápida." },
  { value: "detailed", icon: ListChecks, title: "Detallado", text: "Partidas del catálogo con sus mediciones: cimentación, pilares, forjados…" },
  { value: "combined", icon: Layers, title: "Combinado", text: "Precio base por m² y, aparte, las partidas que la tarifa no cubre." },
  { value: "custom", icon: Building2, title: "Personalizado", text: "Empieza en blanco o desde una plantilla y lo compone en el editor." },
];

const FORMATS: { value: OfferFormat; title: string; text: string }[] = [
  { value: "global", title: "Oferta global", text: "El cliente ve un importe único por la estructura." },
  { value: "detailed", title: "Oferta desglosada", text: "El cliente ve capítulos y partidas con sus precios." },
];

function ChoiceCard({ selected, onSelect, title, text, icon: Icon, name }: { selected: boolean; onSelect: () => void; title: string; text: string; icon?: LucideIcon; name: string }) {
  return (
    <label
      className={cn(
        "flex cursor-pointer gap-3 rounded-xl border p-3.5 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal/30",
        selected ? "border-teal bg-teal-soft/50" : "border-line bg-surface hover:border-line-strong",
      )}
    >
      <input type="radio" name={name} className="sr-only" checked={selected} onChange={onSelect} />
      {Icon && (
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", selected ? "bg-teal text-white" : "bg-midnight/5 text-ink-soft")}>
          <Icon className="size-4" />
        </span>
      )}
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink">{title}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-ink-soft">{text}</span>
      </span>
    </label>
  );
}

export function ConditionsStep({ state, update, errors }: StepProps) {
  const setSurface = (surface: string | null) => update({ surface, ...(state.baseQuantityTouched ? {} : { baseQuantity: surface }) });
  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="text-[13px] font-medium text-ink">Tipo de presupuesto</legend>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
          {MODES.map((mode) => (
            <ChoiceCard key={mode.value} name="mode" selected={state.mode === mode.value} onSelect={() => update({ mode: mode.value })} {...mode} />
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-[13px] font-medium text-ink">Condiciones de la obra</legend>
        <p className="mt-0.5 text-[13px] text-ink-soft">Determinan los coeficientes de la tarifa: volumen, plantas, dificultad y ubicación.</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <Field label="Superficie de estructura" error={errors.surface} optional={!usesBasePrice(state.mode)}>
            {(field) => <DecimalInput {...field} value={state.surface} suffix="m²" onCommit={setSurface} onValueChange={setSurface} />}
          </Field>
          <Field label="Plantas" error={errors.floors} optional hint="Sobre y bajo rasante.">
            {(field) => <Input {...field} inputMode="numeric" className="num text-right" value={state.floors} onChange={(event) => update({ floors: event.target.value.replace(/[^\d]/g, "").slice(0, 3) })} />}
          </Field>
          <Field label="Dificultad" optional>
            {(field) => (
              <Select {...field} value={state.difficulty} onChange={(event) => update({ difficulty: event.target.value as Difficulty | "" })}>
                <option value="">Sin indicar</option>
                {Object.entries(DIFFICULTY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Provincia" optional>
            {(field) => <ProvinceInput {...field} maxLength={80} value={state.province} onChange={(event) => update({ province: event.target.value })} />}
          </Field>
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-[13px] font-medium text-ink">Formato de la oferta</legend>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
          {FORMATS.map((format) => (
            <ChoiceCard key={format.value} name="format" selected={state.offerFormat === format.value} onSelect={() => update({ offerFormat: format.value })} {...format} />
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-faint">Podrá cambiarlo en cualquier momento antes de emitir.</p>
      </fieldset>
    </div>
  );
}

/* ------------------------------------------------------------------ Paso 3 · Trabajos */

export function WorksStep({ state, update, errors }: StepProps) {
  const catalog = useCatalogOptions();
  const templates = useGet<QuoteTemplate[]>("/quote-templates");
  const byId = useMemo(() => new Map(catalog.items.map((item) => [item.id, item])), [catalog.items]);
  const base = state.baseItemId ? byId.get(state.baseItemId) : undefined;
  const withBase = usesBasePrice(state.mode);
  const withItems = usesItems(state.mode);

  // Para el precio base se proponen primero las partidas que agrupan otros trabajos (estructura completa).
  const baseOptions = useMemo<ComboOption[]>(() => {
    const rank = (item: CatalogItem) => (item.covers_codes.length > 0 ? 0 : item.unit === "m2" ? 1 : 2);
    return [...catalog.items]
      .sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code))
      .map((item) => ({
        value: item.id,
        label: `${item.code} · ${item.name}`,
        hint: `${UNIT_LABELS[item.unit] ?? item.unit}${item.covers_codes.length ? ` · incluye ${item.covers_codes.length} trabajos` : ""}`,
      }));
  }, [catalog.items]);

  const available = useMemo(() => {
    const used = new Set(state.items.map((item) => item.catalogItemId));
    return catalog.options.filter((option) => !used.has(option.value) && option.value !== (withBase ? state.baseItemId : null));
  }, [catalog.options, state.items, state.baseItemId, withBase]);

  const covered = (item: CatalogItem | undefined) => Boolean(withBase && base && item && base.covers_codes.includes(item.code));

  const addItem = (catalogItemId: string | null) => {
    if (!catalogItemId) return;
    update({ items: [...state.items, { key: crypto.randomUUID(), catalogItemId, quantity: null, chargeApart: false }] });
  };
  const patchItem = (key: string, patch: Partial<WizardState["items"][number]>) => update({ items: state.items.map((item) => (item.key === key ? { ...item, ...patch } : item)) });

  return (
    <div className="space-y-7">
      {withBase && (
        <section>
          <h3 className="text-[13px] font-medium text-ink">Precio base de la estructura</h3>
          <div className="mt-2 grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
            <Field label="Partida de tarifa" error={errors.baseItem}>
              {(field) => (
                <Combobox
                  {...field}
                  value={state.baseItemId}
                  onChange={(value) => update({ baseItemId: value })}
                  options={baseOptions}
                  loading={catalog.loading}
                  placeholder="Seleccionar partida base…"
                  searchPlaceholder="Buscar por código o nombre…"
                  emptyText="El catálogo no tiene partidas activas"
                />
              )}
            </Field>
            <Field label="Medición" error={errors.baseQuantity}>
              {(field) => (
                <DecimalInput
                  {...field}
                  value={state.baseQuantity}
                  suffix={base ? UNIT_LABELS[base.unit] : "m²"}
                  onCommit={(value) => update({ baseQuantity: value, baseQuantityTouched: true })}
                  onValueChange={(value) => update({ baseQuantity: value, baseQuantityTouched: true })}
                />
              )}
            </Field>
          </div>
          {base && (
            <div className="mt-3">
              <TariffPreview state={state} catalogItemId={base.id} unit={base.unit} quantity={state.baseQuantity} />
            </div>
          )}
          {base && base.covers_codes.length > 0 && (
            <p className="mt-2 text-xs text-ink-faint">
              Este precio ya incluye: {base.covers_codes.join(", ")}. Si añade alguna de esas partidas se marcará como incluida, sin importe, para no cobrarla dos veces.
            </p>
          )}
        </section>
      )}

      {withItems && (
        <section>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h3 className="text-[13px] font-medium text-ink">{withBase ? "Partidas fuera del precio base" : "Partidas"}</h3>
              <p className="mt-0.5 text-[13px] text-ink-soft">Añada las que ya conozca; en el editor podrá completar mediciones y crear partidas personalizadas.</p>
            </div>
          </div>

          {state.items.length > 0 && (
            <div className="mt-3 overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[34rem] text-sm">
                <thead>
                  <tr className="border-b border-line bg-canvas/60 text-left text-[11px] font-medium uppercase tracking-wide text-ink-faint">
                    <th className="px-3 py-2">Partida</th>
                    <th className="w-36 px-3 py-2 text-right">Medición</th>
                    <th className="w-40 px-3 py-2 text-right">Precio ajustado</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {state.items.map((row) => {
                    const item = byId.get(row.catalogItemId);
                    if (!item) return null;
                    const isCovered = covered(item);
                    return (
                      <tr key={row.key} className="border-b border-line last:border-0">
                        <td className="px-3 py-2">
                          <p className="font-medium text-ink">
                            <span className="text-ink-soft">{item.code}</span> · {item.name}
                          </p>
                          {isCovered && (
                            <label className="mt-1 flex items-center gap-2 text-xs text-ink-soft">
                              <Checkbox checked={row.chargeApart} onCheckedChange={(checked) => patchItem(row.key, { chargeApart: checked === true })} />
                              <span>
                                <Badge tone="info">Incluida en el precio base</Badge> Cobrarla aparte igualmente
                              </span>
                            </label>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <DecimalInput
                            aria-label={`Medición de ${item.name}`}
                            value={row.quantity}
                            suffix={UNIT_LABELS[item.unit]}
                            onCommit={(value) => patchItem(row.key, { quantity: value })}
                            onValueChange={(value) => patchItem(row.key, { quantity: value })}
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          {isCovered && !row.chargeApart ? <span className="text-xs text-ink-faint">Sin importe</span> : <TariffCell state={state} catalogItemId={item.id} unit={item.unit} />}
                        </td>
                        <td className="py-2 pr-2">
                          <Button type="button" variant="ghost" size="icon" aria-label={`Quitar ${item.name}`} onClick={() => update({ items: state.items.filter((other) => other.key !== row.key) })}>
                            <Trash2 />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-3 max-w-lg">
            <Combobox
              value={null}
              onChange={addItem}
              options={available}
              loading={catalog.loading}
              placeholder="+ Añadir partida del catálogo…"
              searchPlaceholder="Buscar por código o nombre…"
              emptyText="Ninguna partida del catálogo coincide"
              className="border-dashed"
            />
          </div>
          {errors.items && (
            <p role="alert" className="mt-2 text-xs text-danger">
              {errors.items}
            </p>
          )}

          {(templates.data?.length ?? 0) > 0 && (
            <div className="mt-5 max-w-lg">
              <Field label="Partir de una plantilla" optional hint="Añade los capítulos y partidas guardados en la plantilla, valorados con la tarifa vigente.">
                {(field) => (
                  <Select {...field} value={state.templateId ?? ""} onChange={(event) => update({ templateId: event.target.value || null })}>
                    <option value="">Sin plantilla</option>
                    {templates.data?.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name} · {template.items} partidas
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
          )}
        </section>
      )}

      {!catalog.loading && catalog.items.length === 0 && (
        <Alert tone="warn" title="El catálogo de partidas está vacío">
          Dé de alta las partidas y sus tarifas, o impórtelas desde Excel, para poder valorar el presupuesto.
        </Alert>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Paso 4 · Materiales y resumen */

const TYPES: ResourceType[] = ["material", "labor", "machinery", "consumable", "transport", "subcontract"];
const RESPONSIBLES: Responsible[] = ["livanza", "client", "subcontractor", "pending", "not_included"];

export function MaterialsStep({ state, update }: StepProps) {
  const { user } = useAuth();
  const labels = responsibleLabels(user?.company_name);
  const clientSupplied = TYPES.filter((type) => state.materials[type] === "client");
  const pending = TYPES.some((type) => state.materials[type] === "pending");

  const setType = (type: ResourceType, value: string) => {
    const next = { ...state.materials };
    if (value) next[type] = value as Responsible;
    else delete next[type];
    update({ materials: next });
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-[13px] font-medium text-ink">Quién aporta cada tipo de recurso</h3>
        <p className="mt-0.5 text-[13px] text-ink-soft">
          Configuración general de la obra. Lo que aporte el cliente no se imputa al coste de {labels.livanza}, pero queda recogido en la oferta como obligación suya. En el editor podrá fijar excepciones por partida.
        </p>
      </div>
      <div className="divide-y divide-line rounded-xl border border-line">
        {TYPES.map((type) => (
          <div key={type} className="flex items-center justify-between gap-4 px-4 py-2.5">
            <label htmlFor={`wizard-material-${type}`} className="text-sm text-ink">
              {RESOURCE_TYPE_LABELS[type] ?? type}
            </label>
            <div className="w-52">
              <Select id={`wizard-material-${type}`} value={state.materials[type] ?? ""} onChange={(event) => setType(type, event.target.value)}>
                <option value="">{labels.livanza} (por defecto)</option>
                {RESPONSIBLES.filter((value) => value !== "livanza").map((value) => (
                  <option key={value} value={value}>
                    {labels[value]}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        ))}
      </div>
      {clientSupplied.length > 0 && (
        <Alert tone="info" title="Aportación del cliente">
          {clientSupplied.map((type) => RESOURCE_TYPE_LABELS[type]).join(", ")}: no se imputarán al coste y figurarán en la oferta como aportados por el cliente.
        </Alert>
      )}
      {pending && (
        <Alert tone="warn" title="Hay responsables pendientes">
          La oferta no se podrá emitir hasta decidir quién aporta los recursos marcados como «Pendiente».
        </Alert>
      )}
    </div>
  );
}
