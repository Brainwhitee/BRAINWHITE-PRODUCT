"use client";

import { useId, useState } from "react";
import { Lock, Search } from "lucide-react";
import { inputCls } from "@/components/form-styles";
import type { InstallationRepo } from "@/lib/domain/github-repos";

// Fields for addRepository when the org has a GitHub App installation: pick a repo instead of typing
// owner/name. The server re-verifies the choice against the installation.
export function RepoPicker({ repos }: { repos: InstallationRepo[] }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<InstallationRepo | null>(null);
  const [projectName, setProjectName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [branch, setBranch] = useState("");
  const listId = useId();

  const q = query.trim().toLowerCase();
  const visible = q ? repos.filter((r) => r.fullName.toLowerCase().includes(q)) : repos;

  function choose(repo: InstallationRepo) {
    setSelected(repo);
    setBranch(repo.defaultBranch);
    if (!nameEdited) setProjectName(repo.name);
  }

  return (
    <div className="space-y-3">
      <input type="hidden" name="source" value="github" />
      <input type="hidden" name="location" value={selected?.fullName ?? ""} />

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${repos.length} ${repos.length === 1 ? "repository" : "repositories"}`}
          aria-controls={listId}
          aria-label="Search repositories"
          className={inputCls + " pl-8"}
        />
      </div>

      <fieldset>
        <legend className="sr-only">Repository</legend>
        <div id={listId} className="max-h-64 overflow-y-auto rounded-md border border-slate-200 divide-y divide-slate-100">
          {visible.length === 0 ? (
            <p className="px-3 py-4 text-xs text-slate-500">No repositories match &quot;{query}&quot;.</p>
          ) : (
            visible.map((r) => (
              <label
                key={r.fullName}
                className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm focus-within:bg-slate-50 hover:bg-slate-50 ${
                  selected?.fullName === r.fullName ? "bg-slate-50" : ""
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <input
                    type="radio"
                    name="repoChoice"
                    value={r.fullName}
                    checked={selected?.fullName === r.fullName}
                    onChange={() => choose(r)}
                    required={!selected}
                    className="accent-slate-900"
                  />
                  <span className="truncate text-slate-900">{r.fullName}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-xs text-slate-500">
                  {r.private && <Lock className="size-3" aria-label="Private" />}
                  {r.defaultBranch}
                </span>
              </label>
            ))
          )}
        </div>
      </fieldset>

      <div className="flex flex-col gap-2.5 sm:flex-row">
        <label className="flex-1 text-xs text-slate-500">
          Project name
          <input
            name="projectName"
            value={projectName}
            onChange={(e) => {
              setProjectName(e.target.value);
              setNameEdited(true);
            }}
            placeholder="Defaults to the repository name"
            className={inputCls + " mt-1"}
            required
          />
        </label>
        <label className="text-xs text-slate-500 sm:w-40">
          Branch
          <input
            name="branch"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="main"
            className={inputCls + " mt-1"}
          />
        </label>
      </div>
    </div>
  );
}
