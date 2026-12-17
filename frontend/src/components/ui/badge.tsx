import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";

import { QUOTE_STATUS_LABELS } from "@/lib/meta";
import type { QuoteStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-4",
  {
    variants: {
      tone: {
        neutral: "bg-midnight/6 text-ink-soft",
        teal: "bg-teal-soft text-teal-dark",
        midnight: "bg-midnight text-white",
        info: "bg-info-soft text-info",
        warn: "bg-warn-soft text-warn",
        danger: "bg-danger-soft text-danger",
        outline: "border border-line-strong text-ink-soft",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

export function Badge({ className, tone, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

const STATUS_TONES: Record<QuoteStatus, BadgeTone> = {
  draft: "neutral",
  preparing: "neutral",
  sent: "info",
  pending: "info",
  negotiation: "warn",
  accepted: "teal",
  rejected: "danger",
  expired: "outline",
};

export function QuoteStatusBadge({ status, label }: { status: QuoteStatus; label?: string }) {
  return <Badge tone={STATUS_TONES[status] ?? "neutral"}>{label ?? QUOTE_STATUS_LABELS[status] ?? status}</Badge>;
}

/** Marca visible de los datos de demostración: nunca deben confundirse con datos reales. */
export function DemoBadge({ className }: { className?: string }) {
  return (
    <Badge tone="warn" className={cn("uppercase tracking-wide", className)} title="Dato de demostración: no es información real de la empresa">
      Demo
    </Badge>
  );
}

export function PendingBadge({ className }: { className?: string }) {
  return (
    <Badge tone="warn" className={className} title="Pendiente de que la empresa lo valide">
      Pendiente de validar
    </Badge>
  );
}
