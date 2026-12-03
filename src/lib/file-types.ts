// Handout file types. The type a browser sees is always derived on the server from the validated
// extension, never from the client-declared File.type, so an upload cannot opt itself into text/html.

type Kind = { mime: string; inline: boolean; matches: (b: Buffer) => boolean };

const startsWith = (sig: number[]) => (b: Buffer) => b.length >= sig.length && sig.every((v, i) => b[i] === v);
const PDF = startsWith([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"
const PNG = startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = startsWith([0xff, 0xd8, 0xff]);
const ZIP = startsWith([0x50, 0x4b, 0x03, 0x04]); // docx/pptx are OOXML zip containers
const utf8 = new TextDecoder("utf-8", { fatal: true });
function isText(b: Buffer) {
  if (b.includes(0)) return false;
  try {
    utf8.decode(b);
    return true;
  } catch {
    return false; // not valid UTF-8: not a text handout
  }
}

// Inline only where the browser renders the bytes without running page script: PDF, raster images and
// text/plain under nosniff. Everything else downloads as an attachment.
const KINDS: Record<string, Kind> = {
  pdf: { mime: "application/pdf", inline: true, matches: PDF },
  png: { mime: "image/png", inline: true, matches: PNG },
  jpg: { mime: "image/jpeg", inline: true, matches: JPEG },
  jpeg: { mime: "image/jpeg", inline: true, matches: JPEG },
  txt: { mime: "text/plain", inline: true, matches: isText },
  md: { mime: "text/plain", inline: true, matches: isText },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", inline: false, matches: ZIP },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", inline: false, matches: ZIP },
};

export const ALLOWED_EXT = new Set(Object.keys(KINDS));

export const extOf = (filename: string) => (filename.includes(".") ? (filename.split(".").pop() ?? "").toLowerCase() : "");

/** Upload-time check: the extension is allowed and the bytes match it. Returns the server-derived MIME type. */
export function detectHandoutType(filename: string, bytes: Buffer): { ok: true; mime: string } | { ok: false; error: string } {
  const kind = KINDS[extOf(filename)];
  if (!kind) return { ok: false, error: `Allowed types: ${[...ALLOWED_EXT].join(", ")}` };
  if (!kind.matches(bytes)) return { ok: false, error: "File content does not match its extension" };
  return { ok: true, mime: kind.mime };
}

/** Serve-time headers, derived from the filename only, so rows stored before this check are safe too. */
export function handoutResponseHeaders(filename: string): Record<string, string> {
  const kind = KINDS[extOf(filename)];
  const mime = !kind ? "application/octet-stream" : kind.mime.startsWith("text/") ? `${kind.mime}; charset=utf-8` : kind.mime;
  const inline = kind?.inline ?? false;
  // Chromium refuses to render PDFs in a sandboxed document, so PDFs get default-src 'none' without sandbox.
  const csp = mime === "application/pdf" ? "default-src 'none'; frame-ancestors 'self'" : "default-src 'none'; frame-ancestors 'self'; sandbox";
  const ascii = filename.replace(/[^A-Za-z0-9._-]/g, "_");
  return {
    "Content-Type": mime,
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Content-Security-Policy": csp,
    "X-Content-Type-Options": "nosniff",
  };
}
