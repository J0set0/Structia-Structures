"use client";

import { Ellipsis } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { PROVINCES } from "@/lib/meta";
import { cn } from "@/lib/utils";

/** Convierte cadenas vacías en null antes de enviar al servidor. */
export function emptyToNull<T extends Record<string, unknown>>(values: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    out[key] = typeof value === "string" && value.trim() === "" ? null : typeof value === "string" ? value.trim() : value;
  }
  return out as T;
}

/** Casilla con etiqueta y texto de ayuda. */
export function CheckField({
  label, hint, checked, onChange, disabled, className,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-2.5", disabled && "cursor-not-allowed opacity-60", className)}>
      <Checkbox className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={(value) => onChange(value === true)} />
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-ink">{label}</span>
        {hint && <span className="mt-0.5 block text-xs leading-relaxed text-ink-faint">{hint}</span>}
      </span>
    </label>
  );
}

/** Menú de acciones de una fila; no propaga el clic a la fila. */
export function RowMenu({ children, label = "Acciones" }: { children: ReactNode; label?: string }) {
  return (
    <div className="flex justify-end" onClick={(event) => event.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={label}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>{children}</DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Campo de provincia con sugerencias (admite texto libre). */
export function ProvinceInput(props: React.ComponentProps<typeof Input>) {
  return (
    <>
      <Input list="structia-provincias" autoComplete="off" {...props} />
      <datalist id="structia-provincias">
        {PROVINCES.map((province) => (
          <option key={province} value={province} />
        ))}
      </datalist>
    </>
  );
}

/** Rejilla de formulario a dos columnas. */
export function FormGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid gap-4 sm:grid-cols-2", className)}>{children}</div>;
}
