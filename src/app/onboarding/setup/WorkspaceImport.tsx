"use client";

import { useRef, useState, type FormEvent } from "react";
import { parseOnboardingCsv } from "@/modules/onboarding/csv";

const templates = {
  invitations: "email,role",
  stores: "name,region,addressLine1,city,countryCode,latitude,longitude",
};

interface RowResult {
  line: number;
  message: string;
  error: boolean;
  inviteHref?: string;
}

export function WorkspaceImport({ orgId }: { orgId: string }) {
  const [kind, setKind] = useState<keyof typeof templates>("invitations");
  const [source, setSource] = useState("");
  const [results, setResults] = useState<RowResult[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    setError("");
    let rows: ReturnType<typeof parseOnboardingCsv>;
    try {
      rows = parseOnboardingCsv(source);
      if (rows[0]?.values.join(",") !== templates[kind] || rows.length < 2) {
        throw new Error(
          "Include the exact header shown below and at least one data row."
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read CSV.");
      return;
    }
    const completed = new Set(results.filter((row) => !row.error).map((row) => row.line));
    running.current = true;
    setBusy(true);
    setResults((current) => current.filter((row) => !row.error));
    try {
      for (const row of rows.slice(1)) {
        if (completed.has(row.line)) continue;
        const result = await send(row);
        setResults((current) => [...current, result].sort((a, b) => a.line - b.line));
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function send({
    line,
    values,
  }: {
    line: number;
    values: string[];
  }): Promise<RowResult> {
    const headers = templates[kind].split(",");
    if (values.length !== headers.length) {
      return { line, error: true, message: `Expected ${headers.length} columns.` };
    }
    const fields = Object.fromEntries(
      headers.map((name, index) => [name, values[index] ?? ""])
    );
    if (
      kind === "invitations" &&
      fields.role !== "manager" &&
      fields.role !== "field_employee"
    ) {
      return { line, error: true, message: "Role must be manager or field_employee." };
    }
    const body =
      kind === "invitations"
        ? { email: fields.email, role: fields.role, expiresInHours: 72 }
        : {
            ...fields,
            countryCode: fields.countryCode || undefined,
            latitude: fields.latitude ? Number(fields.latitude) : undefined,
            longitude: fields.longitude ? Number(fields.longitude) : undefined,
          };
    if (
      kind === "stores" &&
      [fields.latitude, fields.longitude].some(
        (value) => value && !Number.isFinite(Number(value))
      )
    ) {
      return { line, error: true, message: "Latitude and longitude must be numbers." };
    }

    try {
      const response = await fetch(`/api/orgs/${orgId}/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok)
        return {
          line,
          error: true,
          message: result.error?.message ?? "Row could not be saved.",
        };
      const token = result.data?.inviteToken;
      const inviteHref =
        kind === "invitations" &&
        !result.data?.emailDelivery?.delivered &&
        typeof token === "string"
          ? `/signup?invite_token=${encodeURIComponent(token)}`
          : undefined;
      return {
        line,
        error: false,
        message:
          kind === "stores"
            ? "Store added."
            : inviteHref
              ? "Invitation created. Share the link with the intended recipient."
              : "Invitation created.",
        inviteHref,
      };
    } catch {
      return {
        line,
        error: true,
        message:
          "Connection interrupted. Check the workspace for this row before retrying.",
      };
    }
  }

  function replaceSource(value: string) {
    setSource(value);
    setResults([]);
    setError("");
  }

  return (
    <section className="card" aria-labelledby="workspace-import">
      <h2 id="workspace-import" className="card-title">
        Import team invitations or stores
      </h2>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <label>
            Import type{" "}
            <select
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as keyof typeof templates);
                replaceSource("");
              }}
            >
              <option value="invitations">Team invitations</option>
              <option value="stores">Stores</option>
            </select>
          </label>
          <p>
            CSV header <code>{templates[kind]}</code>
          </p>
          <label>
            CSV contents{" "}
            <textarea
              value={source}
              onChange={(event) => replaceSource(event.target.value)}
              maxLength={65_536}
              rows={6}
              required
            />
          </label>
          <button className="btn btn-primary" type="submit">
            {busy
              ? "Importing…"
              : results.length
                ? "Retry unsuccessful rows"
                : "Import rows"}
          </button>
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
      {results.length > 0 && (
        <ul aria-live="polite">
          {results.map((row) => (
            <li key={row.line}>
              Line {row.line} · {row.message}
              {row.inviteHref && (
                <>
                  {" "}
                  <a href={row.inviteHref}>Open invitation link</a>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
