"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { DemoBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ErrorState, PageLoader } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useApiMutation, useGet } from "@/lib/hooks";
import { PROVINCES } from "@/lib/meta";
import { requiredText } from "@/lib/schemas";
import type { Company } from "@/lib/types";

const schema = z.object({
  name: requiredText("El nombre comercial").max(200, "Máximo 200 caracteres"),
  legal_name: requiredText("La razón social").max(200, "Máximo 200 caracteres"),
  tax_id: z.string().trim().max(30, "Máximo 30 caracteres"),
  address: z.string().trim(),
  city: z.string().trim().max(120, "Máximo 120 caracteres"),
  province: z.string().trim().max(80),
  postal_code: z.string().trim().max(12, "Máximo 12 caracteres"),
  phone: z.string().trim().max(40, "Máximo 40 caracteres"),
  email: z.string().trim().refine((value) => value === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value), "Correo electrónico no válido"),
  website: z.string().trim().max(200, "Máximo 200 caracteres"),
});
type Values = z.infer<typeof schema>;

const toValues = (company: Company): Values => ({
  name: company.name,
  legal_name: company.legal_name,
  tax_id: company.tax_id ?? "",
  address: company.address ?? "",
  city: company.city ?? "",
  province: company.province ?? "",
  postal_code: company.postal_code ?? "",
  phone: company.phone ?? "",
  email: company.email ?? "",
  website: company.website ?? "",
});

const emptyToNull = (values: Values) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === "" ? null : value]));

/** Datos fiscales y de contacto de la empresa: aparecen en la cabecera de las ofertas PDF. */
export function CompanyForm() {
  const { data, isLoading, error, refetch } = useGet<Company>("/company");
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: data ? toValues(data) : undefined });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (data) form.reset(toValues(data));
  }, [data, form]);

  const save = useApiMutation((values: Values) => api.patch<Company>("/company", emptyToNull(values)), {
    invalidate: ["/company"],
    success: "Datos de empresa guardados",
    silent: true,
  });

  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />;
  if (isLoading || !data) return <PageLoader />;

  const provinces = data.province && !PROVINCES.includes(data.province) ? [data.province, ...PROVINCES] : PROVINCES;

  return (
    <Card className="max-w-3xl">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            Datos de la empresa {data.is_demo && <DemoBadge />}
          </span>
        }
        description="Se imprimen en la cabecera y el pie de las ofertas. Los cambios no alteran las ofertas ya emitidas."
      />
      <CardBody>
        <form
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={form.handleSubmit(async (values) => {
            try {
              await save.mutateAsync(values);
            } catch (failure) {
              form.setError("root", { message: errorMessage(failure) });
            }
          })}
        >
          <Field label="Nombre comercial" error={errors.name?.message}>
            {(field) => <Input {...field} {...form.register("name")} />}
          </Field>
          <Field label="Razón social" error={errors.legal_name?.message}>
            {(field) => <Input {...field} {...form.register("legal_name")} />}
          </Field>
          <Field label="NIF" optional error={errors.tax_id?.message}>
            {(field) => <Input {...field} {...form.register("tax_id")} />}
          </Field>
          <Field label="Teléfono" optional error={errors.phone?.message}>
            {(field) => <Input type="tel" {...field} {...form.register("phone")} />}
          </Field>
          <Field label="Dirección" optional className="sm:col-span-2" error={errors.address?.message}>
            {(field) => <Input {...field} {...form.register("address")} />}
          </Field>
          <Field label="Población" optional error={errors.city?.message}>
            {(field) => <Input {...field} {...form.register("city")} />}
          </Field>
          <div className="grid grid-cols-[1fr_7rem] gap-4">
            <Field label="Provincia" optional error={errors.province?.message}>
              {(field) => (
                <Select {...field} {...form.register("province")}>
                  <option value="">—</option>
                  {provinces.map((province) => (
                    <option key={province} value={province}>
                      {province}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="C. P." optional error={errors.postal_code?.message}>
              {(field) => <Input inputMode="numeric" {...field} {...form.register("postal_code")} />}
            </Field>
          </div>
          <Field label="Correo electrónico" optional error={errors.email?.message}>
            {(field) => <Input type="email" {...field} {...form.register("email")} />}
          </Field>
          <Field label="Sitio web" optional error={errors.website?.message}>
            {(field) => <Input placeholder="www.ejemplo.es" {...field} {...form.register("website")} />}
          </Field>
          {errors.root?.message && (
            <p role="alert" className="text-[13px] text-danger sm:col-span-2">
              {errors.root.message}
            </p>
          )}
          <div className="flex items-center justify-end gap-2 sm:col-span-2">
            <Button variant="outline" disabled={!isDirty || save.isPending} onClick={() => form.reset(toValues(data))}>
              Descartar
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!isDirty}>
              Guardar cambios
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
