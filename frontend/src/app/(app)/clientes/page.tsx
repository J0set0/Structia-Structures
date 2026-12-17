"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { Building2, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ClientDialog } from "@/components/maestros/client-dialog";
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
import { useApiMutation, useListState, usePage } from "@/lib/hooks";
import type { Client } from "@/lib/types";

export default function ClientsPage() {
  const router = useRouter();
  const { can } = useAuth();
  const canWrite = can("clients.write");
  const list = useListState({ sort: "name" });
  const { data, isLoading, error, refetch } = usePage<Client>("/clients", list.query);
  const [editing, setEditing] = useState<Client | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState<Client | null>(null);

  const remove = useApiMutation(
    async (client: Client) => {
      await api.del(`/clients/${client.id}`);
      // El servidor elimina el cliente o, si tiene histórico, lo desactiva: se comprueba cuál de las dos.
      try {
        await api.get<Client>(`/clients/${client.id}`);
        return "deactivated" as const;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return "deleted" as const;
        throw err;
      }
    },
    {
      invalidate: ["/clients"],
      onSuccess: (result) => {
        if (result === "deleted") toast.success("Cliente eliminado");
        else toast.info("Cliente desactivado", { description: "Tiene presupuestos u obras: se conserva su histórico." });
      },
    },
  );

  const columns = useMemo<ColumnDef<Client, unknown>[]>(() => {
    const cols: ColumnDef<Client, unknown>[] = [
      {
        id: "name",
        header: "Cliente",
        meta: { sortKey: "name", className: "min-w-56" },
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-medium text-ink">
              <span className="truncate">{row.original.name}</span>
              {row.original.is_demo && <DemoBadge />}
              {!row.original.is_active && <Badge tone="outline">Inactivo</Badge>}
            </p>
            {row.original.legal_name && <p className="truncate text-xs text-ink-soft">{row.original.legal_name}</p>}
          </div>
        ),
      },
      { id: "tax_id", header: "NIF", cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{row.original.tax_id ?? "—"}</span> },
      { id: "city", header: "Población", meta: { sortKey: "city" }, cell: ({ row }) => row.original.city ?? "—" },
      { id: "province", header: "Provincia", meta: { sortKey: "province" }, cell: ({ row }) => row.original.province ?? "—" },
      { id: "phone", header: "Teléfono", cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{row.original.phone ?? "—"}</span> },
      { id: "email", header: "Correo", cell: ({ row }) => <span className="text-ink-soft">{row.original.email ?? "—"}</span> },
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

  const filtered = Boolean(list.state.q || list.state.filters.is_active);

  return (
    <PageContainer>
      <PageHeader
        title="Clientes"
        description="Promotoras, constructoras y contratistas a los que se oferta."
        actions={
          canWrite && (
            <Button
              variant="accent"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus /> Nuevo cliente
            </Button>
          )
        }
      />
      <Card>
        <Toolbar>
          <SearchInput value={list.state.q} onChange={list.setSearch} placeholder="Buscar por nombre, NIF o población…" />
          <div className="w-44">
            <Select aria-label="Estado" value={list.state.filters.is_active ?? ""} onChange={(event) => list.setFilter("is_active", event.target.value)}>
              <option value="">Todos</option>
              <option value="true">Activos</option>
              <option value="false">Inactivos</option>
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
          onRowClick={(row) => router.push(`/clientes/${row.id}`)}
          getRowId={(row) => row.id}
          rowClassName={(row) => (row.is_active ? undefined : "opacity-60")}
          empty={{
            icon: Building2,
            title: filtered ? "Ningún cliente coincide con el filtro" : "Todavía no hay clientes",
            description: filtered ? undefined : "Dé de alta el primero o impórtelos desde Excel en «Importar».",
          }}
        />
      </Card>

      <ClientDialog open={dialogOpen} onOpenChange={setDialogOpen} client={editing} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`¿Eliminar «${deleting?.name ?? ""}»?`}
        description="Si el cliente tiene presupuestos u obras no se borra: se desactiva para conservar el histórico."
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
    </PageContainer>
  );
}
