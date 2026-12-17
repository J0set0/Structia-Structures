"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, FileSpreadsheet, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/decimal";
import { useGet } from "@/lib/hooks";
import { UNIT_LABELS } from "@/lib/meta";
import { decimalString, optionalDecimal, requiredText } from "@/lib/schemas";
import type { QuoteState, QuoteTemplate, StateChapter, StateItem } from "@/lib/types";

import type { QuoteEditor } from "./use-quote-editor";

interface BaseProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editor: QuoteEditor;
}

/* ------------------------------------------------------------------ Capítulo */

const chapterSchema = z.object({ name: requiredText("El nombre"), code: z.string().trim().max(20) });

export function ChapterDialog({ open, onOpenChange, editor, chapter }: BaseProps & { chapter?: StateChapter }) {
  const form = useForm<z.infer<typeof chapterSchema>>({ resolver: zodResolver(chapterSchema), defaultValues: { name: "", code: "" } });
  useEffect(() => {
    if (open) form.reset({ name: chapter?.name ?? "", code: chapter?.code ?? "" });
  }, [open, chapter, form]);

  const submit = form.handleSubmit(async (values) => {
    const body = { name: values.name, code: values.code || null };
    const ok = await editor.mutate((lock) =>
      chapter
        ? api.patch<QuoteState>(editor.path(`/chapters/${chapter.id}`), body, { lock })
        : api.post<QuoteState>(editor.path("/chapters"), body, { lock }),
    );
    if (ok) onOpenChange(false);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={chapter ? "Renombrar capítulo" : "Nuevo capítulo"} size="sm">
        <form onSubmit={submit} noValidate>
          <DialogBody className="grid grid-cols-[5rem_1fr] gap-3">
            <Field label="Código" optional>
              {(field) => <Input placeholder="01" {...field} {...form.register("code")} />}
            </Field>
            <Field label="Nombre" error={form.formState.errors.name?.message}>
              {(field) => <Input autoFocus placeholder="Cimentación" {...field} {...form.register("name")} />}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={form.formState.isSubmitting}>
              {chapter ? "Guardar" : "Añadir capítulo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Partida personalizada */

const customItemSchema = z.object({
  code: z.string().trim().max(40),
  description: requiredText("La descripción"),
  unit: z.enum(["m2", "m3", "kg", "ml", "ud", "h"]),
  quantity: decimalString,
  base_unit_price: optionalDecimal,
  manual_unit_cost: optionalDecimal,
  included_in_base: z.boolean(),
});
type CustomItemValues = z.infer<typeof customItemSchema>;

export function CustomItemDialog({
  open, onOpenChange, editor, chapter, canEditCosts, existingItems, onAdded,
}: BaseProps & { chapter: StateChapter; canEditCosts: boolean; existingItems: StateItem[]; onAdded: (itemId: string) => void }) {
  const form = useForm<CustomItemValues>({
    resolver: zodResolver(customItemSchema),
    defaultValues: { code: "", description: "", unit: "ud", quantity: "1", base_unit_price: null, manual_unit_cost: null, included_in_base: false },
  });
  const { errors } = form.formState;
  useEffect(() => {
    if (open) form.reset();
  }, [open, form]);

  const code = (useWatch({ control: form.control, name: "code" }) ?? "").trim().toUpperCase();
  const duplicate = code ? existingItems.find((item) => (item.code ?? "").toUpperCase() === code) : undefined;
  const includedInBase = useWatch({ control: form.control, name: "included_in_base" });

  const submit = form.handleSubmit(async (values) => {
    const before = new Set(existingItems.map((item) => item.id));
    const body: Record<string, unknown> = {
      chapter_id: chapter.id,
      code: values.code || null,
      description: values.description,
      unit: values.unit,
      quantity: values.quantity,
      base_unit_price: values.included_in_base ? null : (values.base_unit_price ?? null),
      included_in_base: values.included_in_base,
    };
    if (canEditCosts && values.manual_unit_cost) body.manual_unit_cost = values.manual_unit_cost;
    const ok = await editor.mutate((lock) => api.post<QuoteState>(editor.path("/items"), body, { lock }), {
      onDone: (next) => {
        const created = next.items.find((item) => !before.has(item.id));
        if (created) onAdded(created.id);
      },
    });
    if (ok) onOpenChange(false);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Partida personalizada" description={`Se añadirá a «${chapter.name}». No procede del catálogo: el precio lo fija usted.`}>
        <form onSubmit={submit} noValidate>
          <DialogBody className="space-y-4">
            <div className="grid grid-cols-[8rem_1fr] gap-3">
              <Field label="Código" optional>
                {(field) => <Input {...field} {...form.register("code")} />}
              </Field>
              <Field label="Descripción" error={errors.description?.message}>
                {(field) => <Input autoFocus {...field} {...form.register("description")} />}
              </Field>
            </div>
            {duplicate && (
              <Alert tone="warn">
                Ya existe una partida con el código {duplicate.code} («{duplicate.description}»). Compruebe que no está duplicando un trabajo ya presupuestado.
              </Alert>
            )}
            <div className="grid grid-cols-3 gap-3">
              <Field label="Unidad">
                {(field) => (
                  <Select {...field} {...form.register("unit")}>
                    {Object.entries(UNIT_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Medición" error={errors.quantity?.message}>
                {(field) => (
                  <Controller control={form.control} name="quantity" render={({ field: f }) => <DecimalInput {...field} value={f.value} onCommit={(v) => f.onChange(v ?? "")} onValueChange={(v) => f.onChange(v ?? "")} />} />
                )}
              </Field>
              <Field label="Precio unitario" hint={includedInBase ? "No se cobra aparte" : "Vacío = precio pendiente"} optional>
                {(field) => (
                  <Controller
                    control={form.control}
                    name="base_unit_price"
                    render={({ field: f }) => <DecimalInput {...field} suffix="€" disabled={includedInBase} value={f.value ?? null} onCommit={f.onChange} onValueChange={f.onChange} />}
                  />
                )}
              </Field>
            </div>
            {canEditCosts && (
              <Field label="Coste unitario estimado" hint="Dato interno. Sin coste, el margen del presupuesto queda incompleto." optional className="max-w-48">
                {(field) => (
                  <Controller control={form.control} name="manual_unit_cost" render={({ field: f }) => <DecimalInput {...field} suffix="€" value={f.value ?? null} onCommit={f.onChange} onValueChange={f.onChange} />} />
                )}
              </Field>
            )}
            <label className="flex items-start gap-2.5 text-[13px] text-ink">
              <Controller control={form.control} name="included_in_base" render={({ field: f }) => <Checkbox className="mt-0.5" checked={f.value} onCheckedChange={(value) => f.onChange(Boolean(value))} />} />
              <span>
                Trabajo ya incluido en el precio base
                <span className="block text-xs text-ink-faint">Aparece en la oferta como incluido, sin importe propio, para no cobrarlo dos veces.</span>
              </span>
            </label>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={form.formState.isSubmitting}>
              Añadir partida
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Emitir */

export function IssueDialog({ open, onOpenChange, editor, state }: BaseProps & { state: QuoteState }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const blocking = state.notices.filter((notice) => notice.severity === "blocking");
  const needsApproval = state.approval.required && state.approval.status !== "approved";
  const canIssue = blocking.length === 0 && !needsApproval;

  const issue = async () => {
    setBusy(true);
    const ok = await editor.mutate((lock) => api.post<QuoteState>(editor.path("/issue"), {}, { lock }), {
      success: `Oferta ${state.quote.number} v${state.version.version_number} emitida`,
    });
    setBusy(false);
    if (ok) {
      void queryClient.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === "string" && query.queryKey[0].startsWith("/quotes") });
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent title="Emitir oferta" description={`${state.quote.number} · versión ${state.version.version_number}`}>
        <DialogBody className="space-y-4">
          {blocking.length > 0 && (
            <Alert tone="danger" title="Resuelva estas incidencias antes de emitir">
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {blocking.map((notice, index) => (
                  <li key={index}>{notice.message}</li>
                ))}
              </ul>
            </Alert>
          )}
          {needsApproval && (
            <Alert tone="warn" title="La oferta requiere aprobación de dirección">
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {state.approval.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </Alert>
          )}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl bg-canvas px-4 py-3 text-sm">
            <div>
              <dt className="text-xs text-ink-faint">Base imponible</dt>
              <dd className="num font-semibold">{formatMoney(state.totals.taxable_base)}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-faint">Total cliente ({state.totals.tax_mode_label})</dt>
              <dd className="num font-semibold">{formatMoney(state.totals.total)}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-faint">Formato</dt>
              <dd>{state.version.offer_format === "detailed" ? "Oferta desglosada" : "Oferta global"}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-faint">Validez</dt>
              <dd>{state.version.validity_days} días</dd>
            </div>
          </dl>
          <p className="text-[13px] leading-relaxed text-ink-soft">
            Al emitir, esta versión queda <strong className="font-medium text-ink">bloqueada</strong>: se guarda el cálculo completo, el PDF y su huella SHA-256 con su usuario y la fecha.
            Cualquier cambio posterior exigirá una versión nueva, y las modificaciones futuras de tarifas no alterarán esta oferta.
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button variant="accent" onClick={issue} loading={busy} disabled={!canIssue}>
            Emitir oferta
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Aprobación */

export function ApproveDialog({ open, onOpenChange, editor, reasons }: BaseProps & { reasons: string[] }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent title="Aprobar oferta" size="sm">
        <DialogBody className="space-y-3">
          <div className="flex items-start gap-2.5 text-[13px] text-ink">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <ul className="space-y-0.5">
              {reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
          <Field label="Motivo de la aprobación" optional hint="Queda registrado en la auditoría. Si el importe cambia, habrá que aprobar de nuevo.">
            {(field) => <Textarea {...field} value={note} onChange={(event) => setNote(event.target.value)} />}
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const ok = await editor.mutate((lock) => api.post<QuoteState>(editor.path("/approve"), { note: note.trim() || null }, { lock }), { success: "Oferta aprobada" });
              setBusy(false);
              if (ok) onOpenChange(false);
            }}
          >
            Aprobar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Plantillas */

const templateSchema = z.object({ name: requiredText("El nombre"), description: z.string().trim(), keep_quantities: z.boolean() });

export function SaveTemplateDialog({ open, onOpenChange, editor }: BaseProps) {
  const queryClient = useQueryClient();
  const form = useForm<z.infer<typeof templateSchema>>({ resolver: zodResolver(templateSchema), defaultValues: { name: "", description: "", keep_quantities: false } });
  useEffect(() => {
    if (open) form.reset();
  }, [open, form]);

  const submit = form.handleSubmit(async (values) => {
    try {
      await api.post(editor.path("/templates"), { ...values, description: values.description || null });
      await queryClient.invalidateQueries({ queryKey: ["/quote-templates"] });
      toast.success("Plantilla guardada");
      onOpenChange(false);
    } catch (error) {
      form.setError("name", { message: errorMessage(error) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Guardar como plantilla" description="Guarda capítulos y partidas para reutilizarlos. Los precios no se guardan: se resuelven con la tarifa vigente al aplicar la plantilla." size="sm">
        <form onSubmit={submit} noValidate>
          <DialogBody className="space-y-4">
            <Field label="Nombre" error={form.formState.errors.name?.message}>
              {(field) => <Input autoFocus placeholder="Edificio residencial tipo" {...field} {...form.register("name")} />}
            </Field>
            <Field label="Descripción" optional>
              {(field) => <Textarea {...field} {...form.register("description")} />}
            </Field>
            <label className="flex items-center gap-2.5 text-[13px] text-ink">
              <Controller control={form.control} name="keep_quantities" render={({ field: f }) => <Checkbox checked={f.value} onCheckedChange={(value) => f.onChange(Boolean(value))} />} />
              Conservar también las mediciones
            </label>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={form.formState.isSubmitting}>
              Guardar plantilla
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ApplyTemplateDialog({ open, onOpenChange, editor }: BaseProps) {
  const { data, isLoading } = useGet<QuoteTemplate[]>("/quote-templates", undefined, { enabled: open });
  const [busyId, setBusyId] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Añadir desde plantilla" description="Los capítulos y partidas de la plantilla se añaden a este presupuesto con la tarifa vigente.">
        <DialogBody className="p-0">
          {isLoading ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : !data?.length ? (
            <EmptyState title="Todavía no hay plantillas" description="Guarde un presupuesto como plantilla desde el menú del editor." />
          ) : (
            <ul className="divide-y divide-line">
              {data.map((template) => (
                <li key={template.id} className="flex items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{template.name}</p>
                    <p className="truncate text-xs text-ink-soft">
                      {template.chapters} capítulos · {template.items} partidas · {formatDate(template.created_at)}
                      {template.description ? ` · ${template.description}` : ""}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busyId === template.id}
                    disabled={busyId !== null}
                    onClick={async () => {
                      setBusyId(template.id);
                      const ok = await editor.mutate((lock) => api.post<QuoteState>(editor.path("/apply-template"), { template_id: template.id }, { lock }), { success: "Plantilla añadida" });
                      setBusyId(null);
                      if (ok) onOpenChange(false);
                    }}
                  >
                    Añadir
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Importar mediciones */

interface ImportResult {
  state: QuoteState;
  report: { imported: number; skipped: { row: number; reason: string }[] };
}

export function ImportItemsDialog({ open, onOpenChange, editor }: BaseProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportResult["report"] | null>(null);

  // Al abrir se parte de cero (ajuste durante el render, sin efecto).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setFile(null);
      setReport(null);
    }
  }

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    await editor.mutate((lock) => api.upload<ImportResult>(editor.path("/import"), file, { lock }), {
      pick: (result) => result.state,
      onDone: (result) => setReport(result.report),
    });
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent title="Importar mediciones" description="Excel (.xlsx) o CSV con una fila por partida.">
        <DialogBody className="space-y-4">
          {report ? (
            <>
              <Alert tone="info" title={`${report.imported} ${report.imported === 1 ? "partida importada" : "partidas importadas"}`}>
                {report.skipped.length ? `${report.skipped.length} filas no se importaron.` : "Todas las filas se importaron."}
              </Alert>
              {report.skipped.length > 0 && (
                <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-line px-3 py-2 text-[13px]">
                  {report.skipped.map((row) => (
                    <li key={row.row} className="flex items-start gap-2">
                      <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
                      <span>
                        Fila {row.row}: {row.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <p className="text-[13px] leading-relaxed text-ink-soft">
                Columnas reconocidas: <strong className="font-medium text-ink">capítulo, código, descripción, unidad, cantidad, precio</strong>. Son obligatorias «cantidad» y «código» o
                «descripción». Si el código existe en el catálogo se aplica su tarifa vigente; si no, la partida entra como personalizada con el precio del archivo.
              </p>
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-line-strong px-4 py-8 text-center transition-colors hover:border-teal hover:bg-teal-soft/40"
              >
                <FileSpreadsheet className="size-6 text-ink-faint" aria-hidden />
                <span className="text-sm font-medium text-ink">{file ? file.name : "Seleccionar archivo"}</span>
                <span className="text-xs text-ink-faint">.xlsx o .csv</span>
              </button>
              <input ref={inputRef} type="file" accept=".xlsx,.csv,text/csv" className="hidden" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            </>
          )}
        </DialogBody>
        <DialogFooter>
          {report ? (
            <Button onClick={() => onOpenChange(false)}>Cerrar</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
                Cancelar
              </Button>
              <Button onClick={upload} loading={busy} disabled={!file}>
                Importar
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Copiar presupuesto */

export function CopyQuoteDialog({ open, onOpenChange, quote }: { open: boolean; onOpenChange: (open: boolean) => void; quote: { id: string; title: string } }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setTitle(`${quote.title} (copia)`);
  }

  const copy = async () => {
    setBusy(true);
    try {
      const created = await api.post<QuoteState>(`/quotes/${quote.id}/copy`, { title: title.trim() || null });
      toast.success(`Presupuesto ${created.quote.number} creado`);
      onOpenChange(false);
      router.push(`/editor/${created.version.id}`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent title="Copiar como presupuesto nuevo" description="Se crea un presupuesto nuevo en borrador con las mismas partidas. Las de catálogo se valoran con la tarifa vigente hoy." size="sm">
        <DialogBody>
          <Field label="Título del nuevo presupuesto">
            {(field) => <Input autoFocus {...field} value={title} onChange={(event) => setTitle(event.target.value)} />}
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button onClick={copy} loading={busy}>
            Crear copia
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
