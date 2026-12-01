import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      node_id?: string;
    };
    const nodeId = (body.node_id || "node-01").trim();
    const supabase = getSupabaseServerClient();

    const { data: settingRow } = await supabase
      .from("settings")
      .select("value")
      .eq("node_id", nodeId)
      .eq("key", "command_expiry_s")
      .maybeSingle();

    const parsedExp = Number(settingRow?.value);
    const expiryS =
      Number.isFinite(parsedExp) && parsedExp >= 5 ? parsedExp : 30;
    const cutoffIso = new Date(Date.now() - expiryS * 1000).toISOString();

    const { data: expiredRows, error } = await supabase
      .from("commands")
      .update({
        status: "expired",
        result: `Expired after ${expiryS}s without device pickup`,
        completed_at: new Date().toISOString(),
      })
      .eq("node_id", nodeId)
      .eq("status", "pending")
      .lt("created_at", cutoffIso)
      .select();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const rows = expiredRows || [];
    if (rows.length > 0) {
      await supabase.from("mechanical_operations").insert(
        rows.map((cmd) => ({
          node_id: cmd.node_id,
          command_id: cmd.id,
          action: cmd.action,
          servo: cmd.servo,
          status: "expired",
          duration_ms: null,
          result: cmd.result,
          source: cmd.source,
        }))
      );

      await supabase.from("events").insert(
        rows.map((cmd) => ({
          node_id: cmd.node_id,
          event_type: "command_expired",
          severity: "warning",
          message: `Command ${cmd.action} (${cmd.servo}) expired after ${expiryS}s without pickup`,
          payload: { command_id: cmd.id },
          source: cmd.source,
        }))
      );
    }

    return NextResponse.json({ ok: true, expiredCount: rows.length, rows });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to expire stale commands";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
