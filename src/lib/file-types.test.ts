import { describe, it, expect } from "vitest";
import { detectHandoutType, handoutResponseHeaders } from "./file-types";

const bytes = (...b: number[]) => Buffer.from(b);

describe("detectHandoutType", () => {
  it.each([
    ["a.png", bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0), "image/png"],
    ["a.JPG", bytes(0xff, 0xd8, 0xff, 0xe0), "image/jpeg"],
    ["a.docx", bytes(0x50, 0x4b, 0x03, 0x04, 0), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["a.md", Buffer.from("# Héllo"), "text/plain"],
  ])("accepts %s with matching bytes", (name, b, mime) => {
    expect(detectHandoutType(name, b)).toEqual({ ok: true, mime });
  });

  it.each([
    ["a.png", Buffer.from("<svg onload=alert(1)>")],
    ["a.txt", bytes(0x3c, 0x00, 0x73)],
    ["a.txt", bytes(0xff, 0xfe, 0x41)],
    ["a.docx", Buffer.from("<html>")],
  ])("rejects %s whose bytes do not match", (name, b) => {
    expect(detectHandoutType(name, b).ok).toBe(false);
  });

  it.each(["a.html", "a.svg", "noext", "a.pdf.html"])("rejects extension of %s", (name) => {
    expect(detectHandoutType(name, Buffer.from("%PDF-")).ok).toBe(false);
  });
});

describe("handoutResponseHeaders", () => {
  it("downloads Office files as attachments under a sandbox CSP", () => {
    const h = handoutResponseHeaders("plan.pptx");
    expect(h["Content-Disposition"]).toMatch(/^attachment;/);
    expect(h["Content-Security-Policy"]).toContain("sandbox");
  });

  it("keeps quotes and line breaks in the filename out of the header", () => {
    const h = handoutResponseHeaders('x";\r\nSet-Cookie: a=b.pdf');
    expect(h["Content-Disposition"]).not.toMatch(/[\r\n]/);
    expect(h["Content-Disposition"]).toMatch(/^inline; filename="[A-Za-z0-9._-]+"; filename\*=UTF-8''[^"\s]+$/);
  });
});
