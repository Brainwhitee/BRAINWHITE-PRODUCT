// Copy for the "verify your email" banner. Pure so it can be unit-tested and used from client components.
// `emailConfigured` is derived on the server; the banner must never claim a link was sent when no email can be sent.

export const EMAIL_NOT_CONFIGURED_MESSAGE = "Email is not configured for this workspace. Ask your administrator.";

export type VerificationBannerCopy = { title: string; body: string; canResend: boolean };

export function verificationBannerCopy(input: { email?: string; emailConfigured: boolean }): VerificationBannerCopy {
  const address = input.email?.trim() || "your email address";
  if (!input.emailConfigured) {
    return {
      title: "Your email address is not verified",
      body: `We could not send a verification link to ${address}. ${EMAIL_NOT_CONFIGURED_MESSAGE}`,
      canResend: false,
    };
  }
  return {
    title: "Verify your email address",
    body: `We sent a verification link to ${address}. Check your inbox and spam folder to confirm your address.`,
    canResend: true,
  };
}
