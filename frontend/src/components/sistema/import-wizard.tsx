"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, ArrowRight, Boxes, Building2, Check, CircleCheck, FileSpreadsheet, Layers, Lock, Tags, Upload, type LucideIcon,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Alert, EmptyState, ErrorState, PageLoader } from "@/components/ui/feedback";
import { Select } from "@/components/ui/input";
import { Stat } from "@/components/ui/page";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApiMutation, useGet } from "@/lib/hooks";
import type { ImportCommit, ImportEntity, ImportField, ImportPreview, ImportRow, ImportUpload, Permission } from "@/lib/types";
import { cn } from "@/lib/utils";

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = ".xlsx,.xlsm,.csv,.txt";

/** Cada entidad exige además su permiso de escritura (lo comprueba el servidor al subir el archivo). */
const ENTITY_INFO: Record<string, { icon: LucideIcon; permission: Permission; queryPrefix: string; duplicates: string; notes: string[] }> = {
  clients: {
    icon: Building2,
    permission: "clients.write",
    queryPrefix: "/clients",
    duplicates: "Un cliente es duplicado si ya existe otro con el mismo CIF/NIF o, cuando no trae CIF/NIF, con el mismo nombre.",
    notes: [],
  },
  resources: {
    icon: Boxes,
    permission: "resources.write",
    queryPrefix: "/resources",
    duplicates: "Un recurso es duplicado si su código ya existe.",
    notes: [
      "Tipos admitidos: material, mano de obra, maquinaria, consumible, transporte, subcontrata. Unidades: m2, m3, kg, ml, ud, h.",
      "Los costes importados entran marcados como «pendientes de validar».",
    ],
  },
  catalog: {
    icon: Layers,
    permission: "catalog.write",
    queryPrefix: "/catalog",
    duplicates: "Una partida es duplicada si su código ya existe.",
    notes: ["Unidades admitidas: m2, m3, kg, ml, ud, h. Las partidas se importan sin precio: los precios se definen en Tarifas."],
  },
  tariffs: {
    icon: Tags,
    permission: "tariffs.write",
    queryPrefix: "/tariffs",
    duplicates: "Una tarifa es duplicada si ya existe con la misma partida, ámbito, fecha de inicio y precio.",
    notes: [
      "Las tarifas importadas nunca reemplazan vigencias históricas: cada fila crea una vigencia nueva y la anterior del mismo ámbito queda cerrada el día previo, conservada en el historial.",
      "Si ya existe una tarifa del mismo ámbito con vigencia igual o posterior, la fila se rechaza como error en lugar de sobrescribirla.",
      "Ámbito: con «CIF del cliente» la tarifa es de cliente; con «Provincia», provincial; sin ninguno, general. Las tarifas entran «pendientes de validar».",
      "La partida debe existir en el catálogo y el cliente, si se indica, en Clientes. Fechas en formato dd/mm/aaaa.",
    ],
  },
};

const STEPS = ["Archivo", "Columnas", "Validación", "Resultado"] as const;

const ROW_STATUS: Record<ImportRow["status"], { label: string; tone: BadgeTone }> = {
  valid: { label: "Válida", tone: "teal" },
  duplicate: { label: "Duplicada", tone: "warn" },
  error: { label: "Error", tone: "danger" },
};

type Mapping = Record<string, string | null>;

function Stepper({ step }: { step: number }) {
  return (
    <ol className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-2 text-[13px]" aria-label="Pasos de la importación">
      {STEPS.map((label, index) => {
        const done = index < step;
        const current = index === step;
        return (
          <li key={label} className="flex items-center gap-2" aria-current={current ? "step" : undefined}>
            <span
              className={cn(
                "flex size-6 items-center justify-center rounded-full text-xs font-semibold",
                done ? "bg-teal text-white" : current ? "bg-midnight text-white" : "bg-midnight/8 text-ink-faint",
              )}
            >
              {done ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}
            </span>
            <span className={cn(current ? "font-medium text-ink" : "text-ink-soft")}>{label}</span>
            {index < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-line-strong sm:w-10" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

function RowsTable({ rows, fields }: { rows: ImportRow[]; fields: ImportField[] }) {
  return (
    <div className="max-h-[28rem] overflow-auto rounded-xl border border-line">
      <Table>
        <thead className="sticky top-0 z-10">
          <tr>
            <Th className="bg-canvas">Fila</Th>
            <Th className="bg-canvas">Estado</Th>
            <Th className="min-w-56 bg-canvas">Observaciones</Th>
            {fields.map((field) => (
              <Th key={field.key} className="bg-canvas">
                {field.label}
              </Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Tr key={row.row}>
              <Td className="num text-ink-soft">{row.row}</Td>
              <Td>
                <Badge tone={ROW_STATUS[row.status].tone}>{ROW_STATUS[row.status].label}</Badge>
              </Td>
              <Td className={cn("text-[13px]", row.status === "error" ? "text-danger" : "text-ink-soft")}>
                {row.messages.length ? row.messages.join(" · ") : "—"}
              </Td>
              {fields.map((field) => (
                <Td key={field.key} className="max-w-56 truncate whitespace-nowrap" title={String(row.values[field.key] ?? "")}>
                  {String(row.values[field.key] ?? "") || <span className="text-ink-faint">—</span>}
                </Td>
              ))}
            </Tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

/**
 * Asistente de importación Excel/CSV: archivo → mapeo de columnas → validación → confirmación.
 * Nada se escribe hasta confirmar; duplicados y filas con error se omiten y quedan en el registro.
 */
export function ImportWizard() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const entities = useGet<ImportEntity[]>("/imports/entities");
  const fileInput = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState(0);
  const [entity, setEntity] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [upload, setUpload] = useState<ImportUpload | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | ImportRow["status"]>("all");
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<ImportCommit | null>(null);

  const info = entity ? ENTITY_INFO[entity] : undefined;
  const entityLabel = entities.data?.find((item) => item.key === entity)?.label ?? "";

  const uploadMutation = useApiMutation(
    ({ target, source }: { target: string; source: File }) => api.upload<ImportUpload>(`/imports/${target}/upload`, source),
    {
      invalidate: ["/imports"],
      silent: true,
      onSuccess: (data) => {
        setUpload(data);
        setMapping(Object.fromEntries(data.fields.map((field) => [field.key, data.suggested_mapping[field.key] ?? null])));
        setPreview(null);
        setStep(1);
      },
    },
  );
  const previewMutation = useApiMutation(
    ({ jobId, map }: { jobId: string; map: Mapping }) => api.post<ImportPreview>(`/imports/jobs/${jobId}/preview`, { mapping: map }),
    {
      silent: true,
      onSuccess: (data) => {
        setPreview(data);
        setStatusFilter("all");
        setStep(2);
      },
    },
  );
  const commitMutation = useApiMutation(
    ({ jobId, map }: { jobId: string; map: Mapping }) => api.post<ImportCommit>(`/imports/jobs/${jobId}/commit`, { mapping: map }),
    {
      invalidate: ["/imports"],
      onSuccess: (data) => {
        setResult(data);
        setStep(3);
        if (info) void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === info.queryPrefix });
      },
    },
  );

  const restart = () => {
    setStep(0);
    setFile(null);
    setFileError(null);
    setUpload(null);
    setMapping({});
    setPreview(null);
    setResult(null);
    uploadMutation.reset();
    previewMutation.reset();
    if (fileInput.current) fileInput.current.value = "";
  };

  const chooseFile = (candidate: File | null) => {
    setFileError(null);
    uploadMutation.reset();
    if (candidate && !/\.(xlsx|xlsm|csv|txt)$/i.test(candidate.name)) {
      setFile(null);
      setFileError("Formato no admitido. Use un archivo .xlsx o .csv.");
      return;
    }
    if (candidate && candidate.size > MAX_BYTES) {
      setFile(null);
      setFileError("El archivo supera el tamaño máximo de 5 MB.");
      return;
    }
    setFile(candidate);
  };

  const missingRequired = useMemo(
    () => (upload?.fields ?? []).filter((field) => field.required && !mapping[field.key]),
    [upload, mapping],
  );
  const repeatedColumns = useMemo(() => {
    const counts = new Map<string, number>();
    Object.values(mapping).forEach((column) => column && counts.set(column, (counts.get(column) ?? 0) + 1));
    return [...counts.entries()].filter(([, count]) => count > 1).map(([column]) => column);
  }, [mapping]);
  // En las tablas de filas solo se muestran los campos que se han relacionado con una columna.
  const mappedFields = useMemo(() => (upload?.fields ?? []).filter((field) => mapping[field.key]), [upload, mapping]);
  const visibleRows = useMemo(
    () => (preview?.rows ?? []).filter((row) => statusFilter === "all" || row.status === statusFilter),
    [preview, statusFilter],
  );

  if (entities.error) return <ErrorState message={errorMessage(entities.error)} onRetry={() => void entities.refetch()} />;
  if (entities.isLoading || !entities.data) return <PageLoader />;

  return (
    <div>
      <Stepper step={step} />

      {/* ------------------------------------------------------------ Paso 1 · Archivo */}
      {step === 0 && (
        <Card>
          <CardHeader title="¿Qué quiere importar?" description="Elija el tipo de datos y el archivo. En este paso no se escribe nada en STRUCTIA." />
          <CardBody className="space-y-5">
            <div role="radiogroup" aria-label="Tipo de datos" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {entities.data.map((item) => {
                const meta = ENTITY_INFO[item.key];
                const allowed = !meta || can(meta.permission);
                const Icon = meta?.icon ?? FileSpreadsheet;
                const selected = entity === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={!allowed}
                    onClick={() => setEntity(item.key)}
                    className={cn(
                      "flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55",
                      selected ? "border-teal bg-teal-soft/60 ring-2 ring-teal/20" : "border-line-strong bg-surface hover:bg-canvas",
                    )}
                  >
                    <span className="flex w-full items-center justify-between">
                      <Icon className={cn("size-5", selected ? "text-teal" : "text-ink-soft")} aria-hidden />
                      {!allowed && <Lock className="size-3.5 text-ink-faint" aria-hidden />}
                    </span>
                    <span className="text-sm font-medium text-ink">{item.label}</span>
                    <span className="text-xs leading-relaxed text-ink-soft">
                      {allowed
                        ? `Obligatorios: ${item.fields.filter((field) => field.required).map((field) => field.label).join(", ")}`
                        : "Su rol no permite crear estos datos."}
                    </span>
                  </button>
                );
              })}
            </div>

            {info && (
              <Alert tone="info" title={`Cómo se importan: ${entityLabel.toLowerCase()}`}>
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    {info.duplicates} <strong className="font-medium">Los duplicados no se sobrescriben:</strong> se omiten y quedan anotados en el
                    registro.
                  </li>
                  {info.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </Alert>
            )}

            <div>
              <label
                htmlFor="import-file"
                className={cn(
                  "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center transition-colors",
                  file ? "border-teal bg-teal-soft/40" : "border-line-strong hover:bg-canvas",
                )}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  chooseFile(event.dataTransfer.files[0] ?? null);
                }}
              >
                {file ? <FileSpreadsheet className="size-6 text-teal" aria-hidden /> : <Upload className="size-6 text-ink-faint" aria-hidden />}
                <span className="text-sm font-medium text-ink">{file ? file.name : "Seleccione o arrastre un archivo"}</span>
                <span className="text-xs text-ink-soft">
                  Excel (.xlsx) o CSV, con los nombres de columna en la primera fila. Máximo 5 MB y 5.000 filas. De un Excel se lee la primera hoja.
                </span>
              </label>
              <input
                id="import-file"
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                className="sr-only"
                onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
              />
              {(fileError || uploadMutation.error) && (
                <Alert tone="danger" className="mt-3">
                  {fileError ?? errorMessage(uploadMutation.error)}
                </Alert>
              )}
            </div>

            <div className="flex justify-end">
              <Button
                variant="accent"
                disabled={!entity || !file}
                loading={uploadMutation.isPending}
                onClick={() => entity && file && uploadMutation.mutate({ target: entity, source: file })}
              >
                Subir y continuar <ArrowRight />
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      {/* ------------------------------------------------------------ Paso 2 · Columnas */}
      {step === 1 && upload && (
        <Card>
          <CardHeader
            title="Relacione las columnas"
            description={`${upload.filename} · ${upload.total_rows} ${upload.total_rows === 1 ? "fila" : "filas"} de datos · ${entityLabel}. Hemos propuesto la correspondencia por el nombre de las columnas; revísela.`}
          />
          <CardBody className="space-y-5">
            <div className="overflow-x-auto rounded-xl border border-line">
              <Table>
                <thead>
                  <tr>
                    <Th>Campo de STRUCTIA</Th>
                    <Th className="min-w-64">Columna del archivo</Th>
                    <Th className="min-w-48">Ejemplo (primera fila)</Th>
                  </tr>
                </thead>
                <tbody>
                  {upload.fields.map((field) => {
                    const column = mapping[field.key];
                    const missing = field.required && !column;
                    return (
                      <Tr key={field.key}>
                        <Td>
                          <label htmlFor={`map-${field.key}`} className="flex items-center gap-2 font-medium">
                            {field.label}
                            {field.required ? <Badge tone={missing ? "danger" : "midnight"}>Obligatorio</Badge> : <span className="text-xs font-normal text-ink-faint">opcional</span>}
                          </label>
                        </Td>
                        <Td>
                          <Select
                            id={`map-${field.key}`}
                            aria-invalid={missing}
                            value={column ?? ""}
                            onChange={(event) => setMapping((current) => ({ ...current, [field.key]: event.target.value || null }))}
                          >
                            <option value="">— No importar —</option>
                            {upload.columns.map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </Select>
                        </Td>
                        <Td className="max-w-64 truncate text-ink-soft">{column ? upload.sample[0]?.[column] || <span className="text-ink-faint">vacío</span> : "—"}</Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>

            {missingRequired.length > 0 && (
              <Alert tone="warn">Faltan columnas obligatorias por relacionar: {missingRequired.map((field) => field.label).join(", ")}.</Alert>
            )}
            {repeatedColumns.length > 0 && (
              <Alert tone="warn">La misma columna está asignada a más de un campo: {repeatedColumns.join(", ")}. Compruebe que es lo que quiere.</Alert>
            )}

            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-ink-faint">
                Muestra del archivo ({upload.sample.length} de {upload.total_rows} filas)
              </p>
              {upload.sample.length === 0 ? (
                <Alert tone="warn">El archivo solo contiene la fila de cabecera: no hay datos que importar.</Alert>
              ) : (
                <div className="max-h-72 overflow-auto rounded-xl border border-line">
                  <Table>
                    <thead className="sticky top-0">
                      <tr>
                        {upload.columns.map((name) => (
                          <Th key={name} className="bg-canvas normal-case tracking-normal">
                            {name}
                          </Th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {upload.sample.map((row, index) => (
                        <Tr key={index}>
                          {upload.columns.map((name) => (
                            <Td key={name} className="max-w-56 truncate whitespace-nowrap text-ink-soft">
                              {row[name]}
                            </Td>
                          ))}
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              )}
            </div>

            {previewMutation.error && <Alert tone="danger">{errorMessage(previewMutation.error)}</Alert>}

            <div className="flex items-center justify-between gap-2">
              <Button variant="outline" onClick={restart}>
                <ArrowLeft /> Cambiar archivo
              </Button>
              <Button
                variant="accent"
                disabled={missingRequired.length > 0 || upload.total_rows === 0}
                loading={previewMutation.isPending}
                onClick={() => previewMutation.mutate({ jobId: upload.job_id, map: mapping })}
              >
                Validar filas <ArrowRight />
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      {/* ------------------------------------------------------------ Paso 3 · Validación */}
      {step === 2 && upload && preview && (
        <Card>
          <CardHeader
            title="Revise la validación"
            description="Todavía no se ha escrito nada. Solo se importarán las filas válidas; las duplicadas y las que tienen errores se omiten."
          />
          <CardBody className="space-y-5">
            <div className="grid gap-4 rounded-xl border border-line p-4 sm:grid-cols-3">
              <Stat label="Filas válidas" value={preview.valid} tone="teal" hint="Se importarán al confirmar" />
              <Stat label="Duplicadas" value={preview.duplicates} tone={preview.duplicates ? "warn" : "default"} hint="Ya existen: no se sobrescriben" />
              <Stat label="Con errores" value={preview.errors} tone={preview.errors ? "danger" : "default"} hint="Se omiten; corríjalas en el archivo" />
            </div>

            {entity === "tariffs" && (
              <Alert tone="info">
                Las tarifas existentes no se modifican. Cada fila válida crea una vigencia nueva pendiente de validar y cierra la anterior del
                mismo ámbito el día previo; el historial se conserva.
              </Alert>
            )}

            <div>
              <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar filas por estado">
                {(
                  [
                    ["all", `Todas (${preview.rows.length})`],
                    ["valid", `Válidas (${preview.rows.filter((row) => row.status === "valid").length})`],
                    ["duplicate", `Duplicadas (${preview.rows.filter((row) => row.status === "duplicate").length})`],
                    ["error", `Errores (${preview.rows.filter((row) => row.status === "error").length})`],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={statusFilter === value}
                    onClick={() => setStatusFilter(value)}
                    className={cn(
                      "rounded-full px-3 py-1 text-[13px] font-medium transition-colors",
                      statusFilter === value ? "bg-midnight text-white" : "bg-midnight/6 text-ink-soft hover:text-ink",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {visibleRows.length ? (
                <RowsTable rows={visibleRows} fields={mappedFields} />
              ) : (
                <EmptyState title="Ninguna fila en este estado" className="rounded-xl border border-line py-8" />
              )}
              {upload.total_rows > preview.rows.length && (
                <p className="mt-2 text-xs text-ink-faint">
                  Se muestran las primeras {preview.rows.length} filas de {upload.total_rows}; los recuentos corresponden al archivo completo.
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <Button variant="outline" onClick={() => setStep(1)}>
                <ArrowLeft /> Volver a las columnas
              </Button>
              <Button variant="accent" disabled={preview.valid === 0} onClick={() => setConfirming(true)}>
                Importar {preview.valid} {preview.valid === 1 ? "fila válida" : "filas válidas"}
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      {/* ------------------------------------------------------------ Paso 4 · Resultado */}
      {step === 3 && result && upload && (
        <Card>
          <CardBody className="space-y-5 pt-5">
            <div className="flex items-start gap-3">
              <CircleCheck className="mt-0.5 size-6 shrink-0 text-teal" aria-hidden />
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Importación completada</h2>
                <p className="mt-0.5 text-[13px] text-ink-soft">
                  {upload.filename} · {entityLabel}. El detalle queda guardado en el registro de importaciones.
                </p>
              </div>
            </div>
            <div className="grid gap-4 rounded-xl border border-line p-4 sm:grid-cols-3">
              <Stat label="Registros creados" value={result.created} tone="teal" />
              <Stat label="Duplicados omitidos" value={result.duplicates} tone={result.duplicates ? "warn" : "default"} />
              <Stat label="Filas con error omitidas" value={result.errors} tone={result.errors ? "danger" : "default"} />
            </div>
            {result.skipped_rows.length > 0 && (
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-ink-faint">Filas no importadas</p>
                <RowsTable rows={result.skipped_rows} fields={mappedFields} />
              </div>
            )}
            <div className="flex justify-end">
              <Button variant="outline" onClick={restart}>
                Nueva importación
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`¿Importar ${preview?.valid ?? 0} ${preview?.valid === 1 ? "registro" : "registros"}?`}
        description={
          <>
            Se crearán {preview?.valid ?? 0} {entityLabel.toLowerCase()} a partir de «{upload?.filename}».
            {(preview?.duplicates ?? 0) + (preview?.errors ?? 0) > 0 &&
              ` Se omitirán ${preview?.duplicates ?? 0} duplicadas y ${preview?.errors ?? 0} con errores.`}{" "}
            Los datos existentes no se sobrescriben. La importación queda registrada y no se puede deshacer en bloque.
          </>
        }
        confirmLabel="Importar"
        onConfirm={() => (upload ? commitMutation.mutateAsync({ jobId: upload.job_id, map: mapping }) : undefined)}
      />
    </div>
  );
}
