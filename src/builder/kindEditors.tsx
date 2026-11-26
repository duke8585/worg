/**
 * The SPA half of a kind: its field editor in the builder. React can't live in shared/ (the Worker
 * imports shared/), so this is the one place a new kind needs a second file. The mapped type makes
 * a missing editor a compile error, so the two lists can't drift silently.
 *
 * Editors never mutate a block: they call `dispatch` with ops (updateBlock / setPrescription),
 * exactly what MCP sends.
 */
import type { ReactNode } from "react";
import type { BlockByKind, BlockKind } from "../../shared/kinds/registry";
import type { EditOp } from "../../shared/workout/ops";

export type KindEditorProps<K extends BlockKind> = {
  block: BlockByKind[K];
  dispatch: (ops: EditOp[]) => void;
};

/** Block-level fields (rounds, mode, rest) and per-item prescription chips. Structure (drag, add, remove) is generic in BlockCard. */
export type KindEditor<K extends BlockKind> = {
  Fields: (props: KindEditorProps<K>) => ReactNode;
  ItemPrescription: (props: KindEditorProps<K> & { itemId: BlockByKind[K]["items"][number]["id"] }) => ReactNode;
};

export const KIND_EDITORS: { [K in BlockKind]: KindEditor<K> } = {
  free: undefined as never,
  timed: undefined as never,
  emom: undefined as never,
  amrap: undefined as never,
  sets: undefined as never, // mode toggle straight|pyramid|drop -> dispatch updateBlock({ mode }); reshaping happens in shared sets.applyPatch
};
