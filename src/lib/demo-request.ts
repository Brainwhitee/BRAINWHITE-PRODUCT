import { z } from "zod";
import { escapeHtml } from "@/lib/mailer";

// No CR/LF or other control characters: these values end up in an email subject and reply-to header.
const singleLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\u0000-\u001f\u007f]+$/, "Must be a single line");

export const demoRequestSchema = z.object({
  name: singleLine(100),
  email: z.string().trim().email().max(254),
  company: singleLine(150),
  teamSize: singleLine(50).optional(),
  message: z.string().trim().max(2000).optional(),
});

export type DemoRequest = z.infer<typeof demoRequestSchema>;

export function demoRequestSubject(r: DemoRequest): string {
  return `Architecture Demo Request: ${r.name} (${r.company})`;
}

// Every user-supplied value is HTML-escaped before it reaches the markup.
export function demoRequestHtml(r: DemoRequest): string {
  const name = escapeHtml(r.name);
  const email = escapeHtml(r.email);
  const company = escapeHtml(r.company);
  const teamSize = escapeHtml(r.teamSize || "Not provided");
  const message = escapeHtml(r.message || "No additional notes provided.");
  const row = (label: string, value: string, extra = "") =>
    `<tr><td style="padding: 10px 0; font-weight: 600; width: 150px; color: #64748b; ${extra}">${label}</td><td style="padding: 10px 0; color: #0f172a; white-space: pre-wrap;">${value}</td></tr>`;
  return `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #0f172a;">
<h3 style="margin-top: 0; font-size: 16px;">New demo request</h3>
<table style="width: 100%; border-collapse: collapse; font-size: 14px;">
${row("Full name", name)}
${row("Work email", `<a href="mailto:${email}" style="color: #0284c7;">${email}</a>`)}
${row("Company", company)}
${row("Team size", teamSize)}
${row("Notes", message, "vertical-align: top;")}
</table>
</div>`;
}
