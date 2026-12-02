import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WORKSPACE_PANES, initialPane, paneForKey, scrollToLine } from "./workspace-tabs";
import { Workspace, type WorkspaceProps } from "./Workspace";

describe("workspace pane tabs", () => {
  it("orders the panes Code, Lesson, Ask", () => {
    expect(WORKSPACE_PANES.map((t) => t.label)).toEqual(["Code", "Lesson", "Ask"]);
  });

  it("lands on the code when the item has code, otherwise on the lesson", () => {
    expect(initialPane(true)).toBe("code");
    expect(initialPane(false)).toBe("lesson");
  });

  it("moves with arrow keys and wraps at both ends", () => {
    expect(paneForKey("code", "ArrowRight")).toBe("lesson");
    expect(paneForKey("lesson", "ArrowRight")).toBe("ask");
    expect(paneForKey("ask", "ArrowRight")).toBe("code");
    expect(paneForKey("code", "ArrowLeft")).toBe("ask");
    expect(paneForKey("ask", "ArrowLeft")).toBe("lesson");
  });

  it("jumps to the ends with Home and End and ignores other keys", () => {
    expect(paneForKey("ask", "Home")).toBe("code");
    expect(paneForKey("code", "End")).toBe("ask");
    expect(paneForKey("code", "Enter")).toBeNull();
    expect(paneForKey("code", "a")).toBeNull();
  });
});

describe("scrollToLine", () => {
  it("centres the line inside its container", () => {
    const scrollTo = vi.fn();
    const line = { offsetTop: 500 };
    const container = { clientHeight: 200, scrollTo, querySelector: vi.fn(() => line) } as unknown as HTMLElement;
    scrollToLine(container, 42, true);
    expect(container.querySelector).toHaveBeenCalledWith('[data-line="42"]');
    expect(scrollTo).toHaveBeenCalledWith({ top: 400, behavior: "smooth" });
  });

  it("does nothing when the container or the line is missing", () => {
    const scrollTo = vi.fn();
    scrollToLine(null, 1);
    scrollToLine({ clientHeight: 100, scrollTo, querySelector: () => null } as unknown as HTMLElement, 1);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

const props: WorkspaceProps = {
  assignmentId: "a1",
  itemId: "i1",
  preview: false,
  done: false,
  level: "MID",
  item: { type: "CHUNK", title: "parseConfig, loader", body: "" },
  chunk: {
    repoId: "r1", path: "src/config.ts", start: 2, end: 3, summary: "Loads config.", difficulty: "EASY", status: "CURRENT",
    moduleName: "config", moduleSummary: "Config loading.", content: "a\nb\nc\nd", language: "typescript",
    symbols: [], deps: [], dependents: [], moduleDeps: [], docs: [],
  },
  handouts: [],
  note: "",
  history: [{ id: "m1", role: "assistant", content: "It parses the file.", citations: [], feedback: 1 }],
};

// Server render = first paint on every device: the mobile-first tabbed layout (no window during SSR).
describe("Workspace mobile layout (server render)", () => {
  const html = renderToStaticMarkup(createElement(Workspace, props));

  it("renders an accessible tab list with the code tab selected", () => {
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html).toMatch(/data-pane="code"[^>]*aria-selected="true"/);
    expect(html.match(/aria-selected="false"/g)).toHaveLength(2);
  });

  it("keeps all three panes mounted and hides the inactive ones", () => {
    expect(html.match(/role="tabpanel"/g)).toHaveLength(3);
    expect(html.match(/role="tabpanel"[^>]*hidden=""/g)).toHaveLength(2);
    // the chat is in the DOM while the Code tab is active
    expect(html).toContain("It parses the file.");
    expect(html).not.toContain("calc(100vh-110px)");
  });

  it("labels the chat input and the icon-only feedback buttons", () => {
    expect(html).toMatch(/<label for="([^"]+)-chat" class="sr-only">Ask the assistant about this code<\/label>/);
    expect(html).toContain('aria-label="Mark answer helpful" aria-pressed="true"');
    expect(html).toContain('aria-label="Mark answer not helpful" aria-pressed="false"');
    expect(html).not.toMatch(/👍|👎/);
  });

  it("opens on the lesson tab when the item has no code", () => {
    const noCode = renderToStaticMarkup(createElement(Workspace, { ...props, chunk: null }));
    expect(noCode).toMatch(/data-pane="lesson"[^>]*aria-selected="true"/);
  });
});
