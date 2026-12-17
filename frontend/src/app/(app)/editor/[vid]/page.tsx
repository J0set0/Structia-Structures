import type { Metadata } from "next";
import { Suspense } from "react";

import { QuoteEditorScreen } from "@/components/quotes/editor-screen";
import { PageLoader } from "@/components/ui/feedback";

export const metadata: Metadata = { title: "Editor de presupuesto" };

export default function EditorPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <QuoteEditorScreen />
    </Suspense>
  );
}
