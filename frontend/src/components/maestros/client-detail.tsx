"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CalendarClock, FileText, HardHat, History, Mail, Pencil, Phone, Plus, Star, Trash2, UserRound } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { Badge, DemoBadge, QuoteStatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { EmptyState, ErrorState, PageLoader, Skeleton } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Detail, PageContainer, PageHeader, Stat } from "@/components/ui/page";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/decimal";
import { useApiMutation, useGet } from "@/lib/hooks";
import { ACTIVITY_TYPE_LABELS, PROJECT_STATUS_LABELS } from "@/lib/meta";
import type { ClientDetail, Contact, HistoryEntry, QuoteStatus } from "@/lib/types";

import { ClientDialog } from "./client-dialog";
import { CheckField, emptyToNull, FormGrid } from "./kit";

export function ClientDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const canWrite = can("clients.write");
  const client = useGet<ClientDetail>(`/clients/${id}`);
  const history = useGet<HistoryEntry[]>(`/clients/${id}/history`);
  const [editOpen, setEditOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [deletingContact, setDeletingContact] = useState<Contact | null>(null);

  const removeContact = useApiMutation((contact: Contact) => api.del(`/clients/${id}/contacts/${contact.id}`), {
    invalidate: ["/clients"],
    success: "Contacto eliminado",
  });

  if (client.isLoading) return <PageLoader />;
  if (client.error || !client.data) {
    return (
      <PageContainer>
        <PageHeader title="Cliente" back={{ href: "/clientes", label: "Clientes" }} />
        <ErrorState message={errorMessage(client.error)} onRetry={() => void client.refetch()} />
      </PageContainer>
    );
  }
  const c = client.data;
  const place = [c.address, [c.postal_code, c.city].filter(Boolean).join(" "), c.province].filter(Boolean).join(", ");

  return (
    <PageContainer>
      <PageHeader
        title={c.name}
        description={c.legal_name && c.legal_name !== c.name ? c.legal_name : undefined}
        back={{ href: "/clientes", label: "Clientes" }}
        badges={
          <>
            {c.is_demo && <DemoBadge />}
            {!c.is_active && <Badge tone="outline">Inactivo</Badge>}
          </>
        }
        actions={
          canWrite && (
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil /> Editar
            </Button>
          )
        }
      />

      <Card className="mb-5">
        <CardBody className="grid grid-cols-2 gap-6 pt-5 lg:grid-cols-4">
          <Stat label="Presupuestos" value={c.quotes_count} />
          <Stat label="Obras" value={c.projects_count} />
          <Stat label="Importe ofertado" value={formatMoney(c.offered_amount)} hint="Base imponible de ofertas emitidas" />
          <Stat label="Importe contratado" value={formatMoney(c.won_amount)} tone="teal" hint="Ofertas aceptadas" />
        </CardBody>
      </Card>

      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Datos del cliente" />
            <CardBody>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
                <Detail label="NIF / CIF">{c.tax_id}</Detail>
                <Detail label="Teléfono">{c.phone}</Detail>
                <Detail label="Correo" className="col-span-2">
                  {c.email ? (
                    <a href={`mailto:${c.email}`} className="text-teal underline-offset-4 hover:underline">
                      {c.email}
                    </a>
                  ) : null}
                </Detail>
                <Detail label="Dirección" className="col-span-2">{place || null}</Detail>
                <Detail label="Condiciones de pago" className="col-span-2">{c.payment_terms}</Detail>
                {c.notes && (
                  <Detail label="Notas" className="col-span-2">
                    <span className="whitespace-pre-line">{c.notes}</span>
                  </Detail>
                )}
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Contactos"
              actions={
                canWrite && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditingContact(null);
                      setContactOpen(true);
                    }}
                  >
                    <Plus /> Añadir
                  </Button>
                )
              }
            />
            {c.contacts.length === 0 ? (
              <EmptyState icon={UserRound} title="Sin contactos" description="Añada a las personas con las que se trata la oferta." className="py-8" />
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {c.contacts.map((contact) => (
                  <li key={contact.id} className="flex items-start gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 text-sm font-medium text-ink">
                        <span className="truncate">{contact.name}</span>
                        {contact.is_primary && (
                          <Badge tone="teal">
                            <Star className="size-3" /> Principal
                          </Badge>
                        )}
                      </p>
                      {contact.position && <p className="text-xs text-ink-soft">{contact.position}</p>}
                      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[13px] text-ink-soft">
                        {contact.email && (
                          <a href={`mailto:${contact.email}`} className="inline-flex items-center gap-1 hover:text-teal">
                            <Mail className="size-3.5" /> {contact.email}
                          </a>
                        )}
                        {contact.phone && (
                          <a href={`tel:${contact.phone}`} className="inline-flex items-center gap-1 hover:text-teal">
                            <Phone className="size-3.5" /> {contact.phone}
                          </a>
                        )}
                      </p>
                    </div>
                    {canWrite && (
                      <div className="flex shrink-0 gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Editar a ${contact.name}`}
                          onClick={() => {
                            setEditingContact(contact);
                            setContactOpen(true);
                          }}
                        >
                          <Pencil />
                        </Button>
                        <Button variant="danger-ghost" size="icon" aria-label={`Eliminar a ${contact.name}`} onClick={() => setDeletingContact(contact)}>
                          <Trash2 />
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="self-start">
          <CardHeader title="Histórico" description="Presupuestos, obras y actividad comercial, de lo más reciente a lo más antiguo." />
          {history.isLoading ? (
            <CardBody className="space-y-3">
              {[0, 1, 2].map((index) => (
                <Skeleton key={index} className="h-10" />
              ))}
            </CardBody>
          ) : history.error ? (
            <CardBody>
              <ErrorState message={errorMessage(history.error)} onRetry={() => void history.refetch()} />
            </CardBody>
          ) : !history.data?.length ? (
            <EmptyState icon={History} title="Sin histórico todavía" className="py-8" />
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {history.data.map((entry) => (
                <HistoryRow key={`${entry.kind}-${entry.id}`} entry={entry} />
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ClientDialog open={editOpen} onOpenChange={setEditOpen} client={c} />
      <ContactDialog open={contactOpen} onOpenChange={setContactOpen} clientId={id} contact={editingContact} />
      <ConfirmDialog
        open={Boolean(deletingContact)}
        onOpenChange={(open) => !open && setDeletingContact(null)}
        title={`¿Eliminar a ${deletingContact?.name ?? ""}?`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (deletingContact ? removeContact.mutateAsync(deletingContact) : undefined)}
      />
    </PageContainer>
  );
}

const HISTORY_ICONS = { quote: FileText, project: HardHat, activity: CalendarClock } as const;

function HistoryRow({ entry }: { entry: HistoryEntry }) {
  const Icon = HISTORY_ICONS[entry.kind as keyof typeof HISTORY_ICONS] ?? History;
  const body = (
    <>
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-midnight/5 text-ink-soft">
        <Icon className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">{entry.title}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-faint">
          {formatDate(entry.date)}
          {entry.kind === "quote" && entry.status && <QuoteStatusBadge status={entry.status as QuoteStatus} />}
          {entry.kind === "project" && entry.status && <Badge>{PROJECT_STATUS_LABELS[entry.status] ?? entry.status}</Badge>}
          {entry.kind === "activity" && entry.status && <Badge tone="outline">{ACTIVITY_TYPE_LABELS[entry.status] ?? entry.status}</Badge>}
        </span>
      </span>
      {entry.amount !== null && <span className="num shrink-0 whitespace-nowrap text-sm font-medium text-ink">{formatMoney(entry.amount)}</span>}
    </>
  );
  const className = "flex items-start gap-3 px-5 py-3";
  if (entry.kind === "quote") {
    return (
      <li>
        <Link href={`/presupuestos/${entry.id}`} className={`${className} transition-colors hover:bg-canvas/70`}>
          {body}
        </Link>
      </li>
    );
  }
  return <li className={className}>{body}</li>;
}

const contactSchema = z.object({
  name: z.string().trim().min(1, "El nombre es obligatorio").max(160),
  position: z.string().max(120),
  email: z.string().trim().refine((v) => v === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "Correo electrónico no válido"),
  phone: z.string().max(40),
  is_primary: z.boolean(),
});
type ContactValues = z.infer<typeof contactSchema>;
const EMPTY_CONTACT: ContactValues = { name: "", position: "", email: "", phone: "", is_primary: false };

function ContactDialog({
  open, onOpenChange, clientId, contact,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientId: string;
  contact: Contact | null;
}) {
  const form = useForm<ContactValues>({ resolver: zodResolver(contactSchema), defaultValues: EMPTY_CONTACT });
  const { errors } = form.formState;

  useEffect(() => {
    if (open) {
      form.reset(
        contact
          ? { name: contact.name, position: contact.position ?? "", email: contact.email ?? "", phone: contact.phone ?? "", is_primary: contact.is_primary }
          : EMPTY_CONTACT,
      );
    }
  }, [open, contact, form]);

  const save = useApiMutation(
    (values: ContactValues) => {
      const body = emptyToNull(values);
      return contact
        ? api.patch<Contact>(`/clients/${clientId}/contacts/${contact.id}`, body)
        : api.post<Contact>(`/clients/${clientId}/contacts`, body);
    },
    { invalidate: ["/clients"], success: contact ? "Contacto actualizado" : "Contacto añadido", onSuccess: () => onOpenChange(false) },
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={contact ? "Editar contacto" : "Nuevo contacto"}>
        <form onSubmit={form.handleSubmit((values) => save.mutate(values))} noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <Field label="Nombre" error={errors.name?.message}>
                {(field) => <Input autoFocus {...field} {...form.register("name")} />}
              </Field>
              <Field label="Cargo" optional error={errors.position?.message}>
                {(field) => <Input {...field} {...form.register("position")} />}
              </Field>
              <Field label="Correo electrónico" optional error={errors.email?.message}>
                {(field) => <Input type="email" {...field} {...form.register("email")} />}
              </Field>
              <Field label="Teléfono" optional error={errors.phone?.message}>
                {(field) => <Input type="tel" {...field} {...form.register("phone")} />}
              </Field>
            </FormGrid>
            <Controller
              control={form.control}
              name="is_primary"
              render={({ field }) => (
                <CheckField label="Contacto principal" hint="Solo puede haber uno: sustituye al principal anterior." checked={field.value} onChange={field.onChange} />
              )}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              {contact ? "Guardar cambios" : "Añadir contacto"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
