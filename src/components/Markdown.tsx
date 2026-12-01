import type { ReactNode } from "react";
import { type Inline, type MdBlock, parseMarkdown } from "../../shared/markdown";

// Keys are positions throughout: the tree is rebuilt from the note's text and never reorders.

function inlineNode(n: Inline, key: number): ReactNode {
  switch (n.t) {
    case "text":
      return n.text;
    case "br":
      return <br key={key} />;
    case "code":
      return <code key={key}>{n.text}</code>;
    case "strong":
      return <strong key={key}>{inline(n.children)}</strong>;
    case "em":
      return <em key={key}>{inline(n.children)}</em>;
    case "link":
      return (
        <a key={key} href={n.href} target="_blank" rel="noopener noreferrer">
          {inline(n.children)}
        </a>
      );
  }
}

const inline = (nodes: Inline[]): ReactNode[] => nodes.map(inlineNode);

function blockNode(b: MdBlock, key: number): ReactNode {
  switch (b.t) {
    case "p":
      return <p key={key}>{inline(b.children)}</p>;
    case "h":
      return <h3 key={key}>{inline(b.children)}</h3>;
    case "ul":
    case "ol": {
      const List = b.t;
      return (
        <List key={key}>
          {b.items.map((item, j) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: list items are positions in the note's text
            <li key={j}>{inline(item)}</li>
          ))}
        </List>
      );
    }
  }
}

/** Workout notes (shared/markdown.ts). Rendered as React nodes only, never as HTML. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return <div className={className}>{parseMarkdown(text).map(blockNode)}</div>;
}
