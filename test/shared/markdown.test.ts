import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown } from "../../shared/markdown";

const link = (href: string, text = href) => ({ t: "link", href, children: [{ t: "text", text }] });

describe("notes markdown", () => {
  it("keeps a plain multi-line note as one paragraph with line breaks", () => {
    expect(parseMarkdown("one\ntwo")).toEqual([{ t: "p", children: [{ t: "text", text: "one" }, { t: "br" }, { t: "text", text: "two" }] }]);
  });

  it("splits paragraphs on blank lines and reads headings and lists", () => {
    expect(parseMarkdown("# Setup\n\nfirst\n\n- a\n- b\n1. x\n2) y").map((b) => b.t)).toEqual(["h", "p", "ul", "ol"]);
    expect(parseMarkdown("- a\n- **b**")).toEqual([{ t: "ul", items: [[{ t: "text", text: "a" }], [{ t: "strong", children: [{ t: "text", text: "b" }] }]] }]);
  });

  it("links labelled and bare URLs, leaving trailing punctuation outside", () => {
    expect(parseInline("see [the video](https://youtu.be/x).")).toEqual([{ t: "text", text: "see " }, link("https://youtu.be/x", "the video"), { t: "text", text: "." }]);
    expect(parseInline("Source: https://www.youtube.com/watch?v=zti0CbNClyc.")).toEqual([
      { t: "text", text: "Source: " },
      link("https://www.youtube.com/watch?v=zti0CbNClyc"),
      { t: "text", text: "." },
    ]);
    expect(parseInline("(https://en.wikipedia.org/wiki/Kettlebell_(weight))")).toEqual([
      { t: "text", text: "(" },
      link("https://en.wikipedia.org/wiki/Kettlebell_(weight)"),
      { t: "text", text: ")" },
    ]);
  });

  it("never links an unsafe scheme, and keeps underscores in URLs literal", () => {
    expect(parseInline("[click](javascript:alert(1))")).toEqual([{ t: "text", text: "click)" }]);
    expect(parseInline("https://x.org/a_b_c")).toEqual([link("https://x.org/a_b_c")]);
    expect(parseInline("snake_case_word")).toEqual([{ t: "text", text: "snake_case_word" }]);
  });

  it("reads bold, italic and code, and does not nest links in link labels", () => {
    expect(parseInline("**heavy** *slow* _easy_ `16 kg`")).toEqual([
      { t: "strong", children: [{ t: "text", text: "heavy" }] },
      { t: "text", text: " " },
      { t: "em", children: [{ t: "text", text: "slow" }] },
      { t: "text", text: " " },
      { t: "em", children: [{ t: "text", text: "easy" }] },
      { t: "text", text: " " },
      { t: "code", text: "16 kg" },
    ]);
    expect(parseInline("[https://a.org](https://b.org)")).toEqual([link("https://b.org", "https://a.org")]);
    expect(parseInline("2 * 3 * 4")).toEqual([{ t: "text", text: "2 * 3 * 4" }]);
  });
});
