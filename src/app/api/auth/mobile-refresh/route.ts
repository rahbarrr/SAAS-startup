import { createClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getPublicEnv } from "@/lib/env/public";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { clientIpFromHeaders, enforceRateLimit } from "@/lib/rate-limit";

const refreshInput = z.object({ refreshToken: z.string().min(1).max(4096) }).strict();

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const input = refreshInput.safeParse(await request.json().catch(() => null));
    if (!input.success) {
      throw new AppError("UNAUTHENTICATED", "A refresh token is required.", 401);
    }
    const env = getPublicEnv();
    const supabase = createClient(
      env.NEXT_PUBLIC_SUPABASE_URL,
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      }
    );

    await enforceRateLimit({
      supabase,
      scope: "auth_sign_in",
      subject: `mobile-refresh:${clientIpFromHeaders(request.headers)}`,
    });
    const { data, error } = await supabase.auth.refreshSession({
      refresh_token: input.data.refreshToken,
    });
    if (error && (!error.status || error.status >= 500 || error.status === 429)) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Session refresh is temporarily unavailable.",
        503
      );
    }
    if (!data.session || !data.user) {
      throw new AppError("UNAUTHENTICATED", "Sign in again to continue.", 401);
    }

    const response = jsonSuccess(
      {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at ?? null,
        userId: data.user.id,
      },
      200
    );
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (cause) {
    const response = jsonError(cause);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
