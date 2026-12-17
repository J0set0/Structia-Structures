"use client";

import { ClipboardList, SquareKanban } from "lucide-react";

import { Activities } from "@/components/comercial/activities";
import { Pipeline } from "@/components/comercial/pipeline";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function CrmPage() {
  return (
    <PageContainer wide>
      <PageHeader title="Seguimiento comercial" description="Estado de cada oferta, próximas acciones y actividad con los clientes." />
      <Tabs defaultValue="pipeline">
        <TabsList>
          <TabsTrigger value="pipeline">
            <SquareKanban /> Pipeline
          </TabsTrigger>
          <TabsTrigger value="activities">
            <ClipboardList /> Actividades
          </TabsTrigger>
        </TabsList>
        <TabsContent value="pipeline">
          <Pipeline />
        </TabsContent>
        <TabsContent value="activities">
          <Activities />
        </TabsContent>
      </Tabs>
    </PageContainer>
  );
}
