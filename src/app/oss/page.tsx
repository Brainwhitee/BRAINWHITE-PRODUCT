import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isGithubOAuthConfigured, isOssModeEnabled } from "@/lib/config";
import { listIndexedPublicRepos } from "@/lib/domain/oss-explore";
import { Shell } from "@/components/Shell";
import { ActionForm, inputCls } from "@/components/ActionForm";
import { requestRepoFormAction } from "./actions";

// Per-request: the flag and the session are read at request time, never baked in at build.
export const dynamic = "force-dynamic";

export default async function OssLandingPage() {
  if (!isOssModeEnabled()) notFound();
  const me = await requireUser();
  const repos = await listIndexedPublicRepos(db);
  const linked = Boolean(me.githubUserId && me.githubTokenEnc);

  return (
    <Shell user={me}>
      <h1 className="text-xl font-semibold">Open source repositories</h1>
      <p className="mb-6 text-sm text-slate-500">Explore an indexed repository, ask questions about its code, then pick a starter issue.</p>

      <section className="mb-8 space-y-3">
        {repos.length === 0 ? (
          <p className="text-sm text-slate-500">No repositories have been indexed yet. Request one below.</p>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {repos.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <Link href={`/oss/${r.id}/explore`} className="font-medium hover:underline">{r.name}</Link>
                  {r.description && <p className="text-sm text-slate-500">{r.description}</p>}
                </div>
                <div className="flex shrink-0 gap-3 text-sm">
                  <Link href={`/oss/${r.id}/explore`} className="underline">Explore</Link>
                  <Link href={`/oss/${r.id}`} className="underline">Starter issues</Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">Request a repository</h2>
        {linked ? (
          <ActionForm action={requestRepoFormAction} submit="Request" className="flex max-w-xl flex-col gap-2">
            <label htmlFor="oss-repo" className="text-sm text-slate-500">Public GitHub repository, as owner/name</label>
            <input id="oss-repo" name="repo" required maxLength={140} className={inputCls} placeholder="owner/name" />
          </ActionForm>
        ) : isGithubOAuthConfigured() ? (
          <div className="space-y-2">
            <p className="text-sm text-slate-500">Connect your GitHub account first. Brainwhite checks the repository with your own GitHub access.</p>
            <a href={`/api/auth/github/start?mode=link&redirect=${encodeURIComponent("/oss")}`} className="inline-block rounded-md border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-900">
              Connect GitHub
            </a>
          </div>
        ) : (
          <p className="text-sm text-slate-500">GitHub sign-in is not configured on this server, so repositories cannot be requested yet.</p>
        )}
      </section>
    </Shell>
  );
}
