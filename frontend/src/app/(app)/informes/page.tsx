"use client";

import { Scale, TrendingUp } from "lucide-react";

import { ConversionReport } from "@/components/comercial/conversion-report";
import { ProfitabilityReport } from "@/components/comercial/profitability-report";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function ReportsPage() {
  return (
    <PageContainer>
      <PageHeader title="Informes" description="Conversión de ofertas y rentabilidad de las obras adjudicadas." />
      <Tabs defaultValue="conversion">
        <TabsList>
          <TabsTrigger value="conversion">
            <TrendingUp /> Conversión
          </TabsTrigger>
          <TabsTrigger value="profitability">
            <Scale /> Rentabilidad
          </TabsTrigger>
        </TabsList>
        <TabsContent value="conversion">
          <ConversionReport />
        </TabsContent>
        <TabsContent value="profitability">
          <ProfitabilityReport />
        </TabsContent>
      </Tabs>
    </PageContainer>
  );
}
