"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { api } from "@/lib/api";
import { todayIso } from "@/lib/dates";
import { useApiMutation } from "@/lib/hooks";
import type { ActualCost, CostCategory, Project } from "@/lib/types";
import { cn } from "@/lib/utils";

export const COST_CATEGORY_LABELS: Record<CostCategory, string> = {
  material: "Materiales",
  labor: "Mano de obra",
  machinery: "Maquinaria",
  consumable: "Consumibles",
  transport: "Transportes",
  subcontract: "Subcontratas",
  indirect: "Indirectos",
};

const unsigned = /^\d+(\.\d+)?$/;
const signed = /^-?\d+(\.\d+)?$/;

const schema = z
  .object({
    project_id: z.string().min(1, "Seleccione la obra"),
    category: z.enum(["material", "labor", "machinery", "consumable", "transport", "subcontract", "indirect"]),
    description: z.string().trim().min(1, "Indique la descripción").max(300, "Máximo 300 caracteres"),
    cost_date: z.string().min(1, "Indique la fecha"),
    mode: z.enum(["amount", "quantity"]),
    amount: z.string().nullable(),
    quantity: z.string().nullable(),
    unit_cost: z.string().nullable(),
    supplier: z.string().trim().max(200, "Máximo 200 caracteres"),
    document_ref: z.string().trim().max(120, "Máximo 120 caracteres"),
  })
  .superRefine((values, ctx) => {
    if (values.mode === "amount") {
      if (!values.amount || !signed.test(values.amount)) ctx.addIssue({ code: "custom", path: ["amount"], message: "Indique el importe" });
      else if ((values.amount.split(".")[1] ?? "").length > 2) ctx.addIssue({ code: "custom", path: ["amount"], message: "Máximo 2 decimales" });
    } else {
      if (!values.quantity || !unsigned.test(values.quantity)) ctx.addIssue({ code: "custom", path: ["quantity"], message: "Indique la cantidad" });
      if (!values.unit_cost || !unsigned.test(values.unit_cost)) ctx.addIssue({ code: "custom", path: ["unit_cost"], message: "Indique el coste unitario" });
    }
  });
type Values = z.infer<typeof schema>;

const EMPTY: Values = {
  project_id: "", category: "material", description: "", cost_date: "", mode: "amount", amount: null, quantity: null, unit_cost: null, supplier: "", document_ref: "",
};

export type CostDialogState = { mode: "create"; projectId?: string } | { mode: "edit"; cost: ActualCost } | null;

/** Alta y edición de un coste real imputado a una obra. */
export function CostDialog({ state, projects, projectsLoading, onClose }: { state: CostDialogState; projects: Project[]; projectsLoading: boolean; onClose: () => void }) {
  const editing = state?.mode === "edit" ? state.cost : null;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const { reset } = form;
  const { errors } = form.formState;
  const mode = useWatch({ control: form.control, name: "mode" });

  useEffect(() => {
    if (!state) return;
    if (state.mode === "edit") {
      const c = state.cost;
      const byQuantity = c.quantity !== null && c.unit_cost !== null;
      reset({
        project_id: c.project_id, category: c.category, description: c.description, cost_date: c.cost_date,
        mode: byQuantity ? "quantity" : "amount", amount: c.amount, quantity: c.quantity, unit_cost: c.unit_cost,
        supplier: c.supplier ?? "", document_ref: c.document_ref ?? "",
      });
    } else {
      reset({ ...EMPTY, project_id: state.projectId ?? "", cost_date: todayIso() });
    }
  }, [state, reset]);

  const mutation = useApiMutation(
    (values: Values) => {
      const body = {
        project_id: values.project_id,
        resource_id: editing?.resource_id ?? null,
        category: values.category,
        description: values.description,
        cost_date: values.cost_date,
        // Con cantidad × coste unitario, el importe lo calcula y redondea el servidor.
        quantity: values.mode === "quantity" ? values.quantity : null,
        unit_cost: values.mode === "quantity" ? values.unit_cost : null,
        amount: values.mode === "amount" ? values.amount : null,
        supplier: values.supplier || null,
        document_ref: values.document_ref || null,
      };
      return editing ? api.patch<ActualCost>(`/actual-costs/${editing.id}`, body) : api.post<ActualCost>("/actual-costs", body);
    },
    { invalidate: ["/actual-costs", "/reports"], success: editing ? "Coste actualizado" : "Coste registrado", onSuccess: onClose },
  );

  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && !mutation.isPending && onClose()}>
      <DialogContent title={editing ? "Editar coste real" : "Registrar coste real"} description="Coste efectivamente soportado en la obra, sin impuestos." size="md">
        <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
          <DialogBody className="grid gap-4 sm:grid-cols-2">
            <Field label="Obra" error={errors.project_id?.message} className="sm:col-span-2">
              {(field) => (
                <Controller
                  control={form.control}
                  name="project_id"
                  render={({ field: control }) => (
                    <Combobox
                      {...field}
                      value={control.value || null}
                      onChange={(value) => control.onChange(value ?? "")}
                      loading={projectsLoading}
                      placeholder="Seleccionar obra…"
                      searchPlaceholder="Buscar obra…"
                      emptyText="No hay obras"
                      options={projects.map((project) => ({ value: project.id, label: `${project.code} · ${project.name}`, hint: project.client_name ?? undefined }))}
                    />
                  )}
                />
              )}
            </Field>
            <Field label="Categoría">
              {(field) => (
                <Select {...field} {...form.register("category")}>
                  {Object.entries(COST_CATEGORY_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Fecha" error={errors.cost_date?.message}>
              {(field) => <Input type="date" {...field} {...form.register("cost_date")} />}
            </Field>
            <Field label="Descripción" error={errors.description?.message} className="sm:col-span-2">
              {(field) => <Input placeholder="Cuadrilla de encofradores · mes 1" {...field} {...form.register("description")} />}
            </Field>

            <div className="sm:col-span-2">
              <div role="radiogroup" aria-label="Forma de indicar el importe" className="inline-flex rounded-lg border border-line-strong bg-canvas p-0.5">
                {([["amount", "Importe directo"], ["quantity", "Cantidad × coste unitario"]] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={mode === value}
                    onClick={() => form.setValue("mode", value, { shouldValidate: form.formState.isSubmitted })}
                    className={cn("rounded-md px-3 py-1 text-[13px] font-medium transition-colors", mode === value ? "bg-surface text-ink shadow-card" : "text-ink-soft hover:text-ink")}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {mode === "amount" ? (
              <Field label="Importe" error={errors.amount?.message} hint="Use un importe negativo para registrar un abono.">
                {(field) => (
                  <Controller
                    control={form.control}
                    name="amount"
                    render={({ field: control }) => <DecimalInput {...field} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} allowNegative suffix="€" />}
                  />
                )}
              </Field>
            ) : (
              <>
                <Field label="Cantidad" error={errors.quantity?.message}>
                  {(field) => (
                    <Controller
                      control={form.control}
                      name="quantity"
                      render={({ field: control }) => <DecimalInput {...field} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} />}
                    />
                  )}
                </Field>
                <Field label="Coste unitario" error={errors.unit_cost?.message} hint="El importe se calcula al guardar: cantidad × coste unitario.">
                  {(field) => (
                    <Controller
                      control={form.control}
                      name="unit_cost"
                      render={({ field: control }) => <DecimalInput {...field} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix="€" />}
                    />
                  )}
                </Field>
              </>
            )}

            <Field label="Proveedor" optional error={errors.supplier?.message} className={mode === "amount" ? undefined : "sm:col-span-1"}>
              {(field) => <Input {...field} {...form.register("supplier")} />}
            </Field>
            <Field label="Referencia del documento" optional error={errors.document_ref?.message} hint="Nº de factura, albarán o parte.">
              {(field) => <Input {...field} {...form.register("document_ref")} />}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
              Cancelar
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              {editing ? "Guardar" : "Registrar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
