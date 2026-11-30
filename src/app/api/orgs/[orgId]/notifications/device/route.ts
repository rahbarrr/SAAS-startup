import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createAdminServerSupabaseClient, createUserServerSupabaseClient } from "@/lib/supabase/server";
import { resolveTenantContext } from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";

const deviceInput = z.object({
  token: z.string().max(256).regex(/^(?:ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]+\]$/),
}).strict();
type RouteContext = { params: Promise<{ orgId: string }> };

async function updateDevice(request: Request, context: RouteContext) {
  try {
    const { orgId } = await context.params;
    const client = await createUserServerSupabaseClient();
    const tenant = await resolveTenantContext({
      candidateOrgId: orgId,
      user: await getAuthenticatedUser(client),
      repository: new SupabaseTenancyRepository(client),
    });
    const input = deviceInput.safeParse(await request.json().catch(() => null));
    if (!input.success) throw new AppError("VALIDATION_ERROR", "Invalid device token.", 400);

    const devices = createAdminServerSupabaseClient().from("mobile_push_devices");
    const { error } = request.method === "DELETE"
      ? await devices.delete().eq("expo_token", input.data.token)
          .eq("organization_id", tenant.orgId).eq("user_id", tenant.user.id)
      : await devices.upsert({
          expo_token: input.data.token,
          organization_id: tenant.orgId,
          user_id: tenant.user.id,
          registered_at: new Date().toISOString(),
        }, { onConflict: "expo_token" });

    if (error) throw new AppError("INTERNAL_ERROR", "Could not update this device.", 500);
    return jsonSuccess({ registered: request.method !== "DELETE" });
  } catch (error) {
    return jsonError(error);
  }
}

export { updateDevice as PUT, updateDevice as DELETE };
