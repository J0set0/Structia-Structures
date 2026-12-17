"use client";

import {
  Check, ChevronLeft, CircleAlert, CopyPlus, Download, FileDown, FileUp, LayoutTemplate, LoaderCircle, MoreHorizontal, RefreshCcw,
  Save, Send,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge, DemoBadge, QuoteStatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, errorMessage, saveBlob } from "@/lib/api";
import { VERSION_STATUS_LABELS } from "@/lib/meta";
import type { QuoteState } from "@/lib/types";
import { cn } from "@/lib/utils";

import { ApplyTemplateDialog, CopyQuoteDialog, ImportItemsDialog, IssueDialog, SaveTemplateDialog } from "./editor-dialogs";
import type { QuoteEditor, SaveStatus } from "./use-quote-editor";

export type EditorTab = "items" | "materials" | "economics" | "commercial" | "document";

const TABS: { id: EditorTab; label: string; costs?: boolean }[] = [
  { id: "items", label: "Mediciones" },
  { id: "materials", label: "Materiales" },
  { id: "economics", label: "Resumen económico", costs: true },
  { id: "commercial", label: "Vista comercial" },
  { id: "document", label: "Oferta PDF" },
];

function SaveIndicator({ status }: { status: SaveStatus }) {
  if (status === "saving") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft" role="status">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Guardando…
      </span>
    );
  }
  if (status === "error" || status === "conflict") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-danger" role="status">
        <CircleAlert className="size-3.5" aria-hidden /> {status === "conflict" ? "Conflicto de edición" : "Cambio no guardado"}
      </span>
    );
  }
  if (status === "saved") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft" role="status">
        <Check className="size-3.5 text-teal" aria-hidden /> Guardado
      </span>
    );
  }
  return null;
}

interface EditorHeaderProps {
  editor: QuoteEditor;
  state: QuoteState;
  tab: EditorTab;
  onTabChange: (tab: EditorTab) => void;
  onNewVersion: () => void;
  creatingVersion: boolean;
}

export function EditorHeader({ editor, state, tab, onTabChange, onNewVersion, creatingVersion }: EditorHeaderProps) {
  const [dialog, setDialog] = useState<"issue" | "saveTemplate" | "applyTemplate" | "import" | "copy" | "reprice" | null>(null);
  const [downloading, setDownloading] = useState(false);
  const { quote, version, can } = state;
  const draft = version.status === "draft";

  const downloadPdf = async () => {
    setDownloading(true);
    try {
      const { blob, filename } = await api.blob(editor.path("/pdf"));
      saveBlob(blob, filename ?? `${quote.number}-v${version.version_number}.pdf`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <header className="shrink-0 border-b border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3 sm:px-6">
        <Link href={`/presupuestos/${quote.id}`} aria-label="Volver al presupuesto" className="-ml-1.5 rounded-md p-1 text-ink-faint hover:bg-midnight/5 hover:text-ink">
          <ChevronLeft className="size-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-[15px] font-semibold text-ink">
              <span className="text-ink-soft">{quote.number}</span> · {quote.title}
            </h1>
            <Badge tone={draft ? "neutral" : "teal"}>
              v{version.version_number} · {VERSION_STATUS_LABELS[version.status] ?? version.status}
            </Badge>
            <QuoteStatusBadge status={quote.status} />
            {quote.is_demo && <DemoBadge />}
          </div>
          <p className="truncate text-xs text-ink-soft">
            {quote.client_name}
            {quote.project_name ? ` · ${quote.project_name}` : ""}
          </p>
        </div>

        <SaveIndicator status={editor.status} />

        <div className="flex items-center gap-2">
          {draft && can.issue && (
            <Button variant="accent" size="sm" onClick={() => setDialog("issue")} disabled={editor.status === "conflict"}>
              <Send /> Emitir oferta
            </Button>
          )}
          {!draft && can.new_version && (
            <Button variant="outline" size="sm" loading={creatingVersion} onClick={onNewVersion}>
              <CopyPlus /> Nueva versión
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label="Más acciones">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-60">
              <DropdownMenuItem onSelect={() => void downloadPdf()} disabled={downloading}>
                <Download /> {draft ? "Descargar PDF en borrador" : "Descargar PDF emitido"}
              </DropdownMenuItem>
              {can.edit && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setDialog("import")}>
                    <FileUp /> Importar mediciones (Excel/CSV)
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog("applyTemplate")}>
                    <LayoutTemplate /> Añadir desde plantilla
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog("reprice")}>
                    <RefreshCcw /> Reaplicar tarifas vigentes
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setDialog("saveTemplate")}>
                <Save /> Guardar como plantilla
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog("copy")}>
                <FileDown /> Copiar como presupuesto nuevo
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <nav className="mt-2 flex gap-5 overflow-x-auto px-4 sm:px-6" aria-label="Secciones del presupuesto">
        {TABS.filter((item) => !item.costs || can.view_costs).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onTabChange(item.id)}
            aria-current={tab === item.id ? "page" : undefined}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 pb-2 pt-1 text-[13px] font-medium transition-colors",
              tab === item.id ? "border-teal text-ink" : "border-transparent text-ink-soft hover:text-ink",
            )}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <IssueDialog open={dialog === "issue"} onOpenChange={(open) => !open && setDialog(null)} editor={editor} state={state} />
      <SaveTemplateDialog open={dialog === "saveTemplate"} onOpenChange={(open) => !open && setDialog(null)} editor={editor} />
      <ApplyTemplateDialog open={dialog === "applyTemplate"} onOpenChange={(open) => !open && setDialog(null)} editor={editor} />
      <ImportItemsDialog open={dialog === "import"} onOpenChange={(open) => !open && setDialog(null)} editor={editor} />
      <CopyQuoteDialog open={dialog === "copy"} onOpenChange={(open) => !open && setDialog(null)} quote={state.quote} />
      <ConfirmDialog
        open={dialog === "reprice"}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Reaplicar tarifas vigentes"
        description="Se volverán a resolver las tarifas y coeficientes de las partidas de catálogo con la fecha de precios y el contexto de obra de esta versión. Los precios introducidos a mano y los coeficientes fijados manualmente se conservan."
        confirmLabel="Reaplicar tarifas"
        onConfirm={async () => {
          const ok = await editor.mutate((lock) => api.post<QuoteState>(editor.path("/reprice"), {}, { lock }), { success: "Tarifas reaplicadas" });
          if (!ok) throw new Error("no guardado");
        }}
      />
    </header>
  );
}
