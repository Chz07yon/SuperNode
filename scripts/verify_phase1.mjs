/**
 * Phase 1 Acceptance Verification Script
 *
 * Tests:
 * 1. Anon/publishable-key Realtime subscription on `readings`
 * 2. Valid DEVICE_TOKEN RPC ingestion (`device_ingest_reading`) -> triggers Realtime + inserts row
 * 3. `readings_with_flow` returns `pulses_per_sec` and `NULL` for `flow_l_min` when uncalibrated
 * 4. Wrong DEVICE_TOKEN is rejected on `device_ingest_reading`, `device_next_command`, `device_ack_command`
 * 5. Direct anon/publishable-key INSERT/UPDATE/DELETE is rejected on tables
 * 6. `device_tokens` table is inaccessible to anon/publishable-key
 * 7. Command round-trip (`commands` insert via secret key -> `device_next_command` -> `device_ack_command`)
 */

import "dotenv/config";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const NODE_ID = process.env.DEVICE_NODE_ID || "node-01";
const DEVICE_TOKEN = process.env.DEVICE_TOKEN;

if (!SUPABASE_URL || !PUBLISHABLE_KEY || !SECRET_KEY || !DEVICE_TOKEN) {
  console.error(
    "Missing required env vars: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, DEVICE_TOKEN"
  );
  process.exit(1);
}

const anonClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const adminClient = createClient(SUPABASE_URL, SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function main() {
  console.log("=== Phase 1 Verification ===");

  // 1. Subscribe to Realtime INSERTs on public.readings
  let realtimeReceived = null;
  const channel = anonClient.channel(`verify-readings-${Date.now()}`);

  const subscribed = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 10000);
    channel
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "readings", filter: `node_id=eq.${NODE_ID}` },
        (payload) => {
          realtimeReceived = payload.new;
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          clearTimeout(timer);
          resolve(true);
        }
      });
  });
  assert(subscribed, "Realtime channel failed to subscribe within 10s");
  console.log("[PASS] Realtime channel subscribed on public.readings");

  // 2. Call device_ingest_reading with valid DEVICE_TOKEN
  const { data: ingested, error: ingestErr } = await anonClient.rpc("device_ingest_reading", {
    p_node_id: NODE_ID,
    p_device_token: DEVICE_TOKEN,
    p_ultrasonic_cm: 24.5,
    p_flow_pulses: 40,
    p_flow_interval_ms: 2000,
    p_uptime_s: 120,
    p_wifi_rssi: -58,
    p_fw: "verify-1.0.0",
    p_source: "simulated",
  });
  assert(!ingestErr && ingested?.id, `Valid device_ingest_reading failed: ${ingestErr?.message}`);
  console.log(`[PASS] device_ingest_reading inserted id=${ingested.id}`);

  // Wait briefly for Realtime delivery
  const deadline = Date.now() + 8000;
  while (!realtimeReceived && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
  }
  assert(
    realtimeReceived && Number(realtimeReceived.id) === Number(ingested.id),
    "Did not receive inserted reading via Supabase Realtime"
  );
  console.log(`[PASS] Realtime delivered reading id=${realtimeReceived.id}`);

  await anonClient.removeChannel(channel);

  // 3. Query readings_with_flow view (and settings check)
  const { data: flowRows, error: flowErr } = await anonClient
    .from("readings_with_flow")
    .select("*")
    .eq("id", ingested.id)
    .single();
  assert(!flowErr && flowRows, `readings_with_flow query failed: ${flowErr?.message}`);
  assert(Number(flowRows.pulses_per_sec) === 20, `Expected pulses_per_sec=20, got ${flowRows.pulses_per_sec}`);

  const { data: calSetting } = await anonClient
    .from("settings")
    .select("value")
    .eq("node_id", NODE_ID)
    .eq("key", "flow_pulses_per_litre")
    .maybeSingle();
  if (!calSetting?.value) {
    assert(flowRows.flow_l_min === null, `Expected NULL flow_l_min when uncalibrated, got ${flowRows.flow_l_min}`);
    console.log("[PASS] readings_with_flow returns pulses_per_sec=20 and flow_l_min=null (uncalibrated)");
  } else {
    console.log(`[PASS] readings_with_flow returns pulses_per_sec=${flowRows.pulses_per_sec}, flow_l_min=${flowRows.flow_l_min}`);
  }

  // 4. Reject wrong DEVICE_TOKEN on all 3 device RPCs
  const badToken = "wrong-token-should-fail";
  const { error: badIngestErr } = await anonClient.rpc("device_ingest_reading", {
    p_node_id: NODE_ID,
    p_device_token: badToken,
    p_ultrasonic_cm: 10,
    p_flow_pulses: 5,
    p_flow_interval_ms: 1000,
    p_source: "simulated",
  });
  assert(Boolean(badIngestErr), "device_ingest_reading accepted a wrong DEVICE_TOKEN!");

  const { error: badNextErr } = await anonClient.rpc("device_next_command", {
    p_node_id: NODE_ID,
    p_device_token: badToken,
  });
  assert(Boolean(badNextErr), "device_next_command accepted a wrong DEVICE_TOKEN!");

  const { error: badAckErr } = await anonClient.rpc("device_ack_command", {
    p_node_id: NODE_ID,
    p_device_token: badToken,
    p_command_id: "00000000-0000-0000-0000-000000000000",
    p_status: "done",
    p_result: "should fail",
  });
  assert(Boolean(badAckErr), "device_ack_command accepted a wrong DEVICE_TOKEN!");
  console.log("[PASS] All 3 device RPCs rejected wrong DEVICE_TOKEN");

  // 5. Reject direct anon/publishable-key INSERT on readings, commands, settings
  const { error: anonInsertReadingErr } = await anonClient.from("readings").insert({
    node_id: NODE_ID,
    ultrasonic_cm: 12,
    source: "simulated",
  });
  assert(Boolean(anonInsertReadingErr), "Anon INSERT into readings was allowed!");

  const { error: anonInsertCmdErr } = await anonClient.from("commands").insert({
    node_id: NODE_ID,
    action: "push_cycle",
    servo: "MG996R",
    source: "simulated",
  });
  assert(Boolean(anonInsertCmdErr), "Anon INSERT into commands was allowed!");

  const { error: anonInsertAlertErr } = await anonClient.from("alerts").insert({
    node_id: NODE_ID,
    alert_type: "test",
    severity: "warning",
    title: "Unauthorized",
    message: "Should fail",
    source: "simulated",
  });
  assert(Boolean(anonInsertAlertErr), "Anon INSERT into alerts was allowed!");

  const { error: anonInsertAiErr } = await anonClient.from("ai_detections").insert({
    node_id: NODE_ID,
    label: "plastic_bag",
    confidence: 0.9,
    source: "simulated",
  });
  assert(Boolean(anonInsertAiErr), "Anon INSERT into ai_detections was allowed!");

  const { error: anonInsertMaintErr } = await anonClient.from("maintenance_records").insert({
    node_id: NODE_ID,
    action: "unauthorized",
    source: "simulated",
  });
  assert(Boolean(anonInsertMaintErr), "Anon INSERT into maintenance_records was allowed!");

  await anonClient.from("readings").delete().eq("id", ingested.id);
  const { data: stillExists } = await anonClient
    .from("readings")
    .select("id")
    .eq("id", ingested.id)
    .maybeSingle();
  assert(Boolean(stillExists?.id), "Anon DELETE removed a reading row!");

  const { error: anonUpdateSettingsErr } = await anonClient
    .from("settings")
    .update({ value: "999" })
    .eq("node_id", NODE_ID)
    .eq("key", "stale_timeout_s");
  // RLS with no UPDATE policy returns 0 rows or permission error; verify value stayed unchanged
  const { data: staleAfter } = await anonClient
    .from("settings")
    .select("value")
    .eq("node_id", NODE_ID)
    .eq("key", "stale_timeout_s")
    .single();
  assert(staleAfter?.value !== "999" || Boolean(anonUpdateSettingsErr), "Anon UPDATE on settings succeeded!");
  console.log("[PASS] Direct publishable-key writes rejected by RLS");

  // 6. Verify device_tokens is inaccessible to anon/publishable-key
  const { data: tokenRows, error: tokenSelectErr } = await anonClient
    .from("device_tokens")
    .select("*");
  assert(Boolean(tokenSelectErr) || !tokenRows || tokenRows.length === 0, "Anon SELECT on device_tokens exposed data!");
  console.log("[PASS] device_tokens is hidden from publishable key");

  // 7. Command round-trip: secret key creates pending command -> device_next_command -> device_ack_command
  const { data: createdCmd, error: createCmdErr } = await adminClient
    .from("commands")
    .insert({
      node_id: NODE_ID,
      action: "push_cycle",
      servo: "MG996R",
      requested_by: "verify_phase1",
      source: "simulated",
    })
    .select()
    .single();
  assert(!createCmdErr && createdCmd?.id, `Secret-key command insert failed: ${createCmdErr?.message}`);

  const { data: nextCmds, error: nextErr } = await anonClient.rpc("device_next_command", {
    p_node_id: NODE_ID,
    p_device_token: DEVICE_TOKEN,
  });
  assert(!nextErr && Array.isArray(nextCmds) && nextCmds.length >= 1, `device_next_command failed: ${nextErr?.message}`);
  const picked = nextCmds.find((c) => c.id === createdCmd.id) || nextCmds[0];
  assert(picked.status === "sent", `Expected command status=sent, got ${picked.status}`);

  const { data: ackedCmd, error: ackErr } = await anonClient.rpc("device_ack_command", {
    p_node_id: NODE_ID,
    p_device_token: DEVICE_TOKEN,
    p_command_id: picked.id,
    p_status: "done",
    p_result: "verify_phase1 simulated ack",
    p_duration_ms: 500,
  });
  assert(!ackErr && ackedCmd?.status === "done", `device_ack_command failed: ${ackErr?.message}`);
  console.log(`[PASS] Command round-trip verified (id=${ackedCmd.id}, status=${ackedCmd.status})`);

  console.log("=== ALL PHASE 1 CHECKS PASSED ===");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
