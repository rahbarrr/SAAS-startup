export function googleMapsAuthorizationMessage(error: unknown): string | null {
  // Google can expose a string status, an error code or only gm_authFailure.
  const code = error && typeof error === "object" && "code" in error ? error.code : "";
  const message = error instanceof Error ? error.message : error;
  const detail = `${code ?? ""} ${message ?? ""}`;

  if (/BillingNotEnabledMapError|BILLING_DISABLED/i.test(detail)) {
    return "Google Maps billing is unavailable.";
  }
  if (
    /ApiNotActivatedMapError|ApiTargetBlockedMapError|RefererNotAllowedMapError|REQUEST_DENIED|PERMISSION_DENIED|SERVICE_DISABLED/i.test(
      detail
    )
  ) {
    return "Google Maps is not authorized for this site.";
  }
  if (
    /InvalidKeyMapError|MissingKeyMapError|ExpiredKeyMapError|UNAUTHENTICATED/i.test(
      detail
    )
  ) {
    return "Google Maps could not authenticate its API key.";
  }
  if (/AUTH_CALLBACK|OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED/i.test(detail)) {
    return "Google Maps reported an authorization, billing or usage limit issue.";
  }
  return null;
}

export function googleMapsFailureMessage(error: unknown): string {
  return googleMapsAuthorizationMessage(error) ?? "Google Maps is unavailable.";
}
