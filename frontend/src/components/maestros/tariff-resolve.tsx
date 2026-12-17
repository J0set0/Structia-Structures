"use client";

import { useMemo, useState } from "react";

import { Badge, PendingBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate, todayIso } from "@/lib/dates";
import { formatFactor, formatUnitPrice } from "@/lib/decimal";
import { useAll, useApiMutation } from "@/lib/hooks";
import { DIFFICULTY_LABELS, SCOPE_LABELS, UNIT_LABELS } from "@/lib/meta";
import type { CatalogItem, Client, Project, TariffResolution } from "@/lib/types";

import { FormGrid, ProvinceInput } from "./kit";

interface Inputs {
  catalog_item_id: string;
  on_date: string;
  client_id: string;
  project_id: string;
  province: string;
  surface_m2: string | null;
  floors: string;
  difficulty: string;
}
const EMPTY: Inputs = { catalog_item_id: "", on_date: "", client_id: "", project_id: "", province: "", surface_m2: null, floors: "", difficulty: "" };

/** Simula qué tarifa y qué coeficientes se aplicarían a una partida en unas condiciones dadas. */
export function TariffResolveDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Comprobar tarifa aplicable"
        description="Simula qué tarifa y qué coeficientes se aplicarían a una partida. No modifica ningún dato."
        size="lg"
      >
        <ResolveForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ResolveForm({ onClose }: { onClose: () => void }) {
  const { can } = useAuth();
  const [inputs, setInputs] = useState<Inputs>(() => ({ ...EMPTY, on_date: todayIso() }));
  const [result, setResult] = useState<TariffResolution | null>(null);
  const items = useAll<CatalogItem>("/catalog", { is_active: true });
  const clients = useAll<Client>("/clients", { is_active: true }, { enabled: can("clients.read") });
  const projects = useAll<Project>("/projects", {}, { enabled: can("projects.read") });

  const set = (patch: Partial<Inputs>) => {
    setInputs((current) => ({ ...current, ...patch }));
    setResult(null);
  };

  const itemOptions = useMemo(
    () => (items.data ?? []).map((item) => ({ value: item.id, label: `${item.code} · ${item.name}`, hint: item.category })),
    [items.data],
  );
  const projectOptions = useMemo(
    () =>
      (projects.data ?? [])
        .filter((project) => !inputs.client_id || project.client_id === inputs.client_id)
        .map((project) => ({ value: project.id, label: `${project.code} · ${project.name}`, hint: project.client_name ?? undefined })),
    [projects.data, inputs.client_id],
  );
  const item = items.data?.find((candidate) => candidate.id === inputs.catalog_item_id);
  const floorsValid = inputs.floors === "" || /^\d+$/.test(inputs.floors);

  const resolve = useApiMutation(
    () =>
      api.get<TariffResolution>("/tariffs/resolve", {
        catalog_item_id: inputs.catalog_item_id,
        on_date: inputs.on_date,
        client_id: inputs.client_id,
        project_id: inputs.project_id,
        province: inputs.province.trim(),
        surface_m2: inputs.surface_m2,
        floors: inputs.floors,
        difficulty: inputs.difficulty,
      }),
    { onSuccess: setResult },
  );

  return (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (inputs.catalog_item_id && floorsValid) resolve.mutate(undefined);
          }}
        >
          <DialogBody className="space-y-4">
            <FormGrid>
              <Field label="Partida" className="sm:col-span-2">
                {(field) => (
                  <Combobox
                    id={field.id}
                    value={inputs.catalog_item_id || null}
                    onChange={(value) => set({ catalog_item_id: value ?? "" })}
                    options={itemOptions}
                    loading={items.isLoading}
                    placeholder="Seleccionar partida…"
                    searchPlaceholder="Buscar por código o nombre…"
                  />
                )}
              </Field>
              <Field label="Fecha de precios">
                {(field) => <Input type="date" {...field} value={inputs.on_date} onChange={(event) => set({ on_date: event.target.value })} />}
              </Field>
              <Field label="Provincia" optional>
                {(field) => <ProvinceInput {...field} value={inputs.province} onChange={(event) => set({ province: event.target.value })} />}
              </Field>
              {can("clients.read") && (
                <Field label="Cliente" optional>
                  {(field) => (
                    <Combobox
                      id={field.id}
                      value={inputs.client_id || null}
                      onChange={(value) => set({ client_id: value ?? "", project_id: "" })}
                      options={(clients.data ?? []).map((client) => ({ value: client.id, label: client.name }))}
                      loading={clients.isLoading}
                      placeholder="Cualquier cliente"
                      searchPlaceholder="Buscar cliente…"
                      clearable
                    />
                  )}
                </Field>
              )}
              {can("projects.read") && (
                <Field label="Obra" optional hint="Al elegirla se rellenan sus datos.">
                  {(field) => (
                    <Combobox
                      id={field.id}
                      value={inputs.project_id || null}
                      onChange={(value) => {
                        const project = projects.data?.find((candidate) => candidate.id === value);
                        if (!project) return set({ project_id: "" });
                        set({
                          project_id: project.id,
                          client_id: project.client_id,
                          province: project.province ?? inputs.province,
                          surface_m2: project.surface_m2 ?? inputs.surface_m2,
                          floors: project.floors_above?.toString() ?? inputs.floors,
                          difficulty: project.difficulty ?? inputs.difficulty,
                        });
                      }}
                      options={projectOptions}
                      loading={projects.isLoading}
                      placeholder="Cualquier obra"
                      searchPlaceholder="Buscar obra…"
                      clearable
                    />
                  )}
                </Field>
              )}
            </FormGrid>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Superficie" optional>
                {(field) => (
                  <DecimalInput id={field.id} value={inputs.surface_m2} onCommit={(value) => set({ surface_m2: value })} onValueChange={(value) => set({ surface_m2: value })} suffix="m²" />
                )}
              </Field>
              <Field label="Plantas" optional error={floorsValid ? undefined : "Número entero"}>
                {(field) => <Input inputMode="numeric" className="num text-right" {...field} value={inputs.floors} onChange={(event) => set({ floors: event.target.value.trim() })} />}
              </Field>
              <Field label="Dificultad" optional>
                {(field) => (
                  <Select {...field} value={inputs.difficulty} onChange={(event) => set({ difficulty: event.target.value })}>
                    <option value="">Sin definir</option>
                    {Object.entries(DIFFICULTY_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>

            {result && <ResolutionView result={result} unit={item ? UNIT_LABELS[item.unit] : ""} />}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cerrar
            </Button>
            <Button type="submit" loading={resolve.isPending} disabled={!inputs.catalog_item_id || !floorsValid}>
              Comprobar
            </Button>
          </DialogFooter>
        </form>
  );
}

function ResolutionView({ result, unit }: { result: TariffResolution; unit: string }) {
  if (result.status === "missing" || !result.tariff) {
    return (
      <Alert tone="danger" title="No hay tarifa para esta partida">
        {result.warnings.length ? result.warnings.join(" ") : "No existe ninguna tarifa aplicable en la fecha indicada."} No se propone ningún precio:
        dé de alta la tarifa o indique el precio a mano en el presupuesto.
      </Alert>
    );
  }
  const tariff = result.tariff;
  const target = tariff.scope === "province" ? tariff.province : tariff.scope === "client" ? tariff.client_name : tariff.scope === "project" ? tariff.project_name : null;
  const factors: [string, string][] = [
    ["Volumen", result.factor_volume],
    ["Plantas", result.factor_floors],
    ["Dificultad", result.factor_difficulty],
    ["Ubicación", result.factor_location],
  ];
  return (
    <div className="space-y-3" aria-live="polite">
      {result.status === "expired" && (
        <Alert tone="warn" title="Tarifa caducada">
          La única tarifa encontrada no está vigente en esa fecha. Se muestra como referencia; revise el precio antes de usarlo.
        </Alert>
      )}
      {result.warnings.map((warning) => (
        <Alert key={warning} tone="warn">
          {warning}
        </Alert>
      ))}
      <div className="rounded-xl border border-line bg-canvas/60 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-ink">{tariff.name}</p>
          <Badge tone="midnight">
            {SCOPE_LABELS[tariff.scope]}
            {target ? ` · ${target}` : ""}
          </Badge>
          {tariff.pending_validation && <PendingBadge />}
        </div>
        <p className="mt-0.5 text-xs text-ink-faint">
          Vigente desde {formatDate(tariff.valid_from)}
          {tariff.valid_to ? ` hasta ${formatDate(tariff.valid_to)}` : ", sin fecha de fin"}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-6">
          <div className="sm:col-span-1">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">Precio base</dt>
            <dd className="num mt-0.5 text-sm font-medium">{formatUnitPrice(tariff.base_price)}</dd>
          </div>
          {factors.map(([label, value]) => (
            <div key={label}>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">{label}</dt>
              <dd className="num mt-0.5 text-sm">× {formatFactor(value)}</dd>
            </div>
          ))}
          <div className="col-span-2 sm:col-span-1">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">Precio ajustado</dt>
            <dd className="num mt-0.5 text-base font-semibold text-teal">
              {formatUnitPrice(result.adjusted_unit_price)}
              {unit && <span className="text-xs font-normal text-ink-faint"> /{unit}</span>}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
