export function parseOnboardingCsv(source: string) {
  if (source.length > 65_536) throw new Error("Use a CSV file up to 64 KiB.");

  const rows: { line: number; values: string[] }[] = [];
  const csv = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let values: string[] = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  let line = 1;
  let rowStart = 1;

  function endField() {
    values.push(field.trim());
    field = "";
    closedQuote = false;
  }

  function endRow() {
    endField();
    if (values.some(Boolean)) rows.push({ line: rowStart, values });
    values = [];
    rowStart = line + 1;
    if (rows.length > 101) throw new Error("Import up to 100 rows at a time.");
  }

  for (let offset = 0; offset < csv.length; offset++) {
    const char = csv[offset];
    if (quoted) {
      if (char === '"' && csv[offset + 1] === '"') {
        field += '"';
        offset++;
      } else if (char === '"') {
        quoted = false;
        closedQuote = true;
      } else {
        field += char;
      }
    } else if (char === ",") {
      endField();
    } else if (char === "\n") {
      endRow();
    } else if (closedQuote || (char === '"' && field.length > 0)) {
      throw new Error(`Line ${line} has an invalid quoted field.`);
    } else if (char === '"') {
      quoted = true;
    } else {
      field += char;
    }
    if (char === "\n") line++;
  }
  if (quoted) throw new Error(`Line ${rowStart} has an unclosed quote.`);
  endRow();
  return rows;
}
