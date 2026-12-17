import { Suspense } from "react";

import { AppShell } from "@/components/shell/app-shell";
import { PageLoader } from "@/components/ui/feedback";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AppShell>
      <Suspense fallback={<PageLoader />}>{children}</Suspense>
    </AppShell>
  );
}
