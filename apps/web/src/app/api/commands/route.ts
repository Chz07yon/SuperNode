import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { CommandAction } from "@/lib/types";

const VALID_ACTIONS = new Set<CommandAction>([
  "push_cycle",
  "bypass_open",
  "bypass_close",
]);

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      node_id?: string;
      action?: CommandAction;
      pin?: string;
      requested_by?: string;
      source?: "hardware" | "simulated";
    };

    const nodeId = (body.node_id || "node-01").trim();
    const action = body.action;
    const pin = (body.pin || "").trim();
    const expectedPin = process.env.OPERATOR_PIN;

    if (!expectedPin) {
      return NextResponse.json(
        { error: "Server OPERATOR_PIN is not configured; mechanical commands are disabled." },
        { status: 503 }
      );
    }

    if (!pin || pin !== expectedPin) {
      return NextResponse.json(
        { error: "Invalid operator PIN." },
        { status: 403 }
      );
    }

    if (!action || !VALID_ACTIONS.has(action)) {
      return NextResponse.json(
        { error: "Invalid mechanical command action." },
        { status: 400 }
      );
    }

    const source = body.source === "simulated" ? "simulated" : "hardware";
    const supabase = getSupabaseServerClient();

    // Check device online status against stale_timeout_s
    const [{ data: staleRow }, { data: latestReading }] = await Promise.all([
      supabase
        .from("settings")
        .select("value")
        .eq("node_id", nodeId)
        .eq("key", "stale_timeout_s")
        .maybeSingle(),
      supabase
        .from("readings")
        .select("created_at")
        .eq("node_id", nodeId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const parsedStale = Number(staleRow?.value);
    const staleTimeoutS =
      Number.isFinite(parsedStale) && parsedStale > 0 ? parsedStale : 15;
    const ageMs = latestReading?.created_at
      ? Date.now() - Date.parse(latestReading.created_at)
      : Infinity;

    if (!Number.isFinite(ageMs) || ageMs > staleTimeoutS * 1000) {
      return NextResponse.json(
        {
          error: `Device ${nodeId} is offline (no reading within ${staleTimeoutS}s). Manual controls are blocked while offline.`,
        },
        { status: 409 }
      );
    }

    // Resolve servo assignment from settings — never assumed
    const settingKey =
      action === "push_cycle" ? "servo_debris_pusher" : "servo_bypass_gate";

    const { data: settingRow, error: settingErr } = await supabase
      .from("settings")
      .select("value")
      .eq("node_id", nodeId)
      .eq("key", settingKey)
      .maybeSingle();

    if (settingErr) {
      return NextResponse.json({ error: settingErr.message }, { status: 500 });
    }

    const assignedServo = settingRow?.value?.trim().toUpperCase();
    if (assignedServo !== "MG996R" && assignedServo !== "SG90") {
      return NextResponse.json(
        {
          error: `Servo mapping '${settingKey}' is unset. Assign MG996R or SG90 in Devices & Settings before dispatching commands.`,
        },
        { status: 422 }
      );
    }

    const { data: command, error: insertErr } = await supabase
      .from("commands")
      .insert({
        node_id: nodeId,
        action,
        servo: assignedServo,
        status: "pending",
        requested_by: (body.requested_by || "operator").trim() || "operator",
        source,
      })
      .select()
      .single();

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    await supabase.from("events").insert({
      node_id: nodeId,
      event_type: "command_queued",
      severity: "info",
      message: `Queued ${action} on ${assignedServo} by ${command.requested_by}`,
      payload: {
        command_id: command.id,
        action,
        servo: assignedServo,
      },
      source,
    });

    return NextResponse.json({ ok: true, command });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to queue command";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
