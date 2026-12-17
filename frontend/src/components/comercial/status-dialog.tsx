"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { QuoteStatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useApiMutation } from "@/lib/hooks";
import { QUOTE_STATUS_LABELS } from "@/lib/meta";
import type { QuoteRow, QuoteStatus } from "@/lib/types";

const schema = z.object({ note: z.string().trim().max(1000, "Máximo 1000 caracteres"), lost_reason: z.string().trim().max(400, "Máximo 400 caracteres") });
type Values = z.infer<typeof schema>;

const HINTS: Partial<Record<QuoteStatus, string>> = {
  sent: "Para marcarla como enviada, la versión actual debe estar emitida.",
  accepted: "Se aceptará la última versión emitida, que quedará vinculada al presupuesto. Esta acción no se puede deshacer.",
  rejected: "La oferta se cerrará como perdida. Podrá reabrirla más adelante si el cliente retoma la negociación.",
  expired: "La oferta se cerrará como caducada.",
};

export interface StatusChange {
  quote: Pick<QuoteRow, "id" | "number" | "title" | "status">;
  to: QuoteStatus;
}

/** Cambio de estado comercial de un presupuesto, con nota y motivo de pérdida cuando procede. */
export function StatusDialog({ change, onClose }: { change: StatusChange | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={change !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent title="Cambiar estado" description={change ? `${change.quote.number} · ${change.quote.title}` : undefined} size="sm">
        {change && <StatusForm key={`${change.quote.id}-${change.to}`} change={change} onClose={onClose} onBusyChange={setBusy} />}
      </DialogContent>
    </Dialog>
  );
}

function StatusForm({ change, onClose, onBusyChange }: { change: StatusChange; onClose: () => void; onBusyChange: (busy: boolean) => void }) {
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { note: "", lost_reason: "" } });
  const rejecting = change.to === "rejected";

  const mutation = useApiMutation(
    (values: Values) =>
      api.post<QuoteRow>(`/quotes/${change.quote.id}/status`, {
        status: change.to,
        note: values.note || null,
        lost_reason: rejecting ? values.lost_reason : null,
      }),
    {
      invalidate: ["/crm", "/quotes", "/dashboard", "/reports", "/projects"],
      success: `${change.quote.number}: ${QUOTE_STATUS_LABELS[change.to]}`,
      onSuccess: onClose,
      silent: true,
    },
  );

  const submit = form.handleSubmit(async (values) => {
    if (rejecting && !values.lost_reason) {
      form.setError("lost_reason", { message: "Indique el motivo de la pérdida" });
      return;
    }
    setFailure(null);
    onBusyChange(true);
    try {
      await mutation.mutateAsync(values);
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      onBusyChange(false);
    }
  });

  return (
    <form onSubmit={submit} noValidate>
      <DialogBody className="space-y-4">
        <div className="flex items-center gap-2 text-[13px] text-ink-soft">
          <QuoteStatusBadge status={change.quote.status} />
          <span aria-hidden>→</span>
          <span className="sr-only">pasa a</span>
          <QuoteStatusBadge status={change.to} />
        </div>
        {HINTS[change.to] && <p className="text-[13px] leading-relaxed text-ink-soft">{HINTS[change.to]}</p>}
        {failure && <Alert tone="danger">{failure}</Alert>}
        {rejecting && (
          <Field label="Motivo de la pérdida" error={form.formState.errors.lost_reason?.message}>
            {(field) => <Textarea rows={2} placeholder="Precio, plazo, adjudicada a otra empresa…" {...field} {...form.register("lost_reason")} />}
          </Field>
        )}
        <Field label="Nota" optional error={form.formState.errors.note?.message} hint="Queda registrada en el historial del presupuesto.">
          {(field) => <Textarea rows={3} {...field} {...form.register("note")} />}
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
          Cancelar
        </Button>
        <Button type="submit" variant={rejecting ? "danger" : "primary"} loading={mutation.isPending}>
          {`Marcar como ${QUOTE_STATUS_LABELS[change.to].toLowerCase()}`}
        </Button>
      </DialogFooter>
    </form>
  );
}
