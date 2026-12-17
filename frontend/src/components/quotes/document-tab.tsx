"use client";

import { useQuery } from "@tanstack/react-query";
import { Download, FileCheck2, ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { api, errorMessage, saveBlob } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import { useGet } from "@/lib/hooks";
import type { OfferFormat, QuoteDetail, QuoteState } from "@/lib/types";
import { cn } from "@/lib/utils";

import type { QuoteEditor } from "./use-quote-editor";

/** Vista previa y generación del PDF de la oferta (global o desglosada). */
export function DocumentTab({ editor, state }: { editor: QuoteEditor; state: QuoteState }) {
  const { version, quote } = state;
  const draft = version.status === "draft";
  const [format, setFormat] = useState<OfferFormat>(version.offer_format);
  const [downloading, setDownloading] = useState(false);

  // La vista previa depende del contenido: se vuelve a pedir cuando cambia el bloqueo de la versión.
  const preview = useQuery({
    queryKey: [editor.path("/preview"), format, version.lock_version],
    queryFn: () => api.text(editor.path("/preview"), { format }),
    staleTime: Infinity,
  });
  const detail = useGet<QuoteDetail>(draft ? null : `/quotes/${quote.id}`);
  const stored = detail.data?.versions.find((row) => row.id === version.id);

  const download = async () => {
    setDownloading(true);
    try {
      const { blob, filename } = await api.blob(editor.path("/pdf"), { format });
      saveBlob(blob, filename ?? `${quote.number}-v${version.version_number}.pdf`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <aside className="shrink-0 space-y-4 border-b border-line bg-surface p-4 sm:p-5 lg:w-80 lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <div>
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-faint">Formato</p>
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-line-strong p-0.5" role="group" aria-label="Formato del documento">
            {(["global", "detailed"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setFormat(option)}
                aria-pressed={format === option}
                className={cn("rounded-md px-2 py-1.5 text-[13px] font-medium transition-colors", format === option ? "bg-midnight text-white" : "text-ink-soft hover:text-ink")}
              >
                {option === "global" ? "Oferta global" : "Desglosada"}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-faint">
            {format === "global" ? "Importe por capítulos, sin precios unitarios." : "Mediciones, precios unitarios e importes por partida."}
          </p>
        </div>

        <Button className="w-full" onClick={download} loading={downloading}>
          <Download /> {draft ? "Descargar PDF en borrador" : "Descargar PDF"}
        </Button>

        {draft ? (
          <Alert tone="warn" title="Borrador sin validez contractual">
            El PDF lleva marca de agua. Para obtener el documento definitivo, emita la oferta: quedará guardado junto al cálculo y su huella SHA-256.
          </Alert>
        ) : (
          <div className="space-y-3">
            <div className="rounded-xl border border-line px-3.5 py-3 text-[13px]">
              <p className="flex items-center gap-1.5 font-medium text-ink">
                {stored?.integrity_ok === false ? <ShieldAlert className="size-4 text-danger" aria-hidden /> : <ShieldCheck className="size-4 text-teal" aria-hidden />}
                {stored?.integrity_ok === false ? "La huella no coincide con el contenido" : "Versión emitida e íntegra"}
              </p>
              <p className="mt-1 text-xs text-ink-soft">Emitida el {formatDateTime(version.issued_at)}</p>
              {version.snapshot_hash && (
                <p className="num mt-2 break-all rounded-lg bg-canvas px-2 py-1.5 text-[11px] leading-relaxed text-ink-soft" title="Huella SHA-256 del cálculo guardado">
                  SHA-256 {version.snapshot_hash}
                </p>
              )}
            </div>
            {stored?.documents.map((document) => (
              <div key={document.id} className="rounded-xl border border-line px-3.5 py-3 text-[13px]">
                <p className="flex items-center gap-1.5 font-medium text-ink">
                  <FileCheck2 className="size-4 text-ink-faint" aria-hidden />
                  <span className="truncate">{document.filename}</span>
                </p>
                <p className="num mt-1 break-all text-[11px] leading-relaxed text-ink-faint">SHA-256 {document.sha256}</p>
                <Button
                  variant="link"
                  size="sm"
                  className="mt-1"
                  onClick={async () => {
                    try {
                      const { blob } = await api.blob(`/quote-documents/${document.id}`);
                      saveBlob(blob, document.filename);
                    } catch (error) {
                      toast.error(errorMessage(error));
                    }
                  }}
                >
                  Descargar documento guardado
                </Button>
              </div>
            ))}
          </div>
        )}
      </aside>

      <div className="min-h-0 flex-1 overflow-auto bg-midnight/5 p-4 sm:p-6">
        {preview.isLoading ? (
          <div className="flex h-64 items-center justify-center gap-2 text-sm text-ink-soft">
            <Spinner /> Generando vista previa…
          </div>
        ) : preview.error ? (
          <ErrorState message={errorMessage(preview.error)} onRetry={() => void preview.refetch()} />
        ) : (
          <iframe
            title="Vista previa de la oferta"
            sandbox=""
            srcDoc={preview.data}
            className="mx-auto block h-[1123px] w-full max-w-[820px] rounded-md border border-line bg-white shadow-pop"
          />
        )}
      </div>
    </div>
  );
}
