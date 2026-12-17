"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useApiMutation, useGet } from "@/lib/hooks";
import type { QuoteRow } from "@/lib/types";

const schema = z.object({
  probability: z.string().trim().refine((value) => value === "" || (/^\d{1,3}$/.test(value) && Number(value) <= 100), "Entre 0 y 100"),
  expected_close: z.string(),
  next_action: z.string().trim().max(300, "Máximo 300 caracteres"),
  next_action_at: z.string(),
  owner_id: z.string(),
});
type Values = z.infer<typeof schema>;

export interface DirectoryUser {
  id: string;
  full_name: string;
}

/** Datos de seguimiento comercial de un presupuesto: probabilidad, cierre previsto, próxima acción y responsable. */
export function FollowUpDialog({ quote, onClose }: { quote: QuoteRow | null; onClose: () => void }) {
  const users = useGet<DirectoryUser[]>("/users/directory", undefined, { enabled: quote !== null, staleTime: 300_000 });
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { probability: "", expected_close: "", next_action: "", next_action_at: "", owner_id: "" },
  });
  const { reset } = form;
  const { errors } = form.formState;

  useEffect(() => {
    if (quote) {
      reset({
        probability: quote.probability === null ? "" : String(quote.probability),
        expected_close: quote.expected_close ?? "",
        next_action: quote.next_action ?? "",
        next_action_at: quote.next_action_at ?? "",
        owner_id: quote.owner_id,
      });
    }
  }, [quote, reset]);

  const mutation = useApiMutation(
    (values: Values) =>
      api.patch<QuoteRow>(`/quotes/${quote?.id}`, {
        probability: values.probability === "" ? null : Number(values.probability),
        expected_close: values.expected_close || null,
        next_action: values.next_action || null,
        next_action_at: values.next_action_at || null,
        owner_id: values.owner_id || undefined,
      }),
    { invalidate: ["/crm", "/quotes", "/dashboard"], success: "Seguimiento actualizado", onSuccess: onClose },
  );

  return (
    <Dialog open={quote !== null} onOpenChange={(open) => !open && !mutation.isPending && onClose()}>
      <DialogContent title="Seguimiento comercial" description={quote ? `${quote.number} · ${quote.title}` : undefined} size="md">
        <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
          <DialogBody className="grid gap-4 sm:grid-cols-2">
            <Field label="Próxima acción" optional error={errors.next_action?.message} className="sm:col-span-2">
              {(field) => <Input placeholder="Llamar para resolver dudas, enviar revisión…" {...field} {...form.register("next_action")} />}
            </Field>
            <Field label="Fecha de la próxima acción" optional>
              {(field) => <Input type="date" {...field} {...form.register("next_action_at")} />}
            </Field>
            <Field label="Cierre previsto" optional>
              {(field) => <Input type="date" {...field} {...form.register("expected_close")} />}
            </Field>
            <Field label="Probabilidad de éxito (%)" optional error={errors.probability?.message}>
              {(field) => <Input inputMode="numeric" className="num" placeholder="0–100" {...field} {...form.register("probability")} />}
            </Field>
            <Field label="Responsable">
              {(field) => (
                <Select {...field} {...form.register("owner_id")}>
                  {quote && !users.data?.some((user) => user.id === quote.owner_id) && <option value={quote.owner_id}>{quote.owner_name ?? "—"}</option>}
                  {users.data?.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.full_name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
              Cancelar
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
