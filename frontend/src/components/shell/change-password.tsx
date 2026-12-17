"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { changePasswordSchema, type ChangePasswordValues } from "@/lib/schemas";
import type { SessionUser } from "@/lib/types";

export function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { setSession } = useAuth();
  const form = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { current_password: "", new_password: "", confirm: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    try {
      const data = await api.post<{ access_token: string; user: SessionUser }>("/auth/change-password", {
        current_password: values.current_password,
        new_password: values.new_password,
      });
      setSession(data.access_token, data.user);
      toast.success("Contraseña actualizada", { description: "Las demás sesiones abiertas se han cerrado." });
      form.reset();
      onOpenChange(false);
    } catch (error) {
      form.setError("current_password", { message: errorMessage(error) });
    }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) form.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent title="Cambiar contraseña" description="Al cambiarla se cerrarán las sesiones abiertas en otros dispositivos." size="sm">
        <form onSubmit={submit} noValidate>
          <DialogBody className="space-y-4">
            <Field label="Contraseña actual" error={errors.current_password?.message}>
              {(field) => <Input type="password" autoComplete="current-password" {...field} {...form.register("current_password")} />}
            </Field>
            <Field label="Nueva contraseña" error={errors.new_password?.message} hint="Mínimo 10 caracteres, con letras y números o símbolos.">
              {(field) => <Input type="password" autoComplete="new-password" {...field} {...form.register("new_password")} />}
            </Field>
            <Field label="Repetir nueva contraseña" error={errors.confirm?.message}>
              {(field) => <Input type="password" autoComplete="new-password" {...field} {...form.register("confirm")} />}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
