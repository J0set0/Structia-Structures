"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import { Boxes, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { requiredDecimal } from "@/components/maestros/fields";
import { CheckField, emptyToNull, FormGrid, RowMenu } from "@/components/maestros/kit";
import { Badge, DemoBadge, PendingBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { PageContainer, PageHeader, SearchInput, Toolbar } from "@/components/ui/page";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { formatUnitPrice } from "@/lib/decimal";
import { useApiMutation, useListState, usePage } from "@/lib/hooks";
import { RESOURCE_TYPE_LABELS, UNIT_LABELS } from "@/lib/meta";
import type { Resource } from "@/lib/types";

const TYPES = ["material", "labor", "machinery", "consumable", "transport", "subcontract"] as const;
const UNITS = ["m2", "m3", "kg", "ml", "ud", "h"] as const;

export default function ResourcesPage() {
  const { can } = useAuth();
  const canWrite = can("resources.write");
  const list = useListState({ sort: "code" });
  const { data, isLoading, error, refetch } = usePage<Resource>("/resources", list.query);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Resource | null>(null);
  const [deleting, setDeleting] = useState<Resource | null>(null);

  const remove = useApiMutation(
    async (resource: Resource) => {
      await api.del(`/resources/${resource.id}`);
      try {
        await api.get<Resource>(`/resources/${resource.id}`);
        return "deactivated" as const;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return "deleted" as const;
        throw err;
      }
    },
    {
      invalidate: ["/resources"],
      onSuccess: (result) => {
        if (result === "deleted") toast.success("Recurso eliminado");
        else toast.info("Recurso desactivado", { description: "Está en uso en partidas o presupuestos: se conserva." });
      },
    },
  );

  const columns = useMemo<ColumnDef<Resource, unknown>[]>(() => {
    const cols: ColumnDef<Resource, unknown>[] = [
      { id: "code", header: "Código", meta: { sortKey: "code" }, cell: ({ row }) => <span className="whitespace-nowrap font-medium">{row.original.code}</span> },
      {
        id: "name",
        header: "Recurso",
        meta: { sortKey: "name", className: "min-w-56" },
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-ink">
              <span>{row.original.name}</span>
              {row.original.is_demo && <DemoBadge />}
              {row.original.pending_validation && <PendingBadge />}
              {!row.original.is_active && <Badge tone="outline">Inactivo</Badge>}
            </p>
            {row.original.supplier && <p className="truncate text-xs text-ink-soft">{row.original.supplier}</p>}
          </div>
        ),
      },
      { id: "type", header: "Tipo", meta: { sortKey: "type" }, cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{RESOURCE_TYPE_LABELS[row.original.type]}</span> },
      { id: "unit", header: "Ud.", cell: ({ row }) => <span className="text-ink-soft">{UNIT_LABELS[row.original.unit]}</span> },
      {
        id: "unit_cost",
        header: "Coste unitario",
        meta: { sortKey: "unit_cost", align: "right" },
        cell: ({ row }) => <span className="whitespace-nowrap font-medium">{formatUnitPrice(row.original.unit_cost)}</span>,
      },
      {
        id: "cost_updated_on",
        header: "Coste actualizado",
        cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{formatDate(row.original.cost_updated_on)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        id: "actions",
        header: "",
        meta: { align: "right", className: "w-12" },
        cell: ({ row }) => (
          <RowMenu label={`Acciones de ${row.original.name}`}>
            <DropdownMenuItem
              onSelect={() => {
                setEditing(row.original);
                setDialogOpen(true);
              }}
            >
              <Pencil /> Editar
            </DropdownMenuItem>
            <DropdownMenuItem destructive onSelect={() => setDeleting(row.original)}>
              <Trash2 /> Eliminar
            </DropdownMenuItem>
          </RowMenu>
        ),
      });
    }
    return cols;
  }, [canWrite]);

  const filtered = Boolean(list.state.q || list.state.filters.type || list.state.filters.pending_validation);

  return (
    <PageContainer>
      <PageHeader
        title="Recursos y materiales"
        description="Materiales, mano de obra, maquinaria, consumibles, transportes y subcontratas con su coste unitario. Información confidencial."
        actions={
          canWrite && (
            <Button
              variant="accent"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus /> Nuevo recurso
            </Button>
          )
        }
      />
      <Card>
        <Toolbar>
          <SearchInput value={list.state.q} onChange={list.setSearch} placeholder="Buscar por código, nombre o proveedor…" />
          <div className="w-44">
            <Select aria-label="Tipo de recurso" value={list.state.filters.type ?? ""} onChange={(event) => list.setFilter("type", event.target.value)}>
              <option value="">Todos los tipos</option>
              {TYPES.map((type) => (
                <option key={type} value={type}>
                  {RESOURCE_TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-52">
            <Select
              aria-label="Validación"
              value={list.state.filters.pending_validation ?? ""}
              onChange={(event) => list.setFilter("pending_validation", event.target.value)}
            >
              <option value="">Validados y pendientes</option>
              <option value="true">Pendientes de validar</option>
              <option value="false">Validados</option>
            </Select>
          </div>
        </Toolbar>
        <DataTable
          columns={columns}
          data={data?.data}
          meta={data?.meta}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => void refetch()}
          sort={list.state.sort}
          onSortChange={list.setSort}
          onPageChange={list.setPage}
          onRowClick={
            canWrite
              ? (row) => {
                  setEditing(row);
                  setDialogOpen(true);
                }
              : undefined
          }
          getRowId={(row) => row.id}
          rowClassName={(row) => (row.is_active ? undefined : "opacity-60")}
          empty={{
            icon: Boxes,
            title: filtered ? "Ningún recurso coincide con el filtro" : "Todavía no hay recursos",
            description: filtered ? undefined : "Dé de alta los recursos con su coste real o impórtelos desde Excel en «Importar».",
          }}
        />
      </Card>

      <ResourceDialog open={dialogOpen} onOpenChange={setDialogOpen} resource={editing} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`¿Eliminar «${deleting?.name ?? ""}»?`}
        description="Si el recurso se usa en alguna descomposición o presupuesto no se borra: se desactiva."
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
    </PageContainer>
  );
}

const schema = z.object({
  code: z.string().trim().min(1, "El código es obligatorio").max(40),
  name: z.string().trim().min(1, "El nombre es obligatorio").max(200),
  type: z.enum(TYPES),
  unit: z.enum(UNITS),
  unit_cost: requiredDecimal("Indique el coste unitario"),
  supplier: z.string().max(200),
  notes: z.string(),
  pending_validation: z.boolean(),
  is_active: z.boolean(),
});
type Values = z.infer<typeof schema>;

const EMPTY: Values = {
  code: "", name: "", type: "material", unit: "ud", unit_cost: null, supplier: "", notes: "", pending_validation: true, is_active: true,
};

function ResourceDialog({ open, onOpenChange, resource }: { open: boolean; onOpenChange: (open: boolean) => void; resource: Resource | null }) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const { errors } = form.formState;

  useEffect(() => {
    if (!open) return;
    form.reset(
      resource
        ? {
            code: resource.code, name: resource.name, type: resource.type, unit: resource.unit, unit_cost: resource.unit_cost,
            supplier: resource.supplier ?? "", notes: resource.notes ?? "", pending_validation: resource.pending_validation,
            is_active: resource.is_active,
          }
        : EMPTY,
    );
  }, [open, resource, form]);

  const save = useApiMutation(
    (values: Values) => {
      const body = emptyToNull(values);
      return resource ? api.patch<Resource>(`/resources/${resource.id}`, body) : api.post<Resource>("/resources", body);
    },
    { invalidate: ["/resources", "/catalog"], success: resource ? "Recurso actualizado" : "Recurso creado", onSuccess: () => onOpenChange(false) },
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={resource ? "Editar recurso" : "Nuevo recurso"}
        description={resource ? "Cambiar el coste no altera los presupuestos existentes: cada partida conserva su copia." : undefined}
        size="lg"
      >
        <form onSubmit={form.handleSubmit((values) => save.mutate(values))} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
              <Field label="Código" error={errors.code?.message}>
                {(field) => <Input autoFocus {...field} {...form.register("code")} />}
              </Field>
              <Field label="Nombre" error={errors.name?.message}>
                {(field) => <Input {...field} {...form.register("name")} />}
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Tipo">
                {(field) => (
                  <Select {...field} {...form.register("type")}>
                    {TYPES.map((type) => (
                      <option key={type} value={type}>
                        {RESOURCE_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Unidad">
                {(field) => (
                  <Select {...field} {...form.register("unit")}>
                    {UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {UNIT_LABELS[unit]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Coste unitario" error={errors.unit_cost?.message}>
                {(field) => (
                  <Controller
                    control={form.control}
                    name="unit_cost"
                    render={({ field: control }) => (
                      <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix="€" />
                    )}
                  />
                )}
              </Field>
            </div>
            <FormGrid>
              <Field label="Proveedor" optional error={errors.supplier?.message} className="sm:col-span-2">
                {(field) => <Input {...field} {...form.register("supplier")} />}
              </Field>
              <Field label="Notas" optional className="sm:col-span-2">
                {(field) => <Textarea rows={2} {...field} {...form.register("notes")} />}
              </Field>
            </FormGrid>
            <div className="grid gap-3 sm:grid-cols-2">
              <Controller
                control={form.control}
                name="pending_validation"
                render={({ field }) => (
                  <CheckField
                    label="Coste pendiente de validar"
                    hint="Márquelo mientras el coste sea orientativo. Los presupuestos que lo usen lo advertirán."
                    checked={field.value}
                    onChange={field.onChange}
                  />
                )}
              />
              <Controller
                control={form.control}
                name="is_active"
                render={({ field }) => <CheckField label="Recurso activo" hint="Los inactivos no se ofrecen en nuevas descomposiciones." checked={field.value} onChange={field.onChange} />}
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              {resource ? "Guardar cambios" : "Crear recurso"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
