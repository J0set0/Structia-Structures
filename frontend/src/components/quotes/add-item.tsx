"use client";

import { PencilLine } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { api } from "@/lib/api";
import { useAll } from "@/lib/hooks";
import { UNIT_LABELS } from "@/lib/meta";
import type { CatalogItem, QuoteState, StateChapter } from "@/lib/types";

import { CustomItemDialog } from "./editor-dialogs";
import type { QuoteEditor } from "./use-quote-editor";

/** Catálogo activo para los selectores de partida (se comparte entre capítulos gracias a la caché). */
export function useCatalogOptions(): { options: ComboOption[]; loading: boolean; items: CatalogItem[] } {
  const { data, isLoading } = useAll<CatalogItem>("/catalog", { is_active: true, sort: "code" });
  const options = useMemo<ComboOption[]>(
    () =>
      (data ?? []).map((item) => ({
        value: item.id,
        label: `${item.code} · ${item.name}`,
        hint: `${item.category} · ${UNIT_LABELS[item.unit] ?? item.unit}`,
        keywords: item.description ?? "",
      })),
    [data],
  );
  return { options, loading: isLoading, items: data ?? [] };
}

interface AddItemRowProps {
  editor: QuoteEditor;
  state: QuoteState;
  chapter: StateChapter;
  onAdded: (itemId: string) => void;
}

/** Fila «añadir partida» al pie de cada capítulo: catálogo con búsqueda o partida personalizada. */
export function AddItemRow({ editor, state, chapter, onAdded }: AddItemRowProps) {
  const catalog = useCatalogOptions();
  const [customOpen, setCustomOpen] = useState(false);

  const addFromCatalog = (catalogItemId: string | null) => {
    if (!catalogItemId) return;
    const before = new Set(state.items.map((item) => item.id));
    void editor.mutate(
      (lock) => api.post<QuoteState>(editor.path("/items"), { chapter_id: chapter.id, catalog_item_id: catalogItemId, quantity: "0" }, { lock }),
      {
        onDone: (next) => {
          const created = next.items.find((item) => !before.has(item.id));
          if (created) onAdded(created.id);
        },
      },
    );
  };

  return (
    <div className="flex items-center gap-2">
      <div className="w-full max-w-md">
        <Combobox
          value={null}
          onChange={addFromCatalog}
          options={catalog.options}
          loading={catalog.loading}
          placeholder="+ Añadir partida del catálogo…"
          searchPlaceholder="Buscar por código o nombre…"
          emptyText="Ninguna partida del catálogo coincide"
          className="h-8 border-dashed text-[13px]"
        />
      </div>
      <Button variant="ghost" size="sm" onClick={() => setCustomOpen(true)}>
        <PencilLine /> Partida personalizada
      </Button>
      <CustomItemDialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        editor={editor}
        chapter={chapter}
        canEditCosts={state.can.view_costs}
        existingItems={state.items}
        onAdded={onAdded}
      />
    </div>
  );
}
