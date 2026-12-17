import { cn } from "@/lib/utils";

/** Isotipo: tres forjados sobre dos pilares. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8", className)} aria-hidden>
      <rect width="32" height="32" rx="8" fill="#287C72" />
      <path d="M8 10h16M8 16h16M8 22h16" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M11.5 10v12M20.5 10v12" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" opacity=".55" />
    </svg>
  );
}

export function Logo({ className, tone = "dark" }: { className?: string; tone?: "dark" | "light" }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      <div className="leading-none">
        <p className={cn("text-[15px] font-semibold tracking-[0.14em]", tone === "light" ? "text-white" : "text-midnight")}>STRUCTIA</p>
        <p className={cn("mt-1 text-[9.5px] font-medium tracking-[0.3em]", tone === "light" ? "text-white/55" : "text-ink-faint")}>STRUCTURES</p>
      </div>
    </div>
  );
}
