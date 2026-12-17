"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { EllipsisVertical, Pencil, Plus, Receipt, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { COST_CATEGORY_LABELS, CostDialog, type CostDialogState } from "@/components/comercial/cost-dialog";
import { sumMoney } from "@/components/comercial/money";
import { isForbidden, NoAccess } from "@/components/comercial/no-access";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/feedback";
import { Select } from "@/components/ui/input";
import { PageContainer, PageHeader, SearchInput, Toolbar } from "@/components/ui/page";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { decimalSign, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/decimal";
import { useAll, useApiMutation, useListState, usePage } from "@/lib/hooks";
import type { ActualCost, Project } from "@/lib/types";

export default function ActualCostsPage() {
  const { can } = useAuth();
  const canWrite = can("actual_costs.write");
  const list = useListState({ sort: "-cost_date", filters: { project_id: "", category: "" } });
  const { data, isLoading, error, refetch } = usePage<ActualCost>("/actual-costs", list.query);
  const projects = useAll<Project>("/projects", { sort: "code" }, { enabled: can("projects.read") });
  // El listado va paginado y la API no devuelve el total: se recorren todas las filas del filtro para sumarlas.
  const filterQuery = { q: list.state.q, ...list.state.filters };
  const all = useAll<ActualCost>("/actual-costs", filterQuery, { enabled: !error });
  const total = useMemo(() => (all.data ? sumMoney(all.data.map((cost) => cost.amount)) : null), [all.data]);

  const [dialog, setDialog] = useState<CostDialogState>(null);
  const [deleting, setDeleting] = useState<ActualCost | null>(null);
  const remove = useApiMutation((id: string) => api.del(`/actual-costs/${id}`), { invalidate: ["/actual-costs", "/reports"], success: "Coste eliminado" });

  const columns = useMemo<ColumnDef<ActualCost, unknown>[]>(() => {
    const cols: ColumnDef<ActualCost, unknown>[] = [
      { id: "cost_date", header: "Fecha", meta: { sortKey: "cost_date" }, cell: ({ row }) => <span className="num whitespace-nowrap text-ink-soft">{formatDate(row.original.cost_date)}</span> },
      { id: "project", header: "Obra", cell: ({ row }) => <span className="block max-w-56 truncate">{row.original.project_name ?? "—"}</span> },
      { id: "category", header: "Categoría", meta: { sortKey: "category" }, cell: ({ row }) => <Badge tone="neutral">{COST_CATEGORY_LABELS[row.original.category] ?? row.original.category}</Badge> },
      {
        id: "description",
        header: "Descripción",
        meta: { className: "min-w-56" },
        cell: ({ row }) => (
          <div className="min-w-0 max-w-sm">
            <p className="truncate font-medium text-ink">{row.original.description}</p>
            {(row.original.supplier || row.original.document_ref) && (
              <p className="truncate text-xs text-ink-soft">{[row.original.supplier, row.original.document_ref].filter(Boolean).join(" · ")}</p>
            )}
          </div>
        ),
      },
      {
        id: "quantity",
        header: "Cantidad × coste",
        meta: { align: "right" },
        cell: ({ row }) =>
          row.original.quantity !== null && row.original.unit_cost !== null ? (
            <span className="whitespace-nowrap text-ink-soft">
              {formatQuantity(row.original.quantity)} × {formatUnitPrice(row.original.unit_cost)}
            </span>
          ) : (
            <span className="text-ink-faint">—</span>
          ),
      },
      {
        id: "amount",
        header: "Importe",
        meta: { align: "right", sortKey: "amount" },
        cell: ({ row }) => (
          <span className={decimalSign(row.original.amount) < 0 ? "whitespace-nowrap font-medium text-teal-dark" : "whitespace-nowrap font-medium"}>
            {formatMoney(row.original.amount)}
            {decimalSign(row.original.amount) < 0 && <span className="sr-only"> (abono)</span>}
          </span>
        ),
      },
    ];
    if (canWrite) {
      cols.push({
        id: "actions",
        header: () => <span className="sr-only">Acciones</span>,
        meta: { align: "right" },
        cell: ({ row }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Acciones de «${row.original.description}»`}>
                <EllipsisVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => setDialog({ mode: "edit", cost: row.original })}>
                <Pencil /> Editar
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => setDeleting(row.original)}>
                <Trash2 /> Eliminar
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      });
    }
    return cols;
  }, [canWrite]);

  const filtered = Boolean(list.state.q || list.state.filters.project_id || list.state.filters.category);
  const projectOptions = useMemo(
    () => (projects.data ?? []).map((project) => ({ value: project.id, label: `${project.code} · ${project.name}`, hint: project.client_name ?? undefined })),
    [projects.data],
  );

  return (
    <PageContainer>
      <PageHeader
        title="Costes reales"
        description="Costes soportados en cada obra, para compararlos con el coste previsto en la oferta."
        actions={
          canWrite && (
            <Button variant="accent" onClick={() => setDialog({ mode: "create", projectId: list.state.filters.project_id || undefined })}>
              <Plus /> Registrar coste
            </Button>
          )
        }
      />
      <Card>
        {error && isForbidden(error) ? (
          <NoAccess description="Su rol no permite consultar los costes reales de las obras." />
        ) : (
          <>
            <Toolbar>
              <SearchInput value={list.state.q} onChange={list.setSearch} placeholder="Buscar por descripción, proveedor o documento…" />
              {can("projects.read") && (
                <div className="w-64">
                  <Combobox
                    value={list.state.filters.project_id || null}
                    onChange={(value) => list.setFilter("project_id", value ?? "")}
                    options={projectOptions}
                    loading={projects.isLoading}
                    clearable
                    placeholder="Todas las obras"
                    searchPlaceholder="Buscar obra…"
                  />
                </div>
              )}
              <div className="w-48">
                <Select aria-label="Categoría" value={list.state.filters.category ?? ""} onChange={(event) => list.setFilter("category", event.target.value)}>
                  <option value="">Todas las categorías</option>
                  {Object.entries(COST_CATEGORY_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="ml-auto text-right" aria-live="polite">
                <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">{filtered ? "Total del filtro" : "Total"}</p>
                <p className="num text-sm font-semibold text-ink">{total !== null ? formatMoney(total) : all.isLoading ? <Spinner className="ml-auto" /> : "—"}</p>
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
              getRowId={(row) => row.id}
              empty={{
                icon: Receipt,
                title: filtered ? "Ningún coste coincide con el filtro" : "Todavía no hay costes reales",
                description: filtered ? undefined : "Registre facturas, partes y nóminas imputables a cada obra para analizar su rentabilidad real.",
              }}
            />
          </>
        )}
      </Card>

      <CostDialog state={dialog} projects={projects.data ?? []} projectsLoading={projects.isLoading} onClose={() => setDialog(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Eliminar coste real"
        description={deleting ? `Se eliminará «${deleting.description}» (${formatMoney(deleting.amount)}). La rentabilidad de la obra se recalculará.` : undefined}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (deleting ? remove.mutateAsync(deleting.id) : undefined)}
      />
    </PageContainer>
  );
}
