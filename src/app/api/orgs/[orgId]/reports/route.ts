import type { NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { SupabaseReportingRepository } from "@/modules/reporting/repository";
import { getOperationsReportForOrg } from "@/modules/reporting/service";
import { requireOrgPermission, resolveTenantContext } from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";

interface RouteContext {
  params: Promise<{ orgId: string }>;
}

export async function GET(
  request: NextRequest,
  context: RouteContext
): Promise<Response> {
  try {
    const { orgId } = await context.params;
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    const tenancyRepository = new SupabaseTenancyRepository(supabase);
    const reportingRepository = new SupabaseReportingRepository(supabase);

    const searchParams = request.nextUrl.searchParams;
    if (searchParams.get("scope") === "personal") {
      const context = await resolveTenantContext({ user, candidateOrgId: orgId, repository: tenancyRepository });
      requireOrgPermission(context, "visits:record_own");

      const dayMs = 86_400_000;
      const today = Math.floor(Date.now() / dayMs) * dayMs;
      const firstDay = today - 6 * dayMs;
      const startAt = new Date(firstDay).toISOString();
      const endAt = new Date(today + dayMs).toISOString();
      const days = Array.from({ length: 7 }, (_, index) => ({
        date: new Date(firstDay + index * dayMs).toISOString().slice(0, 10),
        count: 0,
      }));
      const counts = new Map(days.map((day) => [day.date, day]));
      const pageSize = 500;
      let cursor: string | undefined;
      for (;;) {
        let query = supabase.from("visits").select("id,checked_out_at")
          .eq("organization_id", context.orgId)
          .eq("employee_user_id", context.user.id)
          .in("status", ["submitted", "reviewed"])
          .gte("checked_out_at", startAt)
          .lt("checked_out_at", endAt)
          .order("id").limit(pageSize);
        if (cursor) query = query.gt("id", cursor);
        const { data, error } = await query.returns<{ id: string; checked_out_at: string }[]>();
        if (error || !data) throw new AppError("INTERNAL_ERROR", "Could not load personal visit totals.", 500);
        for (const visit of data) {
          const day = counts.get(new Date(visit.checked_out_at).toISOString().slice(0, 10));
          if (day) day.count++;
        }
        cursor = data.at(-1)?.id;
        if (data.length < pageSize || !cursor) break;
      }
      return jsonSuccess({ days });
    }

    const rawQuery = {
      range: searchParams.get("range") ?? undefined,
      startDateFrom: searchParams.get("startDateFrom") ?? undefined,
      startDateTo: searchParams.get("startDateTo") ?? undefined,
      territory: searchParams.get("territory") ?? undefined,
    };

    const report = await getOperationsReportForOrg({
      user,
      candidateOrgId: orgId,
      rawQuery,
      tenancyRepository,
      reportingRepository,
    });

    return jsonSuccess(report, 200);
  } catch (error) {
    return jsonError(error);
  }
}
