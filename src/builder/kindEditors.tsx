/**
 * The SPA half of a kind: its field editor in the builder. React can't live in shared/ (the Worker
 * imports shared/), so this is the one place a new kind needs a second file. The mapped type makes
 * a missing editor a compile error, so the two lists can't drift silently.
 *
 * Editors never mutate a block: they call `dispatch` with ops (updateBlock / setPrescription / changeKind),
 * exactly what MCP sends.
 */
import type { ReactNode } from "react";
import type { Block, BlockByKind, BlockKind } from "../../shared/kinds/registry";
import type { Target } from "../../shared/target";
import type { EditOp } from "../../shared/workout/ops";
import { NumberField, TargetEditor } from "./fields";

export type KindEditorProps<K extends BlockKind> = {
  block: BlockByKind[K];
  dispatch: (ops: EditOp[]) => void;
};

/** Block-level fields (rounds, mode, rest) and per-item prescription chips. Structure (drag, add, remove) is generic in BlockCard. */
export type KindEditor<K extends BlockKind> = {
  Fields: (props: KindEditorProps<K>) => ReactNode;
  /** null for kinds whose items carry no prescription (the block times them). */
  ItemPrescription: ((props: KindEditorProps<K> & { itemId: BlockByKind[K]["items"][number]["id"] }) => ReactNode) | null;
};

type SetsBlock = BlockByKind["sets"];
type SetsItem = SetsBlock["items"][number];
type SetsMode = SetsBlock["mode"];

const update = <K extends BlockKind>({ block, dispatch }: KindEditorProps<K>, patch: Record<string, unknown>): void =>
  dispatch([{ op: "updateBlock", blockId: block.id, patch }]);

/**
 * An optional kind field can't be cleared with updateBlock (JSON has no undefined, so the patch arrives empty). Clearing
 * rebuilds the block with changeKind (fresh defaults, same items, title and note) and restores the other fields in the
 * same batch, which is atomic on the server.
 */
const clearField = <K extends BlockKind>({ block, dispatch }: KindEditorProps<K>, field: string): void => {
  const { id, kind, title: _t, note: _n, items: _i, [field]: _cleared, ...keep } = block as Record<string, unknown> & { id: Block["id"]; kind: BlockKind };
  dispatch([
    { op: "changeKind", blockId: id, kind },
    { op: "updateBlock", blockId: id, patch: keep },
  ]);
};

function Row({ children }: { children: ReactNode }) {
  return <div className="kind-fields">{children}</div>;
}

const ItemTarget = ({ block, dispatch, itemId }: KindEditorProps<"emom" | "amrap"> & { itemId: string }): ReactNode => {
  const item = block.items.find((i) => i.id === itemId);
  if (!item) return null;
  return <TargetEditor label="Target" target={item.target} onChange={(target) => dispatch([{ op: "setPrescription", itemId: item.id, prescription: { target } }])} />;
};

const MODES: { mode: SetsMode; label: string }[] = [
  { mode: "straight", label: "Straight" },
  { mode: "pyramid", label: "Pyramid" },
  { mode: "drop", label: "Drop" },
];

function SetsFields(props: KindEditorProps<"sets">): ReactNode {
  const { block } = props;
  return (
    <Row>
      <div className="segmented" role="radiogroup" aria-label="Set mode">
        {MODES.map((m) => (
          // biome-ignore lint/a11y/useSemanticElements: segmented buttons, styled as one control
          <button key={m.mode} type="button" role="radio" aria-checked={block.mode === m.mode} className={block.mode === m.mode ? "on" : undefined} onClick={() => block.mode !== m.mode && update(props, { mode: m.mode })}>
            {m.label}
          </button>
        ))}
      </div>
      <NumberField label="Rest" unit="s" value={block.restSeconds} min={0} max={600} step={15} stepper onCommit={(n) => n !== undefined && update(props, { restSeconds: n })} />
    </Row>
  );
}

/** One item of a sets block: set count, then one target (straight), one per set (pyramid) or a drop chain. */
function SetsItemPrescription({ block, dispatch, itemId }: KindEditorProps<"sets"> & { itemId: SetsItem["id"] }): ReactNode {
  const item = block.items.find((i) => i.id === itemId);
  if (!item) return null;
  const set = (p: Partial<Pick<SetsItem, "sets" | "targets">>): void => dispatch([{ op: "setPrescription", itemId, prescription: p }]);
  const setTarget = (n: number, t: Target): void => set({ targets: item.targets.map((x, k) => (k === n ? t : x)) });
  const onSets = (sets: number): void => {
    // Pyramid keeps one target per set: grow by repeating the last, shrink from the end.
    if (block.mode !== "pyramid") {
      set({ sets });
      return;
    }
    const last = item.targets.at(-1)!;
    set({ sets, targets: Array.from({ length: sets }, (_, k) => item.targets[k] ?? last) });
  };
  const sets = <NumberField label="Sets" value={item.sets} min={1} max={20} stepper onCommit={(n) => n !== undefined && onSets(n)} className="sets-count" />;
  if (block.mode === "straight") {
    return (
      <div className="presc">
        {sets}
        <span className="times" aria-hidden="true">
          ×
        </span>
        <TargetEditor label="Target" target={item.targets[0]!} onChange={(t) => setTarget(0, t)} />
      </div>
    );
  }
  if (block.mode === "pyramid") {
    return (
      <div className="presc stack">
        {sets}
        <ol className="steps">
          {item.targets.map((t, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a pyramid step is its position
            <li key={k}>
              <span className="step-label">Set {k + 1}</span>
              <TargetEditor label={`Set ${k + 1}`} target={t} onChange={(x) => setTarget(k, x)} />
            </li>
          ))}
        </ol>
      </div>
    );
  }
  return (
    <div className="presc stack">
      {sets}
      <ol className="steps drops">
        {item.targets.map((t, k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a drop step is its position
          <li key={k}>
            <span className="step-label">{k === 0 ? "Start" : `Drop ${k}`}</span>
            <TargetEditor label={k === 0 ? "Start" : `Drop ${k}`} target={t} onChange={(x) => setTarget(k, x)} />
            {item.targets.length > 2 && (
              <button type="button" className="ghost icon small-icon" aria-label={`Remove drop ${k}`} onClick={() => set({ targets: item.targets.filter((_, n) => n !== k) })}>
                ×
              </button>
            )}
          </li>
        ))}
      </ol>
      {item.targets.length < 20 && (
        <button type="button" className="link add-drop" onClick={() => set({ targets: [...item.targets, lighter(item.targets.at(-1)!)] })}>
          + add drop
        </button>
      )}
    </div>
  );
}

/** A next drop step to edit: 80% of the load, same amount. */
function lighter(t: Target): Target {
  if (t.kg === undefined) return { ...t };
  return { ...t, kg: Math.max(0.5, Math.round(t.kg * 0.8 * 2) / 2) };
}

export const KIND_EDITORS: { [K in BlockKind]: KindEditor<K> } = {
  free: {
    Fields: (props) => (
      <Row>
        <NumberField
          label="Target"
          unit="min"
          optional
          placeholder="open"
          value={props.block.targetMinutes}
          min={0.5}
          max={180}
          step={0.5}
          onCommit={(n) => (n === undefined ? clearField(props, "targetMinutes") : update(props, { targetMinutes: n }))}
        />
        <p className="small muted hint">{props.block.targetMinutes === undefined ? "Stopwatch, tap done when finished." : "Counts up and beeps at the target."}</p>
      </Row>
    ),
    ItemPrescription: null,
  },
  timed: {
    Fields: (props) => {
      const b = props.block;
      return (
        <Row>
          <NumberField label="Work" unit="s" value={b.workSeconds} min={5} max={3600} step={5} stepper onCommit={(n) => n !== undefined && update(props, { workSeconds: n })} />
          <NumberField label="Rest" unit="s" value={b.restSeconds} min={0} max={600} step={5} stepper onCommit={(n) => n !== undefined && update(props, { restSeconds: n })} />
          <NumberField label="Rounds" value={b.rounds} min={1} max={50} stepper onCommit={(n) => n !== undefined && update(props, { rounds: n })} />
          <NumberField
            label="Between rounds"
            unit="s"
            optional
            placeholder="same"
            value={b.roundRestSeconds}
            min={0}
            max={600}
            step={15}
            onCommit={(n) => (n === undefined ? clearField(props, "roundRestSeconds") : update(props, { roundRestSeconds: n }))}
          />
        </Row>
      );
    },
    ItemPrescription: null,
  },
  emom: {
    Fields: (props) => (
      <Row>
        <NumberField label="Minutes" value={props.block.minutes} min={1} max={60} stepper onCommit={(n) => n !== undefined && update(props, { minutes: n })} />
        <NumberField label="Every" unit="s" value={props.block.intervalSeconds} min={15} max={600} step={15} stepper onCommit={(n) => n !== undefined && update(props, { intervalSeconds: n })} />
      </Row>
    ),
    ItemPrescription: ItemTarget,
  },
  amrap: {
    Fields: (props) => (
      <Row>
        <NumberField label="Time cap" unit="min" value={props.block.minutes} min={1} max={90} stepper onCommit={(n) => n !== undefined && update(props, { minutes: n })} />
      </Row>
    ),
    ItemPrescription: ItemTarget,
  },
  sets: { Fields: SetsFields, ItemPrescription: SetsItemPrescription },
};

/** The editor for a block of any kind. One cast: TS can't correlate KIND_EDITORS[b.kind] with b (as registry.ts `mod`). */
export const editorFor = (b: Block): KindEditor<BlockKind> => KIND_EDITORS[b.kind] as unknown as KindEditor<BlockKind>;
