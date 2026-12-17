"use client";

import { useQuery } from "@tanstack/react-query";

import { api } from "./api";
import type { Meta, QuoteStatus } from "./types";

/** Etiquetas y enumeraciones del dominio (unidades, estados, tipos de recurso…). */
export function useMeta(): Meta | undefined {
  return useQuery({
    queryKey: ["meta"],
    queryFn: ({ signal }) => api.get<Meta>("/meta", undefined, signal),
    staleTime: Infinity,
  }).data;
}

/** Etiquetas de respaldo mientras carga /meta (idénticas a las del servidor). */
export const UNIT_LABELS: Record<string, string> = { m2: "m²", m3: "m³", kg: "kg", ml: "ml", ud: "ud", h: "h" };

export const RESOURCE_TYPE_LABELS: Record<string, string> = {
  material: "Materiales",
  labor: "Mano de obra",
  machinery: "Maquinaria",
  consumable: "Consumibles",
  transport: "Transportes",
  subcontract: "Subcontratas",
  indirect: "Indirectos",
  unclassified: "Sin descomposición",
};

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: "Borrador",
  preparing: "En preparación",
  sent: "Enviada",
  pending: "Pendiente de respuesta",
  negotiation: "Negociación",
  accepted: "Aceptada",
  rejected: "Rechazada",
  expired: "Caducada",
};

export const VERSION_STATUS_LABELS: Record<string, string> = {
  draft: "borrador",
  issued: "emitida",
  superseded: "sustituida",
  accepted: "aceptada",
};

export const DIFFICULTY_LABELS: Record<string, string> = { baja: "Baja", media: "Media", alta: "Alta", muy_alta: "Muy alta" };

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  prospect: "Prospección",
  quoting: "En oferta",
  won: "Adjudicada",
  in_progress: "En ejecución",
  finished: "Terminada",
  lost: "Perdida",
};

export const SCOPE_LABELS: Record<string, string> = {
  general: "General",
  province: "Provincia",
  client: "Cliente",
  project: "Obra",
};

export const FACTOR_TYPE_LABELS: Record<string, string> = {
  volume: "Volumen (superficie)",
  floors: "Plantas",
  difficulty: "Dificultad",
  location: "Ubicación",
};

export const ACTIVITY_TYPE_LABELS: Record<string, string> = {
  call: "Llamada",
  email: "Correo",
  meeting: "Reunión",
  visit: "Visita",
  note: "Nota",
  task: "Tarea",
};

export const QUOTE_MODE_LABELS: Record<string, string> = {
  quick_m2: "Rápido por m²",
  custom: "Personalizado",
  detailed: "Detallado",
  combined: "Combinado",
};

export const TAX_MODE_LABELS: Record<string, string> = {
  iva_general: "IVA general",
  iva_reducido: "IVA reducido",
  inversion_sujeto_pasivo: "Inversión del sujeto pasivo",
  exento: "Exento",
  custom: "Tipo personalizado",
};

/** El responsable «livanza» es la propia empresa: se muestra con su nombre comercial. */
export function responsibleLabels(companyName?: string | null): Record<string, string> {
  return {
    livanza: companyName ? shortCompany(companyName) : "Empresa",
    client: "Cliente",
    subcontractor: "Subcontratista",
    pending: "Pendiente",
    not_included: "No incluido",
  };
}

function shortCompany(name: string): string {
  const cleaned = name.replace(/,?\s+S\.?\s?(L|A)\.?(\s?U\.?)?$/i, "").trim();
  const words = cleaned.split(/\s+/);
  return words.length > 1 ? words[words.length - 1] : cleaned;
}

export const PROVINCES = [
  "A Coruña", "Álava", "Albacete", "Alicante", "Almería", "Asturias", "Ávila", "Badajoz", "Barcelona", "Bizkaia",
  "Burgos", "Cáceres", "Cádiz", "Cantabria", "Castellón", "Ceuta", "Ciudad Real", "Córdoba", "Cuenca", "Gipuzkoa",
  "Girona", "Granada", "Guadalajara", "Huelva", "Huesca", "Illes Balears", "Jaén", "La Rioja", "Las Palmas", "León",
  "Lleida", "Lugo", "Madrid", "Málaga", "Melilla", "Murcia", "Navarra", "Ourense", "Palencia", "Pontevedra",
  "Salamanca", "Santa Cruz de Tenerife", "Segovia", "Sevilla", "Soria", "Tarragona", "Teruel", "Toledo", "Valencia",
  "Valladolid", "Zamora", "Zaragoza",
];
