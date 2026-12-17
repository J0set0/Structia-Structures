import { Suspense } from "react";

import { Logo } from "@/components/shell/logo";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-midnight p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <Logo tone="light" />
        <div className="relative z-10 max-w-md">
          <p className="text-3xl font-semibold leading-tight tracking-tight">Presupuestos de estructura, rápidos y con el margen bajo control.</p>
          <p className="mt-4 text-[15px] leading-relaxed text-white/65">
            Mediciones, tarifas, materiales, costes y oferta profesional en un único flujo.
          </p>
        </div>
        <p className="text-xs text-white/40">STRUCTIA STRUCTURES</p>
        {/* Retícula estructural decorativa */}
        <svg className="pointer-events-none absolute -right-24 bottom-0 h-[70%] opacity-[0.07]" viewBox="0 0 400 500" fill="none" stroke="#fff" strokeWidth="2" aria-hidden>
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <path key={`h${row}`} d={`M0 ${40 + row * 84}H400`} />
          ))}
          {[0, 1, 2, 3, 4].map((col) => (
            <path key={`v${col}`} d={`M${30 + col * 85} 40V500`} />
          ))}
        </svg>
      </aside>
      <main className="flex items-center justify-center bg-surface px-6 py-12">
        <div className="w-full max-w-sm">
          <Logo className="mb-10 lg:hidden" />
          <Suspense fallback={null}>{children}</Suspense>
        </div>
      </main>
    </div>
  );
}
