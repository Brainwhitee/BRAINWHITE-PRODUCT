export type MermaidConfig = { startOnLoad: boolean; theme: string; securityLevel: string };

// Diagram code comes from an LLM and user input, so labels must be HTML-encoded and click handlers disabled.
// "strict" does that; "loose" would allow raw HTML in labels and JavaScript click callbacks.
export const MERMAID_CONFIG: MermaidConfig = { startOnLoad: false, theme: "dark", securityLevel: "strict" };
