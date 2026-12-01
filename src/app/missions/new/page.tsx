import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { Shell } from "@/components/Shell";
import { MissionEditor } from "@/components/missions/mission-editor";
import { loadEditorOptions } from "../options";

export default async function NewMission() {
  const me = await requirePermission("missions:manage");
  const o = await loadEditorOptions(me.orgId);

  return (
    <Shell user={me}>
      <div className="mb-6">
        <Link href="/missions" className="text-sm text-slate-500 hover:text-slate-950">Missions</Link>
        <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-950">New mission</h1>
        <p className="mt-0.5 text-sm text-slate-500">Saved as a draft. Nothing reaches a learner until it is published.</p>
      </div>
      {o.repos.length === 0 ? (
        <p className="text-sm text-slate-600">
          Connect a repository first. <Link href="/projects" className="font-medium text-slate-950 underline">Go to Codebase</Link>
        </p>
      ) : (
        <MissionEditor repos={o.repos} mentors={o.mentors} paths={o.paths} />
      )}
    </Shell>
  );
}
