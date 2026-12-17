"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate, todayIso } from "@/lib/dates";
import { formatUnitPrice, sameDecimal } from "@/lib/decimal";
import { useAll, useApiMutation } from "@/lib/hooks";
import { SCOPE_LABELS, UNIT_LABELS } from "@/lib/meta";
import type { CatalogItem, Client, Project, Tariff } from "@/lib/types";

import { optionalDecimalField, requiredDecimal } from "./fields";
import { CheckField, FormGrid, ProvinceInput } from "./kit";

const SCOPES = ["general", "province", "client", "project"] as const;
const blankToNull = (value: string | null) => (value === null || value.trim() === "" ? null : value.trim());

/* ------------------------------------------------------------------ Alta */

const createSchema = z
  .object({
    catalog_item_id: z.string().min(1, "Seleccione la partida"),
    name: z.string().max(200),
    scope: z.enum(SCOPES),
    province: z.string().max(80),
    client_id: z.string(),
    project_id: z.string(),
    base_price: requiredDecimal("Indique el precio base"),
    estimated_cost: optionalDecimalField,
    valid_from: z.string().min(1, "Indique el inicio de vigencia"),
    valid_to: z.string(),
    notes: z.string(),
    pending_validation: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.scope === "province" && !values.province.trim()) ctx.addIssue({ code: "custom", path: ["province"], message: "Indique la provincia" });
    if (values.scope === "client" && !values.client_id) ctx.addIssue({ code: "custom", path: ["client_id"], message: "Seleccione el cliente" });
    if (values.scope === "project" && !values.project_id) ctx.addIssue({ code: "custom", path: ["project_id"], message: "Seleccione la obra" });
    if (values.valid_to && values.valid_from && values.valid_to < values.valid_from) {
      ctx.addIssue({ code: "custom", path: ["valid_to"], message: "No puede ser anterior al inicio" });
    }
  });
type CreateValues = z.infer<typeof createSchema>;

const EMPTY_CREATE: CreateValues = {
  catalog_item_id: "", name: "", scope: "general", province: "", client_id: "", project_id: "", base_price: null,
  estimated_cost: null, valid_from: "", valid_to: "", notes: "", pending_validation: true,
};

export function TariffCreateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Nueva tarifa"
        description="Precio base de venta de una partida. Si ya hay una tarifa abierta del mismo ámbito, su vigencia se cierra el día anterior: el precio histórico nunca se sobrescribe."
        size="lg"
      >
        {/* El formulario se monta al abrir: parte siempre de valores limpios. */}
        <TariffCreateForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function TariffCreateForm({ onClose }: { onClose: () => void }) {
  const { can } = useAuth();
  const showCosts = can("costs.view");
  const [initial] = useState<CreateValues>(() => ({ ...EMPTY_CREATE, valid_from: todayIso() }));
  const form = useForm<CreateValues>({ resolver: zodResolver(createSchema), defaultValues: initial });
  const { errors } = form.formState;
  const [failure, setFailure] = useState<string | null>(null);
  const scope = useWatch({ control: form.control, name: "scope" });
  const itemId = useWatch({ control: form.control, name: "catalog_item_id" });

  const items = useAll<CatalogItem>("/catalog", { is_active: true });
  const clients = useAll<Client>("/clients", { is_active: true }, { enabled: scope === "client" && can("clients.read") });
  const projects = useAll<Project>("/projects", {}, { enabled: scope === "project" && can("projects.read") });

  const itemOptions = useMemo(
    () => (items.data ?? []).map((item) => ({ value: item.id, label: `${item.code} · ${item.name}`, hint: `${item.category} · ${UNIT_LABELS[item.unit]}` })),
    [items.data],
  );
  const unit = items.data?.find((item) => item.id === itemId)?.unit;

  const save = useApiMutation(
    (values: CreateValues) =>
      api.post<Tariff>("/tariffs", {
        catalog_item_id: values.catalog_item_id,
        name: blankToNull(values.name),
        scope: values.scope,
        province: values.scope === "province" ? values.province.trim() : null,
        client_id: values.scope === "client" ? values.client_id : null,
        project_id: values.scope === "project" ? values.project_id : null,
        base_price: values.base_price,
        ...(showCosts ? { estimated_cost: blankToNull(values.estimated_cost) } : {}),
        valid_from: values.valid_from,
        valid_to: blankToNull(values.valid_to),
        notes: blankToNull(values.notes),
        pending_validation: values.pending_validation,
      }),
    {
      invalidate: ["/tariffs"],
      success: "Tarifa creada",
      silent: true,
      onSuccess: onClose,
    },
  );

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await save.mutateAsync(values);
    } catch (error) {
      setFailure(errorMessage(error));
    }
  });

  return (
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="space-y-4">
            {failure && <Alert tone="danger">{failure}</Alert>}
            <Field label="Partida del catálogo" error={errors.catalog_item_id?.message}>
              {(field) => (
                <Controller
                  control={form.control}
                  name="catalog_item_id"
                  render={({ field: control }) => (
                    <Combobox
                      id={field.id}
                      aria-invalid={field["aria-invalid"]}
                      value={control.value || null}
                      onChange={(value) => control.onChange(value ?? "")}
                      options={itemOptions}
                      loading={items.isLoading}
                      placeholder="Seleccionar partida…"
                      searchPlaceholder="Buscar por código o nombre…"
                    />
                  )}
                />
              )}
            </Field>
            <FormGrid>
              <Field label="Ámbito" hint="Prioridad al presupuestar: obra › cliente › provincia › general.">
                {(field) => (
                  <Select {...field} {...form.register("scope")}>
                    {SCOPES.map((value) => (
                      <option key={value} value={value}>
                        {SCOPE_LABELS[value]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {scope === "general" && <div className="hidden sm:block" />}
              {scope === "province" && (
                <Field label="Provincia" error={errors.province?.message}>
                  {(field) => <ProvinceInput {...field} {...form.register("province")} />}
                </Field>
              )}
              {scope === "client" && (
                <Field label="Cliente" error={errors.client_id?.message}>
                  {(field) => (
                    <Controller
                      control={form.control}
                      name="client_id"
                      render={({ field: control }) => (
                        <Combobox
                          id={field.id}
                          aria-invalid={field["aria-invalid"]}
                          value={control.value || null}
                          onChange={(value) => control.onChange(value ?? "")}
                          options={(clients.data ?? []).map((client) => ({ value: client.id, label: client.name }))}
                          loading={clients.isLoading}
                          placeholder="Seleccionar cliente…"
                          searchPlaceholder="Buscar cliente…"
                        />
                      )}
                    />
                  )}
                </Field>
              )}
              {scope === "project" && (
                <Field label="Obra" error={errors.project_id?.message}>
                  {(field) => (
                    <Controller
                      control={form.control}
                      name="project_id"
                      render={({ field: control }) => (
                        <Combobox
                          id={field.id}
                          aria-invalid={field["aria-invalid"]}
                          value={control.value || null}
                          onChange={(value) => control.onChange(value ?? "")}
                          options={(projects.data ?? []).map((project) => ({ value: project.id, label: `${project.code} · ${project.name}`, hint: project.client_name ?? undefined }))}
                          loading={projects.isLoading}
                          placeholder="Seleccionar obra…"
                          searchPlaceholder="Buscar obra…"
                        />
                      )}
                    />
                  )}
                </Field>
              )}
              <Field label="Precio base de venta" error={errors.base_price?.message}>
                {(field) => (
                  <Controller
                    control={form.control}
                    name="base_price"
                    render={({ field: control }) => (
                      <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix={unit ? `€/${UNIT_LABELS[unit]}` : "€"} className="pr-14" />
                    )}
                  />
                )}
              </Field>
              {showCosts ? (
                <Field label="Coste estimado" optional hint="Confidencial. Se usa cuando la partida no tiene descomposición." error={errors.estimated_cost?.message}>
                  {(field) => (
                    <Controller
                      control={form.control}
                      name="estimated_cost"
                      render={({ field: control }) => (
                        <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix="€" />
                      )}
                    />
                  )}
                </Field>
              ) : (
                <div className="hidden sm:block" />
              )}
              <Field label="Vigente desde" error={errors.valid_from?.message}>
                {(field) => <Input type="date" {...field} {...form.register("valid_from")} />}
              </Field>
              <Field label="Vigente hasta" optional hint="Vacío: sin fecha de fin." error={errors.valid_to?.message}>
                {(field) => <Input type="date" {...field} {...form.register("valid_to")} />}
              </Field>
              <Field label="Nombre de la tarifa" optional hint="Si se omite se genera a partir de la partida." error={errors.name?.message} className="sm:col-span-2">
                {(field) => <Input {...field} {...form.register("name")} />}
              </Field>
              <Field label="Notas" optional className="sm:col-span-2">
                {(field) => <Textarea rows={2} {...field} {...form.register("notes")} />}
              </Field>
            </FormGrid>
            <Controller
              control={form.control}
              name="pending_validation"
              render={({ field }) => (
                <CheckField
                  label="Precio pendiente de validar"
                  hint="Déjelo marcado hasta que la dirección confirme el precio. Los presupuestos que lo usen lo advertirán."
                  checked={field.value}
                  onChange={field.onChange}
                />
              )}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              Crear tarifa
            </Button>
          </DialogFooter>
        </form>
  );
}

/* ------------------------------------------------------------------ Edición */

const editSchema = z.object({
  name: z.string().trim().min(1, "El nombre es obligatorio").max(200),
  base_price: requiredDecimal("Indique el precio base"),
  estimated_cost: optionalDecimalField,
  valid_to: z.string(),
  notes: z.string(),
  pending_validation: z.boolean(),
});
type EditValues = z.infer<typeof editSchema>;

export function TariffEditDialog({
  tariff, onOpenChange, onRevise,
}: {
  tariff: Tariff | null;
  onOpenChange: (open: boolean) => void;
  onRevise: (tariff: Tariff) => void;
}) {
  return (
    <Dialog open={tariff !== null} onOpenChange={onOpenChange}>
      <DialogContent
        title="Editar tarifa"
        description={tariff ? `${tariff.catalog_code} · ${tariff.catalog_name}` : undefined}
        size="lg"
      >
        {tariff && <TariffEditForm tariff={tariff} onClose={() => onOpenChange(false)} onRevise={onRevise} />}
      </DialogContent>
    </Dialog>
  );
}

function TariffEditForm({ tariff, onClose, onRevise }: { tariff: Tariff; onClose: () => void; onRevise: (tariff: Tariff) => void }) {
  const { can } = useAuth();
  const showCosts = can("costs.view");
  const form = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      name: tariff.name, base_price: tariff.base_price, estimated_cost: tariff.estimated_cost ?? null, valid_to: tariff.valid_to ?? "",
      notes: tariff.notes ?? "", pending_validation: tariff.pending_validation,
    },
  });
  const { errors } = form.formState;
  const [failure, setFailure] = useState<ApiError | Error | null>(null);

  const save = useApiMutation(
    (values: EditValues) => {
      // Solo se envían los campos modificados: el precio no puede cambiarse si la tarifa ya se ha usado.
      const body: Record<string, unknown> = {};
      if (values.name !== tariff.name) body.name = values.name;
      if (!sameDecimal(values.base_price, tariff.base_price)) body.base_price = values.base_price;
      if (showCosts && !sameDecimal(blankToNull(values.estimated_cost), tariff.estimated_cost ?? null)) body.estimated_cost = blankToNull(values.estimated_cost);
      if ((values.valid_to || null) !== tariff.valid_to) body.valid_to = values.valid_to || null;
      if ((blankToNull(values.notes) ?? null) !== tariff.notes) body.notes = blankToNull(values.notes);
      if (values.pending_validation !== tariff.pending_validation) body.pending_validation = values.pending_validation;
      return api.patch<Tariff>(`/tariffs/${tariff.id}`, body);
    },
    { invalidate: ["/tariffs"], success: "Tarifa actualizada", silent: true, onSuccess: onClose },
  );

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await save.mutateAsync(values);
    } catch (error) {
      setFailure(error as Error);
    }
  });

  const inUse = failure instanceof ApiError && failure.code === "TARIFF_IN_USE";

  return (
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="space-y-4">
            {failure && (
              <Alert
                tone="danger"
                action={
                  inUse ? (
                    <Button size="sm" variant="outline" onClick={() => onRevise(tariff)}>
                      Crear nueva vigencia
                    </Button>
                  ) : undefined
                }
              >
                {errorMessage(failure)}
              </Alert>
            )}
            <Alert tone="info">
              El precio solo puede corregirse aquí si ningún presupuesto ha usado la tarifa. Para un cambio de precio real use «Nueva vigencia»: el
              precio anterior queda en el historial.
            </Alert>
            <FormGrid>
              <Field label="Nombre de la tarifa" error={errors.name?.message} className="sm:col-span-2">
                {(field) => <Input {...field} {...form.register("name")} />}
              </Field>
              <Field label="Precio base de venta" error={errors.base_price?.message}>
                {(field) => (
                  <Controller
                    control={form.control}
                    name="base_price"
                    render={({ field: control }) => (
                      <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix={tariff.unit ? `€/${UNIT_LABELS[tariff.unit]}` : "€"} className="pr-14" />
                    )}
                  />
                )}
              </Field>
              {showCosts ? (
                <Field label="Coste estimado" optional error={errors.estimated_cost?.message}>
                  {(field) => (
                    <Controller
                      control={form.control}
                      name="estimated_cost"
                      render={({ field: control }) => (
                        <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix="€" />
                      )}
                    />
                  )}
                </Field>
              ) : (
                <div className="hidden sm:block" />
              )}
              <Field label="Vigente hasta" optional hint="Cierre la vigencia para dejar de aplicar la tarifa sin borrarla.">
                {(field) => <Input type="date" min={tariff.valid_from} {...field} {...form.register("valid_to")} />}
              </Field>
              <div className="flex items-end pb-1">
                <Controller
                  control={form.control}
                  name="pending_validation"
                  render={({ field }) => <CheckField label="Precio pendiente de validar" checked={field.value} onChange={field.onChange} />}
                />
              </div>
              <Field label="Notas" optional className="sm:col-span-2">
                {(field) => <Textarea rows={2} {...field} {...form.register("notes")} />}
              </Field>
            </FormGrid>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              Guardar cambios
            </Button>
          </DialogFooter>
        </form>
  );
}

/* ------------------------------------------------------------------ Nueva vigencia */

const reviseSchema = z.object({
  base_price: requiredDecimal("Indique el nuevo precio base"),
  estimated_cost: optionalDecimalField,
  valid_from: z.string().min(1, "Indique desde cuándo se aplica"),
  notes: z.string(),
  pending_validation: z.boolean(),
});
type ReviseValues = z.infer<typeof reviseSchema>;

export function TariffReviseDialog({ tariff, onOpenChange }: { tariff: Tariff | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={tariff !== null} onOpenChange={onOpenChange}>
      <DialogContent
        title="Nueva vigencia"
        description="Cambia el precio a partir de una fecha sin tocar el histórico: la tarifa actual se cierra el día anterior y las ofertas ya emitidas conservan su precio."
      >
        {tariff && <TariffReviseForm tariff={tariff} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TariffReviseForm({ tariff, onClose }: { tariff: Tariff; onClose: () => void }) {
  const { can } = useAuth();
  const showCosts = can("costs.view");
  const [initial] = useState<ReviseValues>(() => {
    const today = todayIso();
    return { base_price: null, estimated_cost: null, valid_from: today > tariff.valid_from ? today : "", notes: "", pending_validation: true };
  });
  const form = useForm<ReviseValues>({ resolver: zodResolver(reviseSchema), defaultValues: initial });
  const { errors } = form.formState;
  const [failure, setFailure] = useState<string | null>(null);

  const save = useApiMutation(
    (values: ReviseValues) => {
      return api.post<Tariff>(`/tariffs/${tariff.id}/revise`, {
        base_price: values.base_price,
        ...(showCosts && blankToNull(values.estimated_cost) !== null ? { estimated_cost: values.estimated_cost } : {}),
        valid_from: values.valid_from,
        notes: blankToNull(values.notes),
        pending_validation: values.pending_validation,
      });
    },
    { invalidate: ["/tariffs"], success: "Nueva vigencia creada", silent: true, onSuccess: onClose },
  );

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    if (values.valid_from <= tariff.valid_from) {
      form.setError("valid_from", { message: `Debe ser posterior al ${formatDate(tariff.valid_from)}` });
      return;
    }
    try {
      await save.mutateAsync(values);
    } catch (error) {
      setFailure(errorMessage(error));
    }
  });

  return (
        <form onSubmit={submit} noValidate>
          <DialogBody className="space-y-4">
            {failure && <Alert tone="danger">{failure}</Alert>}
            <Alert tone="info">
              Es la forma de cambiar un precio sin sobrescribir el histórico: la tarifa actual (
              <span className="num font-medium">{formatUnitPrice(tariff.base_price)}</span>, desde {formatDate(tariff.valid_from)}) se cierra el día anterior al inicio de la nueva y se conserva. Las ofertas ya emitidas no cambian.
            </Alert>
            <FormGrid>
              <Field label="Nuevo precio base" error={errors.base_price?.message}>
                {(field) => (
                  <Controller
                    control={form.control}
                    name="base_price"
                    render={({ field: control }) => (
                      <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} autoFocus value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix={tariff.unit ? `€/${UNIT_LABELS[tariff.unit]}` : "€"} className="pr-14" />
                    )}
                  />
                )}
              </Field>
              <Field label="Vigente desde" error={errors.valid_from?.message}>
                {(field) => <Input type="date" {...field} {...form.register("valid_from")} />}
              </Field>
              {showCosts && (
                <Field label="Coste estimado" optional hint="Vacío: se mantiene el de la tarifa actual." error={errors.estimated_cost?.message} className="sm:col-span-2">
                  {(field) => (
                    <Controller
                      control={form.control}
                      name="estimated_cost"
                      render={({ field: control }) => (
                        <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix="€" />
                      )}
                    />
                  )}
                </Field>
              )}
              <Field label="Notas" optional className="sm:col-span-2">
                {(field) => <Textarea rows={2} placeholder="Motivo del cambio de precio" {...field} {...form.register("notes")} />}
              </Field>
            </FormGrid>
            <Controller
              control={form.control}
              name="pending_validation"
              render={({ field }) => <CheckField label="Precio pendiente de validar" checked={field.value} onChange={field.onChange} />}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              Crear nueva vigencia
            </Button>
          </DialogFooter>
        </form>
  );
}
