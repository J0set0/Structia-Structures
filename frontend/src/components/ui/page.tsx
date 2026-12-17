"use client";

import { ChevronLeft, Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, type ReactNode } from "react";

import { useDraft } from "@/lib/hooks";
import { cn } from "@/lib/utils";

/** Cabecera de página: título, descripción y acciones. */
export function PageHeader({
  title, description, actions, back, badges,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
  badges?: ReactNode;
}) {
  return (
    <header className="mb-5">
      {back && (
        <Link href={back.href} className="mb-2 inline-flex items-center gap-0.5 text-[13px] text-ink-soft hover:text-ink">
          <ChevronLeft className="size-4" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
            {badges}
          </div>
          {description && <p className="mt-1 text-sm text-ink-soft">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** Contenedor estándar de página dentro de la aplicación. */
export function PageContainer({ children, className, wide }: { children: ReactNode; className?: string; wide?: boolean }) {
  return <div className={cn("mx-auto w-full px-4 py-6 sm:px-6 lg:px-8", wide ? "max-w-[1600px]" : "max-w-7xl", className)}>{children}</div>;
}

/** Barra de filtros sobre una tabla. */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-center gap-2 border-b border-line px-5 py-3", className)}>{children}</div>;
}

/** Campo de búsqueda con espera (debounce) para consultas al servidor. */
export function SearchInput({
  value, onChange, placeholder = "Buscar…", className, delay = 250,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  delay?: number;
}) {
  const [text, setText] = useDraft(value);
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => onChange(text), delay);
    return () => clearTimeout(timer);
  }, [text, value, onChange, delay]);

  return (
    <div className={cn("relative w-full max-w-xs", className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-faint" aria-hidden />
      <input
        type="search"
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => setText(event.target.value)}
        className="h-9 w-full rounded-lg border border-line-strong bg-surface pl-8 pr-8 text-sm placeholder:text-ink-faint focus:border-teal focus:outline-none focus:ring-2 focus:ring-teal/20 [&::-webkit-search-cancel-button]:hidden"
      />
      {text && (
        <button type="button" aria-label="Borrar búsqueda" onClick={() => { setText(""); onChange(""); }} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-faint hover:text-ink">
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/** Pareja etiqueta–valor para fichas de detalle. */
export function Detail({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-ink">{children ?? "—"}</dd>
    </div>
  );
}

/** Indicador numérico para paneles. */
export function Stat({
  label, value, hint, tone, className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "default" | "teal" | "danger" | "warn";
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="text-[12px] font-medium text-ink-soft">{label}</p>
      <p className={cn("num mt-1 truncate text-2xl font-semibold tracking-tight", tone === "teal" ? "text-teal" : tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : "text-ink")}>
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-ink-faint">{hint}</p>}
    </div>
  );
}
