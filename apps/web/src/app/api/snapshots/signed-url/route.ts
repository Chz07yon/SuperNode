import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const path = (searchParams.get("path") || "").trim();

  if (!path || path.includes("..") || path.startsWith("/")) {
    return NextResponse.json(
      { error: "Invalid snapshot path" },
      { status: 400 }
    );
  }

  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase.storage
      .from("snapshots")
      .createSignedUrl(path, 120);

    if (error || !data?.signedUrl) {
      return NextResponse.json(
        { error: error?.message || "Failed to generate signed URL" },
        { status: 500 }
      );
    }

    return NextResponse.json({ signedUrl: data.signedUrl, expiresIn: 120 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to create signed URL";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
