import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { encryptionKey } from "@/lib/config";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

// AES-256-GCM; output = iv.tag.ciphertext (base64url). Throws if the key is missing or invalid.
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString("base64url")).join(".");
}

// Throws on malformed, tampered or wrong-key input. Callers decide how to handle the failure.
export function decrypt(blob: string): string {
  const parts = typeof blob === "string" ? blob.split(".") : [];
  if (parts.length !== 3) throw new Error("Invalid ciphertext format");
  const [iv, tag, ct] = parts.map((p) => Buffer.from(p, "base64url"));
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Invalid ciphertext format");
  const d = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}
