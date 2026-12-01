import fs from "node:fs";
import path from "node:path";

/**
 * Load non-secret public fallback vars from root .env if apps/web/.env.local is absent.
 * Never expose SUPABASE_SECRET_KEY, DEVICE_TOKEN, or OPERATOR_PIN to NEXT_PUBLIC_.
 */
function loadRootPublicFallback() {
  const rootEnvPath = path.resolve(process.cwd(), "../../.env");
  if (!fs.existsSync(rootEnvPath)) return {};
  const parsed = {};
  for (const rawLine of fs.readFileSync(rootEnvPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const idx = line.indexOf("=");
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    parsed[key] = val;
  }
  return parsed;
}

const rootEnv = loadRootPublicFallback();

// Populate server-only process.env fallbacks when running from monorepo root
if (!process.env.SUPABASE_URL && rootEnv.SUPABASE_URL) {
  process.env.SUPABASE_URL = rootEnv.SUPABASE_URL;
}
if (!process.env.SUPABASE_SECRET_KEY && rootEnv.SUPABASE_SECRET_KEY) {
  process.env.SUPABASE_SECRET_KEY = rootEnv.SUPABASE_SECRET_KEY;
}
if (!process.env.OPERATOR_PIN && rootEnv.OPERATOR_PIN) {
  process.env.OPERATOR_PIN = rootEnv.OPERATOR_PIN;
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: path.resolve(process.cwd(), "../../"),
  env: {
    NEXT_PUBLIC_SUPABASE_URL:
      process.env.NEXT_PUBLIC_SUPABASE_URL || rootEnv.SUPABASE_URL || "",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      rootEnv.SUPABASE_PUBLISHABLE_KEY ||
      "",
  },
};

export default nextConfig;
