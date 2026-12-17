import { Lock } from "lucide-react";

import { EmptyState } from "@/components/ui/feedback";
import { ApiError } from "@/lib/api";

export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403;
}

/** Estado para información confidencial a la que el usuario no tiene acceso. */
export function NoAccess({ title = "Sin permiso", description }: { title?: string; description?: string }) {
  return (
    <EmptyState
      icon={Lock}
      title={title}
      description={description ?? "Su rol no permite ver esta información. Solicite acceso a un administrador si la necesita."}
    />
  );
}
