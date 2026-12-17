import type { Difficulty, OfferFormat, QuoteMode, ResourceType, Responsible } from "@/lib/types";

export interface WizardItem {
  /** Clave local de la fila (no se envía). */
  key: string;
  catalogItemId: string;
  quantity: string | null;
  /** El usuario ha decidido cobrarla aparte aunque el precio base ya la cubra. */
  chargeApart: boolean;
}

export interface WizardState {
  clientId: string | null;
  projectChoice: "existing" | "new" | "none";
  projectId: string | null;
  newProjectName: string;
  title: string;
  /** El título lo ha escrito el usuario: deja de proponerse automáticamente. */
  titleTouched: boolean;

  mode: QuoteMode;
  offerFormat: OfferFormat;
  surface: string | null;
  floors: string;
  difficulty: Difficulty | "";
  province: string;

  baseItemId: string | null;
  baseQuantity: string | null;
  /** La cantidad base la ha fijado el usuario: deja de seguir a la superficie. */
  baseQuantityTouched: boolean;
  items: WizardItem[];
  templateId: string | null;

  materials: Partial<Record<ResourceType, Responsible>>;
}

export const INITIAL_STATE: WizardState = {
  clientId: null,
  projectChoice: "none",
  projectId: null,
  newProjectName: "",
  title: "",
  titleTouched: false,
  mode: "quick_m2",
  offerFormat: "global",
  surface: null,
  floors: "",
  difficulty: "",
  province: "",
  baseItemId: null,
  baseQuantity: null,
  baseQuantityTouched: false,
  items: [],
  templateId: null,
  materials: {},
};

export type WizardErrors = Partial<Record<"client" | "title" | "newProjectName" | "surface" | "floors" | "baseItem" | "baseQuantity" | "items", string>>;

export const usesBasePrice = (mode: QuoteMode) => mode === "quick_m2" || mode === "combined";
export const usesItems = (mode: QuoteMode) => mode !== "quick_m2";

/** Contexto de tarificación que se envía a /tariffs/resolve. */
export function pricingQuery(state: WizardState) {
  return {
    client_id: state.clientId,
    project_id: state.projectChoice === "existing" ? state.projectId : null,
    province: state.province.trim() || null,
    surface_m2: state.surface,
    floors: /^\d+$/.test(state.floors) ? Number(state.floors) : null,
    difficulty: state.difficulty || null,
  };
}
