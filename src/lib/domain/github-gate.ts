import { isGithubOAuthConfigured } from "@/lib/config";

type GateUser = { role: string; githubUserId: string | null };

// A candidate is sent to /connect-github before the learning screens only when linking can actually
// succeed. GitHub is needed for PR attribution, not for reading lessons, so when GitHub sign-in is not
// configured on this deployment the candidate proceeds instead of hitting a page with no way forward.
// Role and org checks are unchanged: this only decides where an already authenticated candidate lands.
export function mustLinkGithubFirst(user: GateUser): boolean {
  return user.role === "CANDIDATE" && !user.githubUserId && isGithubOAuthConfigured();
}

// Where a new candidate lands right after accepting an invite.
export function candidateLandingPath(): "/connect-github" | "/learn" {
  return isGithubOAuthConfigured() ? "/connect-github" : "/learn";
}
