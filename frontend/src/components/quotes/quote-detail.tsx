"use client";

import { Building2, CheckCircle2, ChevronDown, Copy, Download, FileText, History, MoreHorizontal, PencilLine, Plus, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { ActivityDialog, type ActivityDialogState } from "@/components/comercial/activity-dialog";
import { FollowUpDialog } from "@/components/comercial/follow-up-dialog";
import { StatusDialog, type StatusChange } from "@/components/comercial/status-dialog";
import { Badge, DemoBadge, QuoteStatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Alert, EmptyState, ErrorState, PageLoader, Skeleton } from "@/components/ui/feedback";
import { Detail, PageContainer, PageHeader } from "@/components/ui/page";
import { api, errorMessage, saveBlob } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatMoney, formatPercent } from "@/lib/decimal";
import { useApiMutation, useGet, usePage } from "@/lib/hooks";
import { ACTIVITY_TYPE_LABELS, QUOTE_STATUS_LABELS, VERSION_STATUS_LABELS } from "@/lib/meta";
import type { Activity, Project, QuoteDetail, QuoteDocument, QuoteState, VersionRow } from "@/lib/types";
import { cn } from "@/lib/utils";

import { CopyQuoteDialog } from "./editor-dialogs";

const INVALIDATE = ["/quotes", "/crm", "/dashboard", "/reports", "/projects"];

/** Ficha del presupuesto: versiones emitidas, integridad, documentos, estado comercial y seguimiento. */
export function QuoteDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const detail = useGet<QuoteDetail>(`/quotes/${id}`);
  const quote = detail.data?.quote;
  const project = useGet<Project>(quote?.project_id ? `/projects/${quote.project_id}` : null, undefined, { enabled: can("projects.read") });

  const [statusChange, setStatusChange] = useState<StatusChange | null>(null);
  const [followUp, setFollowUp] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);

  const newVersion = useApiMutation(() => api.post<QuoteState>(`/quotes/${id}/versions`), {
    invalidate: INVALIDATE,
    onSuccess: (state) => {
      toast.success(`Versión ${state.version.version_number} creada en borrador`);
      router.push(`/editor/${state.version.id}`);
    },
  });
  const remove = useApiMutation(() => api.del(`/quotes/${id}`), {
    invalidate: ["/crm", "/dashboard", "/reports"],
    success: "Presupuesto eliminado",
    onSuccess: () => {
      router.replace("/presupuestos");
      // Solo los listados: la ficha que se acaba de eliminar no debe volver a pedirse.
      void queryClient.invalidateQueries({ queryKey: ["/quotes"] });
    },
  });
  const convert = useApiMutation(() => api.post<{ project_id: string; code: string; name: string }>(`/quotes/${id}/convert-to-project`, {}), {
    invalidate: INVALIDATE,
    success: (output) => `Obra ${output.code} adjudicada`,
  });

  if (detail.isLoading) return <PageLoader />;
  if (detail.error || !detail.data || !quote) {
    return (
      <PageContainer>
        <PageHeader title="Presupuesto" back={{ href: "/presupuestos", label: "Presupuestos" }} />
        <Card>
          <ErrorState message={detail.error ? errorMessage(detail.error) : "Presupuesto no encontrado"} onRetry={() => void detail.refetch()} />
        </Card>
      </PageContainer>
    );
  }

  const { versions, status_history: history, allowed_transitions: transitions } = detail.data;
  const canWrite = can("quotes.write");
  const canCrm = can("crm.write");
  const showMargin = can("costs.view");
  const current = versions.find((version) => version.id === quote.current_version_id) ?? versions[0];
  const hasDraft = versions.some((version) => version.status === "draft");
  const neverIssued = versions.every((version) => version.status === "draft");
  const accepted = quote.status === "accepted";
  const awarded = accepted && project.data?.awarded_version_id === quote.accepted_version_id;
  const canConvert = accepted && !awarded && (!quote.project_id || project.data !== undefined) && can("crm.write") && can("projects.write");

  return (
    <PageContainer>
      <PageHeader
        back={{ href: "/presupuestos", label: "Presupuestos" }}
        title={
          <span>
            <span className="text-ink-soft">{quote.number}</span> · {quote.title}
          </span>
        }
        badges={
          <>
            <QuoteStatusBadge status={quote.status} />
            {quote.overdue && <Badge tone="danger">Validez vencida</Badge>}
            {quote.is_demo && <DemoBadge />}
          </>
        }
        description={
          <>
            {can("clients.read") ? (
              <Link href={`/clientes/${quote.client_id}`} className="hover:text-ink hover:underline">
                {quote.client_name}
              </Link>
            ) : (
              quote.client_name
            )}
            {quote.project_name ? ` · ${quote.project_name}` : ""}
          </>
        }
        actions={
          <>
            {canCrm && transitions.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    Cambiar estado <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>Pasar a</DropdownMenuLabel>
                  {transitions.map((status) => (
                    <DropdownMenuItem key={status} onSelect={() => setStatusChange({ quote, to: status })}>
                      {QUOTE_STATUS_LABELS[status] ?? status}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {current && (
              <Button asChild variant={current.status === "draft" && canWrite ? "accent" : "primary"}>
                <Link href={`/editor/${current.id}`}>
                  {current.status === "draft" && canWrite ? <PencilLine /> : <FileText />}
                  {current.status === "draft" && canWrite ? "Abrir editor" : `Ver versión ${current.version_number}`}
                </Link>
              </Button>
            )}
            {canWrite && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="Más acciones" className="size-9">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {!hasDraft && !accepted && (
                    <DropdownMenuItem onSelect={() => newVersion.mutate(undefined)}>
                      <Plus /> Nueva versión
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => setCopyOpen(true)}>
                    <Copy /> Copiar como presupuesto nuevo
                  </DropdownMenuItem>
                  {neverIssued && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => setDeleteOpen(true)}>
                        <Trash2 /> Eliminar presupuesto
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      {accepted && (
        <Alert
          tone="info"
          title={awarded ? `Oferta aceptada y adjudicada a la obra ${project.data?.code ?? ""}` : "Oferta aceptada"}
          className="mb-5"
          action={
            canConvert ? (
              <Button size="sm" onClick={() => setConvertOpen(true)} loading={convert.isPending}>
                <Building2 /> Convertir en obra
              </Button>
            ) : awarded && can("actual_costs.read") ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/costes-reales">Costes reales</Link>
              </Button>
            ) : undefined
          }
        >
          {awarded
            ? "El importe contratado es el de la versión aceptada. Registre los costes reales para analizar la rentabilidad."
            : "La versión aceptada queda vinculada al presupuesto y ya no puede modificarse. Conviértala en obra para seguir sus costes reales."}
        </Alert>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Versiones" description="Cada versión emitida queda bloqueada con su cálculo, su PDF y su huella SHA-256." />
            <ul className="divide-y divide-line border-t border-line">
              {versions.map((version) => (
                <VersionEntry key={version.id} version={version} isCurrent={version.id === quote.current_version_id} isAccepted={version.id === quote.accepted_version_id} showMargin={showMargin} canEdit={canWrite} />
              ))}
            </ul>
          </Card>

          <QuoteActivities quoteId={quote.id} clientId={quote.client_id} canWrite={canCrm} />
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader
              title="Seguimiento comercial"
              actions={
                canWrite && (
                  <Button variant="ghost" size="sm" onClick={() => setFollowUp(true)}>
                    <PencilLine /> Editar
                  </Button>
                )
              }
            />
            <CardBody>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3.5">
                <Detail label="Responsable">{quote.owner_name}</Detail>
                <Detail label="Probabilidad">{quote.probability === null ? null : `${quote.probability} %`}</Detail>
                <Detail label="Cierre previsto">{quote.expected_close ? formatDate(quote.expected_close) : null}</Detail>
                <Detail label="Válida hasta">{quote.valid_until ? formatDate(quote.valid_until) : null}</Detail>
                <Detail label="Próxima acción" className="col-span-2">
                  {quote.next_action ? `${quote.next_action}${quote.next_action_at ? ` · ${formatDate(quote.next_action_at)}` : ""}` : null}
                </Detail>
                {quote.sent_at && <Detail label="Enviada">{formatDate(quote.sent_at)}</Detail>}
                {quote.decided_at && <Detail label="Decisión">{formatDate(quote.decided_at)}</Detail>}
                {quote.lost_reason && (
                  <Detail label="Motivo de pérdida" className="col-span-2">
                    {quote.lost_reason}
                  </Detail>
                )}
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Historial de estados" />
            <CardBody>
              <ol className="space-y-4">
                {history.map((entry, index) => (
                  <li key={`${entry.changed_at}-${index}`} className="relative pl-5">
                    <span className={cn("absolute left-0 top-1.5 size-2 rounded-full", index === 0 ? "bg-teal" : "bg-line-strong")} aria-hidden />
                    <p className="text-sm font-medium text-ink">{QUOTE_STATUS_LABELS[entry.to_status] ?? entry.to_status}</p>
                    <p className="text-xs text-ink-faint">
                      {formatDateTime(entry.changed_at)}
                      {entry.changed_by_name ? ` · ${entry.changed_by_name}` : ""}
                    </p>
                    {entry.note && <p className="mt-0.5 text-[13px] text-ink-soft">{entry.note}</p>}
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
        </div>
      </div>

      <StatusDialog change={statusChange} onClose={() => setStatusChange(null)} />
      <FollowUpDialog quote={followUp ? quote : null} onClose={() => setFollowUp(false)} />
      <CopyQuoteDialog open={copyOpen} onOpenChange={setCopyOpen} quote={quote} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Eliminar presupuesto"
        description={`Se eliminará ${quote.number} con sus partidas. Solo es posible porque nunca se ha emitido.`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => remove.mutateAsync(undefined)}
      />
      <ConfirmDialog
        open={convertOpen}
        onOpenChange={setConvertOpen}
        title="Convertir en obra"
        description={
          quote.project_id
            ? `La obra «${quote.project_name}» pasará a adjudicada con el importe de la versión aceptada.`
            : "Se creará una obra adjudicada con los datos de la oferta y el importe de la versión aceptada."
        }
        confirmLabel="Convertir en obra"
        onConfirm={() => convert.mutateAsync(undefined)}
      />
    </PageContainer>
  );
}

/* ------------------------------------------------------------------ Versiones */

const VERSION_TONE: Record<string, "neutral" | "info" | "teal" | "outline"> = { draft: "neutral", issued: "info", accepted: "teal", superseded: "outline" };

function VersionEntry({ version, isCurrent, isAccepted, showMargin, canEdit }: { version: VersionRow; isCurrent: boolean; isAccepted: boolean; showMargin: boolean; canEdit: boolean }) {
  const draft = version.status === "draft";
  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
            Versión {version.version_number}
            <Badge tone={VERSION_TONE[version.status] ?? "neutral"}>{VERSION_STATUS_LABELS[version.status] ?? version.status}</Badge>
            {isAccepted && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-dark">
                <CheckCircle2 className="size-3.5" /> Versión aceptada por el cliente
              </span>
            )}
            {isCurrent && !isAccepted && !draft && <span className="text-xs font-normal text-ink-faint">vigente</span>}
          </p>
          <p className="mt-0.5 text-[13px] text-ink-soft">
            {draft
              ? `En elaboración desde el ${formatDate(version.created_at)}`
              : `Emitida el ${formatDateTime(version.issued_at)}${version.issued_by_name ? ` por ${version.issued_by_name}` : ""}`}
            {version.valid_until ? ` · válida hasta ${formatDate(version.valid_until)}` : ""}
            {` · oferta ${version.offer_format === "global" ? "global" : "desglosada"}`}
          </p>
        </div>
        <div className="flex items-center gap-5">
          <div className="text-right">
            <p className="num text-sm font-semibold text-ink">{formatMoney(version.taxable_base)}</p>
            <p className="text-[11px] text-ink-faint">base imponible</p>
          </div>
          <div className="hidden text-right sm:block">
            <p className="num text-sm text-ink">{formatMoney(version.total)}</p>
            <p className="text-[11px] text-ink-faint">total con impuestos</p>
          </div>
          {showMargin && (
            <div className="hidden text-right sm:block">
              <p className="num text-sm text-ink">{formatPercent(version.margin_pct)}</p>
              <p className="text-[11px] text-ink-faint">margen</p>
            </div>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href={`/editor/${version.id}`}>{draft && canEdit ? "Editar" : "Abrir"}</Link>
          </Button>
        </div>
      </div>

      {!draft && (
        <div className="mt-3 space-y-2">
          {version.integrity_ok === false ? (
            <p className="flex items-center gap-1.5 text-[13px] font-medium text-danger">
              <ShieldAlert className="size-4" /> La instantánea no coincide con su huella: revise esta versión antes de usarla.
            </p>
          ) : (
            version.snapshot_hash && (
              <p className="flex items-start gap-1.5 text-xs text-ink-faint">
                <ShieldCheck className="mt-px size-3.5 shrink-0 text-teal" />
                <span className="min-w-0">
                  Instantánea íntegra · SHA-256 <span className="num break-all">{version.snapshot_hash}</span>
                </span>
              </p>
            )
          )}
          {version.documents.map((document) => (
            <DocumentLine key={document.id} document={document} />
          ))}
        </div>
      )}
    </li>
  );
}

function DocumentLine({ document }: { document: QuoteDocument }) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { blob } = await api.blob(`/quote-documents/${document.id}`);
      saveBlob(blob, document.filename);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-canvas/50 px-3 py-2">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 truncate text-[13px] font-medium text-ink">
          <FileText className="size-3.5 shrink-0 text-ink-faint" /> {document.filename}
        </p>
        <p className="num truncate text-[11px] text-ink-faint" title={document.sha256}>
          {formatDateTime(document.created_at)} · {Math.max(1, Math.round(document.size_bytes / 1024))} kB · SHA-256 {document.sha256.slice(0, 16)}…
        </p>
      </div>
      <Button variant="ghost" size="sm" onClick={download} loading={busy}>
        <Download /> PDF
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------ Actividades */

function QuoteActivities({ quoteId, clientId, canWrite }: { quoteId: string; clientId: string; canWrite: boolean }) {
  const { can } = useAuth();
  const enabled = can("crm.read");
  const { data, isLoading, error } = usePage<Activity>("/crm/activities", { quote_id: quoteId, sort: "-created_at" }, { enabled, pageSize: 50 });
  const [dialog, setDialog] = useState<ActivityDialogState>(null);
  const complete = useApiMutation((activity: Activity) => api.post(`/crm/activities/${activity.id}/complete`, {}), {
    invalidate: ["/crm", "/dashboard"],
    success: "Tarea completada",
  });
  if (!enabled) return null;

  return (
    <Card>
      <CardHeader
        title="Actividad comercial"
        description="Llamadas, correos, visitas y tareas de esta oferta."
        actions={
          canWrite && (
            <Button variant="outline" size="sm" onClick={() => setDialog({ mode: "create", defaults: { quote_id: quoteId, client_id: clientId } })}>
              <Plus /> Registrar
            </Button>
          )
        }
      />
      {isLoading ? (
        <CardBody>
          <Skeleton className="h-16 w-full" />
        </CardBody>
      ) : error ? (
        <ErrorState message={errorMessage(error)} />
      ) : (data?.data.length ?? 0) === 0 ? (
        <EmptyState icon={History} title="Sin actividad registrada" description="Registre las llamadas y tareas de seguimiento para no perder el hilo de la oferta." className="py-9" />
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {data?.data.map((activity) => {
            const pending = activity.type === "task" && !activity.completed_at;
            return (
              <li key={activity.id} className="flex items-start justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
                    <Badge tone={pending ? "warn" : "neutral"}>{ACTIVITY_TYPE_LABELS[activity.type] ?? activity.type}</Badge>
                    <span className="font-medium">{activity.subject}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-ink-faint">
                    {activity.user_name ?? "—"} · {formatDateTime(activity.completed_at ?? activity.created_at)}
                    {pending && activity.due_at ? ` · vence el ${formatDateTime(activity.due_at)}` : ""}
                  </p>
                  {(activity.outcome || activity.notes) && <p className="mt-1 text-[13px] text-ink-soft">{activity.outcome ?? activity.notes}</p>}
                </div>
                {canWrite && (
                  <div className="flex shrink-0 items-center gap-1">
                    {pending && (
                      <Button variant="ghost" size="sm" onClick={() => complete.mutate(activity)} disabled={complete.isPending}>
                        <CheckCircle2 /> Completar
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" aria-label="Editar actividad" onClick={() => setDialog({ mode: "edit", activity })}>
                      <PencilLine />
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ActivityDialog state={dialog} onClose={() => setDialog(null)} />
    </Card>
  );
}
