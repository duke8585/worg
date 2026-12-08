/**
 * Generic block chrome: title, drag handle, move/kind/remove menu, the item list with drag and per-item actions, and the
 * add/fill buttons. Kind-specific fields and prescriptions come from KIND_EDITORS; everything else here is kind-blind
 * and dispatches the structural ops of shared/workout/ops.ts.
 */
import { type CSSProperties, useState } from "react";
import { exerciseLabel, type Library } from "../../shared/exercise";
import { type Block, blockFacets, kindLabel, PALETTE } from "../../shared/kinds/registry";
import type { EditOp } from "../../shared/workout/ops";
import type { DragState } from "./drag";
import { Cue, ShortsLink } from "../components/ExerciseHint";
import { TextField } from "./fields";
import { editorFor } from "./kindEditors";

type HandleProps = (id: string) => Record<string, unknown>;

export type BlockActions = {
  addExercises: (block: Block) => void;
  swap: (itemId: Block["items"][number]["id"]) => void;
  fill: (block: Block, mode: "random" | "search") => void;
};

const MAX_ITEMS = 20;

export function blockName(b: Block): string {
  return b.title?.trim() || kindLabel(b.kind);
}

function Grip(props: Record<string, unknown> & { label: string }) {
  const { label, ...rest } = props;
  return (
    <button type="button" className="grip ghost" aria-label={label} title="Drag to reorder" {...rest}>
      <svg viewBox="0 0 12 20" aria-hidden="true">
        {[4, 10, 16].map((y) => (
          <g key={y}>
            <circle cx="3.5" cy={y} r="1.6" />
            <circle cx="8.5" cy={y} r="1.6" />
          </g>
        ))}
      </svg>
    </button>
  );
}

const lift = (dragging: boolean, dy: number): CSSProperties | undefined => (dragging ? { transform: `translateY(${dy}px)` } : undefined);

export function BlockCard({
  block,
  index,
  blocks,
  lib,
  problems,
  dispatch,
  actions,
  blockDrag,
  blockHandle,
  itemDrag,
  itemHandle,
}: {
  block: Block;
  index: number;
  blocks: readonly Block[];
  lib: Library;
  problems: string[];
  dispatch: (ops: EditOp[]) => void;
  actions: BlockActions;
  blockDrag: DragState;
  blockHandle: HandleProps;
  itemDrag: DragState;
  itemHandle: HandleProps;
}) {
  const [menu, setMenu] = useState(false);
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const editor = editorFor(block);
  const { Fields, ItemPrescription } = editor;
  const name = blockName(block);
  const draggingBlock = blockDrag?.id === block.id;
  const dropHere = blockDrag !== null && !draggingBlock && blockDrag.list === "all";
  const myItemsDrop = itemDrag !== null && itemDrag.list === block.id;
  const siblings = block.items.filter((i) => i.id !== itemDrag?.id);
  const room = MAX_ITEMS - block.items.length;
  const move = (to: number): void => dispatch([{ op: "moveBlock", blockId: block.id, to }]);

  return (
    <li
      className={`bcard${draggingBlock ? " dragging" : ""}${dropHere && blockDrag.index === blocksBefore(blocks, blockDrag.id, block.id) ? " drop-before" : ""}`}
      data-sort-id={block.id}
      style={lift(draggingBlock, blockDrag?.dy ?? 0)}
    >
      <div className="bcard-head">
        <Grip label={`Drag block ${index + 1}, ${name}`} {...blockHandle(block.id)} />
        <span className="bnum" aria-hidden="true">
          {index + 1}
        </span>
        <div className="title-wrap">
          <span className="pills">
            <span className="kind mini">{kindLabel(block.kind)}</span>
            {blockFacets(block).map((p) => (
              <span key={p} className="pill-outline">
                {p}
              </span>
            ))}
          </span>
          <TextField label={`Block ${index + 1} title`} hideLabel value={block.title ?? ""} placeholder="Title, e.g. warmup" maxLength={60} className="title-input" onCommit={(title) => dispatch([{ op: "updateBlock", blockId: block.id, patch: { title } }])} />
        </div>
        <button type="button" className={`ghost icon more${menu ? " on" : ""}`} aria-expanded={menu} aria-label={`Block ${index + 1} options`} onClick={() => setMenu(!menu)}>
          <Dots />
        </button>
      </div>
      {menu && (
        <div className="bmenu">
          <div className="bmenu-row">
            <button type="button" onClick={() => move(index - 1)} disabled={index === 0}>
              ↑ Move up
            </button>
            <button type="button" onClick={() => move(index + 1)} disabled={index === blocks.length - 1}>
              ↓ Move down
            </button>
          </div>
          <label className="bmenu-kind">
            <span className="small muted">Change type (keeps exercises, resets their targets)</span>
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) dispatch([{ op: "changeKind", blockId: block.id, preset: e.target.value }]);
                setMenu(false);
              }}
            >
              <option value="">Choose a type...</option>
              {PALETTE.map((p) => (
                <option key={p.preset} value={p.preset}>
                  {p.label} ({p.blurb})
                </option>
              ))}
            </select>
          </label>
          {confirmRemove ? (
            <div className="confirm">
              <span className="small">Remove this block and its {block.items.length} exercises?</span>
              <button type="button" className="danger" onClick={() => dispatch([{ op: "removeBlock", blockId: block.id }])}>
                Remove
              </button>
              <button type="button" className="ghost" onClick={() => setConfirmRemove(false)}>
                Keep
              </button>
            </div>
          ) : (
            <button type="button" className="danger-ghost" onClick={() => (block.items.length === 0 ? dispatch([{ op: "removeBlock", blockId: block.id }]) : setConfirmRemove(true))}>
              Remove block
            </button>
          )}
        </div>
      )}
      <Fields block={block} dispatch={dispatch} />
      <ul className={`bitems${myItemsDrop && itemDrag.index === siblings.length ? " drop-end" : ""}${block.items.length === 0 ? " empty" : ""}`} data-sort-list={`items:${block.id}`}>
        {block.items.length === 0 && <li className="empty-items small muted">No exercises yet</li>}
        {block.items.map((item) => {
          const dragging = itemDrag?.id === item.id;
          const at = block.items.findIndex((i) => i.id === item.id);
          const open = openItem === item.id;
          const before = myItemsDrop && !dragging && siblings.findIndex((s) => s.id === item.id) === itemDrag.index;
          const e = lib.get(item.exercise);
          return (
            <li key={item.id} className={`irow${dragging ? " dragging" : ""}${before ? " drop-before" : ""}`} data-sort-id={item.id} style={lift(dragging, itemDrag?.dy ?? 0)}>
              <div className="irow-main">
                <Grip label={`Drag ${exerciseLabel(lib, item.exercise)}`} {...itemHandle(item.id)} />
                <span className="iname">
                  {e?.name ?? item.exercise}
                  {e?.sideMode === "leftRight" && <span className="lr">L/R</span>}
                  {e?.archivedAt && <span className="archived-tag">archived</span>}
                  <Cue exercise={e} clamp />
                </span>
                <ShortsLink name={e?.name ?? item.exercise} />
                <button type="button" className={`ghost icon more${open ? " on" : ""}`} aria-expanded={open} aria-label={`Options for ${e?.name ?? item.exercise}`} onClick={() => setOpenItem(open ? null : item.id)}>
                  <Dots />
                </button>
              </div>
              {ItemPrescription && (
                <div className="irow-presc">
                  <ItemPrescription block={block} dispatch={dispatch} itemId={item.id} />
                </div>
              )}
              {open && (
                <div className="imenu">
                  <button type="button" aria-label="Move up" title="Move up" onClick={() => dispatch([{ op: "moveItem", itemId: item.id, toBlockId: block.id, at: at - 1 }])} disabled={at === 0}>
                    ↑
                  </button>
                  <button type="button" aria-label="Move down" title="Move down" onClick={() => dispatch([{ op: "moveItem", itemId: item.id, toBlockId: block.id, at: at + 1 }])} disabled={at === block.items.length - 1}>
                    ↓
                  </button>
                  <button type="button" onClick={() => actions.swap(item.id)}>
                    Swap
                  </button>
                  {blocks.length > 1 && (
                    <select
                      aria-label="Move to block"
                      value=""
                      onChange={(ev) => {
                        const to = blocks.find((b) => b.id === ev.target.value);
                        if (to) dispatch([{ op: "moveItem", itemId: item.id, toBlockId: to.id }]);
                        setOpenItem(null);
                      }}
                    >
                      <option value="">Move to...</option>
                      {blocks.map((b, n) =>
                        b.id === block.id || b.items.length >= MAX_ITEMS ? null : (
                          <option key={b.id} value={b.id}>
                            {n + 1}. {blockName(b)}
                          </option>
                        ),
                      )}
                    </select>
                  )}
                  <button type="button" className="danger-ghost" onClick={() => dispatch([{ op: "removeItem", itemId: item.id }])}>
                    Remove
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="badd">
        <button type="button" className="add-ex" onClick={() => actions.addExercises(block)} disabled={room === 0}>
          + Exercise
        </button>
        <button type="button" onClick={() => actions.fill(block, "random")} disabled={room === 0}>
          Fill randomly
        </button>
        <button type="button" onClick={() => actions.fill(block, "search")} disabled={room === 0}>
          From search
        </button>
      </div>
      {problems.length > 0 && (
        <ul className="problems inline">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Index of `id` among the blocks other than the dragged one (the drop index space). */
function blocksBefore(blocks: readonly Block[], draggedId: string, id: string): number {
  return blocks.filter((b) => b.id !== draggedId).findIndex((b) => b.id === id);
}

function Dots() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="dots">
      <circle cx="4" cy="10" r="1.7" />
      <circle cx="10" cy="10" r="1.7" />
      <circle cx="16" cy="10" r="1.7" />
    </svg>
  );
}
