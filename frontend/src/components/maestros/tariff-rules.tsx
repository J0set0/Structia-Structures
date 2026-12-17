"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { Badge, DemoBadge, PendingBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, ErrorState, PageLoader } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { compareDecimal, formatFactor, formatQuantity } from "@/lib/decimal";
import { useApiMutation, useGet } from "@/lib/hooks";
import { DIFFICULTY_LABELS } from "@/lib/meta";
import type { FactorType, TariffRule } from "@/lib/types";

import { optionalDecimalField, requiredDecimal } from "./fields";
import { CheckField, FormGrid, ProvinceInput } from "./kit";

const GROUPS: { type: FactorType; title: string; description: string; unit: string; add: string }[] = [
  { type: "volume", title: "Volumen", description: "Por tramos de superficie de la obra (m²).", unit: "m²", add: "Añadir tramo de superficie" },
  { type: "floors", title: "Plantas", description: "Por tramos de número de plantas.", unit: "plantas", add: "Añadir tramo de plantas" },
  { type: "difficulty", title: "Dificultad", description: "Según la dificultad asignada a la obra.", unit: "", add: "Añadir dificultad" },
  { type: "location", title: "Ubicación", description: "Según la provincia de la obra.", unit: "", add: "Añadir provincia" },
];

function condition(rule: TariffRule, unit: string): string {
  if (rule.factor_type === "difficulty") return DIFFICULTY_LABELS[rule.match_value ?? ""] ?? rule.match_value ?? "—";
  if (rule.factor_type === "location") return rule.match_value ?? "—";
  const min = rule.min_value !== null ? formatQuantity(rule.min_value) : null;
  const max = rule.max_value !== null ? formatQuantity(rule.max_value) : null;
  if (min !== null && max !== null) return `De ${min} a menos de ${max} ${unit}`;
  if (min !== null) return `Desde ${min} ${unit}`;
  return `Menos de ${max} ${unit}`;
}

/** Coeficientes globales de ajuste del precio base, agrupados por tipo. */
export function TariffRulesTab() {
  const { can } = useAuth();
  const canWrite = can("tariffs.write");
  const rules = useGet<TariffRule[]>("/tariff-rules", { only_global: true });
  const [dialog, setDialog] = useState<{ type: FactorType; rule: TariffRule | null } | null>(null);
  const [deleting, setDeleting] = useState<TariffRule | null>(null);

  const remove = useApiMutation((rule: TariffRule) => api.del(`/tariff-rules/${rule.id}`), {
    invalidate: ["/tariff-rules"],
    success: "Coeficiente eliminado",
  });

  if (rules.isLoading) return <PageLoader />;
  if (rules.error) return <ErrorState message={errorMessage(rules.error)} onRetry={() => void rules.refetch()} />;

  return (
    <div className="space-y-5">
      <Alert tone="info">
        Precio unitario ajustado = precio base × volumen × plantas × dificultad × ubicación. Si ningún coeficiente es aplicable, el factor es 1: no se
        inventan ajustes. Los cambios no recalculan los presupuestos existentes; se aplican al volver a tarifar.
      </Alert>
      <div className="grid gap-5 xl:grid-cols-2">
        {GROUPS.map((group) => {
          const rows = (rules.data ?? []).filter((rule) => rule.factor_type === group.type);
          const ranged = group.type === "volume" || group.type === "floors";
          return (
            <Card key={group.type} className="self-start overflow-hidden">
              <CardHeader
                title={group.title}
                description={ranged ? `${group.description} El mínimo se incluye; el máximo, no.` : group.description}
                actions={
                  canWrite && (
                    <Button variant="outline" size="sm" aria-label={group.add} onClick={() => setDialog({ type: group.type, rule: null })}>
                      <Plus /> Añadir
                    </Button>
                  )
                }
              />
              {rows.length === 0 ? (
                <p className="border-t border-line px-5 py-6 text-center text-[13px] text-ink-faint">Sin coeficientes: factor 1 en todos los casos.</p>
              ) : (
                <Table className="border-t border-line">
                  <thead>
                    <tr>
                      <Th>{ranged ? "Tramo" : "Valor"}</Th>
                      <Th className="text-right">Factor</Th>
                      {canWrite && <Th className="w-20" />}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((rule) => (
                      <Tr key={rule.id} className={rule.is_active ? undefined : "opacity-60"}>
                        <Td>
                          <p className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{condition(rule, group.unit)}</span>
                            {rule.is_demo && <DemoBadge />}
                            {rule.pending_validation && <PendingBadge />}
                            {!rule.is_active && <Badge tone="outline">Inactivo</Badge>}
                          </p>
                          {rule.label && <p className="text-xs text-ink-faint">{rule.label}</p>}
                        </Td>
                        <Td className="num whitespace-nowrap text-right font-medium">× {formatFactor(rule.factor)}</Td>
                        {canWrite && (
                          <Td>
                            <div className="flex justify-end gap-0.5">
                              <Button variant="ghost" size="icon" aria-label={`Editar ${condition(rule, group.unit)}`} onClick={() => setDialog({ type: group.type, rule })}>
                                <Pencil />
                              </Button>
                              <Button variant="danger-ghost" size="icon" aria-label={`Eliminar ${condition(rule, group.unit)}`} onClick={() => setDeleting(rule)}>
                                <Trash2 />
                              </Button>
                            </div>
                          </Td>
                        )}
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          );
        })}
      </div>

      <RuleDialog state={dialog} onOpenChange={(open) => !open && setDialog(null)} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="¿Eliminar este coeficiente?"
        description="Los presupuestos ya calculados conservan el factor que tenían."
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
    </div>
  );
}

const ruleSchema = z.object({
  label: z.string().max(160),
  min_value: optionalDecimalField,
  max_value: optionalDecimalField,
  match_value: z.string().max(80),
  factor: requiredDecimal("Indique el factor"),
  pending_validation: z.boolean(),
  is_active: z.boolean(),
});
type RuleValues = z.infer<typeof ruleSchema>;
const EMPTY_RULE: RuleValues = { label: "", min_value: null, max_value: null, match_value: "", factor: null, pending_validation: true, is_active: true };

function RuleDialog({ state, onOpenChange }: { state: { type: FactorType; rule: TariffRule | null } | null; onOpenChange: (open: boolean) => void }) {
  const group = GROUPS.find((candidate) => candidate.type === state?.type) ?? GROUPS[0];
  return (
    <Dialog open={state !== null} onOpenChange={onOpenChange}>
      <DialogContent title={`${state?.rule ? "Editar" : "Nuevo"} coeficiente de ${group.title.toLowerCase()}`} description={group.description}>
        {state && <RuleForm type={state.type} rule={state.rule} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RuleForm({ type, rule, onClose }: { type: FactorType; rule: TariffRule | null; onClose: () => void }) {
  const form = useForm<RuleValues>({
    resolver: zodResolver(ruleSchema),
    defaultValues: rule
      ? {
          label: rule.label ?? "", min_value: rule.min_value, max_value: rule.max_value, match_value: rule.match_value ?? "",
          factor: rule.factor, pending_validation: rule.pending_validation, is_active: rule.is_active,
        }
      : { ...EMPTY_RULE, match_value: type === "difficulty" ? "media" : "" },
  });
  const { errors } = form.formState;
  const [failure, setFailure] = useState<string | null>(null);
  const group = GROUPS.find((candidate) => candidate.type === type) ?? GROUPS[0];
  const ranged = type === "volume" || type === "floors";

  const save = useApiMutation(
    (values: RuleValues) => {
      const body = {
        tariff_id: rule?.tariff_id ?? null,
        factor_type: type,
        label: values.label.trim(),
        min_value: ranged ? values.min_value || null : null,
        max_value: ranged ? values.max_value || null : null,
        match_value: ranged ? null : values.match_value.trim(),
        factor: values.factor,
        pending_validation: values.pending_validation,
        is_active: values.is_active,
      };
      return rule ? api.patch<TariffRule>(`/tariff-rules/${rule.id}`, body) : api.post<TariffRule>("/tariff-rules", body);
    },
    { invalidate: ["/tariff-rules"], success: rule ? "Coeficiente actualizado" : "Coeficiente creado", silent: true, onSuccess: onClose },
  );

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    if (ranged) {
      if (!values.min_value && !values.max_value) {
        form.setError("min_value", { message: "Indique al menos un límite del tramo" });
        return;
      }
      if (type === "floors" && [values.min_value, values.max_value].some((value) => value && !/^\d+$/.test(value))) {
        form.setError("min_value", { message: "El número de plantas debe ser entero" });
        return;
      }
      if (values.min_value && values.max_value && compareDecimal(values.max_value, values.min_value) <= 0) {
        form.setError("max_value", { message: "Debe ser mayor que el límite inferior" });
        return;
      }
    } else if (!values.match_value.trim()) {
      form.setError("match_value", { message: type === "difficulty" ? "Seleccione la dificultad" : "Indique la provincia" });
      return;
    }
    if (values.factor && /^0+(\.0+)?$/.test(values.factor)) {
      form.setError("factor", { message: "El factor debe ser mayor que cero" });
      return;
    }
    try {
      await save.mutateAsync(values);
    } catch (error) {
      setFailure(errorMessage(error));
    }
  });

  return (
        <form onSubmit={submit} noValidate>
          <DialogBody className="space-y-4">
            {failure && <Alert tone="danger">{failure}</Alert>}
            {ranged ? (
              <FormGrid>
                <Field label="Desde (incluido)" optional hint="Vacío: desde cero." error={errors.min_value?.message}>
                  {(field) => (
                    <Controller
                      control={form.control}
                      name="min_value"
                      render={({ field: control }) => (
                        <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} autoFocus value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix={group.unit} className="pr-16" />
                      )}
                    />
                  )}
                </Field>
                <Field label="Hasta (excluido)" optional hint="Vacío: sin límite superior." error={errors.max_value?.message}>
                  {(field) => (
                    <Controller
                      control={form.control}
                      name="max_value"
                      render={({ field: control }) => (
                        <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} suffix={group.unit} className="pr-16" />
                      )}
                    />
                  )}
                </Field>
              </FormGrid>
            ) : type === "difficulty" ? (
              <Field label="Dificultad" error={errors.match_value?.message}>
                {(field) => (
                  <Select {...field} {...form.register("match_value")}>
                    {Object.entries(DIFFICULTY_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : (
              <Field label="Provincia" error={errors.match_value?.message}>
                {(field) => <ProvinceInput autoFocus {...field} {...form.register("match_value")} />}
              </Field>
            )}
            <FormGrid>
              <Field label="Factor" hint="1 = sin ajuste; 0,95 = −5 %; 1,10 = +10 %. Máximo 10." error={errors.factor?.message}>
                {(field) => (
                  <Controller
                    control={form.control}
                    name="factor"
                    render={({ field: control }) => (
                      <DecimalInput id={field.id} aria-invalid={field["aria-invalid"]} value={control.value} onCommit={control.onChange} onValueChange={control.onChange} placeholder="1,00" />
                    )}
                  />
                )}
              </Field>
              <Field label="Descripción" optional error={errors.label?.message}>
                {(field) => <Input placeholder="p. ej. Obra grande" {...field} {...form.register("label")} />}
              </Field>
            </FormGrid>
            <div className="grid gap-3 sm:grid-cols-2">
              <Controller
                control={form.control}
                name="pending_validation"
                render={({ field }) => <CheckField label="Pendiente de validar" checked={field.value} onChange={field.onChange} />}
              />
              <Controller
                control={form.control}
                name="is_active"
                render={({ field }) => <CheckField label="Coeficiente activo" checked={field.value} onChange={field.onChange} />}
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              {rule ? "Guardar cambios" : "Crear coeficiente"}
            </Button>
          </DialogFooter>
        </form>
  );
}
