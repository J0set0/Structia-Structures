"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useApiMutation } from "@/lib/hooks";
import type { Client } from "@/lib/types";

import { CheckField, emptyToNull, FormGrid, ProvinceInput } from "./kit";

const schema = z.object({
  name: z.string().trim().min(1, "El nombre es obligatorio").max(200),
  legal_name: z.string().max(200),
  tax_id: z.string().max(30),
  email: z.string().trim().refine((v) => v === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "Correo electrónico no válido"),
  phone: z.string().max(40),
  address: z.string(),
  city: z.string().max(120),
  province: z.string().max(80),
  postal_code: z.string().max(12),
  payment_terms: z.string().max(300),
  notes: z.string(),
  is_active: z.boolean(),
});
type Values = z.infer<typeof schema>;

const EMPTY: Values = {
  name: "", legal_name: "", tax_id: "", email: "", phone: "", address: "", city: "", province: "", postal_code: "",
  payment_terms: "", notes: "", is_active: true,
};

function toValues(client: Client): Values {
  return {
    name: client.name, legal_name: client.legal_name ?? "", tax_id: client.tax_id ?? "", email: client.email ?? "",
    phone: client.phone ?? "", address: client.address ?? "", city: client.city ?? "", province: client.province ?? "",
    postal_code: client.postal_code ?? "", payment_terms: client.payment_terms ?? "", notes: client.notes ?? "",
    is_active: client.is_active,
  };
}

/** Alta y edición de cliente. */
export function ClientDialog({
  open, onOpenChange, client, onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client?: Client | null;
  onSaved?: (client: Client) => void;
}) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const { errors } = form.formState;

  useEffect(() => {
    if (open) form.reset(client ? toValues(client) : EMPTY);
  }, [open, client, form]);

  const save = useApiMutation(
    (values: Values) => {
      const body = emptyToNull(values);
      return client ? api.patch<Client>(`/clients/${client.id}`, body) : api.post<Client>("/clients", body);
    },
    {
      invalidate: ["/clients"],
      success: client ? "Cliente actualizado" : "Cliente creado",
      onSuccess: (saved) => {
        onOpenChange(false);
        onSaved?.(saved);
      },
    },
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={client ? "Editar cliente" : "Nuevo cliente"} size="lg">
        <form onSubmit={form.handleSubmit((values) => save.mutate(values))} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="space-y-4">
            <FormGrid>
              <Field label="Nombre comercial" error={errors.name?.message}>
                {(field) => <Input autoFocus {...field} {...form.register("name")} />}
              </Field>
              <Field label="Razón social" optional error={errors.legal_name?.message}>
                {(field) => <Input {...field} {...form.register("legal_name")} />}
              </Field>
              <Field label="NIF / CIF" optional error={errors.tax_id?.message}>
                {(field) => <Input {...field} {...form.register("tax_id")} />}
              </Field>
              <Field label="Teléfono" optional error={errors.phone?.message}>
                {(field) => <Input type="tel" {...field} {...form.register("phone")} />}
              </Field>
              <Field label="Correo electrónico" optional error={errors.email?.message} className="sm:col-span-2">
                {(field) => <Input type="email" {...field} {...form.register("email")} />}
              </Field>
              <Field label="Dirección" optional className="sm:col-span-2">
                {(field) => <Input {...field} {...form.register("address")} />}
              </Field>
              <Field label="Población" optional error={errors.city?.message}>
                {(field) => <Input {...field} {...form.register("city")} />}
              </Field>
              <div className="grid grid-cols-[1fr_7rem] gap-4">
                <Field label="Provincia" optional error={errors.province?.message}>
                  {(field) => <ProvinceInput {...field} {...form.register("province")} />}
                </Field>
                <Field label="C. P." optional error={errors.postal_code?.message}>
                  {(field) => <Input inputMode="numeric" {...field} {...form.register("postal_code")} />}
                </Field>
              </div>
              <Field label="Condiciones de pago" optional error={errors.payment_terms?.message} className="sm:col-span-2">
                {(field) => <Input placeholder="p. ej. Certificación mensual, pago a 60 días" {...field} {...form.register("payment_terms")} />}
              </Field>
              <Field label="Notas" optional className="sm:col-span-2">
                {(field) => <Textarea rows={3} {...field} {...form.register("notes")} />}
              </Field>
            </FormGrid>
            <Controller
              control={form.control}
              name="is_active"
              render={({ field }) => (
                <CheckField label="Cliente activo" hint="Los clientes inactivos no aparecen al crear presupuestos u obras." checked={field.value} onChange={field.onChange} />
              )}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              {client ? "Guardar cambios" : "Crear cliente"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
