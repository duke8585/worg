/**
 * The Markdown subset that workout notes support, parsed into a tree. The app renders the tree as React nodes,
 * never as HTML, so a note cannot inject markup; links only take http(s) and mailto URLs.
 * A single newline is a line break (notes written before Markdown rely on it), a blank line starts a paragraph.
 */

export const NOTES_MARKDOWN =
  "Markdown: [label](https://...) links (bare URLs are linked too), **bold**, *italic*, `code`, '- ' or '1. ' lists, '# ' headings; a blank line starts a paragraph, a single newline is a line break.";

export type Inline =
  | { t: "text"; text: string }
  | { t: "br" }
  | { t: "code"; text: string }
  | { t: "strong" | "em"; children: Inline[] }
  | { t: "link"; href: string; children: Inline[] };

export type MdBlock = { t: "p" | "h"; children: Inline[] } | { t: "ul" | "ol"; items: Inline[][] };

const SAFE_HREF = /^(https?:\/\/|mailto:)/i;

const INLINE = new RegExp(
  [
    /`([^`\n]+)`/.source,
    /\[([^\]\n]+)\]\(([^)\s]+)\)/.source,
    /(https?:\/\/[^\s<>]+)/.source,
    /\*\*([^*\n]+?)\*\*/.source,
    /(?<![\w*])\*([^*\s](?:[^*\n]*?[^*\s])?)\*(?![\w*])/.source,
    /(?<!\w)_([^_\s](?:[^_\n]*?[^_\s])?)_(?!\w)/.source,
  ].join("|"),
  "g",
);

/** A bare URL ends before trailing punctuation, and before a ")" it did not open. */
function trimUrl(url: string): string {
  let u = url.replace(/[.,;:!?'"]+$/, "");
  while (u.endsWith(")") && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1).replace(/[.,;:!?'"]+$/, "");
  return u;
}

export function parseInline(src: string, links = true): Inline[] {
  const out: Inline[] = [];
  const text = (s: string): void => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last?.t === "text") last.text += s;
    else out.push({ t: "text", text: s });
  };
  let at = 0;
  for (const m of src.matchAll(INLINE)) {
    const start = m.index;
    if (start < at) continue;
    const [whole, code, label, href, url, strong, em, em2] = m;
    if (code !== undefined) {
      text(src.slice(at, start));
      out.push({ t: "code", text: code });
      at = start + whole.length;
    } else if (label !== undefined && href !== undefined) {
      text(src.slice(at, start));
      if (links && SAFE_HREF.test(href)) out.push({ t: "link", href, children: parseInline(label, false) });
      else out.push(...parseInline(label, false));
      at = start + whole.length;
    } else if (url !== undefined) {
      if (!links) continue;
      const u = trimUrl(url);
      text(src.slice(at, start));
      out.push({ t: "link", href: u, children: [{ t: "text", text: u }] });
      at = start + u.length;
    } else {
      text(src.slice(at, start));
      const inner = strong ?? em ?? em2 ?? "";
      out.push({ t: strong !== undefined ? "strong" : "em", children: parseInline(inner, links) });
      at = start + whole.length;
    }
  }
  text(src.slice(at));
  return out;
}

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*)$/;

export function parseMarkdown(src: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  let para: string[] = [];
  const flush = (): void => {
    if (para.length === 0) return;
    const children: Inline[] = [];
    para.forEach((line, i) => {
      if (i > 0) children.push({ t: "br" });
      children.push(...parseInline(line));
    });
    blocks.push({ t: "p", children });
    para = [];
  };
  for (const line of src.replace(/\r\n?/g, "\n").split("\n")) {
    const bullet = line.match(BULLET);
    const numbered = bullet ? null : line.match(NUMBERED);
    const heading = line.match(HEADING);
    if (bullet || numbered) {
      flush();
      const t = bullet ? "ul" : "ol";
      const item = parseInline((bullet ?? numbered)![1]!);
      const last = blocks[blocks.length - 1];
      if (last?.t === t) last.items.push(item);
      else blocks.push({ t, items: [item] });
    } else if (heading) {
      flush();
      blocks.push({ t: "h", children: parseInline(heading[1]!) });
    } else if (line.trim() === "") {
      flush();
    } else {
      para.push(line);
    }
  }
  flush();
  return blocks;
}
