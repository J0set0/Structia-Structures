"use client";

import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type RowSelectionState } from "@tanstack/react-table";
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronUp, Copy, GripVertical, Info, MoreHorizontal, PanelRightOpen, Pencil, Plus, Trash2,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DecimalInput } from "@/components/ui/decimal-input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/feedback";
import { Tooltip } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { compareDecimal, formatFactor, formatMoney, formatPercent, formatQuantity, formatUnitPrice, sameDecimal } from "@/lib/decimal";
import { UNIT_LABELS } from "@/lib/meta";
import type { QuoteState, StateChapter, StateItem } from "@/lib/types";
import { cn } from "@/lib/utils";

import { AddItemRow } from "./add-item";
import { BulkBar } from "./bulk-bar";
import { ChapterDialog } from "./editor-dialogs";
import { SummaryPanel } from "./summary-panel";
import type { QuoteEditor } from "./use-quote-editor";

interface ItemsTabProps {
  editor: QuoteEditor;
  state: QuoteState;
  onOpenItem: (id: string) => void;
}

/** Mueve el foco a la misma columna de la fila siguiente/anterior (Intro, flechas arriba/abajo). */
function focusSibling(event: KeyboardEvent<HTMLInputElement>, direction: 1 | -1) {
  const column = event.currentTarget.dataset.col;
  if (!column) return;
  const inputs = Array.from(document.querySelectorAll<HTMLInputElement>(`input[data-col="${column}"]`));
  const next = inputs[inputs.indexOf(event.currentTarget) + direction];
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

export function ItemsTab({ editor, state, onOpenItem }: ItemsTabProps) {
  const { chapters, items, can } = state;
  const editable = can.edit && !editor.readOnly;
  const showCosts = can.view_costs;
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [chapterDialog, setChapterDialog] = useState<{ chapter?: StateChapter } | null>(null);
  const [deleteChapter, setDeleteChapter] = useState<StateChapter | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [focusItemId, setFocusItemId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const noticesByItem = useMemo(() => {
    const map = new Map<string, { blocking: boolean; messages: string[] }>();
    for (const notice of state.notices) {
      if (!notice.item_id || notice.severity === "info") continue;
      const entry = map.get(notice.item_id) ?? { blocking: false, messages: [] };
      entry.blocking ||= notice.severity === "blocking";
      entry.messages.push(notice.message);
      map.set(notice.item_id, entry);
    }
    return map;
  }, [state.notices]);

  // Tras añadir una partida, el foco va a su medición para seguir tecleando.
  useEffect(() => {
    if (!focusItemId) return;
    const input = document.querySelector<HTMLInputElement>(`input[data-col="quantity"][data-item="${focusItemId}"]`);
    if (input) {
      input.focus();
      setFocusItemId(null);
    }
  }, [focusItemId, items]);

  const patchItem = (item: StateItem, body: Record<string, unknown>) =>
    editor.mutate((lock) => api.patch<QuoteState>(editor.path(`/items/${item.id}`), body, { lock }));

  const itemsByChapter = useMemo(() => {
    const map = new Map<string, StateItem[]>();
    for (const chapter of chapters) map.set(chapter.id, []);
    for (const item of items) map.get(item.chapter_id)?.push(item);
    for (const list of map.values()) list.sort((a, b) => a.position - b.position);
    return map;
  }, [chapters, items]);

  const reorderItems = (next: Record<string, string[]>) =>
    editor.mutate((lock) => api.post<QuoteState>(editor.path("/reorder"), { items: next }, { lock }));

  const moveItem = (item: StateItem, direction: 1 | -1) => {
    const ids = (itemsByChapter.get(item.chapter_id) ?? []).map((row) => row.id);
    const index = ids.indexOf(item.id);
    const target = index + direction;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void reorderItems({ [item.chapter_id]: ids });
  };

  const dropOn = (targetChapterId: string, beforeItemId: string | null) => {
    const dragged = items.find((item) => item.id === dragId);
    setDragId(null);
    if (!dragged || dragged.id === beforeItemId) return;
    const next: Record<string, string[]> = {};
    const source = (itemsByChapter.get(dragged.chapter_id) ?? []).map((row) => row.id).filter((id) => id !== dragged.id);
    const target = dragged.chapter_id === targetChapterId ? source : (itemsByChapter.get(targetChapterId) ?? []).map((row) => row.id);
    const position = beforeItemId ? target.indexOf(beforeItemId) : target.length;
    target.splice(position < 0 ? target.length : position, 0, dragged.id);
    next[targetChapterId] = target;
    if (dragged.chapter_id !== targetChapterId) next[dragged.chapter_id] = source;
    void reorderItems(next);
  };

  const moveChapter = (chapter: StateChapter, direction: 1 | -1) => {
    const ids = chapters.map((row) => row.id);
    const index = ids.indexOf(chapter.id);
    const target = index + direction;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void editor.mutate((lock) => api.post<QuoteState>(editor.path("/reorder"), { chapters: ids }, { lock }));
  };

  const columns = useMemo<ColumnDef<StateItem, unknown>[]>(() => {
    const cols: ColumnDef<StateItem, unknown>[] = [
      {
        id: "select",
        size: 52,
        header: ({ table }) => (
          <Checkbox
            aria-label="Seleccionar todas las partidas"
            checked={table.getIsAllRowsSelected() ? true : table.getIsSomeRowsSelected() ? "indeterminate" : false}
            onCheckedChange={(value) => table.toggleAllRowsSelected(Boolean(value))}
          />
        ),
        cell: ({ row }) => (
          <div className="flex items-center gap-1">
            {editable && (
              <span
                draggable
                onDragStart={(event) => {
                  setDragId(row.original.id);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", row.original.id);
                }}
                onDragEnd={() => setDragId(null)}
                className="cursor-grab text-ink-faint/60 hover:text-ink-soft active:cursor-grabbing"
                title="Arrastrar para reordenar"
              >
                <GripVertical className="size-3.5" aria-hidden />
              </span>
            )}
            <Checkbox aria-label={`Seleccionar ${row.original.description}`} checked={row.getIsSelected()} onCheckedChange={(value) => row.toggleSelected(Boolean(value))} />
          </div>
        ),
      },
      {
        id: "description",
        header: "Partida",
        cell: ({ row }) => {
          const item = row.original;
          const notice = noticesByItem.get(item.id);
          return (
            <button type="button" onClick={() => onOpenItem(item.id)} className="group flex w-full min-w-0 items-start gap-2 text-left">
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  {item.code && <span className="num shrink-0 text-[11px] font-medium text-ink-faint">{item.code}</span>}
                  <span className="line-clamp-2 font-medium text-ink group-hover:text-teal-dark">{item.description}</span>
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-1">
                  {item.included_in_base && <Badge tone="outline">Incluida en el precio base</Badge>}
                  {item.price_source === "manual" && item.catalog_item_id && <Badge tone="info">Precio manual</Badge>}
                  {!item.catalog_item_id && <Badge tone="neutral">Personalizada</Badge>}
                  {item.factors_manual && <Badge tone="info">Coef. manual</Badge>}
                  {Object.keys(item.overrides).length > 0 && <Badge tone="teal">Materiales: excepción</Badge>}
                  {item.measurement_note && <span className="truncate text-[11px] text-ink-faint">{item.measurement_note}</span>}
                </span>
              </span>
              {notice ? (
                <Tooltip content={notice.messages.join(" · ")}>
                  <TriangleAlert className={cn("mt-0.5 size-4 shrink-0", notice.blocking ? "text-danger" : "text-warn")} aria-label="Incidencia" />
                </Tooltip>
              ) : item.tariff_warning ? (
                <Tooltip content={item.tariff_warning}>
                  <Info className="mt-0.5 size-4 shrink-0 text-ink-faint" aria-label="Aviso de tarifa" />
                </Tooltip>
              ) : null}
            </button>
          );
        },
      },
      {
        id: "unit",
        header: "Ud",
        size: 44,
        cell: ({ row }) => <span className="text-ink-soft">{UNIT_LABELS[row.original.unit] ?? row.original.unit}</span>,
      },
      {
        id: "quantity",
        header: "Medición",
        size: 100,
        meta: { align: "right" },
        cell: ({ row }) => {
          const item = row.original;
          if (!editable) return formatQuantity(item.quantity);
          return (
            <DecimalInput
              bare
              aria-label={`Medición de ${item.description}`}
              data-col="quantity"
              data-item={item.id}
              value={item.quantity}
              onCommit={(value) => value !== null && void patchItem(item, { quantity: value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === "ArrowDown") focusSibling(event, 1);
                else if (event.key === "ArrowUp") focusSibling(event, -1);
              }}
            />
          );
        },
      },
      {
        id: "base_price",
        header: "Precio base",
        size: 100,
        meta: { align: "right" },
        cell: ({ row }) => {
          const item = row.original;
          if (item.included_in_base) return <span className="text-ink-faint">—</span>;
          if (!editable) return formatUnitPrice(item.base_unit_price);
          return (
            <DecimalInput
              bare
              aria-label={`Precio base de ${item.description}`}
              data-col="price"
              placeholder="Sin precio"
              className={cn(item.price_status === "missing" && "border-danger/50 bg-danger-soft")}
              value={item.base_unit_price}
              onCommit={(value) => value !== null && !sameDecimal(value, item.base_unit_price) && void patchItem(item, { base_unit_price: value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === "ArrowDown") focusSibling(event, 1);
                else if (event.key === "ArrowUp") focusSibling(event, -1);
              }}
            />
          );
        },
      },
      {
        id: "unit_price",
        header: "P. unitario",
        size: 104,
        meta: { align: "right" },
        cell: ({ row }) => {
          const item = row.original;
          if (item.included_in_base) return null;
          const neutral = sameDecimal(item.combined_factor, "1");
          return (
            <span className="block leading-tight">
              <span className="text-ink">{formatUnitPrice(item.unit_price)}</span>
              {!neutral && (
                <Tooltip
                  content={`Volumen ${formatFactor(item.factor_volume)} × plantas ${formatFactor(item.factor_floors)} × dificultad ${formatFactor(item.factor_difficulty)} × ubicación ${formatFactor(item.factor_location)}`}
                >
                  <button type="button" onClick={() => onOpenItem(item.id)} className="num block w-full rounded text-right text-[11px] text-ink-faint hover:text-teal-dark">
                    coef. ×{formatFactor(item.combined_factor)}
                  </button>
                </Tooltip>
              )}
            </span>
          );
        },
      },
      {
        id: "amount",
        header: "Importe",
        size: 120,
        meta: { align: "right" },
        cell: ({ row }) => {
          const item = row.original;
          if (item.included_in_base) return <span className="text-xs text-ink-faint">incluida</span>;
          const adjusted = !sameDecimal(item.final_amount, item.base_amount);
          return (
            <span className="font-medium">
              {formatMoney(item.final_amount)}
              {adjusted && <span className="block text-[11px] font-normal text-ink-faint">base {formatMoney(item.base_amount)}</span>}
            </span>
          );
        },
      },
    ];
    if (showCosts) {
      cols.push(
        {
          id: "cost",
          header: "Coste · margen",
          size: 112,
          meta: { align: "right" },
          cell: ({ row }) => {
            const item = row.original;
            if (item.cost_source === "none") return <span className="text-xs text-warn">sin coste</span>;
            const margin = item.margin_pct;
            const min = state.version.min_margin_pct;
            const low = margin !== null && margin !== undefined && min !== undefined && compareDecimal(margin, min) < 0;
            return (
              <span className="block leading-tight">
                <span className="text-ink-soft">{formatMoney(item.imputable_cost)}</span>
                {margin !== null && margin !== undefined && !item.included_in_base && (
                  <span className={cn("block text-[11px]", low ? "font-medium text-danger" : "text-ink-faint")}>{formatPercent(margin)}</span>
                )}
              </span>
            );
          },
        },
      );
    }
    cols.push({
      id: "actions",
      size: 40,
      cell: ({ row }) => {
        const item = row.original;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-7" aria-label={`Acciones de ${item.description}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => onOpenItem(item.id)}>
                <PanelRightOpen /> Ver detalle
              </DropdownMenuItem>
              {editable && (
                <>
                  <DropdownMenuItem onSelect={() => void editor.mutate((lock) => api.post<QuoteState>(editor.path(`/items/${item.id}/duplicate`), {}, { lock }))}>
                    <Copy /> Duplicar
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => moveItem(item, -1)}>
                    <ArrowUp /> Subir
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => moveItem(item, 1)}>
                    <ArrowDown /> Bajar
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem destructive onSelect={() => void editor.mutate((lock) => api.del<QuoteState>(editor.path(`/items/${item.id}`), { lock }))}>
                    <Trash2 /> Eliminar
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    });
    return editable ? cols : cols.filter((col) => col.id !== "select");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable, showCosts, noticesByItem, itemsByChapter, state.version.min_margin_pct]);

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: items,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.id,
    state: { rowSelection },
    onRowSelectionChange: setRowSelection,
    enableRowSelection: editable,
  });

  const rowsById = table.getRowModel().rowsById;
  const selectedIds = Object.keys(rowSelection).filter((id) => rowSelection[id] && rowsById[id]);
  const headers = table.getHeaderGroups()[0]?.headers ?? [];
  const alignClass = (align?: string) => (align === "right" ? "text-right" : "text-left");

  return (
    <div className="flex h-full min-h-0">
      {/* Capítulos */}
      <aside className="hidden w-52 shrink-0 flex-col border-r border-line bg-surface min-[1500px]:flex">
        <div className="flex items-center justify-between px-4 pb-2 pt-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">Capítulos</p>
          {editable && (
            <Button variant="ghost" size="icon" className="size-7" aria-label="Añadir capítulo" onClick={() => setChapterDialog({})}>
              <Plus />
            </Button>
          )}
        </div>
        <ul className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          {chapters.map((chapter) => (
            <li key={chapter.id}>
              <button
                type="button"
                onClick={() => document.getElementById(`chapter-${chapter.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                onDragOver={(event) => dragId && event.preventDefault()}
                onDrop={() => dropOn(chapter.id, null)}
                className="w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-midnight/5"
              >
                <span className="flex items-baseline gap-1.5">
                  {chapter.code && <span className="num text-[11px] text-ink-faint">{chapter.code}</span>}
                  <span className="truncate text-[13px] font-medium text-ink">{chapter.name}</span>
                </span>
                <span className="mt-0.5 flex items-center justify-between text-xs text-ink-soft">
                  <span>{itemsByChapter.get(chapter.id)?.length ?? 0} partidas</span>
                  <span className="num">{formatMoney(chapter.subtotal)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      {/* Tabla de mediciones */}
      <div className="flex min-w-0 flex-1 flex-col">
        {selectedIds.length > 0 && (
          <BulkBar editor={editor} state={state} selectedIds={selectedIds} onClear={() => setRowSelection({})} />
        )}
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[860px] border-collapse text-[13px]">
            <thead className="sticky top-0 z-10">
              <tr>
                {headers.map((header) => (
                  <th
                    key={header.id}
                    scope="col"
                    style={header.column.columnDef.size !== 150 ? { width: header.column.columnDef.size } : undefined}
                    className={cn(
                      "h-9 whitespace-nowrap border-b border-line bg-canvas px-2 text-[11px] font-medium uppercase tracking-wide text-ink-faint first:pl-4 last:pr-3",
                      alignClass(header.column.columnDef.meta?.align),
                    )}
                  >
                    {flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            </thead>
            {chapters.map((chapter, chapterIndex) => {
              const chapterItems = itemsByChapter.get(chapter.id) ?? [];
              return (
                <tbody key={chapter.id} id={`chapter-${chapter.id}`} className="scroll-mt-9">
                  <tr onDragOver={(event) => dragId && event.preventDefault()} onDrop={() => dropOn(chapter.id, chapterItems[0]?.id ?? null)}>
                    <td colSpan={headers.length} className="border-b border-line bg-surface px-4 pb-1.5 pt-4">
                      <div className="flex items-center gap-2">
                        {chapter.code && <span className="num text-xs font-medium text-ink-faint">{chapter.code}</span>}
                        <h2 className="text-sm font-semibold text-ink">{chapter.name}</h2>
                        {editable && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="size-6" aria-label={`Acciones del capítulo ${chapter.name}`}>
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start">
                              <DropdownMenuItem onSelect={() => setChapterDialog({ chapter })}>
                                <Pencil /> Renombrar
                              </DropdownMenuItem>
                              <DropdownMenuItem disabled={chapterIndex === 0} onSelect={() => moveChapter(chapter, -1)}>
                                <ChevronUp /> Subir capítulo
                              </DropdownMenuItem>
                              <DropdownMenuItem disabled={chapterIndex === chapters.length - 1} onSelect={() => moveChapter(chapter, 1)}>
                                <ChevronDown /> Bajar capítulo
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem destructive onSelect={() => setDeleteChapter(chapter)}>
                                <Trash2 /> Eliminar capítulo
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                        <span className="num ml-auto text-[13px] font-semibold text-ink">{formatMoney(chapter.subtotal)}</span>
                      </div>
                    </td>
                  </tr>
                  {chapterItems.map((item) => {
                    const row = rowsById[item.id];
                    if (!row) return null;
                    return (
                      <tr
                        key={item.id}
                        onDragOver={(event) => dragId && event.preventDefault()}
                        onDrop={() => dropOn(chapter.id, item.id)}
                        className={cn("bg-surface transition-colors hover:bg-canvas/60", row.getIsSelected() && "bg-teal-soft/50", dragId === item.id && "opacity-40")}
                      >
                        {row.getVisibleCells().map((cell) => (
                          <td
                            key={cell.id}
                            className={cn(
                              "border-b border-line px-2 py-1.5 align-middle first:pl-4 last:pr-3",
                              alignClass(cell.column.columnDef.meta?.align),
                              cell.column.columnDef.meta?.align === "right" && "num whitespace-nowrap",
                              cell.column.id === "description" && "max-w-0",
                            )}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                  {editable && (
                    <tr>
                      <td colSpan={headers.length} className="border-b border-line bg-surface px-4 py-1.5">
                        <AddItemRow editor={editor} state={state} chapter={chapter} onAdded={setFocusItemId} />
                      </td>
                    </tr>
                  )}
                  {!editable && chapterItems.length === 0 && (
                    <tr>
                      <td colSpan={headers.length} className="border-b border-line bg-surface px-4 py-3 text-xs text-ink-faint">
                        Capítulo sin partidas
                      </td>
                    </tr>
                  )}
                </tbody>
              );
            })}
          </table>
          {chapters.length === 0 && <EmptyState title="Presupuesto vacío" description="Añada un capítulo para empezar a introducir mediciones." />}
          {editable && (
            <div className="px-4 py-4">
              <Button variant="outline" size="sm" onClick={() => setChapterDialog({})}>
                <Plus /> Añadir capítulo
              </Button>
            </div>
          )}
        </div>

        {/* Totales siempre visibles en pantallas sin panel lateral */}
        <div className="flex items-center justify-between gap-4 border-t border-line bg-surface px-4 py-2.5 lg:hidden">
          <span className="text-xs text-ink-soft">Base imponible</span>
          <span className="num text-base font-semibold text-ink">{formatMoney(state.totals.taxable_base)}</span>
        </div>
      </div>

      <aside className="hidden w-[19rem] shrink-0 overflow-y-auto border-l border-line bg-surface lg:block">
        <SummaryPanel editor={editor} state={state} onOpenItem={onOpenItem} />
      </aside>

      <ChapterDialog open={chapterDialog !== null} onOpenChange={(open) => !open && setChapterDialog(null)} editor={editor} chapter={chapterDialog?.chapter} />
      <ConfirmDialog
        open={deleteChapter !== null}
        onOpenChange={(open) => !open && setDeleteChapter(null)}
        title={`Eliminar «${deleteChapter?.name ?? ""}»`}
        description="Se eliminarán el capítulo y todas sus partidas. Esta acción no se puede deshacer."
        confirmLabel="Eliminar capítulo"
        destructive
        onConfirm={async () => {
          if (!deleteChapter) return;
          const ok = await editor.mutate((lock) => api.del<QuoteState>(editor.path(`/chapters/${deleteChapter.id}`), { lock }));
          if (!ok) throw new Error("no guardado");
        }}
      />
    </div>
  );
}
