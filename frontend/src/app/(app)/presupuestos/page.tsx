"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { FileText, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";

import { Badge, DemoBadge, QuoteStatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Select } from "@/components/ui/input";
import { PageContainer, PageHeader, SearchInput, Toolbar } from "@/components/ui/page";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { formatMoney, formatPercent } from "@/lib/decimal";
import { useListState, usePage } from "@/lib/hooks";
import { QUOTE_STATUS_LABELS, VERSION_STATUS_LABELS } from "@/lib/meta";
import type { QuoteRow } from "@/lib/types";

export default function QuotesPage() {
  const router = useRouter();
  const { can } = useAuth();
  const list = useListState({ sort: "-updated_at" });
  const { data, isLoading, error, refetch } = usePage<QuoteRow>("/quotes", list.query);
  const showMargin = can("costs.view");

  const columns = useMemo<ColumnDef<QuoteRow, unknown>[]>(() => {
    const cols: ColumnDef<QuoteRow, unknown>[] = [
      {
        id: "number",
        header: "Nº",
        meta: { sortKey: "number" },
        cell: ({ row }) => (
          <div className="whitespace-nowrap">
            <p className="flex items-center gap-2 font-medium">
              {row.original.number}
              {row.original.is_demo && <DemoBadge />}
            </p>
            {row.original.version_number && (
              <p className="text-xs text-ink-faint">
                v{row.original.version_number} · {VERSION_STATUS_LABELS[row.original.version_status ?? ""] ?? row.original.version_status}
              </p>
            )}
          </div>
        ),
      },
      {
        id: "title",
        header: "Presupuesto",
        meta: { sortKey: "title", className: "min-w-56" },
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{row.original.title}</p>
            <p className="truncate text-xs text-ink-soft">
              {row.original.client_name}
              {row.original.project_name ? ` · ${row.original.project_name}` : ""}
            </p>
          </div>
        ),
      },
      {
        id: "status",
        header: "Estado",
        meta: { sortKey: "status" },
        cell: ({ row }) => (
          <span className="flex items-center gap-1.5">
            <QuoteStatusBadge status={row.original.status} />
            {row.original.overdue && <Badge tone="danger">Validez vencida</Badge>}
          </span>
        ),
      },
      {
        id: "taxable_base",
        header: "Base imponible",
        meta: { align: "right" },
        cell: ({ row }) => <span className="whitespace-nowrap font-medium">{formatMoney(row.original.taxable_base)}</span>,
      },
    ];
    if (showMargin) {
      cols.push({
        id: "margin",
        header: "Margen",
        meta: { align: "right" },
        cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{formatPercent(row.original.margin_pct)}</span>,
      });
    }
    cols.push(
      { id: "valid_until", header: "Válida hasta", cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{formatDate(row.original.valid_until)}</span> },
      {
        id: "updated_at",
        header: "Actualizado",
        meta: { sortKey: "updated_at" },
        cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{formatDate(row.original.updated_at)}</span>,
      },
    );
    return cols;
  }, [showMargin]);

  return (
    <PageContainer>
      <PageHeader
        title="Presupuestos"
        description="Presupuestos y ofertas de estructura, con su versión vigente."
        actions={
          can("quotes.write") && (
            <Button asChild variant="accent">
              <Link href="/presupuestos/nuevo">
                <Plus /> Nuevo presupuesto
              </Link>
            </Button>
          )
        }
      />
      <Card>
        <Toolbar>
          <SearchInput value={list.state.q} onChange={list.setSearch} placeholder="Buscar por número, título o cliente…" />
          <div className="w-52">
            <Select aria-label="Estado" value={list.state.filters.status ?? ""} onChange={(event) => list.setFilter("status", event.target.value)}>
              <option value="">Todos los estados</option>
              {Object.entries(QUOTE_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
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
          onRowClick={(row) => router.push(`/presupuestos/${row.id}`)}
          getRowId={(row) => row.id}
          empty={{
            icon: FileText,
            title: list.state.q || list.state.filters.status ? "Ningún presupuesto coincide con el filtro" : "Todavía no hay presupuestos",
            description: list.state.q || list.state.filters.status ? undefined : "Cree el primero con el asistente: cliente, obra, mediciones y materiales en cuatro pasos.",
          }}
        />
      </Card>
    </PageContainer>
  );
}
