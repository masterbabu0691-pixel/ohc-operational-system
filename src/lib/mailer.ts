// src/lib/mailer.ts
// Sends email through whichever provider is set up (owner: "decide later"):
//   SMTP (company mailbox):  MAIL_SMTP_HOST, MAIL_SMTP_PORT, MAIL_SMTP_USER, MAIL_SMTP_PASS, MAIL_FROM
//   Resend (email service):  RESEND_API_KEY, MAIL_FROM
// Nothing set up -> nothing is sent; the caller records the email as NOT_CONFIGURED.
import nodemailer from "nodemailer";

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}
export interface MailMessage {
  to: string[];
  subject: string;
  text: string;
  html: string;
  attachments?: MailAttachment[];
}
export type MailResult = { status: "SENT" | "FAILED" | "NOT_CONFIGURED"; provider: string | null; error?: string };

export function mailProvider(): "smtp" | "resend" | null {
  if (process.env.MAIL_SMTP_HOST && process.env.MAIL_FROM) return "smtp";
  if (process.env.RESEND_API_KEY && process.env.MAIL_FROM) return "resend";
  return null;
}

export async function sendMail(m: MailMessage): Promise<MailResult> {
  const provider = mailProvider();
  if (!provider) return { status: "NOT_CONFIGURED", provider: null, error: "Email is not set up yet (no SMTP / Resend settings)." };
  try {
    if (provider === "smtp") {
      const port = Number(process.env.MAIL_SMTP_PORT || 587);
      const transport = nodemailer.createTransport({
        host: process.env.MAIL_SMTP_HOST,
        port,
        secure: port === 465,
        auth: process.env.MAIL_SMTP_USER ? { user: process.env.MAIL_SMTP_USER, pass: process.env.MAIL_SMTP_PASS } : undefined,
      });
      await transport.sendMail({ from: process.env.MAIL_FROM, to: m.to.join(", "), subject: m.subject, text: m.text, html: m.html, attachments: m.attachments });
      return { status: "SENT", provider };
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.MAIL_FROM,
        to: m.to,
        subject: m.subject,
        text: m.text,
        html: m.html,
        attachments: (m.attachments ?? []).map((a) => ({ filename: a.filename, content: a.content.toString("base64") })),
      }),
    });
    if (!res.ok) return { status: "FAILED", provider, error: `Resend ${res.status}: ${(await res.text()).slice(0, 300)}` };
    return { status: "SENT", provider };
  } catch (err) {
    return { status: "FAILED", provider, error: err instanceof Error ? err.message.slice(0, 300) : "Sending failed." };
  }
}

/** Plain-text email body -> simple safe HTML (escaped, line breaks, links clickable). */
export function textToHtml(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const linked = esc.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#0f172a">${linked.replace(/\n/g, "<br>")}</div>`;
}
