"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAll, useApiMutation } from "@/lib/hooks";
import { ACTIVITY_TYPE_LABELS } from "@/lib/meta";
import type { Activity, ActivityType, Client, QuoteRow } from "@/lib/types";

const schema = z.object({
  type: z.enum(["call", "email", "meeting", "visit", "note", "task"]),
  subject: z.string().trim().min(1, "Indique el asunto").max(240, "Máximo 240 caracteres"),
  notes: z.string().trim(),
  due_at: z.string(),
  quote_id: z.string().nullable(),
  client_id: z.string().nullable(),
});
type Values = z.infer<typeof schema>;

const EMPTY: Values = { type: "task", subject: "", notes: "", due_at: "", quote_id: null, client_id: null };

/** ISO (UTC) → valor de <input type="datetime-local"> en hora local. Solo desde efectos o manejadores. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const toIso = (local: string): string | null => (local ? new Date(local).toISOString() : null);

export type ActivityDialogState = { mode: "create"; defaults?: Partial<Pick<Values, "quote_id" | "client_id">> } | { mode: "edit"; activity: Activity } | null;

/** Alta y edición de actividades y tareas comerciales. */
export function ActivityDialog({ state, onClose }: { state: ActivityDialogState; onClose: () => void }) {
  const { can } = useAuth();
  const open = state !== null;
  const editing = state?.mode === "edit" ? state.activity : null;
  const quotes = useAll<QuoteRow>("/quotes", { sort: "-updated_at" }, { enabled: open && !editing && can("quotes.read") });
  const clients = useAll<Client>("/clients", { sort: "name" }, { enabled: open && !editing && can("clients.read") });

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const { reset } = form;
  const { errors } = form.formState;
  const type = useWatch({ control: form.control, name: "type" });
  const quoteId = useWatch({ control: form.control, name: "quote_id" });

  useEffect(() => {
    if (!state) return;
    if (state.mode === "edit") {
      const a = state.activity;
      reset({ type: a.type, subject: a.subject, notes: a.notes ?? "", due_at: toLocalInput(a.due_at), quote_id: a.quote_id, client_id: a.client_id });
    } else {
      reset({ ...EMPTY, ...state.defaults });
    }
  }, [state, reset]);

  const mutation = useApiMutation(
    (values: Values) => {
      const common = { type: values.type as ActivityType, subject: values.subject, notes: values.notes || null, due_at: toIso(values.due_at) };
      return editing
        ? api.patch<Activity>(`/crm/activities/${editing.id}`, common)
        : api.post<Activity>("/crm/activities", { ...common, quote_id: values.quote_id, client_id: values.client_id });
    },
    { invalidate: ["/crm", "/dashboard"], success: editing ? "Actividad actualizada" : "Actividad registrada", onSuccess: onClose },
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !mutation.isPending && onClose()}>
      <DialogContent title={editing ? "Editar actividad" : "Nueva actividad"} size="md">
        <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
          <DialogBody className="grid gap-4 sm:grid-cols-2">
            <Field label="Tipo">
              {(field) => (
                <Select {...field} {...form.register("type")}>
                  {Object.entries(ACTIVITY_TYPE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label={type === "task" ? "Vence" : "Fecha prevista"}
              optional
              hint={type === "task" ? "Las tareas con vencimiento aparecen en el panel." : "Sin fecha, se registra como ya realizada."}
            >
              {(field) => <Input type="datetime-local" {...field} {...form.register("due_at")} />}
            </Field>
            <Field label="Asunto" error={errors.subject?.message} className="sm:col-span-2">
              {(field) => <Input autoFocus placeholder="Llamada de seguimiento, visita a obra…" {...field} {...form.register("subject")} />}
            </Field>
            <Field label="Notas" optional className="sm:col-span-2">
              {(field) => <Textarea rows={3} {...field} {...form.register("notes")} />}
            </Field>
            {editing ? (
              (editing.quote_number || editing.client_name) && (
                <p className="text-[13px] text-ink-soft sm:col-span-2">
                  Asociada a {[editing.quote_number, editing.client_name].filter(Boolean).join(" · ")}
                </p>
              )
            ) : (
              <>
                {can("quotes.read") && (
                  <Field label="Presupuesto" optional>
                    {(field) => (
                      <Controller
                        control={form.control}
                        name="quote_id"
                        render={({ field: control }) => (
                          <Combobox
                            {...field}
                            value={control.value}
                            onChange={control.onChange}
                            clearable
                            loading={quotes.isLoading}
                            placeholder="Sin presupuesto"
                            searchPlaceholder="Buscar presupuesto…"
                            options={(quotes.data ?? []).map((quote) => ({ value: quote.id, label: `${quote.number} · ${quote.title}`, hint: quote.client_name }))}
                          />
                        )}
                      />
                    )}
                  </Field>
                )}
                {can("clients.read") && (
                  <Field label="Cliente" optional hint={quoteId ? "Se tomará el cliente del presupuesto." : undefined}>
                    {(field) => (
                      <Controller
                        control={form.control}
                        name="client_id"
                        render={({ field: control }) => (
                          <Combobox
                            {...field}
                            value={quoteId ? null : control.value}
                            onChange={control.onChange}
                            clearable
                            disabled={Boolean(quoteId)}
                            loading={clients.isLoading}
                            placeholder={quoteId ? "El del presupuesto" : "Sin cliente"}
                            searchPlaceholder="Buscar cliente…"
                            options={(clients.data ?? []).map((client) => ({ value: client.id, label: client.name, hint: client.city ?? undefined }))}
                          />
                        )}
                      />
                    )}
                  </Field>
                )}
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
              Cancelar
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              {editing ? "Guardar" : "Registrar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
