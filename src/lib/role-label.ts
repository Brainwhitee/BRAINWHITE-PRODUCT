import type { Role } from "./rbac";

// Display names for roles. The stored enum and routes keep CANDIDATE; users see "Learner".
const ROLE_LABELS: Record<Role, string> = { OWNER: "Owner", MANAGER: "Manager", MENTOR: "Mentor", CANDIDATE: "Learner" };

export const roleLabel = (role: string): string => ROLE_LABELS[role as Role] ?? role;
