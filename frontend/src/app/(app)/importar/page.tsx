"use client";

import { Lock } from "lucide-react";

import { ImportJobs } from "@/components/sistema/import-jobs";
import { ImportWizard } from "@/components/sistema/import-wizard";
import { EmptyState, PageLoader } from "@/components/ui/feedback";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { useAuth } from "@/lib/auth";

export default function ImportPage() {
  const { status, can } = useAuth();

  return (
    <PageContainer>
      <PageHeader
        title="Importar datos"
        description="Cargue clientes, recursos, partidas y tarifas desde Excel o CSV. Nada se escribe hasta que revise la validación y confirme."
      />
      {status !== "authenticated" ? (
        <PageLoader />
      ) : !can("imports.run") ? (
        <EmptyState icon={Lock} title="Sin permiso para importar" description="Su rol no incluye la importación de datos. Consulte con un administrador." />
      ) : (
        <div className="space-y-6">
          <ImportWizard />
          <ImportJobs />
        </div>
      )}
    </PageContainer>
  );
}
