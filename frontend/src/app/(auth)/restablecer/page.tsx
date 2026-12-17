"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { resetSchema, type ResetValues } from "@/lib/schemas";

export default function ResetPasswordPage() {
  const token = useSearchParams().get("token");
  const router = useRouter();
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<ResetValues>({ resolver: zodResolver(resetSchema), defaultValues: { password: "", confirm: "" } });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await api.post("/auth/reset-password", { token, password: values.password });
      router.replace("/login?restablecida=1");
    } catch (error) {
      setFailure(errorMessage(error));
    }
  });

  if (!token) {
    return (
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Enlace no válido</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">El enlace está incompleto o ha caducado. Solicite uno nuevo.</p>
        <Link href="/recuperar" className="mt-8 inline-block text-[13px] text-teal underline-offset-4 hover:underline">
          Solicitar un enlace nuevo
        </Link>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Nueva contraseña</h1>
      <p className="mt-1.5 text-sm text-ink-soft">Elija una contraseña de al menos 10 caracteres.</p>
      <form onSubmit={submit} noValidate className="mt-8 space-y-4">
        {failure && <Alert tone="danger">{failure}</Alert>}
        <Field label="Nueva contraseña" error={errors.password?.message}>
          {(field) => <Input type="password" autoComplete="new-password" autoFocus className="h-11" {...field} {...form.register("password")} />}
        </Field>
        <Field label="Repetir contraseña" error={errors.confirm?.message}>
          {(field) => <Input type="password" autoComplete="new-password" className="h-11" {...field} {...form.register("confirm")} />}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={isSubmitting}>
          Guardar contraseña
        </Button>
      </form>
    </div>
  );
}
