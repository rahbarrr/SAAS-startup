export function getIosInstallUrl(): string | undefined {
  const url = process.env.FIELDTRACK_IOS_TESTFLIGHT_URL?.trim();
  return url && /^https:\/\/testflight\.apple\.com\/join\/[a-z0-9]+$/i.test(url)
    ? url
    : undefined;
}
