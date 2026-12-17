import type { Metadata, Viewport } from "next";

import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "STRUCTIA STRUCTURES", template: "%s · STRUCTIA" },
  description: "Presupuestación de estructuras de hormigón",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#172B42", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className="h-full">
      <body className="min-h-full">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
