import {
  BarChart3, Boxes, Building2, FileSpreadsheet, FileText, HardHat, Layers, LayoutDashboard, Receipt, Settings, SquareKanban,
  Tags, type LucideIcon,
} from "lucide-react";

import type { Permission } from "@/lib/types";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Basta con tener uno de estos permisos. Sin lista: visible para todos. */
  anyOf?: Permission[];
  /** Prefijos adicionales que activan la entrada. */
  match?: string[];
}

export interface NavGroup {
  label?: string;
  items: NavItem[];
}

export const NAVIGATION: NavGroup[] = [
  {
    items: [
      { href: "/", label: "Panel", icon: LayoutDashboard },
      { href: "/presupuestos", label: "Presupuestos", icon: FileText, anyOf: ["quotes.read"], match: ["/editor"] },
      { href: "/crm", label: "Seguimiento", icon: SquareKanban, anyOf: ["crm.read"] },
    ],
  },
  {
    label: "Cartera",
    items: [
      { href: "/clientes", label: "Clientes", icon: Building2, anyOf: ["clients.read"] },
      { href: "/obras", label: "Obras", icon: HardHat, anyOf: ["projects.read"] },
    ],
  },
  {
    label: "Base de precios",
    items: [
      { href: "/tarifas", label: "Tarifas", icon: Tags, anyOf: ["tariffs.read"] },
      { href: "/catalogo", label: "Catálogo", icon: Layers, anyOf: ["catalog.read"] },
      { href: "/recursos", label: "Recursos", icon: Boxes, anyOf: ["resources.read"] },
    ],
  },
  {
    label: "Análisis",
    items: [
      { href: "/informes", label: "Informes", icon: BarChart3, anyOf: ["reports.view"] },
      { href: "/costes-reales", label: "Costes reales", icon: Receipt, anyOf: ["actual_costs.read"] },
    ],
  },
  {
    label: "Sistema",
    items: [
      { href: "/importar", label: "Importar", icon: FileSpreadsheet, anyOf: ["imports.run"] },
      { href: "/configuracion", label: "Configuración", icon: Settings, anyOf: ["settings.manage", "users.manage", "audit.view"] },
    ],
  },
];

export function isActive(item: NavItem, pathname: string): boolean {
  if (item.href === "/") return pathname === "/";
  return [item.href, ...(item.match ?? [])].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
