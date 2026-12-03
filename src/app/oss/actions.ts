"use server";

import { db } from "@/lib/db";
import { getUser } from "@/lib/auth";
import { requestPublicRepoTx } from "@/lib/domain/oss-repo";

export type PublicRepoRequestState =
  | { ok: true; repositoryId: string; queued: boolean; message: string }
  | { ok: false; error: string };

// OSS mode entry point: add a public GitHub repo ("owner/name") to the shared index. Session, flag, GitHub link,
// validation, quotas and audit are all enforced server-side in requestPublicRepoTx.
export async function requestPublicRepo(ownerName: unknown): Promise<PublicRepoRequestState> {
  const result = await requestPublicRepoTx(db, await getUser(), ownerName);
  if (!result.ok) return { ok: false, error: result.error };
  const { repositoryId, created, jobStatus } = result.data;
  const queued = jobStatus === "QUEUED" || jobStatus === "RUNNING";
  const message = created
    ? "Repository added. Indexing is queued."
    : queued
      ? "This repository is already shared. Indexing is queued."
      : "This repository is already shared.";
  return { ok: true, repositoryId, queued, message };
}
