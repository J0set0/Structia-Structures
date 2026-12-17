"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { forgotSchema, type ForgotValues } from "@/lib/schemas";

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<ForgotValues>({ resolver: zodResolver(forgotSchema), defaultValues: { email: "" } });

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await api.post("/auth/forgot-password", values);
      setSent(true);
    } catch (error) {
      setFailure(errorMessage(error));
    }
  });

  if (sent) {
    return (
      <div>
        <div className="mb-5 flex size-11 items-center justify-center rounded-full bg-teal-soft text-teal">
          <MailCheck className="size-5" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Revise su correo</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          Si la dirección corresponde a una cuenta activa, recibirá un enlace para restablecer la contraseña. El enlace caduca en una hora.
        </p>
        <Link href="/login" className="mt-8 inline-block text-[13px] text-teal underline-offset-4 hover:underline">
          Volver a iniciar sesión
        </Link>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Recuperar contraseña</h1>
      <p className="mt-1.5 text-sm text-ink-soft">Le enviaremos un enlace para crear una contraseña nueva.</p>
      <form onSubmit={submit} noValidate className="mt-8 space-y-4">
        {failure && <Alert tone="danger">{failure}</Alert>}
        <Field label="Correo electrónico" error={form.formState.errors.email?.message}>
          {(field) => <Input type="email" autoComplete="username" autoFocus className="h-11" {...field} {...form.register("email")} />}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={form.formState.isSubmitting}>
          Enviar enlace
        </Button>
      </form>
      <p className="mt-6 text-center text-[13px]">
        <Link href="/login" className="text-teal underline-offset-4 hover:underline">
          Volver a iniciar sesión
        </Link>
      </p>
    </div>
  );
}
