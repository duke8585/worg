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
import { GLOSSARY, type GlossaryKey } from "../../shared/glossary";
import type { EditOp } from "../../shared/workout/ops";
import { NumberField, TargetEditor } from "./fields";
import { Info } from "./Info";
import { LadderEditor } from "./LadderEditor";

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

const MODES: { mode: SetsMode; label: string; info: GlossaryKey }[] = [
  { mode: "straight", label: "Straight", info: "straight" },
  { mode: "pyramid", label: "Pyramid", info: "pyramid" },
  { mode: "drop", label: "Drop", info: "dropSet" },
];

function SetsFields(props: KindEditorProps<"sets">): ReactNode {
  const { block } = props;
  const mode = MODES.find((m) => m.mode === block.mode)!;
  const rest = block.mode === "drop" ? GLOSSARY.restBetweenDrops : GLOSSARY.restBetweenSets;
  return (
    <Row>
      <div className="mode-row">
        <div className="segmented" role="radiogroup" aria-label="Set mode">
          {MODES.map((m) => (
            // biome-ignore lint/a11y/useSemanticElements: segmented buttons, styled as one control
            <button key={m.mode} type="button" role="radio" aria-checked={block.mode === m.mode} className={block.mode === m.mode ? "on" : undefined} onClick={() => block.mode !== m.mode && update(props, { mode: m.mode })}>
              {m.label}
            </button>
          ))}
        </div>
        <Info term={mode.info} />
      </div>
      <NumberField
        label={rest.term}
        info={block.mode === "drop" ? "restBetweenDrops" : "restBetweenSets"}
        unit="s"
        value={block.restSeconds}
        min={0}
        max={600}
        stepper
        onCommit={(n) => n !== undefined && update(props, { restSeconds: n })}
      />
      {block.mode !== "straight" && (
        <NumberField label={GLOSSARY.rounds.term} info="rounds" value={block.rounds} min={1} max={20} stepper onCommit={(n) => n !== undefined && update(props, { rounds: n })} />
      )}
      {block.mode !== "straight" && block.rounds > 1 && (
        <NumberField
          label={GLOSSARY.restBetweenRounds.term}
          info="restBetweenRounds"
          unit="s"
          value={block.roundRestSeconds}
          min={0}
          max={600}
          stepper
          onCommit={(n) => n !== undefined && update(props, { roundRestSeconds: n })}
        />
      )}
    </Row>
  );
}

/** One item of a sets block: straight is sets x one target; pyramid and drop are a ladder (LadderEditor). */
function SetsItemPrescription({ block, dispatch, itemId }: KindEditorProps<"sets"> & { itemId: SetsItem["id"] }): ReactNode {
  const item = block.items.find((i) => i.id === itemId);
  if (!item) return null;
  const set = (p: Record<string, unknown>): void => dispatch([{ op: "setPrescription", itemId, prescription: p }]);
  if (block.mode !== "straight") return <LadderEditor mode={block.mode} item={item} rounds={block.rounds} onPrescription={set} />;
  return (
    <div className="presc">
      <NumberField label="Sets" value={item.sets} min={1} max={20} stepper onCommit={(n) => n !== undefined && set({ sets: n })} className="sets-count" />
      <span className="times" aria-hidden="true">
        ×
      </span>
      <TargetEditor label="Target" target={item.targets[0]!} onChange={(t) => set({ targets: [t] })} />
    </div>
  );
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
          <NumberField label="Work" unit="s" value={b.workSeconds} min={5} max={3600} stepper onCommit={(n) => n !== undefined && update(props, { workSeconds: n })} />
          <NumberField label="Rest" unit="s" value={b.restSeconds} min={0} max={600} stepper onCommit={(n) => n !== undefined && update(props, { restSeconds: n })} />
          <NumberField label="Rounds" value={b.rounds} min={1} max={50} stepper onCommit={(n) => n !== undefined && update(props, { rounds: n })} />
          <NumberField
            label="Between rounds"
            unit="s"
            optional
            placeholder="same"
            value={b.roundRestSeconds}
            min={0}
            max={600}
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
        <div className="mode-row">
          <div className="segmented" role="radiogroup" aria-label="Exercises per interval">
            {[false, true].map((allEachMinute) => {
              const selected = Boolean(props.block.allEachMinute) === allEachMinute;
              return (
                // biome-ignore lint/a11y/useSemanticElements: segmented buttons, styled as one control
                <button
                  key={String(allEachMinute)}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={selected ? "on" : undefined}
                  onClick={() => !selected && update(props, { allEachMinute })}
                >
                  {allEachMinute ? "All each interval" : "Rotate one"}
                </button>
              );
            })}
          </div>
          <Info term="emom" />
        </div>
        <NumberField label="Minutes" value={props.block.minutes} min={1} max={60} stepper onCommit={(n) => n !== undefined && update(props, { minutes: n })} />
        <NumberField
          label="Every"
          unit="s"
          value={props.block.intervalSeconds}
          min={15}
          max={600}
          stepper
          onCommit={(n) => n !== undefined && update(props, { intervalSeconds: n })}
        />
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
