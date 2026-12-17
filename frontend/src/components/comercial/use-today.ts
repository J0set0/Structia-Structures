"use client";

import { useSyncExternalStore } from "react";

import { todayIso } from "@/lib/dates";

const subscribe = () => () => {};

/** Fecha local de hoy (AAAA-MM-DD). Devuelve null en el prerenderizado: el reloj solo se lee en el navegador. */
export function useToday(): string | null {
  return useSyncExternalStore(subscribe, todayIso, () => null);
}
