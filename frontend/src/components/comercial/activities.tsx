"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { CalendarCheck, Check, ClipboardList, EllipsisVertical, Mail, MapPin, Pencil, Phone, Plus, StickyNote, Trash2, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Select, Textarea } from "@/components/ui/input";
import { SearchInput, Toolbar } from "@/components/ui/page";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { useApiMutation, useListState, usePage } from "@/lib/hooks";
import { ACTIVITY_TYPE_LABELS } from "@/lib/meta";
import type { Activity, ActivityType } from "@/lib/types";

import { ActivityDialog, type ActivityDialogState } from "./activity-dialog";
import { useToday } from "./use-today";

const TYPE_ICONS: Record<ActivityType, LucideIcon> = {
  call: Phone,
  email: Mail,
  meeting: Users,
  visit: MapPin,
  note: StickyNote,
  task: ClipboardList,
};

export function Activities() {
  const { can } = useAuth();
  const canWrite = can("crm.write");
  const today = useToday();
  const list = useListState({ sort: "-created_at", filters: { pending: "", mine: "" } });
  const { data, isLoading, error, refetch } = usePage<Activity>("/crm/activities", list.query);
  const [dialog, setDialog] = useState<ActivityDialogState>(null);
  const [completing, setCompleting] = useState<Activity | null>(null);
  const [deleting, setDeleting] = useState<Activity | null>(null);

  const remove = useApiMutation((id: string) => api.del(`/crm/activities/${id}`), {
    invalidate: ["/crm", "/dashboard"],
    success: "Actividad eliminada",
  });

  const columns = useMemo<ColumnDef<Activity, unknown>[]>(() => {
    const cols: ColumnDef<Activity, unknown>[] = [
      {
        id: "type",
        header: "Tipo",
        cell: ({ row }) => {
          const Icon = TYPE_ICONS[row.original.type] ?? ClipboardList;
          return (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-soft">
              <Icon className="size-3.5 text-ink-faint" aria-hidden />
              {ACTIVITY_TYPE_LABELS[row.original.type] ?? row.original.type}
            </span>
          );
        },
      },
      {
        id: "subject",
        header: "Asunto",
        meta: { className: "min-w-64" },
        cell: ({ row }) => (
          <div className="min-w-0 max-w-md">
            <p className="truncate font-medium text-ink">{row.original.subject}</p>
            {(row.original.outcome || row.original.notes) && (
              <p className="truncate text-xs text-ink-soft">{row.original.outcome ? `Resultado: ${row.original.outcome}` : row.original.notes}</p>
            )}
          </div>
        ),
      },
      {
        id: "related",
        header: "Relacionado con",
        cell: ({ row }) =>
          row.original.quote_id || row.original.client_name ? (
            <div className="min-w-0 whitespace-nowrap">
              {row.original.quote_id && can("quotes.read") ? (
                <Link href={`/presupuestos/${row.original.quote_id}`} className="font-medium text-teal hover:underline">
                  {row.original.quote_number}
                </Link>
              ) : (
                row.original.quote_number && <span className="font-medium">{row.original.quote_number}</span>
              )}
              {row.original.client_name && <p className="max-w-52 truncate text-xs text-ink-soft">{row.original.client_name}</p>}
            </div>
          ) : (
            <span className="text-ink-faint">—</span>
          ),
      },
      {
        id: "due_at",
        header: "Vence",
        meta: { sortKey: "due_at" },
        cell: ({ row }) => {
          const { due_at: due, completed_at: done } = row.original;
          if (!due) return <span className="text-ink-faint">—</span>;
          const overdue = !done && today !== null && due.slice(0, 10) < today;
          return (
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="num text-ink-soft">{formatDateTime(due)}</span>
              {overdue && <Badge tone="danger">Vencida</Badge>}
            </span>
          );
        },
      },
      {
        id: "completed_at",
        header: "Estado",
        meta: { sortKey: "completed_at" },
        cell: ({ row }) =>
          row.original.completed_at ? (
            <Badge tone="teal" title={formatDateTime(row.original.completed_at)}>
              <Check className="size-3" aria-hidden /> Completada
            </Badge>
          ) : (
            <Badge tone="info">Pendiente</Badge>
          ),
      },
      { id: "user", header: "Responsable", cell: ({ row }) => <span className="whitespace-nowrap text-ink-soft">{row.original.user_name ?? "—"}</span> },
      {
        id: "created_at",
        header: "Registrada",
        meta: { sortKey: "created_at" },
        cell: ({ row }) => <span className="num whitespace-nowrap text-ink-faint">{formatDateTime(row.original.created_at)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        id: "actions",
        header: () => <span className="sr-only">Acciones</span>,
        meta: { align: "right" },
        cell: ({ row }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Acciones de «${row.original.subject}»`}>
                <EllipsisVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {!row.original.completed_at && (
                <DropdownMenuItem onSelect={() => setCompleting(row.original)}>
                  <CalendarCheck /> Completar
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => setDialog({ mode: "edit", activity: row.original })}>
                <Pencil /> Editar
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => setDeleting(row.original)}>
                <Trash2 /> Eliminar
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      });
    }
    return cols;
  }, [can, canWrite, today]);

  const filtered = Boolean(list.state.q || list.state.filters.pending || list.state.filters.mine);

  return (
    <Card>
      <Toolbar>
        <SearchInput value={list.state.q} onChange={list.setSearch} placeholder="Buscar por asunto, notas o cliente…" />
        <div className="w-44">
          <Select aria-label="Estado" value={list.state.filters.pending ?? ""} onChange={(event) => list.setFilter("pending", event.target.value)}>
            <option value="">Todas</option>
            <option value="true">Pendientes</option>
            <option value="false">Completadas</option>
          </Select>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink-soft">
          <Switch checked={list.state.filters.mine === "true"} onCheckedChange={(checked) => list.setFilter("mine", checked ? "true" : "")} />
          Solo las mías
        </label>
        {canWrite && (
          <Button variant="accent" className="ml-auto" onClick={() => setDialog({ mode: "create" })}>
            <Plus /> Nueva actividad
          </Button>
        )}
      </Toolbar>
      <DataTable
        columns={columns}
        data={data?.data}
        meta={data?.meta}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={() => void refetch()}
        sort={list.state.sort}
        onSortChange={list.setSort}
        onPageChange={list.setPage}
        getRowId={(row) => row.id}
        empty={{
          icon: ClipboardList,
          title: filtered ? "Ninguna actividad coincide con el filtro" : "Todavía no hay actividades",
          description: filtered ? undefined : "Registre llamadas, visitas y tareas de seguimiento para no perder ninguna oferta.",
        }}
      />

      <ActivityDialog state={dialog} onClose={() => setDialog(null)} />
      <CompleteDialog activity={completing} onClose={() => setCompleting(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Eliminar actividad"
        description={deleting ? `Se eliminará «${deleting.subject}». Esta acción no se puede deshacer.` : undefined}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (deleting ? remove.mutateAsync(deleting.id) : undefined)}
      />
    </Card>
  );
}

function CompleteDialog({ activity, onClose }: { activity: Activity | null; onClose: () => void }) {
  const [outcome, setOutcome] = useState("");
  const mutation = useApiMutation(
    (id: string) => api.post<Activity>(`/crm/activities/${id}/complete`, { outcome: outcome.trim() || null }),
    {
      invalidate: ["/crm", "/dashboard"],
      success: "Tarea completada",
      onSuccess: () => {
        setOutcome("");
        onClose();
      },
    },
  );
  return (
    <Dialog
      open={activity !== null}
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) {
          setOutcome("");
          onClose();
        }
      }}
    >
      <DialogContent title="Completar tarea" description={activity?.subject} size="sm">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (activity) mutation.mutate(activity.id);
          }}
        >
          <DialogBody>
            <Field label="Resultado" optional hint="Qué se acordó o cuál es el siguiente paso.">
              {(field) => <Textarea rows={3} maxLength={400} autoFocus value={outcome} onChange={(event) => setOutcome(event.target.value)} {...field} />}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
              Cancelar
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              Completar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
