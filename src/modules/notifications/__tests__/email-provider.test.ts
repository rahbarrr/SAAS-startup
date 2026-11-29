import { describe, expect, it, vi } from "vitest";
import { createNotificationEmailProvider } from "../email";
const message = {
  recipientEmail: "manager@example.com",
  subject: "Digest",
  textContent: "Fieldwork summary",
  htmlContent: "<p>Fieldwork summary</p>",
  idempotencyKey: "digest:org:user:date",
};
describe("notification delivery provider", () => {
  it("requires explicit notification delivery configuration", async () => {
    const fetcher = vi.fn();
    const provider = createNotificationEmailProvider(
      { RESEND_API_KEY: "secret", RESEND_FROM_EMAIL: "test@example.com" },
      fetcher
    );
    expect((await provider.sendEmail(message)).provider).toBe("unconfigured");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("sends the intended content and idempotency key and handles transport failure", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "message-1" })))
      .mockRejectedValueOnce(new Error("private provider details"));
    const provider = createNotificationEmailProvider(
      {
        NOTIFICATION_EMAIL_PROVIDER: "resend",
        RESEND_API_KEY: "secret",
        RESEND_FROM_EMAIL: "test@example.com",
      },
      fetcher
    );
    expect(await provider.sendEmail(message)).toMatchObject({
      provider: "resend",
      delivered: true,
      messageId: "message-1",
    });
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        headers: expect.objectContaining({ "Idempotency-Key": message.idempotencyKey }),
        body: JSON.stringify({
          from: "test@example.com",
          to: [message.recipientEmail],
          subject: message.subject,
          html: message.htmlContent,
          text: message.textContent,
        }),
      })
    );
    const failed = await provider.sendEmail(message);
    expect(failed.delivered).toBe(false);
    expect(JSON.stringify(failed)).not.toContain("private provider details");
  });
});
