/**
 * The two shared fillers as builder buttons. Both resolve through fillOp (shared/fillers.ts, the same function behind MCP
 * fill_block) to ONE addItems op, previewed here and dispatched as is. Randomness is spent before the op exists, so
 * "Shuffle" just asks fillOp again.
 */
import { useMemo, useState } from "react";
import { type Equipment, exerciseLabel, type Library, type MuscleGroup } from "../../shared/exercise";
import { fillOp } from "../../shared/fillers";
import type { BlockId } from "../../shared/kinds/kind";
import type { WorkoutDoc } from "../../shared/workout/doc";
import type { EditOp } from "../../shared/workout/ops";
import { NumberField } from "./fields";
import { FilterChips, filterOf } from "./Picker";
import { Sheet } from "./Sheet";

export type FillMode = "random" | "search";

export function FillSheet({
  lib,
  doc,
  blockId,
  room,
  initial,
  onFill,
  onClose,
}: {
  lib: Library;
  doc: WorkoutDoc;
  blockId: BlockId;
  room: number;
  initial: FillMode;
  onFill: (op: EditOp) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<FillMode>(initial);
  const [groups, setGroups] = useState<MuscleGroup[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [query, setQuery] = useState("");
  const [count, setCount] = useState(Math.min(4, room));
  const [seed, setSeed] = useState(0);
  const block = doc.blocks.find((b) => b.id === blockId);
  const filter = filterOf(groups, equipment);
  // `seed` re-rolls the random pick; filter is rebuilt each render from groups/equipment, so those are the deps.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  const op = useMemo(() => {
    if (room === 0) return { error: "This block is full (20 exercises)." };
    if (mode === "search" && query.trim() === "") return { error: "Type what to search for." };
    return fillOp(doc, blockId, mode === "random" ? { mode, filter, count } : { mode, query: query.trim(), filter, count }, lib, Math.random);
  }, [doc, blockId, mode, query, groups, equipment, count, lib, room, seed]);
  const preview = "op" in op && op.op === "addItems" ? op.exercises : [];
  const footer = (
    <div className="fill-foot">
      {mode === "random" && (
        <button type="button" onClick={() => setSeed(seed + 1)} disabled={preview.length === 0}>
          Shuffle
        </button>
      )}
      <button type="button" className="primary" disabled={preview.length === 0} onClick={() => "op" in op && onFill(op)}>
        {preview.length === 0 ? "Nothing to add" : `Add ${preview.length}`}
      </button>
    </div>
  );
  return (
    <Sheet title={`Fill ${block?.title || "block"}`} onClose={onClose} footer={footer}>
      <div className="segmented wide-seg" role="radiogroup" aria-label="Fill mode">
        {(["random", "search"] as const).map((m) => (
          // biome-ignore lint/a11y/useSemanticElements: segmented buttons, styled as one control
          <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "on" : undefined} onClick={() => setMode(m)}>
            {m === "random" ? "Random by muscle group" : "From search"}
          </button>
        ))}
      </div>
      {mode === "search" && <input type="search" placeholder="e.g. row, core, trx" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search to fill from" />}
      <p className="small muted fill-hint">
        {mode === "random"
          ? "Picks evenly across the chosen muscle groups (any group when none is chosen), without repeating exercises already in the workout."
          : "Takes the top matches that are not in the workout yet."}
      </p>
      <FilterChips lib={lib} groups={groups} equipment={equipment} onGroups={setGroups} onEquipment={setEquipment} />
      <NumberField label="How many" value={count} min={1} max={Math.max(1, room)} stepper onCommit={(n) => n !== undefined && setCount(n)} />
      <h3 className="preview-head">Will add</h3>
      {preview.length > 0 ? (
        <ol className="rows preview">
          {preview.map((id) => (
            <li key={id}>{exerciseLabel(lib, id)}</li>
          ))}
        </ol>
      ) : (
        <p className="small muted">{"error" in op ? op.error : "Nothing matches."}</p>
      )}
    </Sheet>
  );
}
