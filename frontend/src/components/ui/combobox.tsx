"use client";

import { Check, ChevronsUpDown, Search } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { Spinner } from "./feedback";
import { fieldClass } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

export interface ComboOption {
  value: string;
  label: string;
  hint?: string;
  keywords?: string;
}

interface ComboboxProps {
  value: string | null;
  onChange: (value: string | null) => void;
  options: ComboOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  loading?: boolean;
  disabled?: boolean;
  clearable?: boolean;
  /** Búsqueda en servidor: si se indica, el filtrado local se desactiva. */
  onSearch?: (term: string) => void;
  footer?: ReactNode;
  id?: string;
  "aria-invalid"?: boolean;
  className?: string;
}

const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Selector con búsqueda (clientes, obras, partidas de catálogo…). */
export function Combobox({
  value, onChange, options, placeholder = "Seleccionar…", searchPlaceholder = "Buscar…", emptyText = "Sin resultados",
  loading, disabled, clearable, onSearch, footer, id, className, ...aria
}: ComboboxProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [active, setActive] = useState(0);

  const selected = options.find((option) => option.value === value);
  const filtered = useMemo(() => {
    if (onSearch || !term.trim()) return options;
    const needle = normalize(term.trim());
    return options.filter((option) => normalize(`${option.label} ${option.hint ?? ""} ${option.keywords ?? ""}`).includes(needle));
  }, [options, term, onSearch]);

  const choose = (next: string | null) => {
    onChange(next);
    setOpen(false);
    setTerm("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setActive(0);
      }}
    >
      <PopoverTrigger asChild disabled={disabled}>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-haspopup="listbox"
          aria-invalid={aria["aria-invalid"]}
          className={cn(fieldClass, "flex h-9 items-center justify-between gap-2 text-left", className)}
        >
          <span className={cn("truncate", !selected && "text-ink-faint")}>{selected?.label ?? placeholder}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-ink-faint" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search className="size-4 shrink-0 text-ink-faint" aria-hidden />
          <input
            autoFocus
            value={term}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="h-9 w-full bg-transparent text-sm placeholder:text-ink-faint focus:outline-none"
            onChange={(event) => {
              setTerm(event.target.value);
              setActive(0);
              onSearch?.(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive((index) => Math.min(index + 1, filtered.length - 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((index) => Math.max(index - 1, 0));
              } else if (event.key === "Enter") {
                event.preventDefault();
                if (filtered[active]) choose(filtered[active].value);
              }
            }}
          />
          {loading && <Spinner />}
        </div>
        <ul id={listId} role="listbox" className="max-h-64 overflow-y-auto p-1">
          {clearable && value && (
            <li>
              <button type="button" onClick={() => choose(null)} className="w-full rounded-lg px-2.5 py-1.5 text-left text-[13px] text-ink-soft hover:bg-midnight/5">
                Quitar selección
              </button>
            </li>
          )}
          {filtered.map((option, index) => (
            <li key={option.value} role="option" aria-selected={option.value === value}>
              <button
                type="button"
                onClick={() => choose(option.value)}
                onMouseEnter={() => setActive(index)}
                className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px]", index === active && "bg-midnight/5")}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink">{option.label}</span>
                  {option.hint && <span className="block truncate text-xs text-ink-faint">{option.hint}</span>}
                </span>
                {option.value === value && <Check className="size-4 shrink-0 text-teal" aria-hidden />}
              </button>
            </li>
          ))}
          {!loading && filtered.length === 0 && <li className="px-2.5 py-6 text-center text-[13px] text-ink-faint">{emptyText}</li>}
        </ul>
        {footer && <div className="border-t border-line p-1">{footer}</div>}
      </PopoverContent>
    </Popover>
  );
}
