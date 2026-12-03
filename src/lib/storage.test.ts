import { describe, it, expect, afterAll } from "vitest";
import fs from "fs/promises";
import path from "path";
import { readFile, saveFile } from "./storage";

const ROOT = path.join(process.cwd(), "storage");
const sibling = path.join(process.cwd(), "storage-evil");
const orgId = `storage-test-${Date.now()}`;

afterAll(async () => {
  await fs.rm(sibling, { recursive: true, force: true });
  await fs.rm(path.join(ROOT, orgId), { recursive: true, force: true });
});

describe("storage key resolution", () => {
  it("reads back a file it saved", async () => {
    const key = await saveFile(orgId, Buffer.from("hello"));
    expect((await readFile(key)).toString()).toBe("hello");
  });

  it("rejects a key that escapes into a sibling directory sharing the ROOT prefix", async () => {
    // storage-evil/... resolves to "<cwd>/storage-evil/x", which starts with "<cwd>/storage" as a plain string
    await fs.mkdir(sibling, { recursive: true });
    await fs.writeFile(path.join(sibling, "x"), "secret");
    await expect(readFile("../storage-evil/x")).rejects.toThrow("bad key");
  });

  it.each(["../package.json", "..", "", "/etc/passwd"])("rejects traversal key %j", async (key) => {
    await expect(readFile(key)).rejects.toThrow("bad key");
  });
});
