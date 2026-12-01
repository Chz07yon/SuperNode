import type { Metadata } from "next";
import "./globals.css";
import { NodeProvider } from "@/hooks/useNodeContext";
import { DashboardShell } from "@/components/layout/DashboardShell";

export const metadata: Metadata = {
  title: "Smart Drainage System — Tech Nova Control Room",
  description:
    "Operational municipal control-room dashboard for Tech Nova Smart Drainage hardware prototype.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">
        <NodeProvider>
          <DashboardShell>{children}</DashboardShell>
        </NodeProvider>
      </body>
    </html>
  );
}
