import { Suspense } from "react";
import { getUser, homeFor } from "@/lib/auth";
import { isEmailConfigured } from "@/lib/config";
import { VerifyEmailClient } from "./VerifyEmailClient";

// Server wrapper: the client view needs to know who is looking (signed in? already verified?) and whether a
// new link can actually be sent, so every state it shows is true for this visitor.
export default async function VerifyEmailPage() {
  const user = await getUser();
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-white text-black dark:bg-[#050505] dark:text-white">Loading...</div>}>
      <VerifyEmailClient
        signedIn={!!user}
        alreadyVerified={!!user?.emailVerifiedAt}
        emailConfigured={isEmailConfigured()}
        home={user ? homeFor(user.role) : "/login"}
      />
    </Suspense>
  );
}
