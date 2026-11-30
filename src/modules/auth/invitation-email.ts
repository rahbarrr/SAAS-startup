import { escapeHtml } from "@/lib/http/html";
import "server-only";
import nodemailer from "nodemailer";
import { resolveTrustedAppOrigin } from "@/lib/auth/trusted-origin";

export type InvitationEmailProvider = "unconfigured" | "resend" | "smtp";

export interface InvitationEmailResult {
  provider: InvitationEmailProvider;
  delivered: boolean;
  messageId: string | null;
  error: string | null;
  attemptedAt: string;
}

export interface OrganizationInvitationEmailInput {
  invitationId: string;
  recipientEmail: string;
  organizationName: string;
  role: "manager" | "field_employee";
  invitationToken: string;
  expiresAt: string;
}

export { resolveTrustedAppOrigin as resolveInvitationOrigin };

function unconfiguredResult(error: string, attemptedAt: string): InvitationEmailResult {
  return {
    provider: "unconfigured",
    delivered: false,
    messageId: null,
    error,
    attemptedAt,
  };
}

/**
 * Sends a one-time workspace invitation using Mailtrap by default, with Resend
 * available when explicitly selected. Invitation records are persisted
 * before email delivery; a provider failure is returned honestly so the admin can copy
 * the fallback link without the database transaction being lost.
 */
export async function sendOrganizationInvitationEmail(
  input: OrganizationInvitationEmailInput,
  envSource: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<InvitationEmailResult> {
  const attemptedAt = new Date().toISOString();
  const configuredProvider = envSource.INVITATION_EMAIL_PROVIDER?.trim().toLowerCase();
  const provider = configuredProvider || "mailtrap";
  const isMailtrap = provider === "mailtrap";
  const mailtrapUser = envSource.MAILTRAP_USER?.trim();
  const mailtrapPass = envSource.MAILTRAP_PASS?.trim();
  const apiKey = envSource.RESEND_API_KEY?.trim();
  const from = envSource.RESEND_FROM_EMAIL?.trim();

  if (provider === "disabled") {
    return unconfiguredResult(
      "Invitation email delivery is disabled. Set INVITATION_EMAIL_PROVIDER to mailtrap or resend to enable a provider.",
      attemptedAt
    );
  }

  if (provider !== "mailtrap" && provider !== "resend") {
    return unconfiguredResult(
      "Invitation email delivery has an invalid provider setting. Use mailtrap, resend, or disabled.",
      attemptedAt
    );
  }

  if (isMailtrap ? !mailtrapUser || !mailtrapPass : !apiKey || !from) {
    return unconfiguredResult(
      isMailtrap
        ? "Mailtrap email testing is not configured. Set MAILTRAP_USER and MAILTRAP_PASS."
        : "Automatic email is not configured. Set RESEND_API_KEY and RESEND_FROM_EMAIL, plus NEXT_PUBLIC_APP_URL or VERCEL_URL for Preview.",
      attemptedAt
    );
  }

  const originResolution = resolveTrustedAppOrigin(envSource);
  if (!originResolution.origin) {
    return unconfiguredResult(
      originResolution.error ?? "Invitation application URL is not configured safely.",
      attemptedAt
    );
  }
  const appOrigin = originResolution.origin;

  const inviteUrl = new URL("/signup", appOrigin);
  inviteUrl.searchParams.set("invite_token", input.invitationToken);
  const company = input.organizationName.replace(/[\r\n]+/g, " ").trim();
  const roleLabel = input.role === "manager" ? "Manager" : "Field Employee";
  const expiresLabel = new Date(input.expiresAt).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  const safeCompany = escapeHtml(company);
  const safeRole = escapeHtml(roleLabel);
  const safeUrl = escapeHtml(inviteUrl.toString());
  const subject = `You're invited to ${company} on FieldTrack`;
  const text = [
    `You've been invited to join ${company} on FieldTrack.`,
    `Assigned role: ${roleLabel}`,
    `Invitation expires at (UTC): ${expiresLabel}`,
    "",
    "Accept your invitation and sign in with the same email address the invitation was sent to:",
    inviteUrl.toString(),
    "",
    "If you weren't expecting this invitation, you can ignore this email.",
  ].join("\n");
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;background:#f6f8fc;font-family:Arial,Helvetica,sans-serif;color:#172033;">
    <main style="max-width:560px;margin:0 auto;padding:32px 20px;">
      <section style="background:#fff;border:1px solid #e5e9f2;border-radius:14px;padding:28px;">
        <p style="margin:0 0 8px;color:#1b3580;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">FieldTrack</p>
        <h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;">You're invited to join ${safeCompany}</h1>
        <p style="margin:0 0 12px;line-height:1.6;">Your workspace administrator invited you as a <strong>${safeRole}</strong>.</p>
        <p style="margin:0 0 22px;color:#657087;font-size:13px;">Invitation expires at ${escapeHtml(expiresLabel)} UTC.</p>
        <a href="${safeUrl}" style="display:inline-block;background:#1b3580;color:#fff;text-decoration:none;font-weight:700;padding:13px 20px;border-radius:8px;">Accept invitation</a>
        <p style="margin:22px 0 6px;font-size:12px;color:#657087;">For security, sign in with the same email address this invitation was sent to. The link can only be used once.</p>
        <p style="margin:0;font-size:12px;word-break:break-all;color:#657087;">${safeUrl}</p>
      </section>
      <p style="margin:16px 4px;font-size:12px;color:#7b8496;">If you weren't expecting this invitation, you can ignore this message.</p>
    </main>
  </body>
</html>`;

  try {
    if (isMailtrap) {
      const transporter = nodemailer.createTransport({
        host: "sandbox.smtp.mailtrap.io",
        port: 2525,
        connectionTimeout: 5_000,
        greetingTimeout: 5_000,
        socketTimeout: 10_000,
        dnsTimeout: 5_000,
        auth: { user: mailtrapUser, pass: mailtrapPass },
      });
      const result = await transporter.sendMail({
        from:
          envSource.MAILTRAP_FROM_EMAIL?.trim() ||
          "FieldTrack <invites@fieldtrack.local>",
        to: input.recipientEmail,
        subject,
        text,
        html,
        messageId: `<fieldtrack-invitation-${input.invitationId}@fieldtrack.local>`,
      });

      return {
        provider: "smtp",
        delivered: true,
        messageId: result.messageId ?? null,
        error: null,
        attemptedAt,
      };
    }

    const response = await fetchImpl("https://api.resend.com/emails", {
      signal: AbortSignal.timeout(15_000),
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `fieldtrack-invitation-${input.invitationId}`,
      },
      body: JSON.stringify({
        from,
        to: [input.recipientEmail],
        subject,
        html,
        text,
      }),
    });

    const payload = (await response.json().catch(() => null)) as {
      id?: unknown;
      message?: unknown;
    } | null;
    if (!response.ok) {
      return {
        provider: "resend",
        delivered: false,
        messageId: null,
        error:
          "Resend could not accept the invitation email. Check the API key and verify the configured sender domain.",
        attemptedAt,
      };
    }

    return {
      provider: "resend",
      delivered: true,
      messageId: typeof payload?.id === "string" ? payload.id : null,
      error: null,
      attemptedAt,
    };
  } catch {
    return {
      provider: isMailtrap ? "smtp" : "resend",
      delivered: false,
      messageId: null,
      error: isMailtrap
        ? "Mailtrap could not accept the invitation email. Check the SMTP credentials and connection. The invitation exists; copy the fallback link and send it manually."
        : "Resend could not be reached. The invitation exists; copy the fallback link and send it manually.",
      attemptedAt,
    };
  }
}
