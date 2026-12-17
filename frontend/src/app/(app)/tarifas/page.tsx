"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { CalendarPlus, Pencil, Plus, SearchCheck, Tags, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { RowMenu } from "@/components/maestros/kit";
import { TariffCreateDialog, TariffEditDialog, TariffReviseDialog } from "@/components/maestros/tariff-dialogs";
import { TariffResolveDialog } from "@/components/maestros/tariff-resolve";
import { TariffRulesTab } from "@/components/maestros/tariff-rules";
import { Badge, DemoBadge, PendingBadge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Select } from "@/components/ui/input";
import { PageContainer, PageHeader, SearchInput, Toolbar } from "@/components/ui/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { formatUnitPrice } from "@/lib/decimal";
import { useApiMutation, useListState, usePage } from "@/lib/hooks";
import { SCOPE_LABELS, UNIT_LABELS } from "@/lib/meta";
import type { Tariff } from "@/lib/types";

const VALIDITY: Record<Tariff["validity"], { label: string; tone: BadgeTone }> = {
  vigente: { label: "Vigente", tone: "teal" },
  caducada: { label: "Caducada", tone: "outline" },
  futura: { label: "Futura", tone: "info" },
};

export default function TariffsPage() {
  const { can } = useAuth();
  const canWrite = can("tariffs.write");
  const [tab, setTab] = useState("tarifas");
  const [createOpen, setCreateOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);

  return (
    <PageContainer>
      <PageHeader
        title="Tarifas"
        description="Precios base de venta por partida, con su vigencia, y coeficientes de ajuste por superficie, plantas, dificultad y ubicación."
        actions={
          <>
            <Button variant="outline" onClick={() => setResolveOpen(true)}>
              <SearchCheck /> Comprobar tarifa aplicable
            </Button>
            {canWrite && tab === "tarifas" && (
              <Button variant="accent" onClick={() => setCreateOpen(true)}>
                <Plus /> Nueva tarifa
              </Button>
            )}
          </>
        }
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="tarifas">Tarifas</TabsTrigger>
          <TabsTrigger value="coeficientes">Coeficientes</TabsTrigger>
        </TabsList>
        <TabsContent value="tarifas">
          <TariffsTab />
        </TabsContent>
        <TabsContent value="coeficientes">
          <TariffRulesTab />
        </TabsContent>
      </Tabs>
      <TariffCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
      <TariffResolveDialog open={resolveOpen} onOpenChange={setResolveOpen} />
    </PageContainer>
  );
}

function TariffsTab() {
  const { can } = useAuth();
  const canWrite = can("tariffs.write");
  const showCosts = can("costs.view");
  const list = useListState({ sort: "code", filters: { validity: "vigente" } });
  const { data, isLoading, error, refetch } = usePage<Tariff>("/tariffs", list.query);
  const [editing, setEditing] = useState<Tariff | null>(null);
  const [revising, setRevising] = useState<Tariff | null>(null);
  const [deleting, setDeleting] = useState<Tariff | null>(null);

  const remove = useApiMutation((tariff: Tariff) => api.del(`/tariffs/${tariff.id}`), { invalidate: ["/tariffs"], success: "Tarifa eliminada" });

  const columns = useMemo<ColumnDef<Tariff, unknown>[]>(() => {
    const cols: ColumnDef<Tariff, unknown>[] = [
      {
        id: "code",
        header: "Partida",
        meta: { sortKey: "code", className: "min-w-64" },
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-ink">
              <span className="font-medium">{row.original.catalog_code}</span>
              <span>{row.original.catalog_name}</span>
              {row.original.is_demo && <DemoBadge />}
              {row.original.pending_validation && <PendingBadge />}
            </p>
            <p className="truncate text-xs text-ink-faint">{row.original.name}</p>
          </div>
        ),
      },
      {
        id: "scope",
        header: "Ámbito",
        meta: { sortKey: "scope" },
        cell: ({ row }) => {
          const t = row.original;
          const target = t.scope === "province" ? t.province : t.scope === "client" ? t.client_name : t.scope === "project" ? t.project_name : null;
          return (
            <div>
              <p>{SCOPE_LABELS[t.scope]}</p>
              {target && <p className="text-xs text-ink-soft">{target}</p>}
            </div>
          );
        },
      },
      {
        id: "base_price",
        header: "Precio base",
        meta: { sortKey: "base_price", align: "right" },
        cell: ({ row }) => (
          <span className="whitespace-nowrap font-medium">
            {formatUnitPrice(row.original.base_price)}
            {row.original.unit && <span className="font-normal text-ink-faint"> /{UNIT_LABELS[row.original.unit]}</span>}
          </span>
        ),
      },
    ];
    if (showCosts) {
      cols.push({
        id: "estimated_cost",
        header: "Coste estimado",
        meta: { align: "right" },
        cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{row.original.estimated_cost ? formatUnitPrice(row.original.estimated_cost) : "—"}</span>,
      });
    }
    cols.push(
      {
        id: "valid_from",
        header: "Vigencia",
        meta: { sortKey: "valid_from" },
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-ink-soft">
            {formatDate(row.original.valid_from)} – {row.original.valid_to ? formatDate(row.original.valid_to) : "sin fin"}
          </span>
        ),
      },
      {
        id: "validity",
        header: "Estado",
        cell: ({ row }) => (
          <span className="flex items-center gap-1.5">
            <Badge tone={VALIDITY[row.original.validity].tone}>{VALIDITY[row.original.validity].label}</Badge>
            {row.original.superseded_by_id && <Badge tone="neutral" title="Sustituida por una vigencia posterior">Sustituida</Badge>}
          </span>
        ),
      },
    );
    if (canWrite) {
      cols.push({
        id: "actions",
        header: "",
        meta: { align: "right", className: "w-12" },
        cell: ({ row }) => (
          <RowMenu label={`Acciones de la tarifa ${row.original.catalog_code ?? ""}`}>
            <DropdownMenuItem onSelect={() => setRevising(row.original)}>
              <CalendarPlus /> Nueva vigencia
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setEditing(row.original)}>
              <Pencil /> Editar
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => setDeleting(row.original)}>
              <Trash2 /> Eliminar
            </DropdownMenuItem>
          </RowMenu>
        ),
      });
    }
    return cols;
  }, [canWrite, showCosts]);

  const { q, filters } = list.state;
  const filtered = Boolean(q || filters.scope || filters.validity || filters.pending_validation);

  return (
    <Card>
      <Toolbar>
        <SearchInput value={q} onChange={list.setSearch} placeholder="Buscar por partida, cliente o provincia…" />
        <div className="w-44">
          <Select aria-label="Vigencia" value={filters.validity ?? ""} onChange={(event) => list.setFilter("validity", event.target.value)}>
            <option value="">Todo el historial</option>
            <option value="vigente">Vigentes</option>
            <option value="caducada">Caducadas</option>
            <option value="futura">Futuras</option>
          </Select>
        </div>
        <div className="w-44">
          <Select aria-label="Ámbito" value={filters.scope ?? ""} onChange={(event) => list.setFilter("scope", event.target.value)}>
            <option value="">Todos los ámbitos</option>
            {Object.entries(SCOPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-52">
          <Select aria-label="Validación" value={filters.pending_validation ?? ""} onChange={(event) => list.setFilter("pending_validation", event.target.value)}>
            <option value="">Validadas y pendientes</option>
            <option value="true">Pendientes de validar</option>
            <option value="false">Validadas</option>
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
        getRowId={(row) => row.id}
        rowClassName={(row) => (row.validity === "caducada" ? "opacity-70" : undefined)}
        empty={{
          icon: Tags,
          title: filtered ? "Ninguna tarifa coincide con el filtro" : "Todavía no hay tarifas",
          description: filtered
            ? "Pruebe con «Todo el historial» para ver también las caducadas y las futuras."
            : "Sin tarifa, las partidas llegan al presupuesto sin precio y el sistema lo advierte: nunca se inventa uno.",
        }}
      />

      <TariffEditDialog
        tariff={editing}
        onOpenChange={(open) => !open && setEditing(null)}
        onRevise={(tariff) => {
          setEditing(null);
          setRevising(tariff);
        }}
      />
      <TariffReviseDialog tariff={revising} onOpenChange={(open) => !open && setRevising(null)} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="¿Eliminar esta tarifa?"
        description={
          <>
            {deleting?.catalog_code} · {deleting?.catalog_name} ({deleting ? formatUnitPrice(deleting.base_price) : ""}). Solo pueden eliminarse tarifas que
            ningún presupuesto haya usado; las demás forman parte del historial y solo se puede cerrar su vigencia.
          </>
        }
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
    </Card>
  );
}
