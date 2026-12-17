"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, EyeOff, Lock, Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, EmptyState, ErrorState, PageLoader } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Tooltip } from "@/components/ui/tooltip";
import { api, errorMessage } from "@/lib/api";
import { useApiMutation, useGet } from "@/lib/hooks";
import { useMeta } from "@/lib/meta";
import { requiredText } from "@/lib/schemas";
import type { Permission, Role } from "@/lib/types";
import { cn } from "@/lib/utils";

const CONFIDENTIAL: Permission = "costs.view";

/** Áreas funcionales en las que se agrupan los permisos (por prefijo del código de permiso). */
const AREAS: { label: string; prefixes: string[] }[] = [
  { label: "Presupuestos y ofertas", prefixes: ["quotes"] },
  { label: "Información económica confidencial", prefixes: ["costs"] },
  { label: "Seguimiento comercial", prefixes: ["crm"] },
  { label: "Cartera", prefixes: ["clients", "projects"] },
  { label: "Base de precios", prefixes: ["tariffs", "catalog", "resources"] },
  { label: "Análisis", prefixes: ["reports", "actual_costs"] },
  { label: "Sistema", prefixes: ["imports", "settings", "users", "audit"] },
];

function groupPermissions(labels: Record<string, string>): { label: string; permissions: Permission[] }[] {
  const all = Object.keys(labels) as Permission[];
  const used = new Set<string>();
  const groups = AREAS.map((area) => {
    const permissions = area.prefixes.flatMap((prefix) => all.filter((p) => p.split(".")[0] === prefix));
    permissions.forEach((p) => used.add(p));
    return { label: area.label, permissions };
  }).filter((group) => group.permissions.length > 0);
  const rest = all.filter((p) => !used.has(p));
  return rest.length ? [...groups, { label: "Otros", permissions: rest }] : groups;
}

const roleSchema = z.object({
  name: requiredText("El nombre").max(80, "Máximo 80 caracteres"),
  description: z.string().trim().max(300, "Máximo 300 caracteres"),
  permissions: z.array(z.string()),
});
type RoleValues = z.infer<typeof roleSchema>;

function RoleDialog({
  role, labels, onClose,
}: {
  /** null = rol nuevo. */
  role: Role | null;
  labels: Record<string, string>;
  onClose: () => void;
}) {
  const groups = useMemo(() => groupPermissions(labels), [labels]);
  const form = useForm<RoleValues>({
    resolver: zodResolver(roleSchema),
    defaultValues: { name: role?.name ?? "", description: role?.description ?? "", permissions: role?.permissions ?? [] },
  });
  const { errors } = form.formState;
  const save = useApiMutation(
    (values: RoleValues) => {
      const body = { ...values, description: values.description || null };
      return role ? api.patch<Role>(`/roles/${role.id}`, body) : api.post<Role>("/roles", body);
    },
    { invalidate: ["/roles", "/users"], success: role ? "Rol actualizado" : "Rol creado", silent: true },
  );

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        title={role ? `Editar rol · ${role.name}` : "Nuevo rol"}
        description={
          role
            ? `${role.users_count} ${role.users_count === 1 ? "usuario tiene" : "usuarios tienen"} este rol. Los cambios se aplican en su siguiente petición.`
            : "Defina qué puede ver y hacer quien tenga este rol."
        }
        size="lg"
      >
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={form.handleSubmit(async (values) => {
            try {
              await save.mutateAsync(values);
              onClose();
            } catch (failure) {
              form.setError("root", { message: errorMessage(failure) });
            }
          })}
        >
          <DialogBody className="space-y-5">
            {errors.root?.message && <Alert tone="danger">{errors.root.message}</Alert>}
            {role?.is_system && (
              <Alert tone="info">Rol predefinido de STRUCTIA. Puede ajustarlo a su organización; el cambio queda registrado en la auditoría.</Alert>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nombre" error={errors.name?.message}>
                {(field) => <Input {...field} {...form.register("name")} />}
              </Field>
              <Field label="Descripción" optional error={errors.description?.message}>
                {(field) => <Input {...field} {...form.register("description")} />}
              </Field>
            </div>
            <Controller
              control={form.control}
              name="permissions"
              render={({ field }) => {
                const selected = new Set(field.value);
                const set = (permissions: Permission[], on: boolean) => {
                  const next = new Set(selected);
                  permissions.forEach((p) => (on ? next.add(p) : next.delete(p)));
                  field.onChange([...next].sort());
                };
                return (
                  <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                    {groups.map((group) => {
                      const count = group.permissions.filter((p) => selected.has(p)).length;
                      const all = count === group.permissions.length;
                      const confidential = group.permissions.includes(CONFIDENTIAL);
                      return (
                        <fieldset key={group.label} className={cn("min-w-0", confidential && "rounded-xl border border-warn/30 bg-warn-soft/50 p-3 sm:col-span-2")}>
                          <legend className="sr-only">{group.label}</legend>
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-faint">
                              {confidential && <EyeOff className="size-3.5 text-warn" aria-hidden />}
                              {group.label}
                            </p>
                            {group.permissions.length > 1 && (
                              <button type="button" className="text-xs text-teal hover:underline" onClick={() => set(group.permissions, !all)}>
                                {all ? "Quitar todos" : "Marcar todos"}
                              </button>
                            )}
                          </div>
                          <ul className="space-y-2">
                            {group.permissions.map((permission) => (
                              <li key={permission}>
                                <label className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-snug text-ink">
                                  <Checkbox
                                    className="mt-0.5"
                                    checked={selected.has(permission)}
                                    onCheckedChange={(checked) => set([permission], checked === true)}
                                  />
                                  <span>{labels[permission] ?? permission}</span>
                                </label>
                              </li>
                            ))}
                          </ul>
                          {confidential && (
                            <p className="mt-2 text-xs leading-relaxed text-ink-soft">
                              Quien no tenga este permiso no ve costes, márgenes, precios mínimos ni rentabilidad en ninguna pantalla ni documento:
                              el servidor no se los envía.
                            </p>
                          )}
                        </fieldset>
                      );
                    })}
                  </div>
                );
              }}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              {role ? "Guardar rol" : "Crear rol"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Roles de la empresa y matriz de permisos por área. */
export function RolesPanel() {
  const meta = useMeta();
  const { data: roles, isLoading, error, refetch } = useGet<Role[]>("/roles");
  const [editing, setEditing] = useState<Role | "new" | null>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);

  const remove = useApiMutation((role: Role) => api.del(`/roles/${role.id}`), {
    invalidate: ["/roles"],
    success: "Rol eliminado",
  });

  const labels = meta?.permissions as Record<string, string> | undefined;
  const groups = useMemo(() => (labels ? groupPermissions(labels) : []), [labels]);

  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />;
  if (isLoading || !roles || !labels) return <PageLoader />;

  return (
    <>
      <Card>
        <CardHeader
          title="Roles y permisos"
          description="Cada usuario tiene un rol. Los permisos se comprueban en el servidor en cada petición."
          actions={
            <Button variant="accent" size="sm" onClick={() => setEditing("new")}>
              <Plus /> Nuevo rol
            </Button>
          }
        />
        {roles.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No hay roles" />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th className="sticky left-0 z-10 min-w-64 bg-canvas">Permiso</Th>
                  {roles.map((role) => (
                    <Th key={role.id} className="min-w-32 px-2 text-center align-bottom normal-case tracking-normal">
                      <div className="flex flex-col items-center gap-1 py-2">
                        <span className="flex items-center gap-1 text-[13px] font-semibold text-ink">
                          {role.is_system && (
                            <Tooltip content="Rol predefinido de STRUCTIA">
                              <Lock className="size-3 text-ink-faint" aria-label="Rol predefinido" />
                            </Tooltip>
                          )}
                          {role.name}
                        </span>
                        <span className="text-[11px] font-normal text-ink-faint">
                          {role.users_count} {role.users_count === 1 ? "usuario" : "usuarios"}
                        </span>
                        <span className="flex items-center gap-0.5">
                          <Button variant="ghost" size="icon" className="size-7" aria-label={`Editar rol ${role.name}`} onClick={() => setEditing(role)}>
                            <Pencil className="size-3.5" />
                          </Button>
                          <Tooltip content={role.users_count > 0 ? "Tiene usuarios asignados: reasígnelos antes de eliminarlo" : null}>
                            <span>
                              <Button
                                variant="danger-ghost"
                                size="icon"
                                className="size-7"
                                aria-label={`Eliminar rol ${role.name}`}
                                disabled={role.users_count > 0}
                                onClick={() => setDeleting(role)}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </span>
                          </Tooltip>
                        </span>
                      </div>
                    </Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <PermissionGroupRows key={group.label} group={group} roles={roles} labels={labels} />
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>

      {editing && (
        <RoleDialog key={editing === "new" ? "new" : editing.id} role={editing === "new" ? null : editing} labels={labels} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`¿Eliminar el rol «${deleting?.name ?? ""}»?`}
        description="Solo pueden eliminarse roles sin usuarios asignados. Esta acción no se puede deshacer."
        confirmLabel="Eliminar rol"
        destructive
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
    </>
  );
}

function PermissionGroupRows({
  group, roles, labels,
}: {
  group: { label: string; permissions: Permission[] };
  roles: Role[];
  labels: Record<string, string>;
}) {
  return (
    <>
      <tr>
        <td colSpan={roles.length + 1} className="border-b border-line bg-canvas/40 px-5 pb-1.5 pt-3 text-[11px] font-medium uppercase tracking-wide text-ink-faint">
          {group.label}
        </td>
      </tr>
      {group.permissions.map((permission) => {
        const confidential = permission === CONFIDENTIAL;
        return (
          <Tr key={permission} className={cn(confidential && "bg-warn-soft/50")}>
            <Td className={cn("sticky left-0 z-10", confidential ? "bg-warn-soft" : "bg-surface")}>
              <span className="flex items-center gap-2">
                {labels[permission] ?? permission}
                {confidential && <Badge tone="warn">Confidencial</Badge>}
              </span>
            </Td>
            {roles.map((role) => (
              <Td key={role.id} className="px-2 text-center">
                {role.permissions.includes(permission) ? (
                  <Check className="mx-auto size-4 text-teal" aria-label="Sí" />
                ) : (
                  <span className="text-line-strong" aria-label="No">
                    ·
                  </span>
                )}
              </Td>
            ))}
          </Tr>
        );
      })}
    </>
  );
}
