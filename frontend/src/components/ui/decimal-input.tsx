"use client";

import { useEffect, useRef, useState, type InputHTMLAttributes, type Ref } from "react";

import { DECIMAL_ERRORS, parseDecimalInput, sameDecimal, toInputValue } from "@/lib/decimal";
import { cn } from "@/lib/utils";

import { fieldClass } from "./input";

export interface DecimalInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> {
  /** Cadena decimal canónica («1234.5») o null. */
  value: string | null | undefined;
  /** Se llama al confirmar (blur o Intro) con el valor leído, solo si ha cambiado. */
  onCommit: (value: string | null) => void;
  /** Se llama en cada pulsación con el valor leído (para formularios controlados). */
  onValueChange?: (value: string | null) => void;
  suffix?: string;
  allowNegative?: boolean;
  /** Estilo compacto sin borde para celdas de tabla. */
  bare?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/**
 * Campo numérico con coma decimal. Trabaja con cadenas decimales (nunca con float) y rechaza
 * entradas ambiguas como «1.234» en lugar de interpretarlas.
 */
export function DecimalInput({
  value, onCommit, onValueChange, suffix, allowNegative, bare, className, onFocus, onBlur, onKeyDown, ref, ...props
}: DecimalInputProps) {
  const [text, setText] = useState(() => toInputValue(value));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Una entrada no válida se conserva (con su aviso) al salir del campo: nunca se descarta en silencio.
  const invalid = useRef(false);
  // Evita confirmar dos veces el mismo texto (Intro seguido del blur que provoca).
  const lastCommitted = useRef<string | null>(null);
  const skipBlurCommit = useRef(false);

  // Sincroniza con el valor externo cuando el usuario no está escribiendo.
  useEffect(() => {
    if (!focused && !invalid.current) {
      setText(toInputValue(value));
      setError(null);
    }
  }, [value, focused]);

  const read = (raw: string): { ok: true; value: string | null } | { ok: false; message: string } => {
    const parsed = parseDecimalInput(raw);
    if (!parsed.ok) return { ok: false, message: DECIMAL_ERRORS[parsed.reason] };
    if (parsed.value?.startsWith("-") && !allowNegative) return { ok: false, message: "No puede ser negativo" };
    return parsed;
  };

  const commit = () => {
    const result = read(text);
    if (!result.ok) {
      invalid.current = true;
      setError(result.message);
      return false;
    }
    invalid.current = false;
    setError(null);
    if (lastCommitted.current === text) return true;
    if (!sameDecimal(result.value, value) && !(result.value === null && (value === null || value === undefined || value === ""))) {
      lastCommitted.current = text;
      onCommit(result.value);
    } else {
      setText(toInputValue(value));
    }
    return true;
  };

  return (
    <div className={cn("relative", bare ? "w-full" : undefined)}>
      <input
        ref={ref}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={text}
        aria-invalid={Boolean(error) || props["aria-invalid"] === true || undefined}
        title={error ?? props.title}
        className={cn(
          "num text-right",
          bare
            ? "h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-[13px] text-ink placeholder:text-ink-faint hover:border-line-strong focus:border-teal focus:bg-surface focus:outline-none focus:ring-2 focus:ring-teal/20 disabled:hover:border-transparent aria-[invalid=true]:border-danger aria-[invalid=true]:bg-danger-soft"
            : cn(fieldClass, "h-9"),
          suffix && (bare ? "pr-6" : "pr-8"),
          className,
        )}
        onChange={(event) => {
          setText(event.target.value);
          invalid.current = false;
          lastCommitted.current = null;
          if (error) setError(null);
          if (onValueChange) {
            const result = read(event.target.value);
            if (result.ok) onValueChange(result.value);
          }
        }}
        onFocus={(event) => {
          setFocused(true);
          event.target.select();
          onFocus?.(event);
        }}
        onBlur={(event) => {
          if (skipBlurCommit.current) skipBlurCommit.current = false;
          else commit();
          setFocused(false);
          onBlur?.(event);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            if (commit()) event.currentTarget.blur();
          } else if (event.key === "Escape") {
            invalid.current = false;
            skipBlurCommit.current = true;
            setText(toInputValue(value));
            setError(null);
            event.currentTarget.blur();
          }
          onKeyDown?.(event);
        }}
        {...props}
      />
      {suffix && (
        <span className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2 text-xs text-ink-faint", bare ? "right-1.5" : "right-3")}>
          {suffix}
        </span>
      )}
      {error && bare && (
        <p className="absolute right-0 top-full z-20 mt-1 whitespace-nowrap rounded-md bg-danger px-2 py-1 text-xs text-white shadow-pop" role="alert">
          {error}
        </p>
      )}
      {error && !bare && <p className="mt-1 text-xs text-danger" role="alert">{error}</p>}
    </div>
  );
}
