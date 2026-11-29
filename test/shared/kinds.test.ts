import { describe, expect, it } from "vitest";
import { amrap } from "../../shared/kinds/amrap";
import { emom } from "../../shared/kinds/emom";
import { free } from "../../shared/kinds/free";
import {
  BLOCK_KINDS,
  type Block,
  BlockSchema,
  createBlock,
  kindsReference,
  newItemIn,
  PALETTE,
  patchBlock,
  setItemPrescription,
  blockFacets,
} from "../../shared/kinds/registry";
import { sets } from "../../shared/kinds/sets";
import { timed } from "../../shared/kinds/timed";
import { bid, iid, LIB, xid } from "./fixtures";

const MODULES = [free, timed, emom, amrap, sets];
const items = (...ids: string[]) => ids.map((e, n) => ({ id: iid(`i${n + 1}`), exercise: xid(e) }));
type SetsBlock = Extract<Block, { kind: "sets" }>;
const asSets = (b: Block) => b as SetsBlock;
const setsBlock = (preset?: string, ...ex: string[]) => asSets(createBlock({ preset: preset ?? "straight" }, { id: bid("b1"), items: items(...(ex.length ? ex : ["push-up"])) }));

describe("defineKind", () => {
  it("derives patch schemas without defaults, so an empty patch changes nothing", () => {
    for (const m of MODULES) expect(m.patchSchema.parse({}), m.kind).toEqual({});
  });
  it("patch schemas reject id, kind, items and unknown fields", () => {
    for (const m of MODULES) {
      for (const bad of [{ id: "b2" }, { kind: "free" }, { items: [] }, { bogus: 1 }]) expect(m.patchSchema.safeParse(bad).success, `${m.kind} ${Object.keys(bad)}`).toBe(false);
    }
  });
  it("block schemas are strict and require the envelope", () => {
    const ok = free.create({ id: bid("b1"), items: [] });
    expect(free.schema.safeParse(ok).success).toBe(true);
    expect(free.schema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(free.schema.safeParse({ ...ok, id: "x1" }).success).toBe(false);
  });
  it("prescription schemas are the kind's item fields, strict", () => {
    expect(emom.prescriptionSchema.parse({ target: { reps: 5 } })).toEqual({ target: { reps: 5 } });
    expect(timed.prescriptionSchema.safeParse({ target: { reps: 5 } }).success).toBe(false);
    expect(sets.prescriptionSchema.safeParse({ sets: 3 }).success).toBe(false);
  });
});

describe("registry", () => {
  it("lists every kind once, in palette order", () => {
    expect(BLOCK_KINDS).toEqual(["free", "timed", "emom", "amrap", "sets"]);
  });
  it("the union accepts each kind's created block and rejects an unknown kind", () => {
    for (const kind of BLOCK_KINDS) {
      const b = createBlock({ kind }, { id: bid("b1"), items: items("push-up") });
      expect(BlockSchema.safeParse(b).success, kind).toBe(true);
    }
    expect(BlockSchema.safeParse({ id: "b1", kind: "yoga", items: [] }).success).toBe(false);
  });
  it("palette has unique presets, each resolving to its kind", () => {
    const presets = PALETTE.map((t) => t.preset);
    expect(new Set(presets).size).toBe(presets.length);
    expect(PALETTE.find((t) => t.preset === "drop")).toMatchObject({ kind: "sets", label: "Drop set" });
    for (const t of PALETTE) expect(createBlock({ preset: t.preset }, { id: bid("b1"), items: [] }).kind).toBe(t.kind);
  });
  it("preset wins over kind; unknown or missing preset/kind is rejected", () => {
    expect(createBlock({ kind: "emom", preset: "tabata" }, { id: bid("b1"), items: [] }).kind).toBe("timed");
    expect(() => createBlock({ preset: "zumba" }, { id: bid("b1"), items: [] })).toThrow(/zumba/);
    expect(() => createBlock({}, { id: bid("b1"), items: [] })).toThrow(/kind or preset/);
  });
  it("kindsReference documents every kind and preset", () => {
    const ref = kindsReference();
    for (const kind of BLOCK_KINDS) expect(ref).toContain(`\`${kind}\``);
    for (const t of PALETTE) expect(ref).toContain(`\`${t.preset}\``);
  });
  it("patchBlock validates through the kind and keeps other fields", () => {
    const b = createBlock({ preset: "tabata" }, { id: bid("b1"), items: items("push-up") });
    expect(patchBlock(b, { rounds: 4 })).toMatchObject({ kind: "timed", rounds: 4, workSeconds: 20, restSeconds: 10 });
    expect(() => patchBlock(b, { rounds: 0 })).toThrow();
    expect(() => patchBlock(b, { mode: "drop" })).toThrow();
  });
  it("setItemPrescription merges over the item's prescription and validates", () => {
    const b = createBlock({ kind: "emom" }, { id: bid("b1"), items: items("push-up") });
    expect(setItemPrescription(b, iid("i1"), { target: { seconds: 30 } }).items[0]).toEqual({ id: "i1", exercise: "push-up", target: { seconds: 30 } });
    expect(() => setItemPrescription(b, iid("i9"), { target: { reps: 1 } })).toThrow(/i9/);
    expect(() => setItemPrescription(b, iid("i1"), { target: {} })).toThrow();
  });
});

describe("kind defaults", () => {
  it("timed presets", () => {
    expect(createBlock({ preset: "tabata" }, { id: bid("b1"), items: [] })).toMatchObject({ workSeconds: 20, restSeconds: 10, rounds: 8 });
    expect(createBlock({ preset: "circuit" }, { id: bid("b1"), items: [] })).toMatchObject({ workSeconds: 45, restSeconds: 15, rounds: 3 });
  });
  it("emom defaults to 8 x 60s with 10 reps per item", () => {
    expect(createBlock({ kind: "emom" }, { id: bid("b1"), items: items("push-up") })).toEqual({
      id: "b1",
      kind: "emom",
      minutes: 8,
      intervalSeconds: 60,
      items: [{ id: "i1", exercise: "push-up", target: { reps: 10 } }],
    });
  });
  it("sets presets pick the mode, its rests and a starting ladder", () => {
    expect(setsBlock("straight")).toMatchObject({ mode: "straight", restSeconds: 90, rounds: 1, roundRestSeconds: 90, items: [{ sets: 3, targets: [{ reps: 10 }] }] });
    expect(setsBlock("straight").items[0]).not.toHaveProperty("ladder");
    expect(setsBlock("superset")).toMatchObject({ mode: "straight" });
    expect(setsBlock("pyramid")).toMatchObject({ mode: "pyramid", restSeconds: 30, rounds: 1, items: [{ sets: 5, ladder: { top: { reps: 12 }, step: 4 } }] });
    expect(setsBlock("pyramid").items[0]!.targets).toEqual([{ reps: 4 }, { reps: 8 }, { reps: 12 }, { reps: 8 }, { reps: 4 }]);
    expect(setsBlock("drop")).toMatchObject({ mode: "drop", restSeconds: 0, rounds: 1, roundRestSeconds: 90, items: [{ sets: 1, targets: [{ reps: 12 }, { reps: 8 }, { reps: 4 }] }] });
  });
  it("a new sets item copies the last item's prescription so a superset partner matches", () => {
    const b = asSets(setItemPrescription(setsBlock("straight"), iid("i1"), { sets: 4, targets: [{ reps: 8, kg: 16 }] }));
    expect(newItemIn(b, iid("i2"), xid("trx-face-pull"), LIB)).toEqual({ id: "i2", exercise: "trx-face-pull", sets: 4, targets: [{ reps: 8, kg: 16 }] });
  });
});

describe("sets mode rules", () => {
  it("refine names the item that breaks its mode's shape", () => {
    const b = setsBlock("pyramid");
    const broken = { ...b, items: [{ ...b.items[0]!, targets: [{ reps: 5 }] }] };
    const r = BlockSchema.safeParse(broken);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("item i1: pyramid needs one target per set (5 sets, 1 targets, ladder)");
    expect(BlockSchema.safeParse({ ...b, mode: "straight" }).success).toBe(false);
    const drop = setsBlock("drop");
    expect(BlockSchema.safeParse({ ...drop, items: [{ ...drop.items[0]!, sets: 3 }] }).success).toBe(false);
  });
  it("straight has no rounds", () => {
    const r = BlockSchema.safeParse(patchBlock(setsBlock("straight"), { rounds: 2 }));
    expect(JSON.stringify(r.error?.issues)).toContain("straight sets have no rounds");
    expect(patchBlock(setsBlock("pyramid"), { rounds: 2 })).toMatchObject({ rounds: 2 });
  });
  it("straight -> pyramid derives a ladder from the target with step 2, kg copied", () => {
    const b = asSets(setItemPrescription(setsBlock("straight"), iid("i1"), { sets: 4, targets: [{ reps: 8, kg: 16 }] }));
    const p = patchBlock(b, { mode: "pyramid" }) as SetsBlock;
    expect(p).toMatchObject({ restSeconds: 30, rounds: 1 });
    expect(p.items[0]).toMatchObject({ sets: 7, ladder: { top: { reps: 8, kg: 16 }, step: 2 } });
    expect(p.items[0]!.targets.map((t) => ("reps" in t ? t.reps : 0))).toEqual([2, 4, 6, 8, 6, 4, 2]);
    expect(p.items[0]!.targets.every((t) => t.kg === 16)).toBe(true);
    expect(BlockSchema.safeParse(p).success).toBe(true);
  });
  it("seconds targets get a 10s step; a chain too long for the cap gets a wider step", () => {
    const timed = asSets(setItemPrescription(setsBlock("straight"), iid("i1"), { targets: [{ seconds: 30 }] }));
    expect((patchBlock(timed, { mode: "drop" }) as SetsBlock).items[0]!.targets).toEqual([{ seconds: 30 }, { seconds: 20 }, { seconds: 10 }]);
    const long = asSets(setItemPrescription(setsBlock("straight"), iid("i1"), { targets: [{ reps: 50 }] }));
    const p = patchBlock(long, { mode: "pyramid" }) as SetsBlock;
    expect(p.items[0]!.ladder).toEqual({ top: { reps: 50 }, step: 3 });
    expect(BlockSchema.safeParse(p).success).toBe(true);
  });
  it("pyramid -> straight keeps the top target, 3 sets", () => {
    const p = patchBlock(setsBlock("pyramid"), { mode: "straight" }) as SetsBlock;
    expect(p).toMatchObject({ restSeconds: 90, rounds: 1, items: [{ sets: 3, targets: [{ reps: 12 }] }] });
    expect(p.items[0]).not.toHaveProperty("ladder");
  });
  it("pyramid <-> drop keeps the ladder and the rounds", () => {
    const p = patchBlock(setsBlock("pyramid"), { rounds: 2, roundRestSeconds: 60 }) as SetsBlock;
    const d = patchBlock(p, { mode: "drop" }) as SetsBlock;
    expect(d).toMatchObject({ restSeconds: 0, rounds: 2, roundRestSeconds: 60, items: [{ sets: 1, ladder: { top: { reps: 12 }, step: 4 }, targets: [{ reps: 12 }, { reps: 8 }, { reps: 4 }] }] });
    expect((patchBlock(d, { mode: "pyramid" }) as SetsBlock).items[0]!.targets).toHaveLength(5);
  });
  it("a v1 pyramid without a ladder switches to drop from its largest target", () => {
    const b = { ...setsBlock("pyramid"), items: [{ id: iid("i1"), exercise: xid("push-up"), sets: 3, targets: [{ reps: 8 }, { reps: 10 }, { reps: 12 }] }] } as SetsBlock;
    expect((patchBlock(b, { mode: "drop" }) as SetsBlock).items[0]).toMatchObject({ ladder: { top: { reps: 12 }, step: 2 }, targets: [{ reps: 12 }, { reps: 10 }, { reps: 8 }, { reps: 6 }, { reps: 4 }, { reps: 2 }] });
  });
  it("a patch that keeps the mode does not reshape", () => {
    const b = setsBlock("drop");
    expect(patchBlock(b, { mode: "drop", restSeconds: 30 })).toEqual({ ...b, restSeconds: 30 });
  });
  it("a hand-edited step survives a rounds change; only top and step recalculate", () => {
    const b = asSets(setItemPrescription(setsBlock("drop"), iid("i1"), { targets: [{ reps: 12, kg: 20 }, { reps: 9 }, { reps: 4, kg: 10 }], ladder: { top: { reps: 12, kg: 20 }, step: 4 } }));
    expect(b.items[0]!.targets[1]).toEqual({ reps: 9 }); // ladder + targets together: stored as given
    const r = patchBlock(b, { rounds: 2 }) as SetsBlock;
    expect(r.items[0]).toEqual(b.items[0]);
    const s = asSets(setItemPrescription(r, iid("i1"), { ladder: { top: { reps: 12, kg: 20 }, step: 3 } }));
    expect(s.items[0]!.targets).toEqual([{ reps: 12, kg: 20 }, { reps: 9, kg: 20 }, { reps: 6, kg: 10 }, { reps: 3, kg: 20 }]);
  });
  it("facets: the mode, plus superset / giant set by item count", () => {
    expect(blockFacets(setsBlock("pyramid"))).toEqual(["pyramid"]);
    expect(blockFacets(setsBlock("straight", "push-up", "pull-up"))).toEqual(["straight", "superset"]);
    expect(blockFacets(setsBlock("drop", "push-up", "pull-up", "dead-hang"))).toEqual(["drop", "giant set"]);
    expect(blockFacets(createBlock({ kind: "emom" }, { id: bid("b1"), items: [] }))).toEqual([]);
  });
});

describe("sets prescriptions with a ladder", () => {
  it("a ladder alone calculates targets and the derived sets", () => {
    const p = asSets(setItemPrescription(setsBlock("pyramid"), iid("i1"), { ladder: { top: { reps: 11 }, step: 2 } }));
    expect(p.items[0]).toMatchObject({ sets: 11, ladder: { top: { reps: 11 }, step: 2 } });
    const d = asSets(setItemPrescription(setsBlock("drop"), iid("i1"), { ladder: { top: { seconds: 60 }, step: 15 } }));
    expect(d.items[0]).toMatchObject({ sets: 1, targets: [{ seconds: 60 }, { seconds: 45 }, { seconds: 30 }, { seconds: 15 }] });
  });
  it("hand-set targets drop the ladder; ladder null drops it too", () => {
    const t = asSets(setItemPrescription(setsBlock("pyramid"), iid("i1"), { targets: [{ reps: 5 }, { reps: 6 }] }));
    expect(t.items[0]).toEqual({ id: "i1", exercise: "push-up", sets: 2, targets: [{ reps: 5 }, { reps: 6 }] });
    const n = asSets(setItemPrescription(setsBlock("drop"), iid("i1"), { ladder: null }));
    expect(n.items[0]).toEqual({ id: "i1", exercise: "push-up", sets: 1, targets: [{ reps: 12 }, { reps: 8 }, { reps: 4 }] });
  });
  it("refuses a sets count for pyramid and drop instead of changing its meaning", () => {
    expect(() => setItemPrescription(setsBlock("drop"), iid("i1"), { sets: 3 })).toThrow(/item i1 \(sets\): a drop set is one set; use the block's rounds to repeat it/);
    expect(() => setItemPrescription(setsBlock("pyramid"), iid("i1"), { sets: 3 })).toThrow(/pyramid sets come from the ladder/);
    // The derived value itself is accepted, so a full prescription read back from a doc can be sent again.
    expect(asSets(setItemPrescription(setsBlock("drop"), iid("i1"), { sets: 1, targets: [{ reps: 8 }, { reps: 6 }] })).items[0]!.sets).toBe(1);
    expect(asSets(setItemPrescription(setsBlock("pyramid"), iid("i1"), { sets: 3, targets: [{ reps: 8 }, { reps: 9 }, { reps: 8 }] })).items[0]!.sets).toBe(3);
  });
  it("checks the ladder even when targets come with it", () => {
    expect(() => setItemPrescription(setsBlock("pyramid"), iid("i1"), { ladder: { top: { reps: 30 }, step: 1 }, targets: [{ reps: 1 }] })).toThrow(/max 40/);
  });
  it("rejects a ladder that gives no drop, and any ladder on straight sets", () => {
    expect(() => setItemPrescription(setsBlock("drop"), iid("i1"), { ladder: { top: { reps: 3 }, step: 5 } })).toThrow(/item i1 \(sets\): .*no drop/);
    const s = setItemPrescription(setsBlock("straight"), iid("i1"), { ladder: { top: { reps: 3 }, step: 1 } });
    expect(BlockSchema.safeParse(s).success).toBe(false);
  });
});
