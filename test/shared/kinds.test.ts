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
  it("sets presets pick the mode and starting targets", () => {
    expect(setsBlock("straight")).toMatchObject({ mode: "straight", restSeconds: 90, items: [{ sets: 3, targets: [{ reps: 10 }] }] });
    expect(setsBlock("superset")).toMatchObject({ mode: "straight" });
    expect(setsBlock("drop").mode).toBe("drop");
    expect(setsBlock("drop").items[0]!.targets).toHaveLength(3);
    expect(setsBlock("pyramid")).toMatchObject({ mode: "pyramid", items: [{ sets: 3, targets: [{ reps: 12 }, { reps: 10 }, { reps: 8 }] }] });
  });
  it("a new sets item copies the last item's prescription so a superset partner matches", () => {
    const b = asSets(setItemPrescription(setsBlock("straight"), iid("i1"), { sets: 4, targets: [{ reps: 8, kg: 16 }] }));
    expect(newItemIn(b, iid("i2"), xid("trx-face-pull"), LIB)).toEqual({ id: "i2", exercise: "trx-face-pull", sets: 4, targets: [{ reps: 8, kg: 16 }] });
  });
});

describe("sets mode rules", () => {
  it("refine names the item that breaks its mode's target count", () => {
    const b = setsBlock("pyramid");
    const broken = { ...b, items: [{ ...b.items[0]!, targets: [{ reps: 5 }] }] };
    const r = BlockSchema.safeParse(broken);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("item i1: pyramid needs one target per set (3 sets, 1 targets)");
    expect(BlockSchema.safeParse({ ...b, mode: "straight" }).success).toBe(false);
  });
  it("straight -> pyramid repeats the target per set", () => {
    const b = asSets(setItemPrescription(setsBlock("straight"), iid("i1"), { sets: 4, targets: [{ reps: 8, kg: 16 }] }));
    const p = patchBlock(b, { mode: "pyramid" }) as SetsBlock;
    expect(p.items[0]!.targets).toEqual(Array(4).fill({ reps: 8, kg: 16 }));
    expect(BlockSchema.safeParse(p).success).toBe(true);
  });
  it("pyramid -> straight keeps the first target", () => {
    const p = patchBlock(setsBlock("pyramid"), { mode: "straight" }) as SetsBlock;
    expect(p.items[0]!.targets).toEqual([{ reps: 12 }]);
  });
  it("straight -> drop invents a lighter second step", () => {
    const b = asSets(setItemPrescription(setsBlock("straight"), iid("i1"), { targets: [{ reps: 10, kg: 20 }] }));
    const d = patchBlock(b, { mode: "drop" }) as SetsBlock;
    expect(d.items[0]!.targets).toEqual([
      { reps: 10, kg: 20 },
      { reps: 8, kg: 16 },
    ]);
  });
  it("drop -> straight keeps the first target; pyramid -> drop keeps a chain of >= 2", () => {
    expect((patchBlock(setsBlock("drop"), { mode: "straight" }) as SetsBlock).items[0]!.targets).toEqual([{ reps: 12 }]);
    expect((patchBlock(setsBlock("pyramid"), { mode: "drop" }) as SetsBlock).items[0]!.targets).toHaveLength(3);
  });
  it("drop -> pyramid gives one target per set", () => {
    const b = asSets(setItemPrescription(setsBlock("drop"), iid("i1"), { sets: 4 }));
    const p = patchBlock(b, { mode: "pyramid" }) as SetsBlock;
    expect(p.items[0]!.targets).toHaveLength(4);
    expect(BlockSchema.safeParse(p).success).toBe(true);
  });
  it("a patch that keeps the mode does not reshape", () => {
    const b = setsBlock("drop");
    expect(patchBlock(b, { mode: "drop", restSeconds: 30 })).toEqual({ ...b, restSeconds: 30 });
  });
});
