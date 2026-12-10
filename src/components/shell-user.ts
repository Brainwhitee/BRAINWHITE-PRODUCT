// The app shell is a client component, so everything it receives is serialised into the RSC payload
// and readable by whoever is signed in. Only display fields cross that boundary: never pass a raw
// Prisma User/Organisation row (passwordHash, githubTokenEnc, githubWebhookSecretEnc, ...).

export interface ShellUser {
  name: string;
  role: string;
  email: string;
  emailVerified: boolean;
  githubUsername: string | null;
  org: { name: string };
}

// Structural subset of the session user (User with org included) that the mapper reads.
export interface ShellUserSource {
  name: string;
  role: string;
  email: string;
  emailVerifiedAt: Date | null;
  githubUsername: string | null;
  org: { name: string };
}

export function toShellUser(u: ShellUserSource): ShellUser {
  return {
    name: u.name,
    role: u.role,
    email: u.email,
    emailVerified: u.emailVerifiedAt !== null,
    githubUsername: u.githubUsername,
    org: { name: u.org.name },
  };
}
