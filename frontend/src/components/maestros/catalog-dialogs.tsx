"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Layers, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, EmptyState, ErrorState, PageLoader } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatMoney, formatQuantity, formatUnitPrice, sameDecimal } from "@/lib/decimal";
import { useAll, useApiMutation, useGet } from "@/lib/hooks";
import { RESOURCE_TYPE_LABELS, UNIT_LABELS } from "@/lib/meta";
import type { CatalogDetail, CatalogItem, Resource, ResourceType, Unit } from "@/lib/types";

import { CheckField, emptyToNull, FormGrid } from "./kit";

const UNITS = ["m2", "m3", "kg", "ml", "ud", "h"] as const;

const itemSchema = z.object({
  code: z.string().trim().min(1, "El código es obligatorio").max(40),
  category: z.string().trim().min(1, "La categoría es obligatoria").max(60),
  name: z.string().trim().min(1, "El nombre es obligatorio").max(200),
  description: z.string(),
  unit: z.enum(UNITS),
  covers_codes: z.array(z.string()).max(100),
  is_subcontract: z.boolean(),
  is_active: z.boolean(),
});
type ItemValues = z.infer<typeof itemSchema>;
const EMPTY_ITEM: ItemValues = { code: "", category: "", name: "", description: "", unit: "m2", covers_codes: [], is_subcontract: false, is_active: true };

/** Alta y edición de una partida del catálogo. */
export function CatalogItemDialog({
  open, onOpenChange, item, categories,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: CatalogItem | null;
  categories: string[];
}) {
  const form = useForm<ItemValues>({ resolver: zodResolver(itemSchema), defaultValues: EMPTY_ITEM });
  const { errors } = form.formState;
  const selfCode = useWatch({ control: form.control, name: "code" }).trim();
  const allItems = useAll<CatalogItem>("/catalog", {}, { enabled: open });

  useEffect(() => {
    if (!open) return;
    form.reset(
      item
        ? {
            code: item.code, category: item.category, name: item.name, description: item.description ?? "", unit: item.unit,
            covers_codes: item.covers_codes ?? [], is_subcontract: item.is_subcontract, is_active: item.is_active,
          }
        : EMPTY_ITEM,
    );
  }, [open, item, form]);

  const save = useApiMutation(
    (values: ItemValues) => {
      const body = emptyToNull(values);
      return item ? api.patch<CatalogItem>(`/catalog/${item.id}`, body) : api.post<CatalogItem>("/catalog", body);
    },
    { invalidate: ["/catalog"], success: item ? "Partida actualizada" : "Partida creada", onSuccess: () => onOpenChange(false) },
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={item ? "Editar partida" : "Nueva partida de catálogo"} size="lg">
        <form onSubmit={form.handleSubmit((values) => save.mutate(values))} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[10rem_1fr_7rem]">
              <Field label="Código" error={errors.code?.message}>
                {(field) => <Input autoFocus {...field} {...form.register("code")} />}
              </Field>
              <Field label="Nombre" error={errors.name?.message}>
                {(field) => <Input {...field} {...form.register("name")} />}
              </Field>
              <Field label="Unidad">
                {(field) => (
                  <Select {...field} {...form.register("unit")}>
                    {UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {UNIT_LABELS[unit]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <FormGrid>
              <Field label="Categoría" error={errors.category?.message} hint="Elija una existente o escriba una nueva.">
                {(field) => (
                  <>
                    <Input list="structia-categorias" autoComplete="off" {...field} {...form.register("category")} />
                    <datalist id="structia-categorias">
                      {categories.map((category) => (
                        <option key={category} value={category} />
                      ))}
                    </datalist>
                  </>
                )}
              </Field>
              <div className="flex flex-col justify-end gap-2.5 pb-1">
                <Controller
                  control={form.control}
                  name="is_subcontract"
                  render={({ field }) => <CheckField label="Trabajo subcontratado" checked={field.value} onChange={field.onChange} />}
                />
                <Controller
                  control={form.control}
                  name="is_active"
                  render={({ field }) => <CheckField label="Partida activa" checked={field.value} onChange={field.onChange} />}
                />
              </div>
              <Field label="Descripción" optional className="sm:col-span-2">
                {(field) => <Textarea rows={3} {...field} {...form.register("description")} />}
              </Field>
            </FormGrid>

            <Controller
              control={form.control}
              name="covers_codes"
              render={({ field }) => {
                const options = (allItems.data ?? [])
                  .filter((other) => other.code !== selfCode && !field.value.includes(other.code))
                  .map((other) => ({ value: other.code, label: `${other.code} · ${other.name}`, hint: other.category }));
                return (
                  <div>
                    <p className="mb-1.5 text-[13px] font-medium text-ink">
                      Trabajos que ya incluye <span className="ml-1 font-normal text-ink-faint">opcional</span>
                    </p>
                    {field.value.length > 0 && (
                      <ul className="mb-2 flex flex-wrap gap-1.5">
                        {field.value.map((code) => (
                          <li key={code}>
                            <Badge tone="teal" className="gap-1 py-1 pl-2.5 pr-1 text-xs">
                              {code}
                              <button
                                type="button"
                                aria-label={`Quitar ${code}`}
                                className="rounded-full p-0.5 hover:bg-teal/15"
                                onClick={() => field.onChange(field.value.filter((value) => value !== code))}
                              >
                                <X className="size-3" />
                              </button>
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Combobox
                      value={null}
                      onChange={(code) => code && field.onChange([...field.value, code])}
                      options={options}
                      loading={allItems.isLoading}
                      placeholder="Añadir partida incluida…"
                      searchPlaceholder="Buscar por código o nombre…"
                      emptyText="No hay más partidas"
                    />
                    <p className="mt-1 text-xs leading-relaxed text-ink-faint">
                      Partidas cuyo trabajo ya está dentro del precio de esta (p. ej. una estructura completa por m² incluye pilares y forjados).
                      Sirve para avisar en el presupuesto y no cobrar ni contar dos veces el mismo trabajo.
                    </p>
                  </div>
                );
              }}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              {item ? "Guardar cambios" : "Crear partida"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface Line {
  resource_id: string;
  code: string;
  name: string;
  type: ResourceType;
  unit: Unit;
  quantity_per_unit: string | null;
  unit_cost: string | null;
  /** Importe calculado por el servidor; null si la línea es nueva o se ha modificado. */
  amount: string | null;
}

/** Descomposición estándar de una partida en recursos (cantidad por unidad de partida). */
export function DecompositionDialog({ itemId, onOpenChange }: { itemId: string | null; onOpenChange: (open: boolean) => void }) {
  const open = itemId !== null;
  const detail = useGet<CatalogDetail>(itemId ? `/catalog/${itemId}` : null, undefined, { enabled: open });
  const item = detail.data;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        side
        className="max-w-3xl"
        title={item ? `${item.code} · ${item.name}` : "Descomposición"}
        description={item ? `Recursos necesarios por cada ${UNIT_LABELS[item.unit]} de partida. Es el punto de partida del coste en los presupuestos.` : undefined}
      >
        {detail.isLoading || !item ? (
          <DialogBody>
            {detail.error ? <ErrorState message={errorMessage(detail.error)} onRetry={() => void detail.refetch()} /> : <PageLoader />}
          </DialogBody>
        ) : (
          // La clave cambia con cada respuesta del servidor: el editor parte siempre de los datos guardados.
          <DecompositionEditor key={detail.dataUpdatedAt} item={item} onClose={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DecompositionEditor({ item, onClose }: { item: CatalogDetail; onClose: () => void }) {
  const { can } = useAuth();
  const canEdit = can("catalog.write") && can("resources.read");
  const showCosts = can("costs.view");
  const resources = useAll<Resource>("/resources", { is_active: true }, { enabled: canEdit });
  const [lines, setLines] = useState<Line[]>(() =>
    item.resources.map((line) => ({
      resource_id: line.resource_id, code: line.code, name: line.name, type: line.type, unit: line.unit,
      quantity_per_unit: line.quantity_per_unit, unit_cost: line.unit_cost ?? null, amount: line.amount ?? null,
    })),
  );
  const [dirty, setDirty] = useState(false);

  const options = useMemo(() => {
    const used = new Set(lines.map((line) => line.resource_id));
    return (resources.data ?? [])
      .filter((resource) => !used.has(resource.id))
      .map((resource) => ({
        value: resource.id,
        label: `${resource.code} · ${resource.name}`,
        hint: `${RESOURCE_TYPE_LABELS[resource.type]} · ${UNIT_LABELS[resource.unit]}`,
      }));
  }, [resources.data, lines]);

  const save = useApiMutation(
    () =>
      api.put<CatalogDetail>(
        `/catalog/${item.id}/resources`,
        lines.map((line) => ({ resource_id: line.resource_id, quantity_per_unit: line.quantity_per_unit })),
      ),
    { invalidate: ["/catalog"], success: "Descomposición guardada" },
  );

  const invalid = lines.some((line) => line.quantity_per_unit === null);
  const unitLabel = UNIT_LABELS[item.unit];

  return (
    <>
      <DialogBody className="space-y-4 px-0">
        {lines.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="Sin descomposición"
            description="Sin recursos, el coste de esta partida deberá indicarse a mano en cada presupuesto o tomarse del coste estimado de la tarifa."
            className="py-10"
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th>Recurso</Th>
                  <Th>Tipo</Th>
                  <Th className="w-40 text-right">Cantidad / {unitLabel}</Th>
                  {showCosts && <Th className="text-right">Coste ud.</Th>}
                  {showCosts && <Th className="text-right">Importe</Th>}
                  {canEdit && <Th className="w-10" />}
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <Tr key={line.resource_id}>
                    <Td>
                      <p className="font-medium">{line.name}</p>
                      <p className="text-xs text-ink-faint">{line.code}</p>
                    </Td>
                    <Td className="whitespace-nowrap text-ink-soft">{RESOURCE_TYPE_LABELS[line.type]}</Td>
                    <Td className="text-right">
                      {canEdit ? (
                        <DecimalInput
                          bare
                          aria-label={`Cantidad de ${line.name}`}
                          value={line.quantity_per_unit}
                          suffix={UNIT_LABELS[line.unit]}
                          className="pr-8"
                          onCommit={(value) => {
                            setLines((current) =>
                              current.map((other) =>
                                other.resource_id === line.resource_id
                                  ? { ...other, quantity_per_unit: value, amount: sameDecimal(value, other.quantity_per_unit) ? other.amount : null }
                                  : other,
                              ),
                            );
                            setDirty(true);
                          }}
                        />
                      ) : (
                        <span className="num whitespace-nowrap">
                          {formatQuantity(line.quantity_per_unit, 6)} {UNIT_LABELS[line.unit]}
                        </span>
                      )}
                    </Td>
                    {showCosts && <Td className="num whitespace-nowrap text-right text-ink-soft">{formatUnitPrice(line.unit_cost)}</Td>}
                    {showCosts && <Td className="num whitespace-nowrap text-right font-medium">{line.amount !== null ? formatMoney(line.amount) : "—"}</Td>}
                    {canEdit && (
                      <Td>
                        <Button
                          variant="danger-ghost"
                          size="icon"
                          aria-label={`Quitar ${line.name}`}
                          onClick={() => {
                            setLines((current) => current.filter((other) => other.resource_id !== line.resource_id));
                            setDirty(true);
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </Td>
                    )}
                  </Tr>
                ))}
              </tbody>
              {showCosts && (
                <tfoot>
                  <tr>
                    <Td colSpan={4} className="border-b-0 text-right text-ink-soft">
                      Coste por {unitLabel}
                    </Td>
                    <Td className="num whitespace-nowrap border-b-0 text-right text-sm font-semibold">{dirty ? "—" : formatMoney(item.unit_cost ?? null)}</Td>
                    {canEdit && <Td className="border-b-0" />}
                  </tr>
                </tfoot>
              )}
            </Table>
          </div>
        )}
        <div className="space-y-3 px-5">
          {dirty && showCosts && <Alert tone="info">Los importes se recalculan en el servidor al guardar.</Alert>}
          {canEdit && (
            <div className="flex items-center gap-2">
              <Plus className="size-4 shrink-0 text-ink-faint" aria-hidden />
              <div className="min-w-0 flex-1">
                <Combobox
                  value={null}
                  onChange={(resourceId) => {
                    const resource = resources.data?.find((candidate) => candidate.id === resourceId);
                    if (!resource) return;
                    setLines((current) => [
                      ...current,
                      {
                        resource_id: resource.id, code: resource.code, name: resource.name, type: resource.type, unit: resource.unit,
                        quantity_per_unit: null, unit_cost: showCosts ? resource.unit_cost : null, amount: null,
                      },
                    ]);
                    setDirty(true);
                  }}
                  options={options}
                  loading={resources.isLoading}
                  placeholder="Añadir recurso…"
                  searchPlaceholder="Buscar recurso por código o nombre…"
                  emptyText="No hay más recursos activos"
                />
              </div>
            </div>
          )}
          {!canEdit && can("catalog.write") && <Alert tone="info">Para editar la descomposición necesita también permiso para ver recursos.</Alert>}
          {invalid && <p className="text-xs text-danger">Indique la cantidad de todos los recursos antes de guardar.</p>}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cerrar
        </Button>
        {canEdit && (
          <Button loading={save.isPending} disabled={!dirty || invalid} onClick={() => save.mutate(undefined)}>
            Guardar descomposición
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
