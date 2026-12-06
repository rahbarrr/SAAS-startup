import type { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { SupabaseStoresRepository } from "@/modules/stores/repository";
import { getStoreForOrg } from "@/modules/stores/service";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";

const query = z.object({
  kind: z.enum(["scheduled", "history"]),
  offset: z.coerce.number().int().min(0).max(2147483600),
});
const pageSize = 25;
type Stop = {
  id: string;
  planned_at: string | null;
  trips: { id: string; title: string; start_date: string };
};

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ orgId: string; storeId: string }> }
) {
  try {
    const { orgId, storeId } = await context.params;
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    await getStoreForOrg({
      user,
      candidateOrgId: orgId,
      candidateStoreId: storeId,
      storesRepository: new SupabaseStoresRepository(supabase),
      tenancyRepository: new SupabaseTenancyRepository(supabase),
    });
    const { kind, offset } = query.parse(
      Object.fromEntries(request.nextUrl.searchParams)
    );
    // Inner joins keep every stop under its trip's employee/team read policy.
    const stopFields = "id,planned_at,trips!inner(id,title,start_date)";
    if (kind === "scheduled") {
      const { data, error } = await supabase
        .from("trip_stops")
        .select(stopFields)
        .eq("organization_id", orgId)
        .eq("store_id", storeId)
        .eq("status", "planned")
        .in("trips.status", ["approved", "in_progress"])
        .order("planned_at", { ascending: true, nullsFirst: false })
        .order("id")
        .range(offset, offset + pageSize)
        .returns<Stop[]>();
      if (error)
        throw new AppError("INTERNAL_ERROR", "Could not load scheduled visits", 500);
      const rows = data ?? [];
      return jsonSuccess({
        items: rows.slice(0, pageSize).map((stop) => ({
          id: stop.id,
          tripId: stop.trips.id,
          title: stop.trips.title,
          startDate: stop.trips.start_date,
          plannedAt: stop.planned_at,
          checkedInAt: null,
          checkedOutAt: null,
        })),
        nextOffset: rows.length > pageSize ? offset + pageSize : null,
      });
    }
    const { data, error } = await supabase
      .from("visits")
      .select(`id,checked_in_at,checked_out_at,trip_stops!inner(${stopFields})`)
      .eq("organization_id", orgId)
      .eq("trip_stops.store_id", storeId)
      .in("status", ["submitted", "reviewed"])
      .order("checked_out_at", { ascending: false, nullsFirst: false })
      .order("id")
      .range(offset, offset + pageSize)
      .returns<
        {
          id: string;
          checked_in_at: string | null;
          checked_out_at: string | null;
          trip_stops: Stop;
        }[]
      >();
    if (error) throw new AppError("INTERNAL_ERROR", "Could not load visit history", 500);
    const rows = data ?? [];
    return jsonSuccess({
      items: rows.slice(0, pageSize).map((visit) => ({
        id: visit.id,
        tripId: visit.trip_stops.trips.id,
        title: visit.trip_stops.trips.title,
        startDate: visit.trip_stops.trips.start_date,
        plannedAt: visit.trip_stops.planned_at,
        checkedInAt: visit.checked_in_at,
        checkedOutAt: visit.checked_out_at,
      })),
      nextOffset: rows.length > pageSize ? offset + pageSize : null,
    });
  } catch (error) {
    return jsonError(error);
  }
}
