import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isOssModeEnabled } from "@/lib/config";
import { readablePublicRepo } from "@/lib/domain/oss-explore";
import { Shell } from "@/components/Shell";
import { GraphExplorer } from "@/components/GraphExplorer";
import { TreeMap } from "@/components/TreeMap";
import { OssChat } from "./OssChat";

export default async function OssExplorePage({ params, searchParams }: { params: Promise<{ repoId: string }>; searchParams: Promise<{ view?: string }> }) {
  if (!isOssModeEnabled()) notFound();
  const me = await requireUser();
  const { repoId } = await params;
  const { view } = await searchParams;
  const repo = await readablePublicRepo(db, me, repoId);
  if (!repo) notFound();
  const mode = view === "drill" ? "drill" : "tree";
  const tab = (active: boolean) => `rounded-full px-3 py-1 text-sm ${active ? "pill-on" : "border bg-white text-slate-600 hover:bg-slate-100"}`;
  const source = `https://github.com/${repo.location}${repo.commit ? `/tree/${repo.commit}` : ""}`;

  return (
    <Shell user={me} wide>
      <p className="text-xs text-slate-500"><Link href="/oss" className="underline">Open source</Link> / {repo.name}</p>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{repo.name}</h1>
          <p className="text-sm text-slate-500">
            Folders, files and functions of the indexed code{repo.commit ? ` at commit ${repo.commit.slice(0, 7)}` : ""}. Source and licence:{" "}
            <a href={source} target="_blank" rel="noopener noreferrer" className="underline">github.com/{repo.location}</a>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/oss/${repo.id}/explore`} className={tab(mode === "tree")}>Tree</Link>
          <Link href={`/oss/${repo.id}/explore?view=drill`} className={tab(mode === "drill")}>Drill-down</Link>
          <Link href={`/oss/${repo.id}`} className="text-sm underline">Starter issues</Link>
        </div>
      </div>
      {mode === "drill" ? <GraphExplorer repoId={repo.id} apiBase="/api/oss" /> : <TreeMap repoId={repo.id} repoName={repo.name} height={640} apiBase="/api/oss" />}
      <OssChat repoId={repo.id} />
    </Shell>
  );
}
