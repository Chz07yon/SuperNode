"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  Bell,
  Box,
  Camera,
  ChevronLeft,
  ChevronRight,
  Cpu,
  History,
  LayoutDashboard,
  Menu,
  Settings,
  Sliders,
  X,
} from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { formatAge } from "@/lib/telemetry";
import type { SourceFilter } from "@/lib/types";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StaleIndicator } from "@/components/ui/StaleIndicator";
import { StatusBadge } from "@/components/ui/StatusBadge";

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/monitoring", label: "Live Monitoring", icon: Activity },
  { href: "/chamber", label: "Collection Chamber", icon: Box },
  { href: "/camera", label: "Camera & AI", icon: Camera },
  { href: "/mechanical", label: "Mechanical & Cycles", icon: Sliders },
  { href: "/alerts", label: "Alerts", icon: AlertTriangle },
  { href: "/history", label: "History & Analytics", icon: History },
  { href: "/settings", label: "Devices & Settings", icon: Settings },
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);

  const {
    nodeId,
    sourceFilter,
    setSourceFilter,
    latestReading,
    ageSeconds,
    isStale,
    isOnline,
    connectionState,
    readingsError,
    refetchReadings,
    settings,
    activeAlerts,
    bridgeOnline,
    cameraOnline,
    modelConnected,
  } = useNodeContext();

  const unreadCount = activeAlerts.length;

  return (
    <div className="flex min-h-screen bg-navy-950 text-slate-200">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col border-r border-navy-700 bg-navy-900 transition-all duration-150 ${
          collapsed ? "w-16" : "w-60"
        } ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
      >
        <div className="flex h-14 items-center justify-between border-b border-navy-700 px-3">
          {!collapsed && (
            <div className="flex items-center gap-2 overflow-hidden">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-cyan-700 bg-cyan-950 text-cyan-300">
                <Cpu className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-bold tracking-wider text-slate-100">
                  TECH NOVA
                </div>
                <div className="truncate font-mono text-[10px] text-cyan-400">
                  {nodeId}
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden rounded border border-navy-700 p-1 text-slate-400 hover:bg-navy-800 hover:text-slate-100 lg:inline-flex"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
            className="rounded border border-navy-700 p-1 text-slate-400 hover:text-slate-100 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                title={collapsed ? item.label : undefined}
                className={`flex items-center gap-2.5 rounded border px-2.5 py-2 text-xs font-medium transition-colors ${
                  active
                    ? "border-cyan-700/80 bg-cyan-950/60 text-cyan-200"
                    : "border-transparent text-slate-400 hover:border-navy-700 hover:bg-navy-850 hover:text-slate-100"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && (
                  <span className="flex-1 truncate">{item.label}</span>
                )}
                {!collapsed && item.href === "/alerts" && unreadCount > 0 && (
                  <span className="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="border-t border-navy-700 p-3 text-[11px] text-slate-400">
            <div className="flex items-center justify-between">
              <span>Realtime</span>
              <span className="font-mono uppercase text-slate-300">
                {connectionState}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between">
              <span>Stale Timeout</span>
              <span className="font-mono text-slate-300">
                {settings.staleTimeoutS}s
              </span>
            </div>
          </div>
        )}
      </aside>

      <div
        className={`flex min-w-0 flex-1 flex-col transition-all duration-150 ${
          collapsed ? "lg:pl-16" : "lg:pl-60"
        }`}
      >
        <header className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-navy-700 bg-navy-900/95 px-3 py-2 backdrop-blur-sm sm:px-5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="rounded border border-navy-700 p-1.5 text-slate-300 hover:bg-navy-800 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div>
              <h1 className="text-xs font-bold tracking-widest text-slate-100 sm:text-sm">
                SMART DRAINAGE SYSTEM
              </h1>
              <div className="flex items-center gap-2 font-mono text-[10px] text-slate-400">
                <span>NODE: {nodeId}</span>
                <span>•</span>
                <span>
                  UPDATED:{" "}
                  {latestReading
                    ? `${new Date(latestReading.created_at).toLocaleTimeString()} (${formatAge(ageSeconds)})`
                    : "Never"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="source-filter">
              Telemetry source filter
            </label>
            <select
              id="source-filter"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
              className="rounded border border-navy-700 bg-navy-950 px-2 py-1 font-mono text-[11px] text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="all">Source: All (Labelled)</option>
              <option value="hardware">Source: Hardware Only</option>
              <option value="simulated">Source: Simulated (DEMO)</option>
            </select>

            <DemoBadge source={latestReading?.source} />
            <StatusBadge
              tone={bridgeOnline ? "normal" : "critical"}
              label={bridgeOnline ? "Bridge Online" : "BRIDGE OFFLINE"}
            />
            <StatusBadge
              tone={!latestReading ? "neutral" : isOnline ? "normal" : "offline"}
              label={!latestReading ? "ESP32 Awaiting" : isOnline ? "ESP32 Online" : "ESP32 OFFLINE"}
            />
            <StatusBadge
              tone={cameraOnline ? "normal" : "warning"}
              label={cameraOnline ? "Camera Ready" : "CAMERA OFFLINE"}
            />
            {!modelConnected && (
              <StatusBadge tone="warning" label="AI MODEL NOT CONNECTED" />
            )}
            <StaleIndicator
              ageSeconds={ageSeconds}
              staleTimeoutS={settings.staleTimeoutS}
              isStale={isStale}
              hasReading={Boolean(latestReading)}
            />

            <div className="relative">
              <button
                type="button"
                onClick={() => setBellOpen((o) => !o)}
                aria-label="Active alerts"
                className="relative rounded border border-navy-700 bg-navy-950 p-1.5 text-slate-300 hover:border-cyan-700 hover:text-white"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 font-mono text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded border border-navy-600 bg-navy-900 p-3 shadow-xl">
                  <div className="mb-2 flex items-center justify-between border-b border-navy-700 pb-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                      Active Alerts ({unreadCount})
                    </span>
                    <Link
                      href="/alerts"
                      onClick={() => setBellOpen(false)}
                      className="text-xs text-cyan-400 hover:underline"
                    >
                      Open Alerts
                    </Link>
                  </div>
                  {activeAlerts.length === 0 ? (
                    <p className="py-2 text-xs text-slate-400">
                      No active unacknowledged alerts.
                    </p>
                  ) : (
                    <ul className="max-h-64 space-y-2 overflow-y-auto">
                      {activeAlerts.slice(0, 5).map((alert) => (
                        <li
                          key={alert.id}
                          className="rounded border border-navy-700 bg-navy-950 p-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-100">
                              {alert.title}
                            </span>
                            <div className="flex items-center gap-1">
                              <DemoBadge source={alert.source} />
                              <StatusBadge
                                tone={
                                  alert.severity === "critical"
                                    ? "critical"
                                    : "warning"
                                }
                                label={alert.severity}
                                showDot={false}
                              />
                            </div>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-400">
                            {alert.message}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <Link
              href="/settings"
              aria-label="Devices & Settings"
              className="rounded border border-navy-700 bg-navy-950 p-1.5 text-slate-300 hover:border-cyan-700 hover:text-white"
            >
              <Settings className="h-4 w-4" />
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-3.5 sm:p-5">
          {(connectionState === "unconfigured" ||
            connectionState === "reconnecting" ||
            connectionState === "error" ||
            readingsError) && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-700 bg-amber-950/60 px-3.5 py-2 text-xs text-amber-100">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  {connectionState === "unconfigured"
                    ? "Supabase environment variables are missing (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY). Running in unconfigured degraded view."
                    : readingsError
                    ? `Supabase unreachable: ${readingsError}`
                    : `Realtime stream ${connectionState} — telemetry updates may be delayed until reconnected.`}
                </span>
              </div>
              {connectionState !== "unconfigured" && (
                <button
                  type="button"
                  onClick={() => void refetchReadings()}
                  className="rounded border border-amber-600 bg-amber-900/70 px-2.5 py-0.5 text-[11px] font-semibold text-amber-100 hover:bg-amber-800"
                >
                  Retry
                </button>
              )}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
