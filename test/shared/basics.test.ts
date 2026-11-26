import { describe, expect, it } from "vitest";
import { EquipmentSchema, exerciseLabel, equipmentInUse, libraryOf } from "../../shared/exercise";
import { formatTarget, TargetSchema } from "../../shared/target";
import { exercise, LIB, xid } from "./fixtures";

describe("formatTarget", () => {
  it("renders reps, seconds and load", () => {
    expect(formatTarget({ reps: 8 })).toBe("8");
    expect(formatTarget({ reps: 8, kg: 16 })).toBe("8 @ 16kg");
    expect(formatTarget({ seconds: 30 })).toBe("30s");
    expect(formatTarget({ seconds: 45, kg: 10 })).toBe("45s @ 10kg");
  });
  it("rejects a target with neither or both of reps and seconds", () => {
    expect(TargetSchema.safeParse({}).success).toBe(false);
    expect(TargetSchema.safeParse({ reps: 5, seconds: 30 }).success).toBe(false);
  });
});

describe("equipment", () => {
  it("normalizes free text to a slug", () => {
    expect(EquipmentSchema.parse("Kettle Bell")).toBe("kettle-bell");
    expect(EquipmentSchema.parse("  TRX ")).toBe("trx");
    expect(EquipmentSchema.safeParse("!!!").success).toBe(false);
  });
  it("derives suggestions from the active library, sorted and distinct", () => {
    const lib = libraryOf([
      exercise("a", ["core"], { equipment: ["trx", "dumbbell"] }),
      exercise("b", ["core"], { equipment: ["dumbbell"] }),
      exercise("c", ["core"], { equipment: ["sled"], archivedAt: "2026-01-01T00:00:00.000Z" }),
    ]);
    expect(equipmentInUse(lib)).toEqual(["dumbbell", "trx"]);
  });
});

describe("exerciseLabel", () => {
  it("shows name, L/R for leftRight, archived, and falls back to the id", () => {
    expect(exerciseLabel(LIB, xid("push-up"))).toBe("Push-up");
    expect(exerciseLabel(LIB, xid("side-plank"))).toBe("Side plank L/R");
    expect(exerciseLabel(LIB, xid("old-move"))).toBe("Old move (archived)");
    expect(exerciseLabel(LIB, xid("nope"))).toBe("nope");
  });
});
