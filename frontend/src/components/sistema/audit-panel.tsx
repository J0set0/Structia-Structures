"use client";

import { ChevronDown, ChevronRight, ScrollText } from "lucide-react";
import { Fragment, useState } from "react";

import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Pagination } from "@/components/ui/data-table";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Select } from "@/components/ui/input";
import { SearchInput, Toolbar } from "@/components/ui/page";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import { useListState, usePage } from "@/lib/hooks";
import type { AuditEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

const ENTITY_LABELS: Record<string, string> = {
  quote: "Presupuesto",
  quote_version: "Versión de presupuesto",
  quote_template: "Plantilla de presupuesto",
  client: "Cliente",
  client_contact: "Contacto de cliente",
  project: "Obra",
  tariff: "Tarifa",
  tariff_rule: "Coeficiente de tarifa",
  catalog_item: "Partida de catálogo",
  resource: "Recurso",
  actual_cost: "Coste real",
  sales_activity: "Actividad comercial",
  user: "Usuario",
  role: "Rol",
  company: "Empresa",
  company_settings: "Parámetros de empresa",
  clients: "Importación de clientes",
  resources: "Importación de recursos",
  catalog: "Importación de partidas",
  tariffs: "Importación de tarifas",
};

const ACTIONS: Record<string, { label: string; tone: BadgeTone }> = {
  create: { label: "Alta", tone: "teal" },
  update: { label: "Modificación", tone: "info" },
  delete: { label: "Eliminación", tone: "danger" },
  deactivate: { label: "Desactivación", tone: "warn" },
  issue: { label: "Emisión de oferta", tone: "midnight" },
  approve: { label: "Aprobación", tone: "teal" },
  status: { label: "Cambio de estado", tone: "info" },
  new_version: { label: "Nueva versión", tone: "info" },
  copy: { label: "Copia", tone: "neutral" },
  convert: { label: "Conversión en obra", tone: "teal" },
  import: { label: "Importación", tone: "neutral" },
  import_items: { label: "Importación de mediciones", tone: "neutral" },
  close_validity: { label: "Cierre de vigencia", tone: "warn" },
  login: { label: "Inicio de sesión", tone: "neutral" },
  login_failed: { label: "Acceso fallido", tone: "danger" },
  password_set: { label: "Contraseña restablecida", tone: "warn" },
  password_change: { label: "Cambio de contraseña", tone: "warn" },
  password_reset: { label: "Contraseña recuperada", tone: "warn" },
};

function show(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value) && value.every((item) => typeof item === "string" || typeof item === "number")) return value.join(", ") || "—";
  return JSON.stringify(value);
}

/** Detalle de cambios: «campo: antes → después» cuando el servidor registra el par, o el valor tal cual. */
function Changes({ changes }: { changes: Record<string, unknown> }) {
  const entries = Object.entries(changes);
  if (!entries.length) return <p className="text-ink-faint">Sin detalle de cambios.</p>;
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[minmax(8rem,auto)_1fr]">
      {entries.map(([field, value]) => {
        const pair = Array.isArray(value) && value.length === 2;
        return (
          <Fragment key={field}>
            <dt className="font-mono text-xs text-ink-soft">{field}</dt>
            <dd className="min-w-0 break-words text-[13px] text-ink">
              {pair ? (
                <>
                  <span className="text-ink-soft line-through decoration-ink-faint/60">{show((value as unknown[])[0])}</span>
                  <span className="mx-1.5 text-ink-faint" aria-label="pasa a">
                    →
                  </span>
                  <span className="font-medium">{show((value as unknown[])[1])}</span>
                </>
              ) : (
                show(value)
              )}
            </dd>
          </Fragment>
        );
      })}
    </dl>
  );
}

/** Registro de auditoría: solo lectura. El servidor lo guarda como registro de solo anexado. */
export function AuditPanel() {
  const list = useListState();
  const { data, isLoading, error, refetch } = usePage<AuditEntry>("/audit-logs", list.query, { pageSize: 50 });
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const filtered = Boolean(list.state.q || list.state.filters.entity || list.state.filters.action);

  return (
    <Card>
      <CardHeader
        title="Registro de auditoría"
        description="Quién hizo qué y cuándo. Es un registro de solo lectura: no puede modificarse ni borrarse desde la aplicación."
      />
      <Toolbar className="border-t">
        <SearchInput value={list.state.q} onChange={list.setSearch} placeholder="Buscar por resumen o usuario…" />
        <div className="w-56">
          <Select aria-label="Entidad" value={list.state.filters.entity ?? ""} onChange={(event) => list.setFilter("entity", event.target.value)}>
            <option value="">Todas las entidades</option>
            {Object.entries(ENTITY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-52">
          <Select aria-label="Acción" value={list.state.filters.action ?? ""} onChange={(event) => list.setFilter("action", event.target.value)}>
            <option value="">Todas las acciones</option>
            {Object.entries(ACTIONS).map(([value, { label }]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      </Toolbar>

      {error ? (
        <div className="p-5">
          <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th className="w-8 pr-0" />
                  <Th>Fecha y hora</Th>
                  <Th>Usuario</Th>
                  <Th>Acción</Th>
                  <Th>Entidad</Th>
                  <Th className="min-w-64">Resumen</Th>
                  <Th>IP</Th>
                </tr>
              </thead>
              <tbody>
                {isLoading && !data
                  ? Array.from({ length: 8 }, (_, index) => (
                      <Tr key={index}>
                        {Array.from({ length: 7 }, (_, col) => (
                          <Td key={col}>
                            <Skeleton className="h-4 w-full max-w-32" />
                          </Td>
                        ))}
                      </Tr>
                    ))
                  : data?.data.map((entry) => {
                      const hasChanges = entry.changes !== null && Object.keys(entry.changes).length > 0;
                      const open = expanded.has(entry.id);
                      const action = ACTIONS[entry.action];
                      return (
                        <Fragment key={entry.id}>
                          <Tr
                            className={cn(hasChanges && "cursor-pointer hover:bg-canvas/70", open && "[&>td]:border-b-0")}
                            onClick={hasChanges ? () => toggle(entry.id) : undefined}
                          >
                            <Td className="pr-0">
                              {hasChanges && (
                                <button
                                  type="button"
                                  aria-expanded={open}
                                  aria-label={open ? "Ocultar cambios" : "Ver cambios"}
                                  className="rounded p-0.5 text-ink-faint hover:text-ink"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    toggle(entry.id);
                                  }}
                                >
                                  {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                                </button>
                              )}
                            </Td>
                            <Td className="num whitespace-nowrap text-ink-soft">{formatDateTime(entry.created_at)}</Td>
                            <Td className="whitespace-nowrap">{entry.user_name ?? "Sistema"}</Td>
                            <Td>
                              <Badge tone={action?.tone ?? "neutral"}>{action?.label ?? entry.action}</Badge>
                            </Td>
                            <Td className="whitespace-nowrap text-ink-soft">{ENTITY_LABELS[entry.entity] ?? entry.entity}</Td>
                            <Td className="max-w-md truncate" title={entry.summary ?? undefined}>
                              {entry.summary ?? "—"}
                            </Td>
                            <Td className="num whitespace-nowrap text-ink-faint">{entry.ip ?? "—"}</Td>
                          </Tr>
                          {open && entry.changes && (
                            <tr>
                              <td colSpan={7} className="border-b border-line bg-canvas/50 px-5 pb-4 pl-12 pt-1">
                                <Changes changes={entry.changes} />
                                {entry.entity_id && <p className="mt-3 font-mono text-[11px] text-ink-faint">Id. del registro: {entry.entity_id}</p>}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
              </tbody>
            </Table>
          </div>
          {!isLoading && data && data.data.length === 0 && (
            <EmptyState icon={ScrollText} title={filtered ? "Ningún registro coincide con el filtro" : "Todavía no hay actividad registrada"} />
          )}
          {data && data.meta.total > 0 && <Pagination meta={data.meta} onPageChange={list.setPage} />}
        </>
      )}
    </Card>
  );
}
