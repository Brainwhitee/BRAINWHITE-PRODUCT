import { afterEach, describe, expect, it, vi } from "vitest";
import { decrypt, encrypt } from "@/lib/crypto";
import { testDb } from "../../tests/setup";

const KEY_A = "a1".repeat(32);
const KEY_B = "b2".repeat(32);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("crypto key handling", () => {
  it("throws in production when ENCRYPTION_KEY is missing", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENCRYPTION_KEY", "");
    expect(() => encrypt("secret")).toThrow(/ENCRYPTION_KEY is required in production/);
    expect(() => decrypt("a.b.c")).toThrow();
  });

  it("rejects a malformed key in every environment", () => {
    vi.stubEnv("ENCRYPTION_KEY", "not-hex");
    expect(() => encrypt("secret")).toThrow(/64 hex/);
    vi.stubEnv("NODE_ENV", "production");
    expect(() => encrypt("secret")).toThrow(/64 hex/);
  });

  it("round-trips with a key, including unicode", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENCRYPTION_KEY", KEY_A);
    const blob = encrypt("ghp_tökén");
    expect(blob.split(".")).toHaveLength(3);
    expect(decrypt(blob)).toBe("ghp_tökén");
    expect(encrypt("ghp_tökén")).not.toBe(blob);
  });

  it("uses a stable ephemeral key outside production when none is set", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("ENCRYPTION_KEY", "");
    expect(decrypt(encrypt("dev-secret"))).toBe("dev-secret");
  });

  it("rejects tampered ciphertext, wrong key and malformed input", () => {
    vi.stubEnv("ENCRYPTION_KEY", KEY_A);
    const [iv, tag, ct] = encrypt("secret").split(".");
    const flipped = Buffer.from(ct, "base64url");
    flipped[0] ^= 0xff;
    expect(() => decrypt([iv, tag, flipped.toString("base64url")].join("."))).toThrow();
    expect(() => decrypt([iv, Buffer.alloc(16).toString("base64url"), ct].join("."))).toThrow();
    expect(() => decrypt("only.two")).toThrow();
    expect(() => decrypt("")).toThrow();
    // Old behaviour returned the base64-decoded third segment as "plaintext".
    expect(() => decrypt(`x.y.${Buffer.from("plain").toString("base64url")}`)).toThrow();

    const blob = encrypt("secret");
    vi.stubEnv("ENCRYPTION_KEY", KEY_B);
    expect(() => decrypt(blob)).toThrow();
  });

  it("persists an encrypted PAT through the real test DB and decrypts it", async () => {
    vi.stubEnv("ENCRYPTION_KEY", KEY_A);
    const slug = `crypto-test-${Date.now()}`;
    const org = await testDb.organisation.create({
      data: { name: "Crypto Test", slug, githubTokenEnc: encrypt("ghp_real") },
    });
    try {
      const row = await testDb.organisation.findUniqueOrThrow({ where: { id: org.id } });
      expect(row.githubTokenEnc).not.toContain("ghp_real");
      expect(decrypt(row.githubTokenEnc as string)).toBe("ghp_real");
    } finally {
      await testDb.organisation.delete({ where: { id: org.id } });
    }
  });
});
