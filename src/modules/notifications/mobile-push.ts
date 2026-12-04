import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { logger } from "@/lib/observability/logger";

interface Device {
  expo_token: string;
  registered_at: string;
}

interface Ticket {
  status: "ok" | "error";
  details?: { error?: string };
}

export async function notifyTripOwnerOfDecision(orgId: string, userId: string) {
  const accessToken = process.env.EXPO_PUSH_ACCESS_TOKEN?.trim();
  if (!accessToken) return;

  try {
    const client = createAdminServerSupabaseClient();
    const { data, error } = await client
      .from("mobile_push_devices")
      .select(
        "expo_token, registered_at, organization_members!inner(status, organizations!inner(status))"
      )
      .eq("organization_id", orgId)
      .eq("user_id", userId)
      .eq("organization_members.status", "active")
      .eq("organization_members.organizations.status", "active");
    if (error) throw new Error("Device lookup failed");
    const devices: Device[] = data ?? [];
    for (let start = 0; start < devices.length; start += 100) {
      const batch = devices.slice(start, start + 100);
      const response = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify(
          batch.map((device) => ({
            to: device.expo_token,
            channelId: "workspace",
            priority: "high",
            sound: "default",
            title: "FieldTrack",
            body: "Open your workspace inbox for a trip update.",
            data: { kind: "fieldtrack-workspace" },
            ttl: 900,
          }))
        ),
      });
      if (!response.ok) throw new Error("Push provider unavailable");
      const result: { data?: Ticket[] } = await response.json();
      if (!Array.isArray(result.data) || result.data.length !== batch.length)
        throw new Error("Incomplete push response");

      for (const [index, ticket] of result.data.entries()) {
        if (ticket.status !== "error") continue;
        if (ticket.details?.error !== "DeviceNotRegistered") {
          logger.warn("Mobile trip notification rejected by provider");
          continue;
        }
        const device = batch[index];
        if (!device) throw new Error("Push response did not match a registered device");
        const { error: revokeError } = await client
          .from("mobile_push_devices")
          .delete()
          .eq("expo_token", device.expo_token)
          .eq("registered_at", device.registered_at)
          .eq("organization_id", orgId)
          .eq("user_id", userId);
        if (revokeError) throw new Error("Device cleanup failed");
      }
    }
  } catch {
    logger.warn("Mobile trip notification dispatch failed");
  }
}
