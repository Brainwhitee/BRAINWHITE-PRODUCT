import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from "undici";
import { STORAGE_NOT_CONFIGURED, StorageError, deleteFile, openFile, saveFile } from "./storage";

const ROOT = path.join(process.cwd(), "storage");
const orgId = `storagetest${Date.now()}`;
const text = async (s: ReadableStream<Uint8Array>) => new Response(s).text();
const code = (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    (e: unknown) => (e instanceof StorageError ? e.code : `other: ${String(e)}`),
  );

afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await fs.rm(path.join(ROOT, orgId), { recursive: true, force: true });
  await fs.rm(path.join(process.cwd(), "storage-evil"), { recursive: true, force: true });
});

describe("local driver (development)", () => {
  it("round-trips a file and deletes it", async () => {
    const key = await saveFile(orgId, Buffer.from("hello handout"));
    expect(key).toMatch(new RegExp(`^${orgId}/[0-9a-f-]{36}$`));
    expect(await fs.readFile(path.join(ROOT, key), "utf8")).toBe("hello handout");
    expect(await text(await openFile(orgId, key))).toBe("hello handout");
    await deleteFile(orgId, key);
    expect(await code(openFile(orgId, key))).toBe("not_found");
  });

  it("still reads a key written by the previous saveFile (existing dev rows)", async () => {
    const key = `${orgId}/${randomUUID()}`;
    await fs.mkdir(path.join(ROOT, orgId), { recursive: true });
    await fs.writeFile(path.join(ROOT, key), "legacy bytes");
    expect(await text(await openFile(orgId, key))).toBe("legacy bytes");
  });

  it("refuses a key from another org", async () => {
    const key = await saveFile(orgId, Buffer.from("x"));
    expect(await code(openFile("otherorg", key))).toBe("bad_key");
    expect(await code(deleteFile("otherorg", key))).toBe("bad_key");
  });

  it("rejects a key that escapes into a sibling directory sharing the ROOT prefix", async () => {
    await fs.mkdir(path.join(process.cwd(), "storage-evil"), { recursive: true });
    await fs.writeFile(path.join(process.cwd(), "storage-evil", "x"), "secret");
    expect(await code(openFile("..", "../storage-evil/x"))).toBe("bad_key");
  });

  it.each(["", "..", "../package.json", `${orgId}/..`, `${orgId}/../x`, `${orgId}/a/b`, `${orgId}/a\\..\\..\\x`, "/etc/passwd"])(
    "rejects traversal key %j",
    async (key) => {
      expect(await code(openFile(orgId, key))).toBe("bad_key");
    },
  );
});

describe("configuration", () => {
  it("production without BLOB_READ_WRITE_TOKEN: upload and read fail as not configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("STORAGE_DRIVER", "");
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    await expect(saveFile(orgId, Buffer.from("x"))).rejects.toThrow(STORAGE_NOT_CONFIGURED);
    expect(await code(openFile(orgId, `${orgId}/${randomUUID()}`))).toBe("not_configured");
  });

  it("refuses the local driver in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("STORAGE_DRIVER", "local");
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_store_secret");
    expect(await code(saveFile(orgId, Buffer.from("x")))).toBe("not_configured");
  });

  it("treats an unknown STORAGE_DRIVER as not configured", async () => {
    vi.stubEnv("STORAGE_DRIVER", "s3");
    expect(await code(saveFile(orgId, Buffer.from("x")))).toBe("not_configured");
  });
});

describe("vercel-blob driver (Blob HTTP API mocked at the network boundary)", () => {
  const token = "vercel_blob_rw_teststore_secretpart";
  const storeOrigin = "https://teststore.private.blob.vercel-storage.com";
  let agent: MockAgent;
  let previous: Dispatcher;

  beforeEach(() => {
    vi.stubEnv("STORAGE_DRIVER", "vercel-blob");
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", token);
    vi.stubEnv("VERCEL_BLOB_RETRIES", "0");
    previous = getGlobalDispatcher();
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    setGlobalDispatcher(previous);
    await agent.close();
  });

  it("puts privately, streams it back server-side and deletes it", async () => {
    const api = agent.get("https://vercel.com");
    let putHeaders: Record<string, string> = {};
    let putBody = "";
    let putPath = "";
    api.intercept({ path: (p) => p.startsWith("/api/blob/?pathname="), method: "PUT" }).reply((req) => {
      putHeaders = req.headers as Record<string, string>;
      putBody = req.body instanceof Uint8Array ? Buffer.from(req.body).toString("utf8") : String(req.body);
      putPath = req.path;
      const pathname = decodeURIComponent(req.path.split("pathname=")[1]);
      return {
        statusCode: 200,
        data: { url: `${storeOrigin}/${pathname}`, downloadUrl: `${storeOrigin}/${pathname}?download=1`, pathname, contentType: "application/octet-stream", contentDisposition: "inline", etag: "e1" },
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    });

    const key = await saveFile(orgId, Buffer.from("blob bytes"));
    expect(key).toMatch(new RegExp(`^${orgId}/[0-9a-f-]{36}$`));
    expect(decodeURIComponent(putPath)).toContain(key);
    expect(putHeaders["x-vercel-blob-access"]).toBe("private");
    expect(putHeaders["x-add-random-suffix"]).toBe("0");
    expect(putHeaders["x-allow-overwrite"]).toBe("0");
    expect(putHeaders.authorization).toBe(`Bearer ${token}`);
    expect(putBody).toBe("blob bytes");

    let getAuth = "";
    agent.get(storeOrigin).intercept({ path: `/${key}`, method: "GET" }).reply((req) => {
      getAuth = (req.headers as Record<string, string>).authorization;
      return { statusCode: 200, data: "blob bytes", responseOptions: { headers: { "content-type": "application/octet-stream" } } };
    });
    expect(await text(await openFile(orgId, key))).toBe("blob bytes");
    expect(getAuth).toBe(`Bearer ${token}`);

    let deleted: unknown;
    api.intercept({ path: "/api/blob/delete", method: "POST" }).reply((req) => {
      deleted = JSON.parse(String(req.body));
      return { statusCode: 200, data: {}, responseOptions: { headers: { "content-type": "application/json" } } };
    });
    await deleteFile(orgId, key);
    expect(deleted).toEqual({ urls: [key] });
  });

  it("maps a missing blob to not_found and a provider error to unavailable", async () => {
    const key = `${orgId}/${randomUUID()}`;
    agent.get(storeOrigin).intercept({ path: `/${key}`, method: "GET" }).reply(404, "not found");
    expect(await code(openFile(orgId, key))).toBe("not_found");
    agent.get("https://vercel.com").intercept({ path: (p) => p.startsWith("/api/blob/"), method: "PUT" })
      .reply(403, { error: { code: "forbidden", message: "Access denied" } }, { headers: { "content-type": "application/json" } });
    expect(await code(saveFile(orgId, Buffer.from("x")))).toBe("unavailable");
  });
});
