import type { Metadata } from "next";
import { Suspense } from "react";

import { QuoteDetailScreen } from "@/components/quotes/quote-detail";
import { PageLoader } from "@/components/ui/feedback";

export const metadata: Metadata = { title: "Presupuesto" };

export default function QuoteDetailPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <QuoteDetailScreen />
    </Suspense>
  );
}
