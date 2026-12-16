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
  const { data, error } = await db.rpc("claim_trip_push_work");
  if (error || !Array.isArray(data))
    return Response.json({ error: "Delivery queue unavailable" }, { status: 503 });
  if (!data.length) return Response.json({ accepted: 0 });
  const headers = {
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
  };
  const pending = data.filter((item) => item.ticket_id);
  const sends = data.filter((item) => !item.ticket_id);
  let cleanupFailed = false;
  async function revokeInvalidDevice(item: {
    event_id: string;
    device_token: string;
    attempts: number;
    ticket_id: string | null;
  }) {
    const { error } = await db.rpc("revoke_invalid_trip_push_device", {
      p_event_id: item.event_id,
      p_device_token: item.device_token,
      p_attempts: item.attempts,
      p_ticket_id: item.ticket_id,
    });
    // Finish acknowledging the other tickets so they aren't sent again on retry.
    if (error) cleanupFailed = true;
  }
  async function reconcileReceipts() {
    if (!pending.length) return;
    const response = await fetch("https://exp.host/--/api/v2/push/getReceipts", {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ ids: pending.map((item) => item.ticket_id) }),
    });
    if (!response.ok)
      return Response.json({ error: "Receipt lookup unavailable" }, { status: 503 });
    const receipts = (await response.json()).data;
    for (const item of pending) {
      const receipt = receipts?.[item.ticket_id];
      if (!receipt) continue;
      if (
        receipt.status === "error" &&
        receipt.details?.error === "DeviceNotRegistered"
      ) {
        await revokeInvalidDevice(item);
        continue;
      }
      const retry =
        receipt.status === "error" && receipt.details?.error === "MessageRateExceeded";
      if (receipt.status !== "ok" && receipt.status !== "error") continue;
      const queue = db.from("trip_push_outbox");
      const write = retry ? queue.update({ ticket_id: null }) : queue.delete();
      const { error } = await write
        .eq("event_id", item.event_id)
        .eq("device_token", item.device_token)
        .eq("ticket_id", item.ticket_id);
      if (error)
        return Response.json(
          { error: "Receipt acknowledgement failed" },
          { status: 503 }
        );
    }
    return undefined;
  }
  async function sendNotifications() {
    if (!sends.length) return Response.json({ accepted: 0 });
    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(
        sends.map((item) => ({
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
    if (!Array.isArray(result.data) || result.data.length !== sends.length)
      return Response.json({ error: "Incomplete Expo response" }, { status: 503 });
    let accepted = 0;
    for (const [i, item] of sends.entries()) {
      const ticket = result.data[i];
      const validTicket =
        ticket?.status === "ok" && typeof ticket.id === "string" && ticket.id.length > 0;
      if (ticket?.status === "error" && ticket.details?.error === "DeviceNotRegistered") {
        await revokeInvalidDevice(item);
      } else if (validTicket) {
        const { error: ackError } = await db
          .from("trip_push_outbox")
          .update({
            ticket_id: ticket.id,
            next_attempt: new Date(Date.now() + 15 * 60_000).toISOString(),
          })
          .eq("event_id", item.event_id)
          .eq("device_token", item.device_token)
          .eq("attempts", item.attempts);
        if (ackError)
          return Response.json(
            { error: "Queue acknowledgement failed" },
            { status: 503 }
          );
        accepted++;
      }
    }
    return Response.json({ accepted });
  }
  const [receiptError, sendResult] = await Promise.allSettled([
    reconcileReceipts(),
    sendNotifications(),
  ]);
  if (receiptError.status === "rejected" || sendResult.status === "rejected")
    return Response.json({ error: "Expo temporarily unavailable" }, { status: 503 });
  if (cleanupFailed)
    return Response.json({ error: "Device cleanup failed" }, { status: 503 });
  return receiptError.value ?? sendResult.value;
}
