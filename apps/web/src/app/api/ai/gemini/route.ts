import { NextResponse } from "next/server";
import type { GeminiVisionVerdict } from "@/lib/types";

export const dynamic = "force-dynamic";

const PROMPT = `You are inspecting a live drain-channel camera from a Smart Drainage prototype (320x240 image).
The channel has water flowing through stationary primary and secondary filter meshes.
Determine whether water flow looks normal or whether garbage/debris is accumulating or blocking the mesh.
Be conservative and factual: only mark mesh_blocked if solid waste/debris is visibly obstructing the mesh or water passage.

Return ONLY JSON matching the schema:
- condition: "normal_flow" | "debris_present" | "mesh_blocked"
- water_flowing: boolean
- garbage_present: boolean
- estimated_blockage_pct: integer 0 to 100
- confidence: number 0.0 to 1.0
- detected_items: short list of visible waste/object descriptions (empty array if clean)
- reason: 1 concise sentence describing what is visible in the channel and near the mesh
- recommended_action: 1 concise operational instruction`;

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    condition: {
      type: "STRING",
      enum: ["normal_flow", "debris_present", "mesh_blocked"],
    },
    water_flowing: { type: "BOOLEAN" },
    garbage_present: { type: "BOOLEAN" },
    estimated_blockage_pct: { type: "INTEGER" },
    confidence: { type: "NUMBER" },
    detected_items: { type: "ARRAY", items: { type: "STRING" } },
    reason: { type: "STRING" },
    recommended_action: { type: "STRING" },
  },
  required: [
    "condition",
    "water_flowing",
    "garbage_present",
    "estimated_blockage_pct",
    "confidence",
    "detected_items",
    "reason",
    "recommended_action",
  ],
};

export async function POST(req: Request) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  const primaryModel = (
    process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"
  ).trim();

  if (!apiKey) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY is not configured on the server." },
      { status: 503 }
    );
  }

  let body: { imageDataUrl?: string; flowText?: string; chamberText?: string } =
    {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  let base64Data = "";
  let mimeType = "image/jpeg";

  if (body.imageDataUrl && body.imageDataUrl.startsWith("data:image/")) {
    const commaIdx = body.imageDataUrl.indexOf(",");
    if (commaIdx > 0) {
      const header = body.imageDataUrl.slice(5, commaIdx);
      mimeType = header.split(";")[0] || "image/png";
      base64Data = body.imageDataUrl.slice(commaIdx + 1);
    }
  }

  // Fallback: fetch raw snapshot from local Python AI service if no canvas data URL provided
  if (!base64Data) {
    const aiUrl = (process.env.AI_SERVICE_URL || "http://localhost:8000").replace(
      /\/$/,
      ""
    );
    try {
      const snapRes = await fetch(`${aiUrl}/snapshot?raw=true`, {
        cache: "no-store",
      });
      if (snapRes.ok) {
        const arr = await snapRes.arrayBuffer();
        base64Data = Buffer.from(arr).toString("base64");
        mimeType = "image/jpeg";
      }
    } catch {
      // Ignore; handled below
    }
  }

  if (!base64Data) {
    return NextResponse.json(
      { error: "No live camera frame available to analyze (CAMERA OFFLINE)." },
      { status: 400 }
    );
  }

  const telemetryContext = [
    body.flowText ? `Sensor flow telemetry: ${body.flowText}` : null,
    body.chamberText ? `Chamber level: ${body.chamberText}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const fullPrompt = telemetryContext
    ? `${PROMPT}\n\nAdditional sensor context: ${telemetryContext}`
    : PROMPT;

  const modelsToTry = Array.from(
    new Set([
      primaryModel,
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3-flash-preview",
    ])
  );

  let lastError = "Gemini request failed";

  for (const model of modelsToTry) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          apiKey
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: fullPrompt },
                  { inlineData: { mimeType, data: base64Data } },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: "application/json",
              responseSchema: RESPONSE_SCHEMA,
              temperature: 0.1,
            },
          }),
        }
      );

      if (res.status === 200) {
        const json = (await res.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        };
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
        const parsed = JSON.parse(text) as Record<string, unknown>;

        const verdict: GeminiVisionVerdict = {
          enabled: true,
          model,
          analyzing: false,
          last_analyzed_at: new Date().toISOString(),
          condition:
            parsed.condition === "mesh_blocked" ||
            parsed.condition === "debris_present"
              ? parsed.condition
              : "normal_flow",
          water_flowing: Boolean(parsed.water_flowing),
          garbage_present: Boolean(parsed.garbage_present),
          estimated_blockage_pct: Math.max(
            0,
            Math.min(100, Number(parsed.estimated_blockage_pct || 0))
          ),
          confidence: Math.max(
            0,
            Math.min(1, Number(parsed.confidence || 0))
          ),
          detected_items: Array.isArray(parsed.detected_items)
            ? parsed.detected_items.map((x) => String(x))
            : [],
          reason: String(parsed.reason || ""),
          recommended_action: String(parsed.recommended_action || ""),
          error: null,
        };

        return NextResponse.json({ ok: true, gemini: verdict });
      }

      if (res.status === 404 || res.status === 429 || res.status === 503) {
        lastError = `${model} HTTP ${res.status}`;
        continue;
      }

      const errText = await res.text();
      lastError = `${model} HTTP ${res.status}: ${errText.slice(0, 160)}`;
      break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : "Network error";
    }
  }

  return NextResponse.json({ error: lastError }, { status: 502 });
}
