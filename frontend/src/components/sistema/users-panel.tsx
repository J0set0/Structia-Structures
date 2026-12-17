"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import { KeyRound, MoreHorizontal, Pencil, UserCheck, UserPlus, UserX, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { useApiMutation, useGet } from "@/lib/hooks";
import { passwordSchema, requiredText } from "@/lib/schemas";
import type { Role, UserRow } from "@/lib/types";

const PASSWORD_HINT = "Mínimo 10 caracteres, con letras y números o símbolos.";

const createSchema = z.object({
  full_name: requiredText("El nombre").max(160, "Máximo 160 caracteres"),
  email: z.string().trim().min(1, "Introduzca el correo electrónico").regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "Correo electrónico no válido"),
  role_id: z.string().min(1, "Seleccione un rol"),
  password: passwordSchema,
});
type CreateValues = z.infer<typeof createSchema>;

const editSchema = z.object({
  full_name: requiredText("El nombre").max(160, "Máximo 160 caracteres"),
  role_id: z.string().min(1, "Seleccione un rol"),
});
type EditValues = z.infer<typeof editSchema>;

const passwordFormSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((values) => values.password === values.confirm, { path: ["confirm"], message: "Las contraseñas no coinciden" });
type PasswordValues = z.infer<typeof passwordFormSchema>;

function RoleOptions({ roles }: { roles: Role[] }) {
  return (
    <>
      <option value="">Seleccionar rol…</option>
      {roles.map((role) => (
        <option key={role.id} value={role.id}>
          {role.name}
        </option>
      ))}
    </>
  );
}

function CreateUserDialog({ open, onOpenChange, roles }: { open: boolean; onOpenChange: (open: boolean) => void; roles: Role[] }) {
  const form = useForm<CreateValues>({
    resolver: zodResolver(createSchema),
    defaultValues: { full_name: "", email: "", role_id: "", password: "" },
  });
  const { errors } = form.formState;
  const create = useApiMutation((values: CreateValues) => api.post<UserRow>("/users", { ...values, is_active: true }), {
    invalidate: ["/users", "/roles"],
    success: (user) => `Usuario ${user.full_name} creado`,
    silent: true,
  });
  const close = (next: boolean) => {
    if (!next) form.reset();
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent title="Nuevo usuario" description="Comunique la contraseña inicial al usuario por un canal seguro; podrá cambiarla al entrar." size="sm">
        <form
          noValidate
          onSubmit={form.handleSubmit(async (values) => {
            try {
              await create.mutateAsync(values);
              close(false);
            } catch (failure) {
              form.setError("root", { message: errorMessage(failure) });
            }
          })}
        >
          <DialogBody className="space-y-4">
            {errors.root?.message && <Alert tone="danger">{errors.root.message}</Alert>}
            <Field label="Nombre y apellidos" error={errors.full_name?.message}>
              {(field) => <Input autoComplete="off" {...field} {...form.register("full_name")} />}
            </Field>
            <Field label="Correo electrónico" error={errors.email?.message} hint="Será su identificador de acceso.">
              {(field) => <Input type="email" autoComplete="off" {...field} {...form.register("email")} />}
            </Field>
            <Field label="Rol" error={errors.role_id?.message}>
              {(field) => (
                <Select {...field} {...form.register("role_id")}>
                  <RoleOptions roles={roles} />
                </Select>
              )}
            </Field>
            <Field label="Contraseña inicial" error={errors.password?.message} hint={PASSWORD_HINT}>
              {(field) => <Input type="password" autoComplete="new-password" {...field} {...form.register("password")} />}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => close(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={create.isPending}>
              Crear usuario
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditUserDialog({ user, onClose, roles }: { user: UserRow; onClose: () => void; roles: Role[] }) {
  const form = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    defaultValues: { full_name: user.full_name, role_id: user.role_id },
  });
  const { errors } = form.formState;
  const update = useApiMutation((values: EditValues) => api.patch<UserRow>(`/users/${user.id}`, values), {
    invalidate: ["/users", "/roles"],
    success: "Usuario actualizado",
    silent: true,
  });

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent title="Editar usuario" description={user.email} size="sm">
        <form
          noValidate
          onSubmit={form.handleSubmit(async (values) => {
            try {
              await update.mutateAsync(values);
              onClose();
            } catch (failure) {
              form.setError("root", { message: errorMessage(failure) });
            }
          })}
        >
          <DialogBody className="space-y-4">
            {errors.root?.message && <Alert tone="danger">{errors.root.message}</Alert>}
            <Field label="Nombre y apellidos" error={errors.full_name?.message}>
              {(field) => <Input {...field} {...form.register("full_name")} />}
            </Field>
            <Field label="Rol" error={errors.role_id?.message} hint="El rol determina qué puede ver y hacer, incluido el acceso a costes y márgenes.">
              {(field) => (
                <Select {...field} {...form.register("role_id")}>
                  <RoleOptions roles={roles} />
                </Select>
              )}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={update.isPending}>
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const form = useForm<PasswordValues>({ resolver: zodResolver(passwordFormSchema), defaultValues: { password: "", confirm: "" } });
  const { errors } = form.formState;
  const reset = useApiMutation((values: PasswordValues) => api.patch<UserRow>(`/users/${user.id}`, { password: values.password }), {
    invalidate: ["/users"],
    success: `Contraseña de ${user.full_name} restablecida`,
    silent: true,
  });

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        title="Restablecer contraseña"
        description={`Se cerrarán todas las sesiones abiertas de ${user.full_name}. Comuníquele la nueva contraseña por un canal seguro.`}
        size="sm"
      >
        <form
          noValidate
          onSubmit={form.handleSubmit(async (values) => {
            try {
              await reset.mutateAsync(values);
              onClose();
            } catch (failure) {
              form.setError("root", { message: errorMessage(failure) });
            }
          })}
        >
          <DialogBody className="space-y-4">
            {errors.root?.message && <Alert tone="danger">{errors.root.message}</Alert>}
            <Field label="Nueva contraseña" error={errors.password?.message} hint={PASSWORD_HINT}>
              {(field) => <Input type="password" autoComplete="new-password" {...field} {...form.register("password")} />}
            </Field>
            <Field label="Repetir contraseña" error={errors.confirm?.message}>
              {(field) => <Input type="password" autoComplete="new-password" {...field} {...form.register("confirm")} />}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={reset.isPending}>
              Restablecer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Usuarios de la empresa: alta, rol, activación y restablecimiento de contraseña. */
export function UsersPanel() {
  const { user: me } = useAuth();
  const users = useGet<UserRow[]>("/users");
  const roles = useGet<Role[]>("/roles");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [resetting, setResetting] = useState<UserRow | null>(null);
  const [toggling, setToggling] = useState<UserRow | null>(null);

  const toggle = useApiMutation((target: UserRow) => api.patch<UserRow>(`/users/${target.id}`, { is_active: !target.is_active }), {
    invalidate: ["/users", "/roles"],
    success: (updated) => (updated.is_active ? `${updated.full_name} vuelve a tener acceso` : `${updated.full_name} ya no puede acceder`),
  });

  const columns = useMemo<ColumnDef<UserRow, unknown>[]>(
    () => [
      {
        id: "user",
        header: "Usuario",
        meta: { className: "min-w-56" },
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate font-medium text-ink">
              {row.original.full_name}
              {row.original.id === me?.id && <Badge tone="outline">Usted</Badge>}
            </p>
            <p className="truncate text-xs text-ink-soft">{row.original.email}</p>
          </div>
        ),
      },
      { id: "role", header: "Rol", cell: ({ row }) => <span className="whitespace-nowrap">{row.original.role_name ?? "—"}</span> },
      {
        id: "status",
        header: "Estado",
        cell: ({ row }) => (row.original.is_active ? <Badge tone="teal">Activo</Badge> : <Badge tone="neutral">Desactivado</Badge>),
      },
      {
        id: "last_login",
        header: "Último acceso",
        cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{row.original.last_login_at ? formatDateTime(row.original.last_login_at) : "Nunca"}</span>,
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Acciones</span>,
        meta: { align: "right" },
        cell: ({ row }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Acciones para ${row.original.full_name}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => setEditing(row.original)}>
                <Pencil /> Editar nombre y rol
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setResetting(row.original)}>
                <KeyRound /> Restablecer contraseña
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {row.original.is_active ? (
                <DropdownMenuItem destructive onSelect={() => setToggling(row.original)}>
                  <UserX /> Desactivar acceso
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => toggle.mutate(row.original)}>
                  <UserCheck /> Reactivar acceso
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [me?.id, toggle],
  );

  const loadError = users.error ?? roles.error;

  return (
    <>
      <Card>
        <CardHeader
          title="Usuarios"
          description="Cada persona accede con su propia cuenta. Desactivar a un usuario cierra sus sesiones y conserva su histórico."
          actions={
            <Button variant="accent" size="sm" onClick={() => setCreating(true)} disabled={!roles.data}>
              <UserPlus /> Nuevo usuario
            </Button>
          }
        />
        <DataTable
          columns={columns}
          data={users.data}
          loading={users.isLoading}
          error={loadError ? errorMessage(loadError) : null}
          onRetry={() => {
            void users.refetch();
            void roles.refetch();
          }}
          getRowId={(row) => row.id}
          rowClassName={(row) => (row.is_active ? undefined : "opacity-60")}
          empty={{ icon: Users, title: "No hay usuarios" }}
        />
      </Card>

      <CreateUserDialog open={creating} onOpenChange={setCreating} roles={roles.data ?? []} />
      {editing && <EditUserDialog key={editing.id} user={editing} roles={roles.data ?? []} onClose={() => setEditing(null)} />}
      {resetting && <ResetPasswordDialog key={resetting.id} user={resetting} onClose={() => setResetting(null)} />}
      <ConfirmDialog
        open={toggling !== null}
        onOpenChange={(open) => !open && setToggling(null)}
        title={`¿Desactivar a ${toggling?.full_name ?? ""}?`}
        description="No podrá iniciar sesión y se cerrarán sus sesiones abiertas. Sus presupuestos y su actividad se conservan; puede reactivarlo cuando quiera."
        confirmLabel="Desactivar"
        destructive
        onConfirm={() => (toggling ? toggle.mutateAsync(toggling) : undefined)}
      />
    </>
  );
}
