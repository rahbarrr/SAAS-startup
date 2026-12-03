import { createHash, timingSafeEqual } from "node:crypto";
import { AppError, jsonError } from "@/lib/http/envelope";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const bearer = request.headers.get("authorization");
  const digest = (s: string) => createHash("sha256").update(s).digest();
  if (!secret || !bearer || !timingSafeEqual(digest(bearer), digest("Bearer " + secret)))
    return jsonError(
      new AppError("UNAUTHENTICATED", "Invalid scheduler credentials", 401)
    );
  const token = process.env.EXPO_PUSH_ACCESS_TOKEN;
  if (!token)
    return Response.json({ error: "Expo delivery is not configured" }, { status: 503 });
  const db = createAdminServerSupabaseClient();
  const { data, error } = await db.rpc("claim_trip_progress_push");
  if (error || !Array.isArray(data))
    return Response.json({ error: "Delivery queue unavailable" }, { status: 503 });
  if (!data.length) return Response.json({ accepted: 0 });
  const res = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify(
      data.map((item) => ({
        to: item.device_token,
        channelId: "workspace",
        title: "FieldTrack",
        body: "Open your workspace inbox for a trip update.",
        data: { kind: "fieldtrack-workspace", eventId: item.event_id },
        ttl: 900,
      }))
    ),
  });
  if (!res.ok)
    return Response.json({ error: "Expo temporarily unavailable" }, { status: 503 });
  const result = await res.json();
  if (!Array.isArray(result.data) || result.data.length !== data.length)
    return Response.json({ error: "Incomplete Expo response" }, { status: 503 });
  let accepted = 0;
  for (const [i, item] of data.entries()) {
    const ticket = result.data[i];
    if (ticket?.status === "ok" || ticket?.details?.error === "DeviceNotRegistered") {
      const { error: ackError } = await db
        .from("trip_push_outbox")
        .delete()
        .eq("event_id", item.event_id)
        .eq("device_token", item.device_token)
        .eq("attempts", item.attempts);
      if (ackError)
        return Response.json({ error: "Queue acknowledgement failed" }, { status: 503 });
      if (ticket.status === "ok") accepted++;
    }
  }
  return Response.json({ accepted });
}
