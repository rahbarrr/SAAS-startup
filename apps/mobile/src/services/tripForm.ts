export function validateTripFields(fields: {
  title: string;
  purpose: string;
  startDate: string;
  endDate: string;
}): Partial<Record<keyof typeof fields, string>> {
  const errors: Partial<Record<keyof typeof fields, string>> = {};
  if (fields.title.trim().length < 2 || fields.title.trim().length > 160)
    errors.title = "Use a title between 2 and 160 characters.";
  if (fields.purpose.trim().length > 1000)
    errors.purpose = "Use at most 1000 characters.";
  for (const field of ["startDate", "endDate"] as const) {
    const value = fields[field].trim();
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    )
      errors[field] = "Enter a real calendar date in YYYY-MM-DD format.";
  }
  if (
    !errors.startDate &&
    !errors.endDate &&
    fields.endDate.trim() < fields.startDate.trim()
  )
    errors.endDate = "End date must be on or after the start date.";
  return errors;
}
