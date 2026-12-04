import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { del, get, put } from "@vercel/blob";
import { storageConfig } from "@/lib/config";

// Handout file storage behind one driver interface, chosen by storageConfig() (STORAGE_DRIVER).
// Files are never served directly: /api/handouts/[id] checks authz, then streams the bytes from here.
// Keys are "<orgId>/<uuid>"; the uuid makes them unguessable and the prefix keeps them org-scoped.

export { ALLOWED_EXT } from "@/lib/file-types";

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const STORAGE_NOT_CONFIGURED = "File storage is not configured";

export type StorageErrorCode = "not_configured" | "not_found" | "bad_key" | "unavailable";
export class StorageError extends Error {
  constructor(readonly code: StorageErrorCode, message: string) {
    super(message);
    this.name = "StorageError";
  }
}

export interface StorageDriver {
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<ReadableStream<Uint8Array>>;
  delete(key: string): Promise<void>;
}

const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

// Traversal + org guard used by every driver: exactly "<orgId>/<object>" with safe characters only.
function assertKey(orgId: string, key: string): void {
  const parts = key.split("/");
  if (!SEGMENT.test(orgId) || parts.length !== 2 || parts[0] !== orgId || !SEGMENT.test(parts[1])) {
    throw new StorageError("bad_key", "bad key");
  }
}

// Local disk, development and tests only (refused in production by storageConfig).
const ROOT = path.join(/*turbopackIgnore: true*/ process.cwd(), "storage");
function localPath(key: string): string {
  const full = path.resolve(ROOT, key);
  // ROOT + separator: a bare prefix check would accept sibling dirs such as "storage-evil"
  if (!full.startsWith(ROOT + path.sep)) throw new StorageError("bad_key", "bad key");
  return full;
}
const isMissing = (e: unknown) => e instanceof Error && "code" in e && e.code === "ENOENT";

export const localDriver: StorageDriver = {
  async put(key, bytes) {
    const full = localPath(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, bytes);
  },
  async get(key) {
    let bytes: Buffer;
    try {
      bytes = await fs.readFile(localPath(key));
    } catch (e) {
      if (isMissing(e)) throw new StorageError("not_found", "File not found");
      throw e;
    }
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(bytes));
        controller.close();
      },
    });
  },
  async delete(key) {
    await fs.rm(localPath(key), { force: true });
  },
};

// Vercel Blob with private access: objects need the store's read-write token, there is no public URL,
// and the route streams them server-side.
export function vercelBlobDriver(token: string): StorageDriver {
  const unavailable = (op: string, e: unknown) => {
    console.error(`[storage] vercel-blob ${op} failed:`, e instanceof Error ? e.message : "unknown error");
    return new StorageError("unavailable", "File storage is temporarily unavailable");
  };
  return {
    async put(key, bytes) {
      try {
        await put(key, bytes, {
          access: "private", token, addRandomSuffix: false, allowOverwrite: false, contentType: "application/octet-stream",
        });
      } catch (e) {
        throw unavailable("put", e);
      }
    },
    async get(key) {
      let res: Awaited<ReturnType<typeof get>>;
      try {
        res = await get(key, { access: "private", token });
      } catch (e) {
        throw unavailable("get", e);
      }
      if (!res || res.statusCode !== 200) throw new StorageError("not_found", "File not found");
      return res.stream;
    },
    async delete(key) {
      try {
        await del(key, { token });
      } catch (e) {
        throw unavailable("delete", e);
      }
    },
  };
}

function driver(): StorageDriver {
  const cfg = storageConfig();
  if (!cfg.ok) {
    console.error(`[storage] not configured: ${cfg.reason}`);
    throw new StorageError("not_configured", STORAGE_NOT_CONFIGURED);
  }
  return cfg.driver === "local" ? localDriver : vercelBlobDriver(cfg.token);
}

export async function saveFile(orgId: string, bytes: Buffer): Promise<string> {
  const key = `${orgId}/${randomUUID()}`;
  assertKey(orgId, key);
  await driver().put(key, bytes);
  return key;
}

export async function openFile(orgId: string, key: string): Promise<ReadableStream<Uint8Array>> {
  assertKey(orgId, key);
  return driver().get(key);
}

export async function deleteFile(orgId: string, key: string): Promise<void> {
  assertKey(orgId, key);
  await driver().delete(key);
}

// Compatibility for callers that read an already validated local key. New code should use openFile,
// which also binds the key to the owning org and works with remote drivers.
export async function readFile(key: string): Promise<Buffer> {
  const [orgId] = key.split("/");
  assertKey(orgId, key);
  return fs.readFile(localPath(key));
}