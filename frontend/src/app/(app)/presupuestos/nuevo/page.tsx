import type { Metadata } from "next";

import { NewQuoteWizard } from "@/components/quotes/wizard/new-quote-wizard";

export const metadata: Metadata = { title: "Nuevo presupuesto" };

export default function NewQuotePage() {
  return <NewQuoteWizard />;
}
