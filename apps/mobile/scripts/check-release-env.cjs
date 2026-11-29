const profile = process.env.EAS_BUILD_PROFILE;
if (profile === "preview" || profile === "production") {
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
}
