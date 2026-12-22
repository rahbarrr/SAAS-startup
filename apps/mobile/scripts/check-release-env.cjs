const profile = process.env.EAS_BUILD_PROFILE;
if (["preview", "staging-android", "production", "production-apk"].includes(profile)) {
  let url;
  try {
    url = new URL(process.env.EXPO_PUBLIC_API_BASE_URL);
  } catch {
    // Report the missing setting without including its value.
  }
  const hostname = url?.hostname;
  if (
    url?.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !hostname.includes(".") ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname === "example.com" ||
    hostname.endsWith(".example.com") ||
    /^\d+(\.\d+){3}$/.test(hostname)
  ) {
    console.error(
      "EXPO_PUBLIC_API_BASE_URL must be a hosted HTTPS backend URL for preview and production builds."
    );
    process.exitCode = 1;
  }

  if (
    profile === "staging-android" &&
    (!url ||
      url.origin !== process.env.FIELDTRACK_STAGING_API_ORIGIN ||
      url.pathname !== "/" ||
      process.env.EXPO_PUBLIC_FIELDTRACK_CHANNEL !== "staging" ||
      process.env.FIELDTRACK_APP_VARIANT !== "staging")
  ) {
    console.error(
      "Staging APK requires EXPO_PUBLIC_API_BASE_URL to match the independently configured FIELDTRACK_STAGING_API_ORIGIN."
    );
    process.exitCode = 1;
  }

  const provider = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (profile === "production" || profile === "production-apk") {
    if (
      process.env.EXPO_PUBLIC_FIELDTRACK_CHANNEL !== "production" ||
      process.env.FIELDTRACK_APP_VARIANT === "staging" ||
      process.env.EXPO_PUBLIC_API_BASE_URL !== "https://saas-startup1.vercel.app" ||
      provider !== "https://lrolhonkrjhuwgnmcdsj.supabase.co" ||
      !key
    ) {
      console.error("Production requires the FieldTrack production channel, API and Supabase project.");
      process.exitCode = 1;
    }
  }
  if (process.env.EAS_BUILD_PLATFORM !== "ios" &&
      process.env.EXPO_PUBLIC_WORKSPACE_PUSH_ENABLED === "true") {
    const fs = require("node:fs");
    const expectedPackage = profile === "staging-android"
      ? "com.fieldtrack.mobile.staging" : "com.fieldtrack.mobile";
    try {
      const firebase = JSON.parse(fs.readFileSync(process.env.GOOGLE_SERVICES_JSON, "utf8"));
      if (!firebase.client?.some(client =>
        client.client_info?.android_client_info?.package_name === expectedPackage)) {
        throw new Error("Firebase package mismatch");
      }
    } catch {
      console.error("Push-enabled Android builds require GOOGLE_SERVICES_JSON matching the Android application package.");
      process.exitCode = 1;
    }
  }

  if (provider || key) {
    let publicKey = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? "");
    if (!publicKey && key?.split(".").length === 3) {
      try {
        const claims = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString());
        publicKey = claims.role === "anon";
      } catch {
        // The release error below never prints key material.
      }
    }
    if (!publicKey || !/^https:\/\/[a-z0-9.-]+\/?$/i.test(provider ?? "")) {
      console.error(
        "Mobile Google sign-in requires an HTTPS Supabase origin and a publishable or legacy anon key."
      );
      process.exitCode = 1;
    }
  }
}
