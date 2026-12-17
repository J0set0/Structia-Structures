"use client";

import { Building2, ScrollText, ShieldCheck, SlidersHorizontal, Users, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { AuditPanel } from "@/components/sistema/audit-panel";
import { CompanyForm } from "@/components/sistema/company-form";
import { ParametersForm } from "@/components/sistema/parameters-form";
import { RolesPanel } from "@/components/sistema/roles-panel";
import { UsersPanel } from "@/components/sistema/users-panel";
import { EmptyState, PageLoader } from "@/components/ui/feedback";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/lib/auth";
import type { Permission } from "@/lib/types";

const SECTIONS: { key: string; label: string; icon: LucideIcon; permission: Permission; render: () => ReactNode }[] = [
  { key: "empresa", label: "Empresa", icon: Building2, permission: "settings.manage", render: () => <CompanyForm /> },
  { key: "parametros", label: "Parámetros", icon: SlidersHorizontal, permission: "settings.manage", render: () => <ParametersForm /> },
  { key: "usuarios", label: "Usuarios", icon: Users, permission: "users.manage", render: () => <UsersPanel /> },
  { key: "roles", label: "Roles y permisos", icon: ShieldCheck, permission: "users.manage", render: () => <RolesPanel /> },
  { key: "auditoria", label: "Auditoría", icon: ScrollText, permission: "audit.view", render: () => <AuditPanel /> },
];

export default function SettingsPage() {
  const { status, can } = useAuth();
  const [tab, setTab] = useState<string | null>(null);

  const sections = SECTIONS.filter((section) => can(section.permission));
  const active = sections.find((section) => section.key === tab)?.key ?? sections[0]?.key;

  return (
    <PageContainer>
      <PageHeader title="Configuración" description="Empresa, parámetros económicos, usuarios, permisos y auditoría." />
      {status !== "authenticated" ? (
        <PageLoader />
      ) : sections.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="Sin acceso a la configuración" description="Su rol no incluye permisos de configuración. Consulte con un administrador." />
      ) : (
        <Tabs value={active} onValueChange={setTab}>
          <TabsList className="overflow-x-auto">
            {sections.map((section) => (
              <TabsTrigger key={section.key} value={section.key}>
                <section.icon aria-hidden />
                {section.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {sections.map((section) => (
            <TabsContent key={section.key} value={section.key}>
              {section.render()}
            </TabsContent>
          ))}
        </Tabs>
      )}
    </PageContainer>
  );
}
