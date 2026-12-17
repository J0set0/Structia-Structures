import { Suspense } from "react";

import { ClientDetailScreen } from "@/components/maestros/client-detail";
import { PageLoader } from "@/components/ui/feedback";

export default function ClientDetailPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ClientDetailScreen />
    </Suspense>
  );
}
