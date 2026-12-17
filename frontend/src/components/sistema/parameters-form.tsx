"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Controller, useForm, useWatch, type Control, type FieldPath } from "react-hook-form";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Switch } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Alert, ErrorState, PageLoader } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { compareDecimal } from "@/lib/decimal";
import { useApiMutation, useGet } from "@/lib/hooks";
import { TAX_MODE_LABELS, useMeta } from "@/lib/meta";
import type { Company, CompanySettings, TaxMode } from "@/lib/types";

const ZERO_RATE_MODES: TaxMode[] = ["inversion_sujeto_pasivo", "exento"];

/** Porcentaje como cadena decimal dentro de [0, max] (o [0, max) si `exclusive`). */
const percent = (label: string, max = "100", exclusive = false) =>
  z
    .string({ error: `${label}: introduzca un porcentaje` })
    .regex(/^\d+(\.\d+)?$/, `${label}: introduzca un porcentaje`)
    .refine((value) => /^\d+(\.\d{1,4})?$/.test(value), "Máximo cuatro decimales")
    .refine(
      (value) => /^\d+(\.\d+)?$/.test(value) && (exclusive ? compareDecimal(value, max) < 0 : compareDecimal(value, max) <= 0),
      exclusive ? `Debe ser inferior al ${max} %` : `No puede superar el ${max} %`,
    );

const schema = z
  .object({
    quote_prefix: z.string().trim().regex(/^[A-Z0-9]{1,8}$/, "De 1 a 8 letras mayúsculas o cifras, sin espacios"),
    target_margin_pct: percent("Margen objetivo", "100", true),
    min_margin_pct: percent("Margen mínimo", "100", true),
    max_discount_pct: percent("Descuento máximo"),
    indirect_cost_pct: percent("Costes indirectos"),
    default_tax_mode: z.enum(["iva_general", "iva_reducido", "inversion_sujeto_pasivo", "exento", "custom"]),
    default_tax_rate: percent("Tipo impositivo"),
    validity_days: z
      .number({ error: "Introduzca los días de validez" })
      .int("Debe ser un número entero")
      .min(1, "Mínimo 1 día")
      .max(365, "Máximo 365 días"),
    payment_terms: z.string(),
    execution_time: z.string(),
    conditions: z.string(),
    exclusions: z.string(),
    bank_account: z.string(),
    pdf_footer: z.string(),
    parameters_validated: z.boolean(),
  })
  .superRefine((values, ctx) => {
    const isPct = (value: string) => /^\d+(\.\d+)?$/.test(value);
    if (isPct(values.min_margin_pct) && isPct(values.target_margin_pct) && compareDecimal(values.min_margin_pct, values.target_margin_pct) > 0) {
      ctx.addIssue({ code: "custom", path: ["min_margin_pct"], message: "El margen mínimo no puede superar al margen objetivo" });
    }
    if (ZERO_RATE_MODES.includes(values.default_tax_mode) && isPct(values.default_tax_rate) && compareDecimal(values.default_tax_rate, "0") !== 0) {
      ctx.addIssue({ code: "custom", path: ["default_tax_rate"], message: "En este tratamiento el tipo debe ser 0 %" });
    }
  });
type Values = z.infer<typeof schema>;

const toValues = (settings: CompanySettings): Values => ({ ...settings });

function PercentField({
  control, name, label, hint,
  disabled,
}: {
  control: Control<Values>;
  name: FieldPath<Values>;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field label={label} error={fieldState.error?.message} hint={hint}>
          {(aria) => (
            <DecimalInput
              {...aria}
              suffix="%"
              disabled={disabled}
              value={(field.value as string | null) ?? null}
              onValueChange={(value) => field.onChange(value ?? "")}
              onCommit={(value) => field.onChange(value ?? "")}
              onBlur={field.onBlur}
            />
          )}
        </Field>
      )}
    />
  );
}

/**
 * Parámetros económicos y comerciales de la empresa. Solo se aplican a presupuestos nuevos:
 * cada versión guarda su propia copia y las ofertas emitidas no cambian.
 */
export function ParametersForm() {
  const meta = useMeta();
  const { data, isLoading, error, refetch } = useGet<Company>("/company");
  const settings = data?.settings ?? null;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: settings ? toValues(settings) : undefined });
  const { errors, isDirty } = form.formState;
  const [confirmValidation, setConfirmValidation] = useState(false);
  const taxMode = useWatch({ control: form.control, name: "default_tax_mode" });
  const validated = useWatch({ control: form.control, name: "parameters_validated" }) ?? false;

  useEffect(() => {
    if (settings) form.reset(toValues(settings));
  }, [settings, form]);

  const save = useApiMutation((values: Values) => api.put<Company>("/company/settings", values), {
    invalidate: ["/company", "/dashboard"],
    success: "Parámetros guardados",
    silent: true,
  });

  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />;
  if (isLoading || !data || !settings) return <PageLoader />;

  const zeroRate = ZERO_RATE_MODES.includes(taxMode);
  const taxLabels = meta?.tax_modes ?? TAX_MODE_LABELS;

  return (
    <form
      noValidate
      className="max-w-4xl space-y-5"
      onSubmit={form.handleSubmit(async (values) => {
        try {
          await save.mutateAsync(values);
        } catch (failure) {
          form.setError("root", { message: errorMessage(failure) });
        }
      })}
    >
      {!validated ? (
        <Alert tone="warn" title="Parámetros provisionales, pendientes de validación">
          Los márgenes, límites, tratamiento fiscal y textos de esta página son valores iniciales editables, no datos confirmados por la
          empresa. Revíselos y márquelos como validados cuando un responsable los dé por buenos.
        </Alert>
      ) : (
        <Alert tone="info" title="Parámetros validados por la empresa">
          Si modifica algún valor, compruebe que sigue siendo correcto antes de guardar.
        </Alert>
      )}

      <Card>
        <CardHeader
          title="Rentabilidad y límites"
          description="Se copian en cada presupuesto nuevo, donde pueden ajustarse. Las ofertas emitidas no cambian."
        />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <PercentField
            control={form.control}
            name="target_margin_pct"
            label="Margen objetivo"
            hint="Margen sobre venta: beneficio ÷ precio de venta. Precio objetivo = coste ÷ (1 − margen). Un 25 % de margen equivale a un 33,33 % de recargo sobre coste."
          />
          <PercentField
            control={form.control}
            name="min_margin_pct"
            label="Margen mínimo autorizado"
            hint="También sobre venta. Por debajo de este margen la oferta exige aprobación. Precio mínimo = coste ÷ (1 − margen mínimo)."
          />
          <PercentField
            control={form.control}
            name="max_discount_pct"
            label="Descuento máximo sin aprobación"
            hint="Los descuentos superiores requieren que los apruebe un usuario con permiso."
          />
          <PercentField
            control={form.control}
            name="indirect_cost_pct"
            label="Costes indirectos"
            hint="Porcentaje que se añade sobre los costes directos y las subcontrataciones de cada presupuesto."
          />
          <p className="rounded-lg bg-canvas px-3 py-2 text-xs leading-relaxed text-ink-soft sm:col-span-2">
            <strong className="font-medium text-ink">Margen no es recargo.</strong> El margen se mide sobre el precio de venta (beneficio ÷
            venta); el recargo, sobre el coste (beneficio ÷ coste). Con un coste de 27.000 € y un margen del 25 % la venta es 36.000 €; el
            mismo 25 % aplicado como recargo daría 33.750 €. Aquí todos los porcentajes de rentabilidad son márgenes sobre venta.
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Tratamiento fiscal por defecto"
          description="Punto de partida de cada presupuesto. No todas las obras tributan igual: el tratamiento se revisa y valida en cada operación."
        />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <Field label="Tratamiento" error={errors.default_tax_mode?.message}>
            {(field) => (
              <Select
                {...field}
                {...form.register("default_tax_mode", {
                  onChange: (event) => {
                    const mode = event.target.value as TaxMode;
                    const proposed = ZERO_RATE_MODES.includes(mode) ? "0" : meta?.tax_default_rates[mode];
                    if (proposed !== undefined) form.setValue("default_tax_rate", proposed, { shouldDirty: true, shouldValidate: true });
                  },
                })}
              >
                {Object.entries(taxLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <PercentField
            control={form.control}
            name="default_tax_rate"
            label="Tipo impositivo"
            disabled={zeroRate}
            hint={
              zeroRate
                ? "En inversión del sujeto pasivo y en operaciones exentas el tipo es siempre 0 %."
                : taxMode === "custom"
                  ? "Indique el tipo aplicable."
                  : "Tipo propuesto para este tratamiento; puede ajustarse."
            }
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Ofertas" description="Numeración y textos que se proponen en cada presupuesto nuevo." />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <Field label="Prefijo de numeración" error={errors.quote_prefix?.message} hint="Los presupuestos se numeran como PREFIJO-AÑO-0001.">
            {(field) => (
              <Input
                maxLength={8}
                className="uppercase"
                {...field}
                {...form.register("quote_prefix", { setValueAs: (value: string) => (value ?? "").toUpperCase().trim() })}
              />
            )}
          </Field>
          <Field label="Validez de la oferta" error={errors.validity_days?.message} hint="Días desde la emisión. Pasado el plazo, la oferta puede caducarse.">
            {(field) => (
              <div className="relative">
                <Input type="number" min={1} max={365} step={1} className="num pr-12 text-right" {...field} {...form.register("validity_days", { valueAsNumber: true })} />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-faint">días</span>
              </div>
            )}
          </Field>
          <Field label="Forma de pago" optional error={errors.payment_terms?.message}>
            {(field) => <Input {...field} {...form.register("payment_terms")} />}
          </Field>
          <Field label="Plazo de ejecución" optional error={errors.execution_time?.message}>
            {(field) => <Input {...field} {...form.register("execution_time")} />}
          </Field>
          <Field label="Condiciones" optional className="sm:col-span-2" hint="Una condición por línea." error={errors.conditions?.message}>
            {(field) => <Textarea rows={4} {...field} {...form.register("conditions")} />}
          </Field>
          <Field label="Exclusiones" optional className="sm:col-span-2" hint="Una exclusión por línea." error={errors.exclusions?.message}>
            {(field) => <Textarea rows={4} {...field} {...form.register("exclusions")} />}
          </Field>
          <Field label="Cuenta bancaria" optional hint="IBAN que se imprime en la oferta." error={errors.bank_account?.message}>
            {(field) => <Input autoComplete="off" {...field} {...form.register("bank_account")} />}
          </Field>
          <Field label="Pie de PDF" optional hint="Texto legal o registral al pie de cada página." error={errors.pdf_footer?.message}>
            {(field) => <Input {...field} {...form.register("pdf_footer")} />}
          </Field>
        </CardBody>
      </Card>

      <Card>
        <CardBody className="flex flex-wrap items-center justify-between gap-4 pt-5">
          <div className="flex min-w-0 items-start gap-3">
            <ShieldCheck className={validated ? "mt-0.5 size-5 shrink-0 text-teal" : "mt-0.5 size-5 shrink-0 text-ink-faint"} aria-hidden />
            <div>
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                <label htmlFor="parameters-validated">Parámetros validados por la empresa</label>
                <Badge tone={validated ? "teal" : "warn"}>{validated ? "Validados" : "Pendientes de validar"}</Badge>
              </p>
              <p className="mt-0.5 max-w-xl text-[13px] leading-relaxed text-ink-soft">
                Actívelo solo cuando un responsable haya revisado márgenes, límites, fiscalidad y condiciones. Mientras esté desactivado, la
                aplicación avisa de que los parámetros son provisionales.
              </p>
            </div>
          </div>
          <Switch
            id="parameters-validated"
            checked={validated}
            onCheckedChange={(checked) => {
              if (checked) setConfirmValidation(true);
              else form.setValue("parameters_validated", false, { shouldDirty: true });
            }}
          />
        </CardBody>
      </Card>

      {errors.root?.message && <Alert tone="danger">{errors.root.message}</Alert>}

      <div className="sticky bottom-0 -mx-1 flex items-center justify-end gap-2 border-t border-line bg-canvas/95 px-1 py-3 backdrop-blur">
        {isDirty && <span className="mr-auto text-[13px] text-ink-soft">Hay cambios sin guardar</span>}
        <Button variant="outline" disabled={!isDirty || save.isPending} onClick={() => form.reset(toValues(settings))}>
          Descartar
        </Button>
        <Button type="submit" loading={save.isPending} disabled={!isDirty}>
          Guardar parámetros
        </Button>
      </div>

      <ConfirmDialog
        open={confirmValidation}
        onOpenChange={setConfirmValidation}
        title="¿Dar por validados los parámetros?"
        description="Confirma que un responsable de la empresa ha revisado los márgenes objetivo y mínimo, el límite de descuento, los costes indirectos, el tratamiento fiscal por defecto y las condiciones de oferta. El cambio se aplica al guardar y queda registrado en la auditoría."
        confirmLabel="Sí, están validados"
        onConfirm={() => form.setValue("parameters_validated", true, { shouldDirty: true })}
      />
    </form>
  );
}
