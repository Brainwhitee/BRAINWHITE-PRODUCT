export type DemoRequestInput = {
  name: string;
  email: string;
  company: string;
  teamSize: string;
  techStack: string;
  notes: string;
};

export type DemoRequestResult = { ok: true } | { ok: false; error: string };

const GENERIC_ERROR = "We could not send your request. Please try again later.";

// Maps the form fields onto the /api/book-demo schema (techStack and notes travel in `message`).
export function buildDemoRequestPayload(input: DemoRequestInput) {
  const message = [
    input.techStack.trim() && `Codebase stack: ${input.techStack.trim()}`,
    input.notes.trim() && `Main bottleneck: ${input.notes.trim()}`,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    name: input.name.trim(),
    email: input.email.trim(),
    company: input.company.trim(),
    teamSize: input.teamSize.trim() || undefined,
    message: message || undefined,
  };
}

// Reports the real outcome of the request: success only when the API answered 2xx with success: true.
export async function submitDemoRequest(
  input: DemoRequestInput,
  doFetch: typeof fetch = fetch
): Promise<DemoRequestResult> {
  let res: Response;
  try {
    res = await doFetch("/api/book-demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildDemoRequestPayload(input)),
    });
  } catch {
    return { ok: false, error: "Could not reach the server. Check your connection and try again." };
  }

  let body: { success?: boolean; error?: string } | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.ok && body?.success === true) return { ok: true };
  return { ok: false, error: typeof body?.error === "string" && body.error ? body.error : GENERIC_ERROR };
}
