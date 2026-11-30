import * as Crypto from "expo-crypto";
import * as Browser from "expo-web-browser";
import { MobileAuthService } from "./auth";

const backend = process.env.EXPO_PUBLIC_API_BASE_URL?.replace(/\/+$/, "");
const provider = process.env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
const publicKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const redirect = "fieldtrack://auth/callback";

export function supportsGoogleSignIn(baseUrl: string) {
  return !!(backend?.startsWith("https://") && provider?.startsWith("https://") && publicKey && baseUrl.replace(/\/+$/, "") === backend);
}

export async function googleSignIn(baseUrl: string) {
  if (!supportsGoogleSignIn(baseUrl) || !backend || !publicKey)
    throw new Error("Google sign-in requires the configured FieldTrack server.");
  const bytes = await Crypto.getRandomBytesAsync(32);
  const verifier = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {encoding: Crypto.CryptoEncoding.BASE64});
  const challenge = digest.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const url = new URL(provider + "/auth/v1/authorize");
  url.searchParams.set("provider", "google");
  const browserCallback = new URL("/auth/callback", backend);
  browserCallback.searchParams.set("next", "/mobile-google-return");
  url.searchParams.set("redirect_to", browserCallback.href);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "s256");
  const result = await Browser.openAuthSessionAsync(url.href, redirect);
  if (result.type !== "success") return null;
  const callback = new URL(result.url);
  const code = callback.searchParams.get("code");
  if (callback.protocol !== "fieldtrack:" ||
      callback.host !== "auth" || callback.pathname !== "/callback" || callback.username || callback.password)
    throw new Error("Google sign-in returned an unexpected callback.");
  const error = callback.searchParams.get("error");
  if (error === "access_denied") return null;
  if (error || !code)
    throw new Error("Google sign-in did not return an authorization code.");
  const response = await fetch(provider + "/auth/v1/token?grant_type=pkce", {method: "POST", headers: {apikey: publicKey, "Content-Type": "application/json"}, body: JSON.stringify({auth_code: code, code_verifier: verifier})});
  const tokens = await response.json();
  if (!response.ok || !tokens.access_token || !tokens.refresh_token || !tokens.user?.id)
    throw new Error("Google sign-in expired. Please try again.");
  return MobileAuthService.refreshOrganizations({baseUrl: backend, accessToken: tokens.access_token, refreshToken: tokens.refresh_token, expiresAt: tokens.expires_at, user: {id: tokens.user.id, email: tokens.user.email ?? ""}, organizations: [], activeOrgId: null});
}
