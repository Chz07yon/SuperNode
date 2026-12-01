import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export async function PATCH(req: Request) {
  try {
    const body = (await req.json()) as {
      id?: string;
      action?: "acknowledge" | "resolve";
      operator?: string;
    };

    if (!body.id || (body.action !== "acknowledge" && body.action !== "resolve")) {
      return NextResponse.json(
        { error: "Provide alert id and action ('acknowledge' | 'resolve')." },
        { status: 400 }
      );
    }

    const operator = (body.operator || "operator").trim() || "operator";
    const now = new Date().toISOString();
    const supabase = getSupabaseServerClient();

    const patch =
      body.action === "acknowledge"
        ? {
            status: "acknowledged",
            acknowledged_by: operator,
            acknowledged_at: now,
          }
        : {
            status: "resolved",
            resolved_by: operator,
            resolved_at: now,
          };

    const { data: alert, error } = await supabase
      .from("alerts")
      .update(patch)
      .eq("id", body.id)
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await supabase.from("events").insert({
      node_id: alert.node_id,
      event_type: `alert_${body.action}d`,
      severity: "info",
      message: `Alert '${alert.title}' ${body.action}d by ${operator}`,
      payload: { alert_id: alert.id, status: alert.status },
      source: alert.source,
    });

    return NextResponse.json({ ok: true, alert });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update alert";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
