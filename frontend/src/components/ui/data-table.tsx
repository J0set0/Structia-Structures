"use client";

import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type RowData } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Inbox, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { PageMeta } from "@/lib/api";
import { cn } from "@/lib/utils";

import { Button } from "./button";
import { EmptyState, ErrorState, Skeleton } from "./feedback";
import { Table, Td, Th, Tr } from "./table";

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    /** Alineación de la columna (las cifras, a la derecha). */
    align?: "left" | "right" | "center";
    /** Campo de ordenación en el servidor; si falta, la columna no es ordenable. */
    sortKey?: string;
    className?: string;
  }
}

export interface DataTableProps<T> {
  columns: ColumnDef<T, unknown>[];
  data: T[] | undefined;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** Ordenación del servidor: «campo» o «-campo». */
  sort?: string;
  onSortChange?: (sort: string) => void;
  meta?: PageMeta;
  onPageChange?: (page: number) => void;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string | undefined;
  empty?: { icon?: LucideIcon; title: string; description?: ReactNode; action?: ReactNode };
  getRowId?: (row: T) => string;
}

/** Tabla de datos con ordenación y paginación en servidor (TanStack Table). */
export function DataTable<T>({
  columns, data, loading, error, onRetry, sort, onSortChange, meta, onPageChange, onRowClick, rowClassName, empty, getRowId,
}: DataTableProps<T>) {
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualPagination: true,
    getRowId: getRowId ? (row) => getRowId(row) : undefined,
  });

  if (error) return <div className="p-5"><ErrorState message={error} onRetry={onRetry} /></div>;

  const rows = table.getRowModel().rows;
  const alignClass = (align?: string) => (align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left");

  return (
    <div>
      <div className="overflow-x-auto">
        <Table>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => {
                  const colMeta = header.column.columnDef.meta;
                  const sortKey = colMeta?.sortKey;
                  const active = sortKey && (sort === sortKey || sort === `-${sortKey}`);
                  const descending = sort === `-${sortKey}`;
                  const label = header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext());
                  return (
                    <Th
                      key={header.id}
                      className={cn(alignClass(colMeta?.align), colMeta?.className)}
                      aria-sort={active ? (descending ? "descending" : "ascending") : undefined}
                    >
                      {sortKey && onSortChange ? (
                        <button
                          type="button"
                          onClick={() => onSortChange(active && !descending ? `-${sortKey}` : sortKey)}
                          className={cn("inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink", active && "text-ink")}
                        >
                          {label}
                          {active ? (descending ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />) : <ChevronsUpDown className="size-3 opacity-50" />}
                        </button>
                      ) : (
                        label
                      )}
                    </Th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {loading && !data
              ? Array.from({ length: 6 }, (_, index) => (
                  <Tr key={index}>
                    {columns.map((_, col) => (
                      <Td key={col}><Skeleton className="h-4 w-full max-w-40" /></Td>
                    ))}
                  </Tr>
                ))
              : rows.map((row) => (
                  <Tr
                    key={row.id}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    className={cn(onRowClick && "cursor-pointer hover:bg-canvas/70", rowClassName?.(row.original))}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const colMeta = cell.column.columnDef.meta;
                      return (
                        <Td key={cell.id} className={cn(alignClass(colMeta?.align), colMeta?.align === "right" && "num", colMeta?.className)}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </Td>
                      );
                    })}
                  </Tr>
                ))}
          </tbody>
        </Table>
      </div>
      {!loading && data && rows.length === 0 && (
        <EmptyState icon={empty?.icon ?? Inbox} title={empty?.title ?? "Sin resultados"} description={empty?.description} action={empty?.action} />
      )}
      {meta && meta.total > 0 && onPageChange && <Pagination meta={meta} onPageChange={onPageChange} />}
    </div>
  );
}

export function Pagination({ meta, onPageChange }: { meta: PageMeta; onPageChange: (page: number) => void }) {
  const from = (meta.page - 1) * meta.page_size + 1;
  const to = Math.min(meta.page * meta.page_size, meta.total);
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-2.5 text-[13px] text-ink-soft">
      <span className="num">
        {from}–{to} de {meta.total}
      </span>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon" aria-label="Página anterior" disabled={meta.page <= 1} onClick={() => onPageChange(meta.page - 1)}>
          <ChevronLeft />
        </Button>
        <span className="num px-1">
          {meta.page} / {Math.max(meta.pages, 1)}
        </span>
        <Button variant="ghost" size="icon" aria-label="Página siguiente" disabled={meta.page >= meta.pages} onClick={() => onPageChange(meta.page + 1)}>
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
