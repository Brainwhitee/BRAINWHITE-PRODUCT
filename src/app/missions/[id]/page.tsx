import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/rbac";
import { getMission, listVersions, parseAcceptance } from "@/lib/domain/missions";
import { Shell } from "@/components/Shell";
import { MissionEditor } from "@/components/missions/mission-editor";
import { MissionLifecycle } from "@/components/missions/mission-lifecycle";
import { loadEditorOptions } from "../options";

export default async function MissionPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePermission("missions:view");
  const { id } = await params;
  const r = await getMission(db, me, id);
  if (!r.ok) notFound();
  const m = r.value;
  const acceptance = parseAcceptance(m.taskAcceptance);
  const editable = m.status === "DRAFT" && can(me.role, "missions:manage");
  const versions = await listVersions(db, me, m.lineageId);
  const [repo, mentor] = await Promise.all([
    db.repository.findFirst({ where: { id: m.repoId, orgId: me.orgId }, select: { name: true } }),
    db.user.findFirst({ where: { id: m.mentorId, orgId: me.orgId }, select: { name: true } }),
  ]);

  return (
    <Shell user={me}>
      <div className="mb-6">
        <Link href="/missions" className="text-sm text-slate-500 hover:text-slate-950">Missions</Link>
        <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-950">{m.title}</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Version {m.version} · {m.status.toLowerCase()} · {repo?.name ?? "unknown repository"} · mentor {mentor?.name ?? "unknown"}
          {m.sourceSha ? ` · source ${m.sourceSha.slice(0, 7)}` : ""}
        </p>
      </div>

      {editable ? (
        <MissionEditor
          mission={{
            id: m.id, title: m.title, repoId: m.repoId, pathId: m.pathId, mentorId: m.mentorId, taskTitle: m.taskTitle,
            taskDescription: m.taskDescription, taskAcceptance: acceptance, criteria: m.criteria.map((c) => ({ text: c.text, required: c.required })),
          }}
          {...(await loadEditorOptions(me.orgId))}
        />
      ) : (
        <div className="max-w-2xl space-y-6">
          <section>
            <h2 className="text-base font-semibold text-slate-950">{m.taskTitle}</h2>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{m.taskDescription || "No description."}</p>
            {acceptance.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">{acceptance.map((a, i) => <li key={i}>{a}</li>)}</ul>
            )}
          </section>
          <section>
            <h2 className="text-base font-semibold text-slate-950">Mentor rubric</h2>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">
              {m.criteria.map((c) => <li key={c.id}>{c.text}{c.required ? "" : " (optional)"}</li>)}
            </ul>
          </section>
          <p className="text-sm text-slate-500">A {m.status.toLowerCase()} version cannot be edited.</p>
        </div>
      )}

      {can(me.role, "missions:manage") && <MissionLifecycle id={m.id} status={m.status} />}

      {versions.length > 1 && (
        <section className="mt-8 max-w-2xl">
          <h2 className="text-base font-semibold text-slate-950">Versions</h2>
          <ul className="mt-1 space-y-1 text-sm">
            {versions.map((v) => (
              <li key={v.id}>
                {v.id === m.id ? (
                  <span className="text-slate-950">Version {v.version} · {v.status.toLowerCase()} (this page)</span>
                ) : (
                  <Link href={`/missions/${v.id}`} className="text-slate-700 underline">Version {v.version} · {v.status.toLowerCase()}</Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Shell>
  );
}
