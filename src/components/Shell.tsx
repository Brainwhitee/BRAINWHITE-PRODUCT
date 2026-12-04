import React from "react";
import { cookies } from "next/headers";
import { isEmailConfigured } from "@/lib/config";
import { ShellClient } from "./ShellClient";
import { toShellUser, type ShellUser, type ShellUserSource } from "./shell-user";

export type { ShellUser };

// Server wrapper: reads the theme cookie (dark by default) so the first paint already has the right theme.
// The session user is mapped to display fields here so no secret columns reach the client bundle, and the
// client is told whether verification email can actually be sent (never the provider name).
export async function Shell({ user, children, wide }: { user: ShellUserSource; children: React.ReactNode; wide?: boolean }) {
  const theme = (await cookies()).get("bw-theme")?.value === "light" ? "light" : "dark";
  return (
    <ShellClient user={toShellUser(user)} wide={wide} theme={theme} emailConfigured={isEmailConfigured()}>
      {children}
    </ShellClient>
  );
}