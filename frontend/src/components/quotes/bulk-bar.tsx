"use client";

import { Copy, Trash2, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Select } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { responsibleLabels } from "@/lib/meta";
import type { QuoteState } from "@/lib/types";

import type { QuoteEditor } from "./use-quote-editor";

interface BulkBarProps {
  editor: QuoteEditor;
  state: QuoteState;
  selectedIds: string[];
  onClear: () => void;
}

/** Edición en bloque de las partidas seleccionadas. */
export function BulkBar({ editor, state, selectedIds, onClear }: BulkBarProps) {
  const { user } = useAuth();
  const [discount, setDiscount] = useState<string | null>(null);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const labels = responsibleLabels(user?.company_name);

  const bulk = (body: Record<string, unknown>, success?: string) =>
    editor.mutate((lock) => api.post<QuoteState>(editor.path("/items/bulk"), { item_ids: selectedIds, ...body }, { lock }), { success });

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-midnight px-4 py-2 text-white">
      <span className="text-[13px] font-medium">
        {selectedIds.length} {selectedIds.length === 1 ? "partida seleccionada" : "partidas seleccionadas"}
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Popover open={discountOpen} onOpenChange={setDiscountOpen}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" className="border-white/25 bg-transparent text-white hover:bg-white/10">
              Descuento %
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-3" align="end">
            <p className="mb-2 text-[13px] font-medium text-ink">Descuento por partida</p>
            <DecimalInput value={discount} onCommit={setDiscount} onValueChange={setDiscount} suffix="%" aria-label="Descuento en porcentaje" autoFocus />
            <p className="mt-1.5 text-xs text-ink-faint">Se aplica a cada partida seleccionada y recalcula la rentabilidad.</p>
            <Button
              size="sm"
              className="mt-3 w-full"
              disabled={discount === null}
              onClick={async () => {
                if (await bulk({ action: "patch", patch: { discount_pct: discount } }, "Descuento aplicado")) {
                  setDiscountOpen(false);
                  setDiscount(null);
                }
              }}
            >
              Aplicar
            </Button>
          </PopoverContent>
        </Popover>

        <div className="w-44">
          <Select
            aria-label="Mover a capítulo"
            value=""
            className="h-8 border-white/25 bg-midnight text-[13px] text-white"
            onChange={(event) => event.target.value && void bulk({ action: "patch", patch: { chapter_id: event.target.value } }, "Partidas movidas")}
          >
            <option value="">Mover a capítulo…</option>
            {state.chapters.map((chapter) => (
              <option key={chapter.id} value={chapter.id}>
                {chapter.name}
              </option>
            ))}
          </Select>
        </div>

        <div className="w-48">
          <Select
            aria-label="Responsable de materiales y medios"
            value=""
            className="h-8 border-white/25 bg-midnight text-[13px] text-white"
            onChange={(event) => {
              const value = event.target.value;
              if (!value) return;
              void bulk({ action: "materials", assignments: value === "inherit" ? {} : { "*": value } }, "Responsables actualizados");
            }}
          >
            <option value="">Recursos a cargo de…</option>
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            <option value="inherit">Según configuración global</option>
          </Select>
        </div>

        <Button size="sm" variant="outline" className="border-white/25 bg-transparent text-white hover:bg-white/10" onClick={() => void bulk({ action: "duplicate" }, "Partidas duplicadas")}>
          <Copy /> Duplicar
        </Button>
        <Button size="sm" variant="outline" className="border-white/25 bg-transparent text-white hover:bg-white/10" onClick={() => setConfirmDelete(true)}>
          <Trash2 /> Eliminar
        </Button>
        <Button size="icon" variant="ghost" className="text-white/70 hover:bg-white/10 hover:text-white" aria-label="Quitar selección" onClick={onClear}>
          <X />
        </Button>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Eliminar ${selectedIds.length} ${selectedIds.length === 1 ? "partida" : "partidas"}`}
        description="Las partidas seleccionadas se eliminarán del presupuesto."
        confirmLabel="Eliminar"
        destructive
        onConfirm={async () => {
          if (!(await bulk({ action: "delete" }))) throw new Error("no guardado");
          onClear();
        }}
      />
    </div>
  );
}
