type RuinKind = "flagstone" | "rubble" | "column" | "arch" | "fountain";

export interface RuinTile {
  x: number;
  y: number;
  kind: RuinKind;
  edge?: boolean;
}

const quiet: RuinKind[] = ["flagstone", "rubble"];
const clearance: Partial<Record<RuinKind, RuinKind[]>> = {
  fountain: ["flagstone", "rubble"],
  arch: ["flagstone", "column", "rubble"],
  column: ["flagstone", "rubble", "arch"],
};

function fits(a: RuinKind, b: RuinKind): boolean {
  return (clearance[a]?.includes(b) ?? true) && (clearance[b]?.includes(a) ?? true);
}

/** Collapse the lowest-entropy courtyard cells, propagating neighbour rules after each choice. */
export function collapseRuin(x: number, y: number, roll: () => number): RuinTile[] {
  const width = 5, depth = 4, spacing = 24;
  const hasFountain = roll() < 0.65;
  const cells = Array.from({ length: width * depth }, (_, i) => {
    const col = i % width, row = Math.floor(i / width);
    const border = col === 0 || col === width - 1 || row === 0 || row === depth - 1;
    return {
      x: x + (col - 2) * spacing, y: y + row * spacing,
      edge: border,
      choices: (() => {
        if (col === 2) {
          if (row === 0) return ["arch"] as RuinKind[];
          if (row === depth - 1 && hasFountain) return ["fountain"] as RuinKind[];
          return ["flagstone"] as RuinKind[];
        }
        if (col === 0 || col === width - 1) return [...quiet, "column"] as RuinKind[];
        return [...quiet];
      })(),
      neighbors: [col > 0 ? i - 1 : -1, col < width - 1 ? i + 1 : -1,
        row > 0 ? i - width : -1, row < depth - 1 ? i + width : -1].filter(index => index >= 0),
    };
  });
  const propagate = (pending: typeof cells): void => {
    while (pending.length) {
      const source = pending.pop()!;
      for (const index of source.neighbors) {
        const target = cells[index];
        const allowed = target.choices.filter(kind => source.choices.some(other => fits(kind, other)));
        if (allowed.length === target.choices.length) continue;
        target.choices = allowed;
        pending.push(target);
      }
    }
  };
  propagate(cells.filter(cell => cell.choices.length === 1));
  for (;;) {
    const open = cells.filter(cell => cell.choices.length > 1);
    if (!open.length) break;
    const entropy = Math.min(...open.map(cell => cell.choices.length));
    const candidates = open.filter(cell => cell.choices.length === entropy);
    const selected = candidates[Math.floor(roll() * candidates.length)];
    const index = roll() < 0.48 ? 0 : Math.floor(roll() * selected.choices.length);
    selected.choices = [selected.choices[index]];
    propagate([selected]);
  }
  return cells.map(({ x, y, edge, choices }) => ({ x, y, edge, kind: choices[0] }));
}
