"use client";

import { ChevronsUpDown, KeyRound, LogOut, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/feedback";
import { Tooltip } from "@/components/ui/tooltip";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

import { ChangePasswordDialog } from "./change-password";
import { Logo, LogoMark } from "./logo";
import { isActive, NAVIGATION } from "./nav";

function SplashScreen() {
  return (
    <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-4 bg-canvas">
      <LogoMark className="size-10" />
      <Spinner label="Iniciando sesión" />
    </div>
  );
}

/**
 * Marco de la aplicación autenticada: navegación lateral y contenido.
 *
 * El contenido se renderiza siempre (así Next.js puede prerenderizar el esqueleto de cada página),
 * pero mientras no hay sesión confirmada queda cubierto por la pantalla de carga. Las páginas no
 * reciben ningún dato sin sesión: el cliente de la API espera a la recuperación de sesión y la API
 * rechaza cualquier petición sin token.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (status === "anonymous") {
      const next = window.location.pathname + window.location.search;
      router.replace(next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login");
    }
  }, [status, router]);

  return (
    <div className="flex min-h-dvh bg-canvas">
      {status !== "authenticated" && <SplashScreen />}

      <Suspense fallback={<aside className="hidden w-56 shrink-0 border-r border-line bg-surface lg:block" />}>
        <DesktopSidebar />
      </Suspense>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label="Cerrar menú" className="absolute inset-0 bg-midnight/35" onClick={() => setMobileOpen(false)} />
          <aside className="relative flex h-full w-64 flex-col border-r border-line bg-surface shadow-pop">
            <Suspense fallback={null}>
              <Sidebar onNavigate={() => setMobileOpen(false)} />
            </Suspense>
            <Button variant="ghost" size="icon" aria-label="Cerrar menú" className="absolute right-2 top-3" onClick={() => setMobileOpen(false)}>
              <X />
            </Button>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line bg-surface px-3 lg:hidden">
          <Button variant="ghost" size="icon" aria-label="Abrir menú" onClick={() => setMobileOpen(true)}>
            <Menu />
          </Button>
          <Logo />
        </div>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

/** En el editor de presupuestos la navegación se reduce a iconos para dar todo el ancho a la tabla. */
function DesktopSidebar() {
  const pathname = usePathname();
  const compact = pathname.startsWith("/editor/");
  return (
    <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-surface lg:flex", compact ? "w-14" : "w-56")}>
      <Sidebar compact={compact} />
    </aside>
  );
}

function Sidebar({ onNavigate, compact = false }: { onNavigate?: () => void; compact?: boolean }) {
  const pathname = usePathname();
  const { user, canAny, logout } = useAuth();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const initials = (user?.full_name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");

  return (
    <>
      <div className={cn("pb-3 pt-4", compact ? "flex justify-center" : "px-4")}>
        <Link href="/" aria-label="Ir al panel">
          {compact ? <LogoMark /> : <Logo />}
        </Link>
      </div>
      <nav className={cn("flex-1 overflow-y-auto pb-3", compact ? "px-2.5" : "px-2")} aria-label="Navegación principal">
        {NAVIGATION.map((group, index) => {
          const items = group.items.filter((item) => !item.anyOf || canAny(...item.anyOf));
          if (!items.length) return null;
          return (
            <div key={group.label ?? index} className={cn(index > 0 && (compact ? "mt-2 border-t border-line pt-2" : "mt-4"))}>
              {group.label && !compact && <p className="mb-1 px-2.5 text-[10.5px] font-medium uppercase tracking-[0.08em] text-ink-faint">{group.label}</p>}
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const active = isActive(item, pathname);
                  const link = (
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      aria-label={compact ? item.label : undefined}
                      className={cn(
                        "flex h-8 items-center gap-2.5 rounded-lg text-[13px] font-medium transition-colors",
                        compact ? "justify-center" : "px-2.5",
                        active ? "bg-midnight text-white" : "text-ink-soft hover:bg-midnight/5 hover:text-ink",
                      )}
                    >
                      <item.icon className={cn("size-4 shrink-0", active ? "text-white" : "text-ink-faint")} aria-hidden />
                      {!compact && item.label}
                    </Link>
                  );
                  return (
                    <li key={item.href}>
                      {compact ? (
                        <Tooltip content={item.label} side="right">
                          {link}
                        </Tooltip>
                      ) : (
                        link
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      <div className="border-t border-line p-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={compact ? `Cuenta de ${user?.full_name ?? "usuario"}` : undefined}
              className={cn("flex w-full items-center gap-2.5 rounded-lg py-1.5 text-left transition-colors hover:bg-midnight/5", compact ? "justify-center" : "px-2")}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-teal-soft text-xs font-semibold text-teal-dark">{initials || "·"}</span>
              {!compact && (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-ink">{user?.full_name}</span>
                    <span className="block truncate text-[11px] text-ink-faint">{user?.role}</span>
                  </span>
                  <ChevronsUpDown className="size-3.5 shrink-0 text-ink-faint" aria-hidden />
                </>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-52">
            <DropdownMenuLabel className="normal-case tracking-normal">
              <span className="block truncate text-[13px] font-medium text-ink">{user?.company_name}</span>
              <span className="block truncate text-xs font-normal text-ink-faint">{user?.email}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setPasswordOpen(true)}>
              <KeyRound /> Cambiar contraseña
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void logout()}>
              <LogOut /> Cerrar sesión
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
    </>
  );
}
