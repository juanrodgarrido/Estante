import type { Metadata, Viewport } from "next";
import { Fraunces, Instrument_Sans } from "next/font/google";
import { BlockZoom } from "@/components/pwa/block-zoom";
import { OfflineBanner } from "@/components/pwa/offline-banner";
import { RegisterServiceWorker } from "@/components/pwa/register-sw";
import { ThemeSync } from "@/components/theme/theme-sync";
import { themeScript } from "@/lib/theme";
import "./globals.css";

const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  axes: ["opsz"],
});

const instrumentSans = Instrument_Sans({
  variable: "--font-instrument",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Estante", template: "%s · Estante" },
  description: "Tu estantería de lecturas, y la de tus amigos.",
  applicationName: "Estante",
  appleWebApp: {
    capable: true,
    title: "Estante",
    // Con "black-translucent" iOS recorta la ventana 59 px por abajo (innerHeight 873 de 932) y la barra inferior queda subida.
    statusBarStyle: "black",
  },
  formatDetection: { telephone: false },
  other: { "apple-mobile-web-app-capable": "yes" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  colorScheme: "light dark",
  // `theme-color` lo gestiona el script de tema (lib/theme.ts): sigue al tema elegido, no al del sistema.
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="es"
      className={`${fraunces.variable} ${instrumentSans.variable} h-full`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-full flex-col">
        <ThemeSync />
        <BlockZoom />
        <OfflineBanner />
        <RegisterServiceWorker />
        {children}
      </body>
    </html>
  );
}
