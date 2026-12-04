"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { CheckCircle, AlertCircle, Loader2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EMAIL_NOT_CONFIGURED_MESSAGE } from "@/lib/verification-banner";

type Status = "verifying" | "verified" | "already" | "failed";

const failureText = (code: string | null) =>
  code === "missing_token"
    ? "This page needs the link from your verification email."
    : "This verification link is invalid or has expired.";

export function VerifyEmailClient({
  signedIn,
  alreadyVerified,
  emailConfigured,
  home,
}: {
  signedIn: boolean;
  alreadyVerified: boolean;
  emailConfigured: boolean;
  home: string;
}) {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<Status>("verifying");
  const [failure, setFailure] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const started = useRef(false); // tokens are single-use: never submit the same one twice (React strict mode)

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = searchParams.get("token");
    const fail = (code: string | null) => {
      setFailure(failureText(code));
      setStatus("failed");
    };

    // ?verified=true is set by the API after a successful click. For a signed-in visitor the server's
    // record is the source of truth, so a hand-typed flag cannot show a false success.
    if (searchParams.get("verified") === "true") {
      if (!signedIn || alreadyVerified) setStatus("verified");
      else fail(null);
      return;
    }
    if (!token) {
      if (alreadyVerified) setStatus("already");
      else fail(searchParams.get("error") ?? "missing_token");
      return;
    }
    fetch(`/api/auth/verify-email?token=${encodeURIComponent(token)}`, { headers: { Accept: "application/json" } })
      .then(async (res) => {
        const data: { error?: string } = await res.json();
        if (res.ok && !data.error) setStatus("verified");
        else if (alreadyVerified) setStatus("already");
        else fail(data.error ?? null);
      })
      .catch(() => fail(null));
  }, [searchParams, signedIn, alreadyVerified]);

  const resend = async () => {
    setResending(true);
    setResendMessage(null);
    try {
      const res = await fetch("/api/auth/resend-verification", { method: "POST" });
      const data: { error?: string } = await res.json();
      setResendMessage(data.error ?? "A new verification link is on its way. Check your inbox.");
    } catch {
      setResendMessage("Could not request a new link. Try again.");
    } finally {
      setResending(false);
    }
  };

  if (status === "verifying") {
    return (
      <section className="min-h-screen bg-white text-black dark:bg-[#050505] dark:text-white flex items-center justify-center p-6">
        <div className="text-center" role="status">
          <Loader2 className="w-8 h-8 animate-spin mx-auto text-slate-500" aria-hidden />
          <p className="mt-4 text-base text-slate-500">Verifying your email...</p>
        </div>
      </section>
    );
  }

  const ok = status !== "failed";
  const Icon = ok ? CheckCircle : AlertCircle;

  return (
    <section className="min-h-screen bg-white p-6 text-black antialiased dark:bg-[#050505] dark:text-white flex items-center justify-center">
      <div className="w-full max-w-md rounded-md border border-black/10 px-6 py-10 text-center dark:border-white/10 sm:px-10">
        <Icon className="w-10 h-10 mx-auto text-slate-950 dark:text-white" aria-hidden />

        {status === "verified" && (
          <>
            <h1 className="mt-4 text-2xl font-medium tracking-tight">Email verified</h1>
            <p className="mt-2 text-slate-500">
              {signedIn ? "Your email address is confirmed." : "Your email address is confirmed. Sign in to continue."}
            </p>
            <Link className={buttonVariants({ className: "mt-8" })} href={home}>{signedIn ? "Continue" : "Sign in"}</Link>
          </>
        )}

        {status === "already" && (
          <>
            <h1 className="mt-4 text-2xl font-medium tracking-tight">Email already verified</h1>
            <p className="mt-2 text-slate-500">Your email address was already confirmed. There is nothing else to do.</p>
            <Link className={buttonVariants({ className: "mt-8" })} href={home}>Continue</Link>
          </>
        )}

        {status === "failed" && (
          <>
            <h1 className="mt-4 text-2xl font-medium tracking-tight">Verification failed</h1>
            <p className="mt-2 text-slate-500">{failure}</p>
            {!signedIn && (
              <>
                <p className="mt-2 text-slate-500">Sign in to request a new link.</p>
                <Link className={buttonVariants({ className: "mt-8" })} href="/login">Sign in</Link>
              </>
            )}
            {signedIn && !emailConfigured && <p className="mt-2 text-slate-500">{EMAIL_NOT_CONFIGURED_MESSAGE}</p>}
            {signedIn && emailConfigured && (
              <>
                <Button variant="outline" className="mt-8" onClick={resend} isLoading={resending}>
                  {resending ? "Sending..." : "Send a new verification link"}
                </Button>
                <p className="mt-3 min-h-5 text-sm text-slate-500" role="status" aria-live="polite">{resendMessage}</p>
              </>
            )}
            {signedIn && (
              <p className="mt-8 text-sm">
                <Link href={home} className="underline underline-offset-2 text-slate-500 hover:text-slate-950 dark:hover:text-white">
                  Back to the app
                </Link>
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
