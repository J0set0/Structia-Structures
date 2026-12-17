"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { loginSchema, type LoginValues } from "@/lib/schemas";

/** Solo se aceptan destinos internos para evitar redirecciones abiertas. */
function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/";
}

export default function LoginPage() {
  const { status, login } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    if (status === "authenticated") router.replace(next);
  }, [status, router, next]);

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await login(values.email, values.password);
    } catch (error) {
      setFailure(errorMessage(error));
      form.setFocus("password");
    }
  });

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Iniciar sesión</h1>
      <p className="mt-1.5 text-sm text-ink-soft">Acceda con su cuenta de empresa.</p>
      <form onSubmit={submit} noValidate className="mt-8 space-y-4">
        {failure && <Alert tone="danger">{failure}</Alert>}
        {params.get("restablecida") && !failure && <Alert tone="info">Contraseña actualizada. Ya puede iniciar sesión.</Alert>}
        <Field label="Correo electrónico" error={errors.email?.message}>
          {(field) => <Input type="email" autoComplete="username" autoFocus className="h-11" {...field} {...form.register("email")} />}
        </Field>
        <Field label="Contraseña" error={errors.password?.message}>
          {(field) => <Input type="password" autoComplete="current-password" className="h-11" {...field} {...form.register("password")} />}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={isSubmitting || status === "authenticated"}>
          Entrar
        </Button>
      </form>
      <p className="mt-6 text-center text-[13px]">
        <Link href="/recuperar" className="text-teal underline-offset-4 hover:underline">
          ¿Ha olvidado su contraseña?
        </Link>
      </p>
    </div>
  );
}
