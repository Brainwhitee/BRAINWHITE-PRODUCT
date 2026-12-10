// Panes of the learner workspace. Below the md breakpoint they are shown one at a time behind a tab
// switcher; at md and up they sit side by side in the resizable three-panel layout.
export const WORKSPACE_PANES = [
  { id: "code", label: "Code" },
  { id: "lesson", label: "Lesson" },
  { id: "ask", label: "Ask" },
] as const;

export type WorkspacePane = (typeof WORKSPACE_PANES)[number]["id"];

// Pane a learner should land on: the code when the item has code, otherwise the lesson text.
export function initialPane(hasCode: boolean): WorkspacePane {
  return hasCode ? "code" : "lesson";
}

// WAI-ARIA tabs keyboard model (automatic activation): arrows move and wrap, Home/End jump to the ends.
// Returns null for keys the tab list does not handle so the caller leaves the event alone.
export function paneForKey(current: WorkspacePane, key: string): WorkspacePane | null {
  const ids = WORKSPACE_PANES.map((t) => t.id);
  const i = ids.indexOf(current);
  switch (key) {
    case "ArrowRight":
      return ids[(i + 1) % ids.length];
    case "ArrowLeft":
      return ids[(i - 1 + ids.length) % ids.length];
    case "Home":
      return ids[0];
    case "End":
      return ids[ids.length - 1];
    default:
      return null;
  }
}

// Scroll a code container (must be position: relative) so a line sits mid-view, without scrolling the
// page itself. On the single-column mobile layout scrollIntoView would also jump the whole page.
export function scrollToLine(container: HTMLElement | null, line: number, smooth = false) {
  const el = container?.querySelector<HTMLElement>(`[data-line="${line}"]`);
  if (!container || !el) return;
  container.scrollTo({ top: Math.max(0, el.offsetTop - container.clientHeight / 2), behavior: smooth ? "smooth" : "auto" });
}
