"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import { HardHat, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { optionalDecimalField, optionalIntText } from "@/components/maestros/fields";
import { emptyToNull, FormGrid, ProvinceInput, RowMenu } from "@/components/maestros/kit";
import { Badge, DemoBadge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { PageContainer, PageHeader, SearchInput, Toolbar } from "@/components/ui/page";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatMoney, formatQuantity } from "@/lib/decimal";
import { useAll, useApiMutation, useListState, usePage } from "@/lib/hooks";
import { DIFFICULTY_LABELS, PROJECT_STATUS_LABELS } from "@/lib/meta";
import type { Client, Project, ProjectStatus } from "@/lib/types";

const STATUS_TONES: Record<ProjectStatus, BadgeTone> = {
  prospect: "neutral",
  quoting: "info",
  won: "teal",
  in_progress: "teal",
  finished: "outline",
  lost: "danger",
};

const TYPOLOGIES = ["Residencial", "Oficinas", "Industrial / logístico", "Comercial", "Dotacional", "Aparcamiento", "Obra civil"];

export default function ProjectsPage() {
  const { can } = useAuth();
  const canWrite = can("projects.write");
  const list = useListState({ sort: "-created_at" });
  const { data, isLoading, error, refetch } = usePage<Project>("/projects", list.query);
  const clients = useAll<Client>("/clients", {}, { enabled: can("clients.read") });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState<Project | null>(null);

  const remove = useApiMutation((project: Project) => api.del(`/projects/${project.id}`), {
    invalidate: ["/projects"],
    success: "Obra eliminada",
  });

  const clientOptions = useMemo(
    () => (clients.data ?? []).map((client) => ({ value: client.id, label: client.name, hint: client.city ?? undefined })),
    [clients.data],
  );

  const columns = useMemo<ColumnDef<Project, unknown>[]>(() => {
    const cols: ColumnDef<Project, unknown>[] = [
      {
        id: "name",
        header: "Obra",
        meta: { sortKey: "name", className: "min-w-56" },
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-medium text-ink">
              <span className="truncate">{row.original.name}</span>
              {row.original.is_demo && <DemoBadge />}
            </p>
            <p className="truncate text-xs text-ink-soft">
              {row.original.code}
              {row.original.typology ? ` · ${row.original.typology}` : ""}
            </p>
          </div>
        ),
      },
      { id: "client", header: "Cliente", meta: { sortKey: "client" }, cell: ({ row }) => row.original.client_name ?? "—" },
      {
        id: "province",
        header: "Ubicación",
        meta: { sortKey: "province" },
        cell: ({ row }) => <span className="text-ink-soft">{[row.original.city, row.original.province].filter(Boolean).join(", ") || "—"}</span>,
      },
      {
        id: "surface_m2",
        header: "Superficie",
        meta: { sortKey: "surface_m2", align: "right" },
        cell: ({ row }) => (row.original.surface_m2 ? <span className="whitespace-nowrap">{formatQuantity(row.original.surface_m2)} m²</span> : "—"),
      },
      {
        id: "floors",
        header: "Plantas",
        meta: { align: "right" },
        cell: ({ row }) => {
          const { floors_above: above, floors_below: below } = row.original;
          if (above === null && below === null) return "—";
          return (
            <span className="whitespace-nowrap text-ink-soft" title="Sobre rasante + bajo rasante">
              {above ?? 0}
              {below ? ` + ${below} s.` : ""}
            </span>
          );
        },
      },
      {
        id: "difficulty",
        header: "Dificultad",
        cell: ({ row }) => <span className="text-ink-soft">{row.original.difficulty ? DIFFICULTY_LABELS[row.original.difficulty] : "—"}</span>,
      },
      {
        id: "status",
        header: "Estado",
        meta: { sortKey: "status" },
        cell: ({ row }) => <Badge tone={STATUS_TONES[row.original.status]}>{PROJECT_STATUS_LABELS[row.original.status]}</Badge>,
      },
      {
        id: "contract_amount",
        header: "Contratado",
        meta: { align: "right" },
        cell: ({ row }) => (row.original.contract_amount ? <span className="whitespace-nowrap font-medium">{formatMoney(row.original.contract_amount)}</span> : "—"),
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

  const filtered = Boolean(list.state.q || list.state.filters.status || list.state.filters.client_id);

  return (
    <PageContainer>
      <PageHeader
        title="Obras"
        description="Datos de cada obra: ubicación, superficie, plantas, tipología y dificultad. Alimentan los coeficientes de las tarifas."
        actions={
          canWrite && (
            <Button
              variant="accent"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus /> Nueva obra
            </Button>
          )
        }
      />
      <Card>
        <Toolbar>
          <SearchInput value={list.state.q} onChange={list.setSearch} placeholder="Buscar por obra, código, población o cliente…" />
          <div className="w-44">
            <Select aria-label="Estado" value={list.state.filters.status ?? ""} onChange={(event) => list.setFilter("status", event.target.value)}>
              <option value="">Todos los estados</option>
              {Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          {can("clients.read") && (
            <div className="w-60">
              <Combobox
                value={list.state.filters.client_id || null}
                onChange={(value) => list.setFilter("client_id", value ?? "")}
                options={clientOptions}
                loading={clients.isLoading}
                placeholder="Todos los clientes"
                searchPlaceholder="Buscar cliente…"
                clearable
              />
            </div>
          )}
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
          empty={{
            icon: HardHat,
            title: filtered ? "Ninguna obra coincide con el filtro" : "Todavía no hay obras",
            description: filtered ? undefined : "Las obras también se crean al convertir una oferta aceptada.",
          }}
        />
      </Card>

      <ProjectDialog open={dialogOpen} onOpenChange={setDialogOpen} project={editing} clients={clients.data ?? []} clientsLoading={clients.isLoading} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`¿Eliminar «${deleting?.name ?? ""}»?`}
        description="Solo pueden eliminarse obras sin presupuestos ni costes reales."
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
    </PageContainer>
  );
}

const schema = z
  .object({
    client_id: z.string().min(1, "Seleccione el cliente"),
    code: z.string().max(40),
    name: z.string().trim().min(1, "El nombre es obligatorio").max(200),
    address: z.string(),
    city: z.string().max(120),
    province: z.string().max(80),
    surface_m2: optionalDecimalField,
    floors_above: optionalIntText(200),
    floors_below: optionalIntText(50),
    typology: z.string().max(80),
    difficulty: z.enum(["", "baja", "media", "alta", "muy_alta"]),
    status: z.enum(["prospect", "quoting", "won", "in_progress", "finished", "lost"]),
    start_date: z.string(),
    end_date: z.string(),
    notes: z.string(),
  })
  .refine((v) => !v.start_date || !v.end_date || v.end_date >= v.start_date, { path: ["end_date"], message: "No puede ser anterior al inicio" });
type Values = z.infer<typeof schema>;

const EMPTY: Values = {
  client_id: "", code: "", name: "", address: "", city: "", province: "", surface_m2: null, floors_above: "", floors_below: "",
  typology: "", difficulty: "", status: "prospect", start_date: "", end_date: "", notes: "",
};

function ProjectDialog({
  open, onOpenChange, project, clients, clientsLoading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: Project | null;
  clients: Client[];
  clientsLoading: boolean;
}) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const { errors } = form.formState;

  useEffect(() => {
    if (!open) return;
    form.reset(
      project
        ? {
            client_id: project.client_id, code: project.code, name: project.name, address: project.address ?? "",
            city: project.city ?? "", province: project.province ?? "", surface_m2: project.surface_m2,
            floors_above: project.floors_above?.toString() ?? "", floors_below: project.floors_below?.toString() ?? "",
            typology: project.typology ?? "", difficulty: project.difficulty ?? "", status: project.status,
            start_date: project.start_date ?? "", end_date: project.end_date ?? "", notes: project.notes ?? "",
          }
        : EMPTY,
    );
  }, [open, project, form]);

  // En edición se mantiene el cliente actual aunque esté inactivo.
  const options = useMemo(
    () =>
      clients
        .filter((client) => client.is_active || client.id === project?.client_id)
        .map((client) => ({ value: client.id, label: client.name, hint: [client.city, client.province].filter(Boolean).join(", ") || undefined })),
    [clients, project],
  );

  const save = useApiMutation(
    (values: Values) => {
      const body = {
        ...emptyToNull(values),
        floors_above: values.floors_above === "" ? null : Number(values.floors_above),
        floors_below: values.floors_below === "" ? null : Number(values.floors_below),
      };
      return project ? api.patch<Project>(`/projects/${project.id}`, body) : api.post<Project>("/projects", body);
    },
    { invalidate: ["/projects", "/clients"], success: project ? "Obra actualizada" : "Obra creada", onSuccess: () => onOpenChange(false) },
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={project ? "Editar obra" : "Nueva obra"} size="lg">
        <form onSubmit={form.handleSubmit((values) => save.mutate(values))} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="space-y-4">
            <FormGrid>
              <Field label="Nombre de la obra" error={errors.name?.message} className="sm:col-span-2">
                {(field) => <Input autoFocus {...field} {...form.register("name")} />}
              </Field>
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
                        options={options}
                        loading={clientsLoading}
                        placeholder="Seleccionar cliente…"
                        searchPlaceholder="Buscar cliente…"
                      />
                    )}
                  />
                )}
              </Field>
              <Field label="Código" optional hint="Si se deja vacío se genera automáticamente." error={errors.code?.message}>
                {(field) => <Input {...field} {...form.register("code")} />}
              </Field>
              <Field label="Dirección" optional className="sm:col-span-2">
                {(field) => <Input {...field} {...form.register("address")} />}
              </Field>
              <Field label="Población" optional error={errors.city?.message}>
                {(field) => <Input {...field} {...form.register("city")} />}
              </Field>
              <Field label="Provincia" optional hint="Determina la tarifa por provincia y el coeficiente de ubicación." error={errors.province?.message}>
                {(field) => <ProvinceInput {...field} {...form.register("province")} />}
              </Field>
            </FormGrid>

            <div className="grid gap-4 sm:grid-cols-4">
              <Field label="Superficie" optional error={errors.surface_m2?.message} className="sm:col-span-2">
                {(field) => (
                  <Controller
                    control={form.control}
                    name="surface_m2"
                    render={({ field: control }) => (
                      <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix="m²" />
                    )}
                  />
                )}
              </Field>
              <Field label="Plantas sobre rasante" optional error={errors.floors_above?.message}>
                {(field) => <Input inputMode="numeric" className="num text-right" {...field} {...form.register("floors_above")} />}
              </Field>
              <Field label="Plantas bajo rasante" optional error={errors.floors_below?.message}>
                {(field) => <Input inputMode="numeric" className="num text-right" {...field} {...form.register("floors_below")} />}
              </Field>
            </div>

            <FormGrid>
              <Field label="Tipología" optional error={errors.typology?.message}>
                {(field) => (
                  <>
                    <Input list="structia-tipologias" autoComplete="off" {...field} {...form.register("typology")} />
                    <datalist id="structia-tipologias">
                      {TYPOLOGIES.map((typology) => (
                        <option key={typology} value={typology} />
                      ))}
                    </datalist>
                  </>
                )}
              </Field>
              <Field label="Dificultad" optional>
                {(field) => (
                  <Select {...field} {...form.register("difficulty")}>
                    <option value="">Sin definir</option>
                    {Object.entries(DIFFICULTY_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Estado">
                {(field) => (
                  <Select {...field} {...form.register("status")}>
                    {Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Inicio" optional>
                  {(field) => <Input type="date" {...field} {...form.register("start_date")} />}
                </Field>
                <Field label="Fin" optional error={errors.end_date?.message}>
                  {(field) => <Input type="date" {...field} {...form.register("end_date")} />}
                </Field>
              </div>
              <Field label="Notas" optional className="sm:col-span-2">
                {(field) => <Textarea rows={3} {...field} {...form.register("notes")} />}
              </Field>
            </FormGrid>
            {project?.contract_amount && (
              <p className="rounded-lg bg-teal-soft px-3 py-2 text-[13px] text-teal-dark">
                Importe contratado: <span className="num font-semibold">{formatMoney(project.contract_amount)}</span> (según la oferta aceptada).
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              {project ? "Guardar cambios" : "Crear obra"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
