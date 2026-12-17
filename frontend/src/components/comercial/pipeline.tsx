"use client";

import { ArrowRightLeft, CalendarClock, EllipsisVertical, ExternalLink, SquareKanban, Target, TimerOff, UserRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge, DemoBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Select } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/decimal";
import { useApiMutation, useGet } from "@/lib/hooks";
import { QUOTE_STATUS_LABELS, useMeta } from "@/lib/meta";
import type { PipelineColumn, QuoteRow, QuoteStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

import { FollowUpDialog, type DirectoryUser } from "./follow-up-dialog";
import { isForbidden, NoAccess } from "./no-access";
import { StatusDialog, type StatusChange } from "./status-dialog";
import { useToday } from "./use-today";

const COLUMN_ACCENT: Record<QuoteStatus, string> = {
  draft: "bg-ink-faint",
  preparing: "bg-ink-faint",
  sent: "bg-info",
  pending: "bg-info",
  negotiation: "bg-warn",
  accepted: "bg-teal",
  rejected: "bg-danger",
  expired: "bg-line-strong",
};

export function Pipeline() {
  const { can } = useAuth();
  const meta = useMeta();
  const today = useToday();
  const [owner, setOwner] = useState("");
  const [change, setChange] = useState<StatusChange | null>(null);
  const [followUp, setFollowUp] = useState<QuoteRow | null>(null);
  const [expireOpen, setExpireOpen] = useState(false);

  const { data, error, refetch } = useGet<PipelineColumn[]>("/crm/pipeline", { owner_id: owner });
  const users = useGet<DirectoryUser[]>("/users/directory", undefined, { staleTime: 300_000 });

  const expire = useApiMutation(() => api.post<{ expired: number }>("/crm/expire-overdue"), {
    invalidate: ["/crm", "/quotes", "/dashboard", "/reports"],
    silent: true,
  });

  if (error) {
    return isForbidden(error) ? (
      <NoAccess description="Necesita permiso para ver el pipeline y los presupuestos." />
    ) : (
      <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />
    );
  }

  const canStatus = can("crm.write");
  const canEdit = can("quotes.write");
  const overdueCount = data?.reduce((total, column) => total + column.quotes.filter((quote) => quote.overdue).length, 0) ?? 0;
  const empty = data !== undefined && data.every((column) => column.count === 0);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-56">
            <Select aria-label="Responsable" value={owner} onChange={(event) => setOwner(event.target.value)}>
              <option value="">Todos los responsables</option>
              {users.data?.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.full_name}
                </option>
              ))}
            </Select>
          </div>
          <p className="text-xs text-ink-faint">Importes sin impuestos. Las ofertas cerradas se muestran durante 90 días.</p>
        </div>
        {canStatus && (
          <Button variant="outline" onClick={() => setExpireOpen(true)}>
            <TimerOff /> Caducar ofertas vencidas
            {overdueCount > 0 && <Badge tone="danger">{overdueCount}</Badge>}
          </Button>
        )}
      </div>

      {empty ? (
        <div className="rounded-card border border-line bg-surface">
          <EmptyState icon={SquareKanban} title="No hay presupuestos en el pipeline" description={owner ? "Este responsable no tiene presupuestos asignados." : "Los presupuestos aparecerán aquí según su estado comercial."} />
        </div>
      ) : (
        <div className="-mx-4 overflow-x-auto px-4 pb-3 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <div className="flex min-w-max gap-3">
            {(data ?? Array.from({ length: 6 }, () => null)).map((column, index) => (
              <section key={column?.status ?? index} className="flex w-64 shrink-0 flex-col rounded-card border border-line bg-midnight/[0.025]" aria-label={column?.label}>
                {column ? (
                  <>
                    <header className="px-3.5 pb-2.5 pt-3">
                      <div className="flex items-center gap-2">
                        <span className={cn("size-2 rounded-full", COLUMN_ACCENT[column.status])} aria-hidden />
                        <h2 className="text-[13px] font-semibold text-ink">{column.label}</h2>
                        <span className="num ml-auto rounded-full bg-midnight/6 px-1.5 text-[11px] font-medium leading-5 text-ink-soft">{column.count}</span>
                      </div>
                      <p className="num mt-1 text-xs text-ink-soft">{formatMoney(column.amount)}</p>
                    </header>
                    <ul className="flex-1 space-y-2 px-2 pb-2">
                      {column.quotes.map((quote) => (
                        <li key={quote.id}>
                          <QuoteCard
                            quote={quote}
                            today={today}
                            transitions={canStatus ? (meta?.quote_transitions[quote.status] ?? []) : []}
                            canEdit={canEdit}
                            onStatus={(to) => setChange({ quote, to })}
                            onFollowUp={() => setFollowUp(quote)}
                          />
                        </li>
                      ))}
                      {column.count === 0 && <li className="px-2 py-6 text-center text-xs text-ink-faint">Sin presupuestos</li>}
                    </ul>
                  </>
                ) : (
                  <div className="space-y-2 p-3">
                    <Skeleton className="h-5 w-24" />
                    <Skeleton className="h-24 w-full" />
                    <Skeleton className="h-24 w-full" />
                  </div>
                )}
              </section>
            ))}
          </div>
        </div>
      )}

      <StatusDialog change={change} onClose={() => setChange(null)} />
      <FollowUpDialog quote={followUp} onClose={() => setFollowUp(null)} />
      <ConfirmDialog
        open={expireOpen}
        onOpenChange={setExpireOpen}
        title="Caducar ofertas vencidas"
        description="Todas las ofertas enviadas, pendientes o en negociación cuya fecha de validez ya ha pasado se marcarán como caducadas. Podrá reabrirlas después si el cliente retoma la negociación."
        confirmLabel="Caducar ofertas"
        onConfirm={async () => {
          try {
            const result = await expire.mutateAsync(undefined);
            toast.success(result.expired === 0 ? "No había ofertas vencidas" : result.expired === 1 ? "1 oferta marcada como caducada" : `${result.expired} ofertas marcadas como caducadas`);
          } catch (failure) {
            toast.error(errorMessage(failure));
            throw failure;
          }
        }}
      />
    </div>
  );
}

function QuoteCard({
  quote, today, transitions, canEdit, onStatus, onFollowUp,
}: {
  quote: QuoteRow;
  today: string | null;
  transitions: QuoteStatus[];
  canEdit: boolean;
  onStatus: (to: QuoteStatus) => void;
  onFollowUp: () => void;
}) {
  const actionOverdue = Boolean(quote.next_action_at && today && quote.next_action_at < today);
  return (
    <article className="relative rounded-xl border border-line bg-surface p-3 shadow-card transition-shadow hover:shadow-pop">
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-ink-faint">
            <span className="num">{quote.number}</span>
            {quote.is_demo && <DemoBadge />}
          </p>
          <h3 className="mt-0.5 text-[13px] font-medium leading-snug text-ink">
            {/* El enlace cubre toda la tarjeta; el menú queda por encima. */}
            <Link href={`/presupuestos/${quote.id}`} className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-teal">
              {quote.title}
            </Link>
          </h3>
          <p className="mt-0.5 truncate text-xs text-ink-soft">{quote.client_name}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="relative z-10 -mr-1.5 -mt-1 size-7" aria-label={`Acciones de ${quote.number}`}>
              <EllipsisVertical />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-56">
            {transitions.length > 0 && (
              <>
                <DropdownMenuLabel>Cambiar estado</DropdownMenuLabel>
                {transitions.map((status) => (
                  <DropdownMenuItem key={status} onSelect={() => onStatus(status)}>
                    <ArrowRightLeft /> {QUOTE_STATUS_LABELS[status]}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
              </>
            )}
            {canEdit && (
              <DropdownMenuItem onSelect={onFollowUp}>
                <Target /> Editar seguimiento
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link href={`/presupuestos/${quote.id}`}>
                <ExternalLink /> Abrir presupuesto
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="mt-2.5 flex items-baseline justify-between gap-2">
        <span className="num text-sm font-semibold text-ink">{formatMoney(quote.taxable_base)}</span>
        {quote.probability !== null && (
          <span className="num text-xs text-ink-soft" title="Probabilidad de éxito">
            {quote.probability} %
          </span>
        )}
      </div>

      {(quote.next_action || quote.next_action_at) && (
        <p className={cn("mt-2 flex items-start gap-1.5 text-xs leading-snug", actionOverdue ? "text-danger" : "text-ink-soft")}>
          <CalendarClock className="mt-px size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0">
            <span className="line-clamp-2">{quote.next_action ?? "Seguimiento"}</span>
            {quote.next_action_at && (
              <span className="num block text-[11px]">
                {formatDate(quote.next_action_at)}
                {actionOverdue && " · vencida"}
              </span>
            )}
          </span>
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {quote.overdue && (
          <Badge tone="danger">
            <TimerOff className="size-3" aria-hidden /> Validez vencida
          </Badge>
        )}
        {quote.status === "rejected" && quote.lost_reason && (
          <span className="line-clamp-2 text-[11px] text-ink-faint" title={quote.lost_reason}>
            Motivo: {quote.lost_reason}
          </span>
        )}
        {quote.owner_name && (
          <span className="ml-auto inline-flex items-center gap-1 truncate text-[11px] text-ink-faint">
            <UserRound className="size-3" aria-hidden /> {quote.owner_name}
          </span>
        )}
      </div>
    </article>
  );
}
