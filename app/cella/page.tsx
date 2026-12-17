import type { Metadata, Viewport } from "next";
import CellaApp from "../../components/cella-app";

export const dynamic = "force-dynamic";
// Cella leggera (17/12/2026): la pagina dell'iPad della cella con il suo pacchetto, senza il resto del gestionale.
export const metadata: Metadata = {
    title: "Cella · Prima Colazione",
    description: "Pistola in cella: pedane, posti e Foglio di carico.",
    appleWebApp: { capable: true, title: "Cella", statusBarStyle: "black-translucent" },
    icons: { icon: "/favicon.svg" },
    robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#10283c", width: "device-width", initialScale: 1, viewportFit: "cover" };
export default function Cella() { return <CellaApp />; }
