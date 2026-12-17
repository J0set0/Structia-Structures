"use client";

import { Lock, RefreshCw } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Alert, ErrorState, PageLoader } from "@/components/ui/feedback";
import { PageContainer } from "@/components/ui/page";
import { api, errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import type { QuoteState } from "@/lib/types";

import { CommercialTab } from "./commercial-tab";
import { DocumentTab } from "./document-tab";
import { EconomicsTab } from "./economics-tab";
import { EditorHeader, type EditorTab } from "./editor-header";
import { ItemDrawer } from "./item-drawer";
import { ItemsTab } from "./items-tab";
import { MaterialsTab } from "./materials-tab";
import { useQuoteEditor } from "./use-quote-editor";

export function QuoteEditorScreen() {
  const { vid } = useParams<{ vid: string }>();
  const router = useRouter();
  const editor = useQuoteEditor(vid);
  const [tab, setTab] = useState<EditorTab>("items");
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const [creatingVersion, setCreatingVersion] = useState(false);

  if (editor.loading) return <PageLoader label="Cargando presupuesto…" />;
  if (editor.loadError || !editor.state) {
    return (
      <PageContainer>
        <ErrorState message={editor.loadError ?? "Presupuesto no encontrado"} onRetry={() => void editor.reload()} />
      </PageContainer>
    );
  }

  const { state } = editor;
  const issued = state.version.status !== "draft";
  const openItem = openItemId ? state.items.find((item) => item.id === openItemId) : undefined;

  const newVersion = async () => {
    setCreatingVersion(true);
    try {
      const created = await api.post<QuoteState>(`/quotes/${state.quote.id}/versions`);
      toast.success(`Versión ${created.version.version_number} creada en borrador`);
      router.push(`/editor/${created.version.id}`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setCreatingVersion(false);
    }
  };

  return (
    <div className="flex h-[calc(100dvh-3rem)] flex-col lg:h-dvh">
      <EditorHeader editor={editor} state={state} tab={tab} onTabChange={setTab} onNewVersion={newVersion} creatingVersion={creatingVersion} />

      {editor.status === "conflict" && (
        <div className="border-b border-line bg-surface px-4 py-2 sm:px-6">
          <Alert
            tone="danger"
            title="Otra persona ha modificado este presupuesto"
            action={
              <Button size="sm" variant="outline" onClick={() => void editor.reload()}>
                <RefreshCw /> Recargar
              </Button>
            }
          >
            Su último cambio no se ha guardado para no sobrescribir el trabajo de otra persona. Recargue para ver la versión actual y vuelva a aplicarlo.
          </Alert>
        </div>
      )}

      {issued && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-teal-soft/60 px-4 py-2 text-[13px] text-ink sm:px-6">
          <Lock className="size-3.5 shrink-0 text-teal-dark" aria-hidden />
          <span>
            Versión {state.version.version_number} emitida el {formatDateTime(state.version.issued_at)}. Es inmutable: el cálculo y el PDF quedaron guardados con su huella SHA-256.
          </span>
          {state.can.new_version && (
            <Button size="sm" variant="link" loading={creatingVersion} onClick={newVersion}>
              Crear nueva versión para modificarla
            </Button>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1">
        {tab === "items" && <ItemsTab editor={editor} state={state} onOpenItem={setOpenItemId} />}
        {tab === "materials" && <MaterialsTab editor={editor} state={state} onOpenItem={setOpenItemId} />}
        {tab === "economics" && <EconomicsTab editor={editor} state={state} onOpenItem={setOpenItemId} />}
        {tab === "commercial" && <CommercialTab editor={editor} state={state} />}
        {tab === "document" && <DocumentTab editor={editor} state={state} />}
      </div>

      <ItemDrawer editor={editor} state={state} item={openItem} onClose={() => setOpenItemId(null)} />
    </div>
  );
}
