"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { Layers, ListTree, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { CatalogItemDialog, DecompositionDialog } from "@/components/maestros/catalog-dialogs";
import { RowMenu } from "@/components/maestros/kit";
import { Badge, DemoBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Select } from "@/components/ui/input";
import { PageContainer, PageHeader, SearchInput, Toolbar } from "@/components/ui/page";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatMoney } from "@/lib/decimal";
import { useApiMutation, useGet, useListState, usePage } from "@/lib/hooks";
import { UNIT_LABELS } from "@/lib/meta";
import type { CatalogItem } from "@/lib/types";

export default function CatalogPage() {
  const { can } = useAuth();
  const canWrite = can("catalog.write");
  const showCosts = can("costs.view");
  const list = useListState({ sort: "code" });
  const { data, isLoading, error, refetch } = usePage<CatalogItem>("/catalog", list.query);
  const categories = useGet<string[]>("/catalog/categories");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [deleting, setDeleting] = useState<CatalogItem | null>(null);
  const [decomposing, setDecomposing] = useState<string | null>(null);

  const remove = useApiMutation(
    async (item: CatalogItem) => {
      await api.del(`/catalog/${item.id}`);
      try {
        await api.get<CatalogItem>(`/catalog/${item.id}`);
        return "deactivated" as const;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return "deleted" as const;
        throw err;
      }
    },
    {
      invalidate: ["/catalog"],
      onSuccess: (result) => {
        if (result === "deleted") toast.success("Partida eliminada");
        else toast.info("Partida desactivada", { description: "Tiene tarifas o presupuestos asociados: se conserva." });
      },
    },
  );

  const columns = useMemo<ColumnDef<CatalogItem, unknown>[]>(() => {
    const cols: ColumnDef<CatalogItem, unknown>[] = [
      { id: "code", header: "Código", meta: { sortKey: "code" }, cell: ({ row }) => <span className="whitespace-nowrap font-medium">{row.original.code}</span> },
      {
        id: "name",
        header: "Partida",
        meta: { sortKey: "name", className: "min-w-64" },
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-ink">
              <span>{row.original.name}</span>
              {row.original.is_demo && <DemoBadge />}
              {row.original.is_subcontract && <Badge tone="info">Subcontrata</Badge>}
              {!row.original.is_active && <Badge tone="outline">Inactiva</Badge>}
            </p>
            {row.original.covers_codes?.length > 0 && (
              <p className="mt-0.5 text-xs text-ink-faint" title="Trabajos ya incluidos en el precio de esta partida">
                Incluye: {row.original.covers_codes.join(", ")}
              </p>
            )}
          </div>
        ),
      },
      { id: "category", header: "Categoría", meta: { sortKey: "category" }, cell: ({ row }) => <span className="text-ink-soft">{row.original.category}</span> },
      { id: "unit", header: "Ud.", cell: ({ row }) => <span className="text-ink-soft">{UNIT_LABELS[row.original.unit]}</span> },
      {
        id: "resources_count",
        header: "Recursos",
        meta: { align: "right" },
        cell: ({ row }) => (row.original.resources_count ? row.original.resources_count : <span className="text-ink-faint">Sin descomposición</span>),
      },
    ];
    if (showCosts) {
      cols.push({
        id: "unit_cost",
        header: "Coste / ud.",
        meta: { align: "right" },
        cell: ({ row }) => (row.original.unit_cost ? <span className="whitespace-nowrap font-medium">{formatMoney(row.original.unit_cost)}</span> : "—"),
      });
    }
    cols.push({
      id: "actions",
      header: "",
      meta: { align: "right", className: "w-12" },
      cell: ({ row }) => (
        <RowMenu label={`Acciones de ${row.original.name}`}>
          <DropdownMenuItem onSelect={() => setDecomposing(row.original.id)}>
            <ListTree /> Descomposición
          </DropdownMenuItem>
          {canWrite && (
            <>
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
            </>
          )}
        </RowMenu>
      ),
    });
    return cols;
  }, [canWrite, showCosts]);

  const filtered = Boolean(list.state.q || list.state.filters.category || list.state.filters.is_active);

  return (
    <PageContainer>
      <PageHeader
        title="Catálogo de partidas"
        description="Trabajos estándar de estructura con su unidad y su descomposición en recursos. Los precios de venta se definen en «Tarifas»."
        actions={
          canWrite && (
            <Button
              variant="accent"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus /> Nueva partida
            </Button>
          )
        }
      />
      <Card>
        <Toolbar>
          <SearchInput value={list.state.q} onChange={list.setSearch} placeholder="Buscar por código, nombre o categoría…" />
          <div className="w-56">
            <Select aria-label="Categoría" value={list.state.filters.category ?? ""} onChange={(event) => list.setFilter("category", event.target.value)}>
              <option value="">Todas las categorías</option>
              {(categories.data ?? []).map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-36">
            <Select aria-label="Estado" value={list.state.filters.is_active ?? ""} onChange={(event) => list.setFilter("is_active", event.target.value)}>
              <option value="">Todas</option>
              <option value="true">Activas</option>
              <option value="false">Inactivas</option>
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
          onRowClick={(row) => setDecomposing(row.id)}
          getRowId={(row) => row.id}
          rowClassName={(row) => (row.is_active ? undefined : "opacity-60")}
          empty={{
            icon: Layers,
            title: filtered ? "Ninguna partida coincide con el filtro" : "El catálogo está vacío",
            description: filtered ? undefined : "Cree las partidas estándar o impórtelas desde Excel en «Importar».",
          }}
        />
      </Card>

      <CatalogItemDialog open={dialogOpen} onOpenChange={setDialogOpen} item={editing} categories={categories.data ?? []} />
      <DecompositionDialog itemId={decomposing} onOpenChange={(open) => !open && setDecomposing(null)} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`¿Eliminar «${deleting?.name ?? ""}»?`}
        description="Si la partida tiene tarifas o se ha usado en presupuestos no se borra: se desactiva."
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
    </PageContainer>
  );
}
