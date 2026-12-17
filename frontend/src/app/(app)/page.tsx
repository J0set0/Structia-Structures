"use client";

import { ArrowRight, BadgeCheck, CalendarClock, ClipboardList, FilePen, FileText, Plus, TimerOff, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { MonthlyChart, StatusBars } from "@/components/comercial/charts";
import { isForbidden, NoAccess } from "@/components/comercial/no-access";
import { DEFAULT_PERIOD, PeriodSelect, periodQuery, type Period } from "@/components/comercial/period";
import { Badge, QuoteStatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { PageContainer, PageHeader, Stat } from "@/components/ui/page";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { decimalSign, formatMoney, formatPercent } from "@/lib/decimal";
import { useGet } from "@/lib/hooks";
import type { Dashboard, DashboardTask } from "@/lib/types";
import { cn } from "@/lib/utils";

const TASK_ICONS: Record<DashboardTask["kind"], LucideIcon> = {
  activity: ClipboardList,
  next_action: CalendarClock,
  overdue_offer: TimerOff,
  approval: BadgeCheck,
  draft: FilePen,
};

function taskHref(task: DashboardTask): string {
  if ((task.kind === "approval" || task.kind === "draft") && task.version_id) return `/editor/${task.version_id}`;
  if (task.quote_id) return `/presupuestos/${task.quote_id}`;
  return "/crm";
}

export default function DashboardPage() {
  const { user, can } = useAuth();
  const [period, setPeriod] = useState<Period>(DEFAULT_PERIOD);
  const { data, isLoading, error, refetch } = useGet<Dashboard>("/dashboard", periodQuery(period));

  const header = (
    <PageHeader
      title="Panel"
      description={user ? `Actividad comercial de ${user.company_name}` : "Actividad comercial"}
      actions={
        <>
          <PeriodSelect value={period} onChange={setPeriod} />
          {can("quotes.write") && (
            <Button asChild variant="accent">
              <Link href="/presupuestos/nuevo">
                <Plus /> Nuevo presupuesto
              </Link>
            </Button>
          )}
        </>
      }
    />
  );

  if (error) {
    return (
      <PageContainer>
        {header}
        {isForbidden(error) ? (
          <Card>
            <NoAccess description="Su rol no incluye la consulta de presupuestos, por lo que el panel no tiene datos que mostrar." />
          </Card>
        ) : (
          <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />
        )}
      </PageContainer>
    );
  }

  const hasMargins = Boolean(data && (data.avg_margin_offered !== null || data.avg_margin_won !== null));
  const hasMonthly = Boolean(data?.monthly.some((point) => decimalSign(point.offered) !== 0 || decimalSign(point.contracted) !== 0));
  const today = data?.period_to ?? null;

  return (
    <PageContainer>
      {header}

      {data?.parameters_pending_validation && (
        <Alert
          tone="warn"
          title="Parámetros económicos pendientes de validar"
          className="mb-5"
          action={
            can("settings.manage") && (
              <Link href="/configuracion" className="inline-flex items-center gap-1 text-[13px] font-medium underline underline-offset-2">
                Revisar <ArrowRight className="size-3.5" />
              </Link>
            )
          }
        >
          Márgenes objetivo y mínimo, límite de descuento, costes indirectos e impuestos por defecto son valores iniciales. Revíselos antes de emitir ofertas.
        </Alert>
      )}

      {/* Importes del periodo */}
      <Card>
        <div className="grid divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <Figure label="Importe ofertado" hint="Base imponible de las ofertas emitidas" value={data && formatMoney(data.offered_amount)} />
          <Figure label="Importe contratado" hint="Ofertas aceptadas" tone="teal" value={data && formatMoney(data.contracted_amount)} />
          <Figure label="Cartera abierta" hint="Enviadas, pendientes y en negociación" value={data && formatMoney(data.open_amount)} />
        </div>
      </Card>

      {/* Actividad y conversión */}
      <Card className="mt-4">
        <div className={cn("grid grid-cols-2 gap-x-6 gap-y-6 px-5 py-5 sm:grid-cols-3", hasMargins ? "lg:grid-cols-7" : "lg:grid-cols-5")}>
          <SmallStat label="Presupuestos" value={data?.quotes_count} loading={!data} />
          <SmallStat label="Ofertas emitidas" value={data?.offers_count} loading={!data} />
          <SmallStat label="Obras ganadas" value={data?.won_count} loading={!data} />
          <SmallStat label="Conversión" hint="Por número de ofertas resueltas" value={data && formatPercent(data.conversion_rate)} loading={!data} />
          <SmallStat label="Conversión por importe" hint="Sobre importe resuelto" value={data && formatPercent(data.conversion_rate_amount)} loading={!data} />
          {data && data.avg_margin_offered !== null && (
            <SmallStat label="Margen ofertado" hint="Margen sobre venta, ponderado" value={formatPercent(data.avg_margin_offered)} />
          )}
          {data && data.avg_margin_won !== null && (
            <SmallStat label="Margen ganado" hint="Margen sobre venta, ponderado" value={formatPercent(data.avg_margin_won)} />
          )}
        </div>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Evolución mensual" description="Importe ofertado frente a contratado, sin impuestos. Últimos 12 meses del periodo." />
          <CardBody>
            {!data ? (
              <Skeleton className="h-60 w-full" />
            ) : hasMonthly ? (
              <MonthlyChart data={data.monthly} />
            ) : (
              <EmptyState icon={FileText} title="Sin ofertas emitidas en el periodo" description="Cuando emita la primera oferta verá aquí su evolución mes a mes." className="py-10" />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Por estado" description="Presupuestos creados en el periodo." />
          <CardBody>
            {!data ? (
              <div className="space-y-4">
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} className="h-6 w-full" />
                ))}
              </div>
            ) : (
              <StatusBars rows={data.by_status.map((row) => ({ key: row.status, label: row.label, count: row.count, amount: row.amount }))} />
            )}
          </CardBody>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Tareas pendientes" description="Vencen en los próximos 7 días o requieren atención." />
          {!data ? (
            <CardBody className="space-y-3">
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton key={index} className="h-9 w-full" />
              ))}
            </CardBody>
          ) : data.tasks.length === 0 ? (
            <EmptyState icon={BadgeCheck} title="Todo al día" description="No hay seguimientos ni ofertas que requieran atención." className="py-10" />
          ) : (
            <ul className="pb-2">
              {data.tasks.map((task, index) => {
                const Icon = TASK_ICONS[task.kind] ?? ClipboardList;
                const overdue = Boolean(task.due && today && task.due < today);
                return (
                  <li key={`${task.kind}-${task.activity_id ?? task.quote_id ?? index}-${index}`}>
                    <Link href={taskHref(task)} className="flex items-start gap-3 px-5 py-2.5 transition-colors hover:bg-canvas/70">
                      <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full", task.kind === "overdue_offer" || overdue ? "bg-danger-soft text-danger" : "bg-midnight/5 text-ink-soft")}>
                        <Icon className="size-3.5" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-ink">{task.title}</span>
                        {task.detail && <span className="block truncate text-xs text-ink-soft">{task.detail}</span>}
                      </span>
                      {task.due && (
                        <span className="shrink-0 text-right">
                          <span className="num block text-xs text-ink-soft">{formatDate(task.due)}</span>
                          {overdue && <Badge tone="danger">Vencida</Badge>}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Presupuestos recientes"
            actions={
              <Link href="/presupuestos" className="inline-flex items-center gap-1 text-[13px] font-medium text-teal hover:underline">
                Ver todos <ArrowRight className="size-3.5" />
              </Link>
            }
          />
          {!data ? (
            <CardBody className="space-y-3">
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} className="h-9 w-full" />
              ))}
            </CardBody>
          ) : data.recent.length === 0 ? (
            <EmptyState icon={FileText} title="Todavía no hay presupuestos en el periodo" className="py-10" />
          ) : (
            <ul className="pb-2">
              {data.recent.map((quote) => (
                <li key={quote.id}>
                  <Link href={`/presupuestos/${quote.id}`} className="flex items-center gap-4 px-5 py-2.5 transition-colors hover:bg-canvas/70">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-ink">{quote.title}</span>
                      <span className="block truncate text-xs text-ink-soft">
                        {quote.number} · {quote.client_name}
                      </span>
                    </span>
                    <QuoteStatusBadge status={quote.status} />
                    <span className="num hidden w-32 shrink-0 text-right text-[13px] font-medium text-ink sm:block">{formatMoney(quote.taxable_base)}</span>
                    <span className="num hidden w-20 shrink-0 text-right text-xs text-ink-faint md:block">{formatDate(quote.updated_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {isLoading && <span className="sr-only" role="status">Cargando indicadores</span>}
    </PageContainer>
  );
}

function Figure({ label, hint, value, tone }: { label: string; hint: string; value: string | undefined; tone?: "teal" }) {
  return (
    <div className="px-5 py-5">
      {value === undefined ? (
        <>
          <p className="text-[12px] font-medium text-ink-soft">{label}</p>
          <Skeleton className="mt-2 h-8 w-40" />
        </>
      ) : (
        <Stat label={label} value={value} hint={hint} tone={tone} />
      )}
    </div>
  );
}

function SmallStat({ label, value, hint, loading }: { label: string; value: string | number | undefined; hint?: string; loading?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[12px] font-medium text-ink-soft">{label}</p>
      {loading ? <Skeleton className="mt-1.5 h-6 w-16" /> : <p className="num mt-1 text-lg font-semibold tracking-tight text-ink">{value ?? "—"}</p>}
      {hint && <p className="mt-0.5 text-[11px] leading-snug text-ink-faint">{hint}</p>}
    </div>
  );
}
