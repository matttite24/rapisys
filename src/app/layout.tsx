import type { Metadata, Viewport } from "next";
import { Roboto, Roboto_Mono } from "next/font/google";
import "./globals.css";
import { DownloadOverlay } from "@/components/download-overlay";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";

const roboto = Roboto({
  variable: "--font-roboto",
  subsets: ["latin"],
  weight: ["300", "400", "500", "700"],
});

const robotoMono = Roboto_Mono({
  variable: "--font-roboto-mono",
  subsets: ["latin"],
});

const SITE = process.env.NEXT_PUBLIC_SITE_URL;
const DESCRIPTION = "Gestión de procesos de compra y venta de repuestos automotrices";

// La aplicación es privada (todo está tras el inicio de sesión): no se indexa ni se sigue.
export const metadata: Metadata = {
  ...(SITE ? { metadataBase: new URL(SITE) } : {}),
  title: { default: "Rapisys", template: "%s · Rapisys" },
  description: DESCRIPTION,
  applicationName: "Rapisys",
  robots: { index: false, follow: false, nocache: true },
  openGraph: { type: "website", siteName: "Rapisys", title: "Rapisys", description: DESCRIPTION, locale: "es_EC" },
  twitter: { card: "summary", title: "Rapisys", description: DESCRIPTION },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1c1c" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="es"
      suppressHydrationWarning
      className={cn("h-full", "antialiased", roboto.variable, robotoMono.variable, "font-sans")}
    >
      <body className="min-h-full flex flex-col"><ThemeProvider>
          {children}
          <Toaster />
          <DownloadOverlay />
        </ThemeProvider></body>
    </html>
  );
}
