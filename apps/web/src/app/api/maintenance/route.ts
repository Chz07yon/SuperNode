import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      node_id?: string;
      action?: string;
      performed_by?: string;
      notes?: string;
      ultrasonic_cm?: number | null;
      fill_pct?: number | null;
      source?: "hardware" | "simulated";
    };

    const nodeId = (body.node_id || "node-01").trim();
    const action = (body.action || "").trim();
    if (!action) {
      return NextResponse.json(
        { error: "Maintenance action is required." },
        { status: 400 }
      );
    }

    const performedBy = (body.performed_by || "operator").trim() || "operator";
    const notes = body.notes?.trim() || null;
    const source = body.source === "simulated" ? "simulated" : "hardware";

    const supabase = getSupabaseServerClient();

    const { data: record, error } = await supabase
      .from("maintenance_records")
      .insert({
        node_id: nodeId,
        action,
        performed_by: performedBy,
        notes,
        source,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const cleanActions = new Set(["chamber_cleaned", "chamber_emptied"]);
    if (cleanActions.has(action)) {
      await supabase.from("chamber_history").insert({
        node_id: nodeId,
        ultrasonic_cm: body.ultrasonic_cm ?? null,
        fill_pct: 0,
        event_type: "cleaned",
        notes: notes || `Chamber emptied and state reset by ${performedBy}`,
        source,
      });

      // Reset open chamber & overloading alerts on confirmed emptying
      await supabase
        .from("alerts")
        .update({
          status: "resolved",
          resolved_by: performedBy,
          resolved_at: new Date().toISOString(),
        })
        .eq("node_id", nodeId)
        .in("status", ["active", "acknowledged"])
        .in("alert_type", [
          "chamber_nearly_full",
          "chamber_full",
          "confirmed_overloading",
        ]);
    }

    if (
      action === "filter_cleaned" ||
      action === "primary_filter_cleaned" ||
      action === "secondary_filter_cleaned"
    ) {
      await supabase
        .from("alerts")
        .update({
          status: "resolved",
          resolved_by: performedBy,
          resolved_at: new Date().toISOString(),
        })
        .eq("node_id", nodeId)
        .in("status", ["active", "acknowledged"])
        .eq("alert_type", "filter_inspection_required");
    }

    await supabase.from("events").insert({
      node_id: nodeId,
      event_type: "maintenance_logged",
      severity: "info",
      message: `Maintenance '${action}' logged by ${performedBy}`,
      payload: { maintenance_id: record.id, action, notes },
      source,
    });

    return NextResponse.json({ ok: true, record });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to log maintenance";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
