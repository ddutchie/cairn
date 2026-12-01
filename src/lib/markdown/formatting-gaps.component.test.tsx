/** The note syntax renders the same in the note preview and in chat. */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NoteMarkdownPreview } from "@/components/notes/NoteMarkdownPreview";
import { MarkdownContent } from "@/components/conversation/MarkdownContent";
import { TooltipProvider } from "@/components/ui/tooltip";

afterEach(cleanup);

const surfaces = {
  note: (md: string) => <NoteMarkdownPreview content={md} wikilinks />,
  chat: (md: string) => <MarkdownContent content={md} />,
};

describe.each(Object.entries(surfaces))("%s markdown", (_name, element) => {
  const html = (md: string) => render(<TooltipProvider>{element(md)}</TooltipProvider>).container;

  it("keeps a formatted callout title whole", () => {
    const el = html("> [!tip] A **bold** `code` title\n> body");
    const callout = el.querySelector("[data-callout]")!;
    expect(callout.firstElementChild!.textContent).toBe("A bold code title");
    expect(callout.lastElementChild!.textContent!.trim()).toBe("body");
    expect(callout.querySelector("br")).toBeNull();
  });

  it("renders display math and highlight, leaving single dollars and spaced == alone", () => {
    expect(html("$$x^2$$").querySelector(".katex")).not.toBeNull();
    expect(html("==hi==").querySelector("mark")?.textContent).toBe("hi");
    const plain = html("from $5 to $10, a == b and c == d");
    expect(plain.querySelector(".katex, mark")).toBeNull();
    expect(plain.textContent).toContain("$5 to $10, a == b and c == d");
  });

  it("does not highlight inside code", () => {
    const el = html("`a==b||c==d`");
    expect(el.querySelector("mark")).toBeNull();
    expect(el.textContent).toContain("a==b||c==d");
  });

  it("does not strike through a single tilde", () => {
    expect(html("H~2~O").querySelector("del")).toBeNull();
    expect(html("~~gone~~").querySelector("del")).not.toBeNull();
  });

  it("shows emoji codes as emoji, outside code", () => {
    expect(html(":rocket: `:rocket:` :nope:").textContent).toContain("🚀 :rocket: :nope:");
  });

  it("hides %% comments", () => {
    expect(html("seen %%unseen%%").textContent).not.toContain("unseen");
  });

  it("renders a collapsible section with markdown inside", () => {
    const el = html("<details>\n<summary>More</summary>\n\n**inside**\n\n</details>");
    expect(el.querySelector("details summary")?.textContent).toBe("More");
    expect(el.querySelector("details strong")?.textContent).toBe("inside");
  });
});

describe("note links", () => {
  it("shows a link alias and drops the ! of a note embed", () => {
    const el = render(
      <TooltipProvider><NoteMarkdownPreview content={"[[Real|shown]] and ![[Other]]"} wikilinks /></TooltipProvider>,
    ).container;
    expect(el.textContent).toContain("shown");
    expect(el.textContent).not.toContain("Real");
    expect(el.textContent).not.toContain("!");
  });
});
