import Link from "next/link";
import { notFound } from "next/navigation";
import type { ContributionStatus } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { isOssModeEnabled } from "@/lib/config";
import { Shell } from "@/components/Shell";
import { ActionForm, btnCls, inputCls } from "@/components/ActionForm";
import { linkPullRequestAction, openSandboxAction, startContributionAction } from "../actions";
import { loadOssRepoPage } from "../load";

const STATUS_TEXT: Record<ContributionStatus, string> = {
  EXPLORING: "Exploring",
  SANDBOX_OPENED: "Sandbox opened",
  PR_OPENED: "Pull request open",
  MERGED: "Merged",
  CLOSED: "Closed",
};
const linkBtn = "rounded-md border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer";

export default async function OssRepoPage({ params }: { params: Promise<{ repoId: string }> }) {
  if (!isOssModeEnabled()) notFound();
  const me = await requireUser();
  const { repoId } = await params;
  const data = await loadOssRepoPage(me, repoId);
  if (!data) notFound();
  const { contributions, issues, issuesError, devcontainer } = data;
  const loc = { owner: data.owner, name: data.name };
  const started = new Set(contributions.map((c) => c.issueNumber));

  return (
    <Shell user={me}>
      <h1 className="text-xl font-semibold">{loc.owner}/{loc.name}</h1>
      <p className="mb-6 text-sm text-slate-500">
        Pick a starter issue, work on it in a sandbox, then link your pull request.{" "}
        <Link href={`/oss/${repoId}/explore`} className="underline">Explore the code</Link>
      </p>

      {contributions.length > 0 && (
        <section className="mb-8 space-y-3">
          <h2 className="font-medium">Your contributions</h2>
          {contributions.map((c) => (
            <div key={c.id} className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <a className="font-medium hover:underline" href={`https://github.com/${loc.owner}/${loc.name}/issues/${c.issueNumber}`} target="_blank" rel="noopener noreferrer">
                  #{c.issueNumber} {c.issueTitle}
                </a>
                <span className="text-sm text-slate-500">{STATUS_TEXT[c.status]}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <form action={openSandboxAction}>
                  <input type="hidden" name="contributionId" value={c.id} />
                  <input type="hidden" name="target" value="codespaces" />
                  <button className={btnCls}>Open in Codespaces</button>
                </form>
                <form action={openSandboxAction}>
                  <input type="hidden" name="contributionId" value={c.id} />
                  <input type="hidden" name="target" value="githubdev" />
                  <button className={linkBtn}>Open in github.dev</button>
                </form>
              </div>
              <p className="text-sm text-slate-500">
                {devcontainer === false && "This repository has no devcontainer, so Codespaces starts a default image and you may need to install dependencies yourself. "}
                Use github.dev for documentation fixes that need no build or tests.
              </p>
              {c.prUrl ? (
                <p className="text-sm">
                  Pull request: <a className="underline" href={c.prUrl} target="_blank" rel="noopener noreferrer">#{c.prNumber}</a>
                </p>
              ) : (
                <ActionForm action={linkPullRequestAction} submit="Link my pull request" className="flex flex-col gap-2 sm:flex-row">
                  <input type="hidden" name="repoId" value={repoId} />
                  <input type="hidden" name="contributionId" value={c.id} />
                  <input name="prUrl" required maxLength={300} className={inputCls} placeholder={`https://github.com/${loc.owner}/${loc.name}/pull/123`} />
                </ActionForm>
              )}
            </div>
          ))}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-medium">Starter issues</h2>
        {issuesError && <p className="text-sm text-slate-500">{issuesError}</p>}
        {!issuesError && issues.length === 0 && (
          <p className="text-sm text-slate-500">No open issues labelled &quot;good first issue&quot; or &quot;help wanted&quot; right now.</p>
        )}
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {issues.map((i) => (
            <li key={i.number} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <a className="text-sm hover:underline" href={i.url} target="_blank" rel="noopener noreferrer">
                #{i.number} {i.title}
              </a>
              {started.has(i.number) ? (
                <span className="text-sm text-slate-500">Started</span>
              ) : (
                <ActionForm action={startContributionAction} submit="Start" className="shrink-0">
                  <input type="hidden" name="repoId" value={repoId} />
                  <input type="hidden" name="issueNumber" value={i.number} />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      </section>
    </Shell>
  );
}
