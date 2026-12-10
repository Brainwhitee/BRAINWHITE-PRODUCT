import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import path from "path";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { saveFile } from "@/lib/storage";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { GET } from "./route";
import { deleteHandout, uploadHandout } from "@/app/paths/actions";

const createdOrgs: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const BYTES = Buffer.from("handout body");

async function makeOrg() {
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `hs-${stamp()}` } });
  createdOrgs.push(org.id);
  const lp = await testDb.learningPath.create({ data: { orgId: org.id, title: "Path", createdBy: "x" } });
  return { org, lp };
}
async function login(orgId: string, role: string) {
  const user = await testDb.user.create({ data: { orgId, name: role, email: `${role}-${stamp()}@example.com`, role } });
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}
async function storeHandout(orgId: string, pathId: string) {
  return testDb.handout.create({ data: { orgId, pathId, filename: "notes.txt", mime: "text/plain", size: BYTES.length, storageKey: await saveFile(orgId, BYTES) } });
}
const fetchHandout = (id: string) => GET(new Request(`http://localhost:3000/api/handouts/${id}`), { params: Promise.resolve({ id }) });
function uploadForm(pathId: string) {
  const fd = new FormData();
  fd.set("pathId", pathId);
  fd.set("file", new File([BYTES], "notes.txt", { type: "text/plain" }));
  return fd;
}
const noBlobProduction = () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("STORAGE_DRIVER", "");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
};

beforeEach(() => {
  sessionToken = undefined;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  const ids = createdOrgs.splice(0);
  if (!ids.length) return;
  await testDb.organisation.deleteMany({ where: { id: { in: ids } } });
  await Promise.all(ids.map((id) => fs.rm(path.join(process.cwd(), "storage", id), { recursive: true, force: true })));
});

describe("GET /api/handouts/[id] with the storage driver", () => {
  it("streams the stored bytes to an org member", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "MENTOR");
    const h = await storeHandout(org.id, lp.id);
    const res = await fetchHandout(h.id);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(BYTES)).toBe(true);
  });

  it("returns 401 without a session", async () => {
    const { org, lp } = await makeOrg();
    const h = await storeHandout(org.id, lp.id);
    expect((await fetchHandout(h.id)).status).toBe(401);
  });

  it("returns 404 for a handout in another org", async () => {
    const a = await makeOrg();
    const b = await makeOrg();
    const h = await storeHandout(a.org.id, a.lp.id);
    await login(b.org.id, "OWNER");
    expect((await fetchHandout(h.id)).status).toBe(404);
  });

  it("returns 403 to a candidate without an assignment on the path", async () => {
    const { org, lp } = await makeOrg();
    const h = await storeHandout(org.id, lp.id);
    await login(org.id, "CANDIDATE");
    expect((await fetchHandout(h.id)).status).toBe(403);
  });

  it("returns 404 when the row's key points outside its org prefix", async () => {
    const a = await makeOrg();
    const b = await makeOrg();
    const h = await testDb.handout.create({
      data: { orgId: a.org.id, pathId: a.lp.id, filename: "x.txt", mime: "text/plain", size: 1, storageKey: await saveFile(b.org.id, BYTES) },
    });
    await login(a.org.id, "MANAGER");
    expect((await fetchHandout(h.id)).status).toBe(404);
  });

  it("returns 503 'File storage is not configured' in production without a Blob token", async () => {
    const { org, lp } = await makeOrg();
    const h = await storeHandout(org.id, lp.id);
    await login(org.id, "MANAGER");
    noBlobProduction();
    const res = await fetchHandout(h.id);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("File storage is not configured");
  });
});

describe("uploadHandout / deleteHandout", () => {
  it("persists the row and the object, and deleting removes both", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "MANAGER");
    expect(await uploadHandout({}, uploadForm(lp.id))).toBeUndefined();
    const saved = await testDb.handout.findFirstOrThrow({ where: { pathId: lp.id } });
    expect(saved.storageKey.startsWith(`${org.id}/`)).toBe(true);
    const file = path.join(process.cwd(), "storage", saved.storageKey);
    expect((await fs.readFile(file)).equals(BYTES)).toBe(true);

    const fd = new FormData();
    fd.set("id", saved.id);
    await deleteHandout(fd);
    expect(await testDb.handout.count({ where: { id: saved.id } })).toBe(0);
    await expect(fs.access(file)).rejects.toThrow();
  });

  it("shows 'File storage is not configured' in production without a Blob token and saves nothing", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "OWNER");
    noBlobProduction();
    expect(await uploadHandout({}, uploadForm(lp.id))).toEqual({ error: "File storage is not configured" });
    expect(await testDb.handout.count({ where: { pathId: lp.id } })).toBe(0);
  });

  it("refuses a candidate", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "CANDIDATE");
    await expect(uploadHandout({}, uploadForm(lp.id))).rejects.toThrow();
    expect(await testDb.handout.count({ where: { pathId: lp.id } })).toBe(0);
  });
});
