import type { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { resolveTenantContext } from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";

const input = z
  .object({
    expectedRevision: z.string().uuid().nullable(),
    items: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(240),
            answerType: z.enum(["boolean", "number", "text"]),
            required: z.boolean(),
          })
          .strict()
      )
      .min(1)
      .max(30),
  })
  .strict();

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
): Promise<Response> {
  try {
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue", 401);
    const tenant = await resolveTenantContext({
      user,
      candidateOrgId: (await params).orgId,
      repository: new SupabaseTenancyRepository(supabase),
    });
    if (tenant.role !== "manager")
      throw new AppError("FORBIDDEN_RESOURCE_ACCESS", "Workspace manager required", 403);
    const body = input.parse(await request.json().catch(() => null));
    const { data, error } = await supabase.rpc("save_visit_checklist_template", {
      p_org_id: tenant.orgId,
      p_expected_revision: body.expectedRevision,
      p_items: body.items,
    });
    if (error?.code === "40001") throw new AppError("CONFLICT", error.message, 409);
    if (error?.code === "42501")
      throw new AppError("FORBIDDEN_RESOURCE_ACCESS", "Workspace manager required", 403);
    if (error?.code === "22023")
      throw new AppError("VALIDATION_ERROR", error.message, 400);
    if (error || !data)
      throw new AppError("INTERNAL_ERROR", "Could not publish checklist", 500);
    return jsonSuccess({ revision: data.revision });
  } catch (error) {
    return jsonError(error);
  }
}
