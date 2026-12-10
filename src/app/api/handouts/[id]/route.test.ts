import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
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
import { uploadHandout } from "@/app/paths/actions";

const createdOrgs: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const HTML = Buffer.from("<html><script>fetch('/api/me')</script></html>");

async function makeOrg() {
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `ho-${stamp()}` } });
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
async function storeHandout(orgId: string, pathId: string, filename: string, mime: string, bytes: Buffer) {
  return testDb.handout.create({ data: { orgId, pathId, filename, mime, size: bytes.length, storageKey: await saveFile(orgId, bytes) } });
}
const fetchHandout = (id: string) => GET(new Request(`http://localhost:3000/api/handouts/${id}`), { params: Promise.resolve({ id }) });
function uploadForm(pathId: string, file: File) {
  const fd = new FormData();
  fd.set("pathId", pathId);
  fd.set("file", file);
  return fd;
}

beforeEach(() => {
  sessionToken = undefined;
});
afterEach(async () => {
  const ids = createdOrgs.splice(0);
  if (!ids.length) return;
  await testDb.organisation.deleteMany({ where: { id: { in: ids } } });
  await Promise.all(ids.map((id) => fs.rm(path.join(process.cwd(), "storage", id), { recursive: true, force: true })));
});

describe("GET /api/handouts/[id]", () => {
  it("never serves a stored client-declared text/html type: plain text, nosniff, sandboxed", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "MANAGER");
    const h = await storeHandout(org.id, lp.id, "notes.txt", "text/html", HTML);
    const res = await fetchHandout(h.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("serves a file type outside the inline set as an attachment", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "MANAGER");
    const h = await storeHandout(org.id, lp.id, "deck.html", "text/html", HTML);
    const res = await fetchHandout(h.id);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("serves a PDF inline with its server-derived type", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "MENTOR");
    const h = await storeHandout(org.id, lp.id, "guide.pdf", "application/pdf", PDF);
    const res = await fetchHandout(h.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(Buffer.from(await res.arrayBuffer()).equals(PDF)).toBe(true);
  });

  it("returns 401 without a session", async () => {
    const { org, lp } = await makeOrg();
    const h = await storeHandout(org.id, lp.id, "guide.pdf", "application/pdf", PDF);
    expect((await fetchHandout(h.id)).status).toBe(401);
  });

  it("returns 404 for a handout in another org", async () => {
    const a = await makeOrg();
    const b = await makeOrg();
    const h = await storeHandout(a.org.id, a.lp.id, "guide.pdf", "application/pdf", PDF);
    await login(b.org.id, "OWNER");
    expect((await fetchHandout(h.id)).status).toBe(404);
  });

  it("returns 403 to a candidate without an assignment on the path", async () => {
    const { org, lp } = await makeOrg();
    const h = await storeHandout(org.id, lp.id, "guide.pdf", "application/pdf", PDF);
    await login(org.id, "CANDIDATE");
    expect((await fetchHandout(h.id)).status).toBe(403);
  });
});

describe("uploadHandout", () => {
  it("stores the server-derived type, ignoring the client-declared one", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "MANAGER");
    const res = await uploadHandout({}, uploadForm(lp.id, new File([HTML], "notes.txt", { type: "text/html" })));
    expect(res).toBeUndefined();
    const saved = await testDb.handout.findFirstOrThrow({ where: { pathId: lp.id } });
    expect(saved.mime).toBe("text/plain");
  });

  it("stores a real PDF as application/pdf", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "OWNER");
    await uploadHandout({}, uploadForm(lp.id, new File([PDF], "guide.pdf", { type: "application/octet-stream" })));
    const saved = await testDb.handout.findFirstOrThrow({ where: { pathId: lp.id } });
    expect(saved.mime).toBe("application/pdf");
  });

  it("rejects content that does not match its extension", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "MANAGER");
    const res = await uploadHandout({}, uploadForm(lp.id, new File([HTML], "guide.pdf", { type: "application/pdf" })));
    expect(res?.error).toMatch(/does not match/);
    expect(await testDb.handout.count({ where: { pathId: lp.id } })).toBe(0);
  });

  it("rejects a disallowed extension", async () => {
    const { org, lp } = await makeOrg();
    await login(org.id, "MANAGER");
    const res = await uploadHandout({}, uploadForm(lp.id, new File([HTML], "x.html", { type: "text/html" })));
    expect(res?.error).toMatch(/Allowed types/);
    expect(await testDb.handout.count({ where: { pathId: lp.id } })).toBe(0);
  });

  it("refuses a candidate and an unauthenticated caller", async () => {
    const { org, lp } = await makeOrg();
    const file = new File([PDF], "guide.pdf");
    await expect(uploadHandout({}, uploadForm(lp.id, file))).rejects.toThrow();
    await login(org.id, "CANDIDATE");
    await expect(uploadHandout({}, uploadForm(lp.id, file))).rejects.toThrow();
    expect(await testDb.handout.count({ where: { pathId: lp.id } })).toBe(0);
  });

  it("refuses uploading to another org's path", async () => {
    const a = await makeOrg();
    const b = await makeOrg();
    await login(b.org.id, "MANAGER");
    await expect(uploadHandout({}, uploadForm(a.lp.id, new File([PDF], "guide.pdf")))).rejects.toThrow("Path not found");
    expect(await testDb.handout.count({ where: { pathId: a.lp.id } })).toBe(0);
  });
});
