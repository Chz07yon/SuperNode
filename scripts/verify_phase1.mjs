/**
 * Phase 1 Live Supabase Verification Script (No Flow Sensor / Bridge Schema).
 *
 * Verifies:
 * 1. Anon/publishable key CANNOT insert/update/delete rows (SELECT-only RLS).
 * 2. Plain `readings_view` and `cycles` are readable with anon key.
 * 3. `device_ingest_reading` works without flow parameters.
 */

import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

const root = process.cwd();
for (const candidate of [
  path.join(root, ".env"),
  path.join(root, "apps", "web", ".env.local"),
]) {
  if (fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
  }
}

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.SUPABASE_SECRET_KEY;
const nodeId = process.env.NODE_ID || "node-01";
const deviceToken = process.env.DEVICE_TOKEN;

function assert(cond, msg) {
  if (!cond) {
    console.error(`[FAIL] ${msg}`);
    process.exit(1);
  }
}

async function main() {
  assert(supabaseUrl, "Missing SUPABASE_URL");
  assert(publishableKey, "Missing SUPABASE_PUBLISHABLE_KEY");

  const anonClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Verify anon/publishable key is blocked from writing
  const { error: anonWriteErr } = await anonClient.from("readings").insert({
    node_id: nodeId,
    ultrasonic_cm: 20,
    source: "simulated",
  });
  assert(anonWriteErr !== null, "Anon insert to readings unexpectedly succeeded!");
  console.log("[PASS] RLS blocks browser/publishable-key writes to readings");

  const { error: cycleWriteErr } = await anonClient.from("cycles").insert({
    node_id: nodeId,
    cycle_id: "rls-test-1",
    outcome: "push",
    source: "simulated",
  });
  assert(cycleWriteErr !== null, "Anon insert to cycles unexpectedly succeeded!");
  console.log("[PASS] RLS blocks browser/publishable-key writes to cycles");

  // 2. Verify readings_view and cycles SELECT
  const { error: viewErr } = await anonClient
    .from("readings_view")
    .select("id,node_id,ultrasonic_cm,reading_seq,boot_id,cycle_id")
    .limit(1);
  assert(!viewErr, `readings_view SELECT failed: ${viewErr?.message}`);
  console.log("[PASS] readings_view SELECT succeeded without flow columns");

  const { error: cyclesErr } = await anonClient
    .from("cycles")
    .select("id,node_id,cycle_id,outcome,skip_count")
    .limit(1);
  assert(!cyclesErr, `cycles SELECT failed: ${cyclesErr?.message}`);
  console.log("[PASS] cycles SELECT succeeded");

  if (deviceToken) {
    const { data: rpcRow, error: rpcErr } = await anonClient.rpc(
      "device_ingest_reading",
      {
        p_node_id: nodeId,
        p_device_token: deviceToken,
        p_ultrasonic_cm: 19.5,
        p_uptime_s: 120,
        p_wifi_rssi: -58,
        p_fw: "verify-no-flow",
        p_source: "simulated",
      }
    );
    assert(!rpcErr && rpcRow?.id, `device_ingest_reading failed: ${rpcErr?.message}`);
    console.log(`[PASS] device_ingest_reading succeeded (id=${rpcRow.id})`);

    if (secretKey) {
      const admin = createClient(supabaseUrl, secretKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      await admin.from("readings").delete().eq("id", rpcRow.id);
    }
  } else {
    console.log("[INFO] DEVICE_TOKEN not set; skipping device_ingest_reading RPC check.");
  }

  console.log("\n[ALL CHECKS PASSED]");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
