import { describe, expect, it } from "vitest";
import { githubRepoPath, parseGithubRepo } from "./github-repo";

describe("parseGithubRepo / githubRepoPath", () => {
  it.each(["octo/hello", "a/b", "my-org/my_repo.js", "o.r.g/.github", "x/y..z"])("accepts %s", (loc) => {
    expect(parseGithubRepo(loc)).not.toBeNull();
    expect(githubRepoPath(loc)).toBe(loc);
  });

  it.each([
    "", "octo", "octo/", "/hello", "octo/hello/extra", "./hello", "../hello", "octo/.", "octo/..", "../..",
    "../../orgs/x", "octo/../user", "octo/hello?x=1", "octo/hello#frag", "octo/he llo", "octo\\hello",
    "octo/%2e%2e", "octo%2fhello", "octo/hello\n", " octo/hello", "ocдля/x", "octo/hello/../..", "a".repeat(201) + "/b",
  ])("rejects %j", (loc) => {
    expect(parseGithubRepo(loc)).toBeNull();
    expect(githubRepoPath(loc)).toBeNull();
  });
});