"use client";

import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Detail, PageContainer, PageHeader } from "@/components/ui/page";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { decimalSign, formatQuantity } from "@/lib/decimal";
import { useAll } from "@/lib/hooks";
import { DIFFICULTY_LABELS, QUOTE_MODE_LABELS, RESOURCE_TYPE_LABELS, responsibleLabels } from "@/lib/meta";
import type { Assignments, CatalogItem, Client, Project, QuoteState } from "@/lib/types";
import { cn } from "@/lib/utils";

import { ClientStep, ConditionsStep, MaterialsStep, WorksStep } from "./steps";
import { INITIAL_STATE, usesBasePrice, usesItems, type WizardErrors, type WizardState } from "./types";

const STEPS = [
  { title: "Cliente y obra", description: "Para quién es la oferta y a qué obra corresponde." },
  { title: "Tipo y condiciones", description: "Cómo se va a presupuestar y qué condiciones ajustan la tarifa." },
  { title: "Trabajos", description: "Precio base y partidas con las que arranca el presupuesto." },
  { title: "Materiales", description: "Quién aporta materiales y medios, y repaso final." },
] as const;

function validate(step: number, state: WizardState): WizardErrors {
  const errors: WizardErrors = {};
  if (step === 0) {
    if (!state.clientId) errors.client = "Seleccione un cliente";
    if (!state.title.trim()) errors.title = "Indique un título";
    if (state.projectChoice === "new" && !state.newProjectName.trim()) errors.newProjectName = "Indique el nombre de la obra";
  }
  if (step === 1) {
    if (usesBasePrice(state.mode) && decimalSign(state.surface) <= 0) errors.surface = "Indique la superficie en m²";
    if (state.floors && !/^\d{1,3}$/.test(state.floors)) errors.floors = "Número de plantas no válido";
  }
  if (step === 2) {
    if (usesBasePrice(state.mode)) {
      if (!state.baseItemId) errors.baseItem = "Seleccione la partida de tarifa";
      if (decimalSign(state.baseQuantity) <= 0) errors.baseQuantity = "Indique la medición";
    }
    if (state.mode === "detailed" && state.items.length === 0 && !state.templateId) errors.items = "Añada al menos una partida o elija una plantilla";
  }
  return errors;
}

export function NewQuoteWizard() {
  const router = useRouter();
  const { user, can } = useAuth();
  const [state, setState] = useState<WizardState>(INITIAL_STATE);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<WizardErrors>({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const update = (patch: Partial<WizardState>) => {
    setState((current) => ({ ...current, ...patch }));
    setErrors({});
    setFailure(null);
  };

  const next = () => {
    const found = validate(step, state);
    setErrors(found);
    if (Object.keys(found).length === 0) setStep((current) => Math.min(current + 1, STEPS.length - 1));
  };

  const create = async () => {
    for (let index = 0; index < STEPS.length; index += 1) {
      const found = validate(index, state);
      if (Object.keys(found).length > 0) {
        setErrors(found);
        setStep(index);
        return;
      }
    }
    setSaving(true);
    setFailure(null);
    try {
      let projectId = state.projectChoice === "existing" ? state.projectId : null;
      if (state.projectChoice === "new") {
        const project = await api.post<Project>("/projects", {
          client_id: state.clientId,
          name: state.newProjectName.trim(),
          province: state.province.trim() || null,
          surface_m2: state.surface,
          floors_above: state.floors ? Number(state.floors) : null,
          difficulty: state.difficulty || null,
        });
        projectId = project.id;
        // Si la creación del presupuesto falla después, el reintento reutiliza la obra ya creada.
        setState((current) => ({ ...current, projectChoice: "existing", projectId: project.id }));
      }
      const materials: Assignments = {};
      for (const [type, responsible] of Object.entries(state.materials)) {
        if (responsible) materials[`type:${type}`] = responsible;
      }
      const withBase = usesBasePrice(state.mode);
      const created = await api.post<QuoteState>("/quotes", {
        client_id: state.clientId,
        project_id: projectId,
        title: state.title.trim(),
        mode: state.mode,
        offer_format: state.offerFormat,
        surface_m2: state.surface,
        floors: state.floors ? Number(state.floors) : null,
        difficulty: state.difficulty || null,
        province: state.province.trim() || null,
        base_catalog_item_id: withBase ? state.baseItemId : null,
        base_quantity: withBase ? state.baseQuantity : null,
        items: usesItems(state.mode)
          ? state.items.map((item) => ({
              catalog_item_id: item.catalogItemId,
              quantity: item.quantity ?? "0",
              included_in_base: withBase && coveredIds.has(item.catalogItemId) && !item.chargeApart,
            }))
          : [],
        template_id: usesItems(state.mode) ? state.templateId : null,
        materials,
      });
      toast.success(`Presupuesto ${created.quote.number} creado`);
      router.push(`/editor/${created.version.id}`);
    } catch (error) {
      setFailure(errorMessage(error));
      setSaving(false);
    }
  };

  // Datos para el resumen lateral (salen de la caché que ya han cargado los pasos).
  const clients = useAll<Client>("/clients", { is_active: true, sort: "name" });
  const projects = useAll<Project>("/projects", { client_id: state.clientId, sort: "name" }, { enabled: state.clientId !== null });
  const catalog = useAll<CatalogItem>("/catalog", { is_active: true, sort: "code" });
  const client = clients.data?.find((row) => row.id === state.clientId);
  const project = projects.data?.find((row) => row.id === state.projectId);
  const base = catalog.data?.find((row) => row.id === state.baseItemId);
  const coveredCodes = new Set(base?.covers_codes ?? []);
  const coveredIds = new Set((catalog.data ?? []).filter((item) => coveredCodes.has(item.code)).map((item) => item.id));
  const labels = responsibleLabels(user?.company_name);
  const exceptions = Object.entries(state.materials).filter(([, responsible]) => responsible);

  if (!can("quotes.write")) {
    return (
      <PageContainer>
        <PageHeader title="Nuevo presupuesto" back={{ href: "/presupuestos", label: "Presupuestos" }} />
        <Alert tone="warn" title="Sin permiso">
          Su rol no permite crear presupuestos.
        </Alert>
      </PageContainer>
    );
  }

  const StepBody = [ClientStep, ConditionsStep, WorksStep, MaterialsStep][step];
  const last = step === STEPS.length - 1;

  return (
    <PageContainer>
      <PageHeader title="Nuevo presupuesto" description="Cuatro pasos y se abre el editor con el presupuesto ya valorado." back={{ href: "/presupuestos", label: "Presupuestos" }} />

      <ol className="mb-5 grid grid-cols-4 gap-2" aria-label="Pasos">
        {STEPS.map((item, index) => {
          const done = index < step;
          const current = index === step;
          return (
            <li key={item.title}>
              <button
                type="button"
                disabled={index > step}
                aria-current={current ? "step" : undefined}
                onClick={() => setStep(index)}
                className={cn("group flex w-full items-center gap-2.5 rounded-lg border-t-2 px-1 pt-2.5 text-left", current ? "border-teal" : done ? "border-teal/40" : "border-line-strong", index > step && "cursor-default")}
              >
                <span
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                    current ? "bg-teal text-white" : done ? "bg-teal-soft text-teal-dark" : "bg-midnight/5 text-ink-faint",
                  )}
                >
                  {done ? <Check className="size-3.5" /> : index + 1}
                </span>
                <span className={cn("hidden truncate text-[13px] font-medium sm:block", current ? "text-ink" : done ? "text-ink-soft group-hover:text-ink" : "text-ink-faint")}>{item.title}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <Card>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (last) void create();
              else next();
            }}
          >
            <div className="border-b border-line px-6 py-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">
                Paso {step + 1} de {STEPS.length}
              </p>
              <h2 className="mt-0.5 text-base font-semibold text-ink">{STEPS[step].title}</h2>
              <p className="mt-0.5 text-[13px] text-ink-soft">{STEPS[step].description}</p>
            </div>
            <div className="px-6 py-5">
              <StepBody state={state} update={update} errors={errors} />
              {failure && (
                <Alert tone="danger" title="No se ha podido crear el presupuesto" className="mt-5">
                  {failure}
                </Alert>
              )}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-line px-6 py-3.5">
              {step === 0 ? (
                <Button asChild variant="ghost">
                  <Link href="/presupuestos">Cancelar</Link>
                </Button>
              ) : (
                <Button type="button" variant="outline" onClick={() => setStep(step - 1)} disabled={saving}>
                  <ArrowLeft /> Anterior
                </Button>
              )}
              {last ? (
                <Button type="submit" variant="accent" loading={saving}>
                  Crear y abrir editor
                </Button>
              ) : (
                <Button type="submit">
                  Siguiente <ArrowRight />
                </Button>
              )}
            </div>
          </form>
        </Card>

        <Card className="p-5 lg:sticky lg:top-6">
          <h2 className="text-sm font-semibold text-ink">Resumen</h2>
          <dl className="mt-4 space-y-3.5">
            <Detail label="Cliente">{client?.name}</Detail>
            <Detail label="Obra">{state.projectChoice === "new" ? (state.newProjectName.trim() ? `${state.newProjectName.trim()} (nueva)` : null) : project?.name}</Detail>
            <Detail label="Tipo">
              {QUOTE_MODE_LABELS[state.mode] ?? state.mode} · {state.offerFormat === "global" ? "oferta global" : "oferta desglosada"}
            </Detail>
            <Detail label="Condiciones">
              {[
                state.surface ? `${formatQuantity(state.surface)} m²` : null,
                state.floors ? `${state.floors} plantas` : null,
                state.difficulty ? `dificultad ${DIFFICULTY_LABELS[state.difficulty].toLowerCase()}` : null,
                state.province.trim() || null,
              ]
                .filter(Boolean)
                .join(" · ") || null}
            </Detail>
            {usesBasePrice(state.mode) && <Detail label="Precio base">{base ? `${base.code} · ${base.name}` : null}</Detail>}
            {usesItems(state.mode) && (
              <Detail label="Partidas">
                {state.items.length > 0 || state.templateId
                  ? [state.items.length > 0 ? `${state.items.length} del catálogo` : null, state.templateId ? "plantilla" : null].filter(Boolean).join(" + ")
                  : null}
              </Detail>
            )}
            <Detail label="Materiales y medios">
              {exceptions.length === 0 ? `Todo a cargo de ${labels.livanza}` : exceptions.map(([type, responsible]) => `${RESOURCE_TYPE_LABELS[type]}: ${labels[responsible as string]}`).join(" · ")}
            </Detail>
          </dl>
          <p className="mt-5 border-t border-line pt-3.5 text-xs leading-relaxed text-ink-faint">
            Los importes se calculan en el servidor con las tarifas y coeficientes vigentes hoy. Nada se emite hasta que lo revise en el editor.
          </p>
        </Card>
      </div>
    </PageContainer>
  );
}
