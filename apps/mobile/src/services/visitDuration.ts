/** A display estimate from an accepted timestamp; never used to confirm a visit. */
export function formatVisitDuration(checkedInAt: string, now: number): string | null {
  const seconds = Math.floor((now - Date.parse(checkedInAt)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}
