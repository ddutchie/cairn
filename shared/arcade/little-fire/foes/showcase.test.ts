import { describe, expect, it } from "vitest";
import type { FoeKind } from "../models";
import { FOES } from "./index";
import { foeMoves, showcaseFoe, stageMove } from "./showcase";

describe("foe showcase moves", () => {
  it("only set brain fields the kind's brain has, with the same types", () => {
    const found: string[] = [];
    for (const kind of Object.keys(FOES) as FoeKind[]) {
      const fresh = (FOES[kind].brain?.(1) ?? {}) as Record<string, unknown>;
      for (const move of foeMoves(kind)) {
        for (const tick of [0, Math.floor(move.ticks / 2), move.ticks - 1]) {
          const foe = showcaseFoe(kind);
          stageMove(foe, move, tick);
          for (const [k, v] of Object.entries((foe.brain ?? {}) as Record<string, unknown>)) {
            if (!(k in fresh)) found.push(`${kind} ${move.name}: sets unknown brain field "${k}"`);
            else if (typeof v !== typeof fresh[k]) found.push(`${kind} ${move.name}: "${k}" is ${typeof v}, brain has ${typeof fresh[k]}`);
          }
        }
      }
    }
    expect(found).toEqual([]);
  });

  it("names each move once per kind", () => {
    for (const kind of Object.keys(FOES) as FoeKind[]) {
      const names = foeMoves(kind).map((m) => m.name);
      expect(new Set(names).size, kind).toBe(names.length);
    }
  });
});
