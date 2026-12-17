"use client";

import { History } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import { useGet } from "@/lib/hooks";
import type { ImportJob } from "@/lib/types";

const ENTITY_LABELS: Record<string, string> = {
  clients: "Clientes",
  resources: "Recursos y materiales",
  catalog: "Partidas de catálogo",
  tariffs: "Tarifas",
};

const count = (result: ImportJob["result"], key: string): number | null => {
  const value = result?.[key];
  return typeof value === "number" ? value : null;
};

/** Registro de importaciones: las últimas 100, confirmadas o no. */
export function ImportJobs() {
  const { data, isLoading, error, refetch } = useGet<ImportJob[]>("/imports/jobs");

  return (
    <Card>
      <CardHeader title="Registro de importaciones" description="Últimas importaciones de la empresa, con su resultado." />
      {error ? (
        <div className="px-5 pb-5">
          <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th>Fecha</Th>
                  <Th>Datos</Th>
                  <Th className="min-w-48">Archivo</Th>
                  <Th>Usuario</Th>
                  <Th>Estado</Th>
                  <Th className="text-right">Creados</Th>
                  <Th className="text-right">Duplicados</Th>
                  <Th className="text-right">Errores</Th>
                </tr>
              </thead>
              <tbody>
                {isLoading && !data
                  ? Array.from({ length: 3 }, (_, index) => (
                      <Tr key={index}>
                        {Array.from({ length: 8 }, (_, col) => (
                          <Td key={col}>
                            <Skeleton className="h-4 w-full max-w-28" />
                          </Td>
                        ))}
                      </Tr>
                    ))
                  : data?.map((job) => {
                      const committed = job.status === "committed";
                      return (
                        <Tr key={job.id}>
                          <Td className="num whitespace-nowrap text-ink-soft">{formatDateTime(job.committed_at ?? job.created_at)}</Td>
                          <Td className="whitespace-nowrap">{ENTITY_LABELS[job.entity] ?? job.entity}</Td>
                          <Td className="max-w-64 truncate" title={job.filename}>
                            {job.filename}
                          </Td>
                          <Td className="whitespace-nowrap text-ink-soft">{job.user_name ?? "—"}</Td>
                          <Td>{committed ? <Badge tone="teal">Confirmada</Badge> : <Badge tone="neutral">Sin confirmar</Badge>}</Td>
                          <Td className="num text-right font-medium">{count(job.result, "created") ?? "—"}</Td>
                          <Td className="num text-right text-ink-soft">{count(job.result, "duplicates") ?? "—"}</Td>
                          <Td className="num text-right text-ink-soft">{count(job.result, "errors") ?? "—"}</Td>
                        </Tr>
                      );
                    })}
              </tbody>
            </Table>
          </div>
          {!isLoading && data?.length === 0 && (
            <EmptyState icon={History} title="Todavía no se ha importado nada" description="Las importaciones confirmadas y las subidas sin confirmar aparecerán aquí." />
          )}
        </>
      )}
    </Card>
  );
}
