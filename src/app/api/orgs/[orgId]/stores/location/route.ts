import type { NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import {
  createAdminServerSupabaseClient,
  createUserServerSupabaseClient,
} from "@/lib/supabase/server";
import { lookupStoreLocations, storeLocationRequest } from "@/modules/stores/geoapify";
import {
  requireOrgPermission,
  resolveTenantContext,
} from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
) {
  try {
    const { orgId } = await params;
    const supabase = await createUserServerSupabaseClient();
    const context = await resolveTenantContext({
      user: await getAuthenticatedUser(supabase),
      candidateOrgId: orgId,
      repository: new SupabaseTenancyRepository(supabase),
    });
    requireOrgPermission(context, "stores:write");
    const input = storeLocationRequest.parse(await request.json().catch(() => null));
    const key = process.env.GEOAPIFY_API_KEY?.trim();
    if (!key)
      throw new AppError(
        "LOCATION_PROVIDER_UNAVAILABLE",
        "Store lookup is not configured. Enter the address and coordinates manually.",
        503
      );

    const admin = createAdminServerSupabaseClient();
    const results = await lookupStoreLocations(input, key, async () => {
      const { data, error } = await admin.rpc("reserve_store_location_credit", {
        p_user_id: context.user.id,
      });
      if (error)
        throw new AppError(
          "LOCATION_PROVIDER_UNAVAILABLE",
          "Store lookup is temporarily unavailable. You can enter the location manually.",
          503
        );
      if (data !== true)
        throw new AppError(
          "RATE_LIMITED",
          "Location lookup has reached its limit. Try again later or enter the location manually.",
          429
        );
    });
    return jsonSuccess(results);
  } catch (error) {
    return jsonError(error);
  }
}
