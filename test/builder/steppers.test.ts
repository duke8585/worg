import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { editorFor } from "../../src/builder/kindEditors";
import { createBlock, PALETTE } from "../../shared/kinds/registry";
import { bid, iid, xid } from "../shared/fixtures";

/** Every "+"/"-" button in a block's editor, as its aria-label ("Rest plus 1"). */
const stepperLabels = (preset: string): string[] => {
  const block = createBlock({ preset }, { id: bid("b1"), items: [{ id: iid("i1"), exercise: xid("push-up") }] });
  const ed = editorFor(block);
  const dispatch = () => {};
  const html =
    renderToStaticMarkup(createElement(ed.Fields, { block, dispatch })) +
    (ed.ItemPrescription ? renderToStaticMarkup(createElement(ed.ItemPrescription, { block, dispatch, itemId: block.items[0]!.id })) : "");
  return [...html.matchAll(/aria-label="([^"]* (?:plus|minus) [^"]*)"/g)].map((m) => m[1]!);
};

describe("builder steppers", () => {
  it.each(PALETTE.map((p) => p.preset))("%s: every stepper moves by 1", (preset) => {
    for (const label of stepperLabels(preset)) expect(label).toMatch(/ (plus|minus) 1$/);
  });
});
