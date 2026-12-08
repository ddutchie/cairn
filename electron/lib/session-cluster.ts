/**
 * Pure clustering and naming for conversation topic groups. No I/O: the
 * orchestration (index, load, store) lives in session-groups.ts.
 *
 * Clustering is average-linkage agglomerative over cosine similarity, built
 * once as a dendrogram with the nearest-neighbour-chain algorithm (O(n²)) and
 * then cut at the threshold that gives sensible groups. The cut adapts to the
 * data because how similar "same topic" looks depends on the model and on how
 * alike a project's conversations are overall.
 */

/** Unit-length mean of a session's exchange vectors; later exchanges weigh a bit more. */
export function sessionVector(chunks: Array<{ idx: number; vector: number[] }>): Float32Array | undefined {
  if (chunks.length === 0) return undefined;
  const sorted = [...chunks].sort((a, b) => a.idx - b.idx);
  const dim = sorted[0].vector.length;
  const out = new Float32Array(dim);
  sorted.forEach((c, i) => {
    const w = 1 + i / sorted.length;
    for (let d = 0; d < dim && d < c.vector.length; d++) out[d] += w * c.vector[d];
  });
  return normalize(out);
}

export function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

/**
 * Subtract the set's mean and renormalise. Conversations in one project share a lot (its domain,
 * its people, the assistant's style), which pushes every pair to 0.7–0.9 and hides the topics;
 * removing the shared part spreads them out. Similarities afterwards sit around 0, not 0.8.
 */
export function centerVectors(vectors: Float32Array[]): Float32Array[] {
  if (vectors.length === 0) return [];
  const mean = new Float32Array(vectors[0].length);
  for (const v of vectors) for (let i = 0; i < mean.length; i++) mean[i] += v[i] / vectors.length;
  return vectors.map((v) => normalize(Float32Array.from(v, (x, i) => x - mean[i])));
}

export function centroidOf(vectors: Float32Array[]): Float32Array {
  const out = new Float32Array(vectors[0]?.length ?? 0);
  for (const v of vectors) for (let i = 0; i < out.length; i++) out[i] += v[i];
  return normalize(out);
}

export interface Merge { a: number; b: number; sim: number }

/** Average-linkage dendrogram (nearest-neighbour chain). `a`/`b` are indices of a member of each side. */
export function dendrogram(vectors: Float32Array[]): Merge[] {
  const n = vectors.length;
  if (n < 2) return [];
  const S = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const s = dot(vectors[i], vectors[j]); S[i * n + j] = s; S[j * n + i] = s; }
  const size = new Int32Array(n).fill(1);
  const alive = new Uint8Array(n).fill(1);
  let left = n;
  const merges: Merge[] = [];
  const chain: number[] = [];
  while (left > 1) {
    if (chain.length === 0) { for (let i = 0; i < n; i++) if (alive[i]) { chain.push(i); break; } }
    const a = chain[chain.length - 1];
    const prev = chain.length >= 2 ? chain[chain.length - 2] : -1;
    let best = prev;
    let bestSim = prev >= 0 ? S[a * n + prev] : -Infinity;
    for (let c = 0; c < n; c++) {
      if (!alive[c] || c === a) continue;
      const s = S[a * n + c];
      if (s > bestSim) { bestSim = s; best = c; }
    }
    if (best === prev) {
      chain.pop(); chain.pop();
      merges.push({ a, b: prev, sim: bestSim });
      // Merge prev into a (Lance–Williams for average linkage).
      const sa = size[a], sb = size[prev];
      for (let c = 0; c < n; c++) {
        if (!alive[c] || c === a || c === prev) continue;
        const s = (sa * S[a * n + c] + sb * S[prev * n + c]) / (sa + sb);
        S[a * n + c] = s; S[c * n + a] = s;
      }
      size[a] = sa + sb;
      alive[prev] = 0;
      left--;
    } else {
      chain.push(best);
    }
  }
  return merges;
}

/** Cluster labels (root index per point) after applying every merge at or above `threshold`. */
export function cut(n: number, merges: Merge[], threshold: number): number[] {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (const m of merges) if (m.sim >= threshold) parent[find(m.b)] = find(m.a);
  return parent.map((_, i) => find(i));
}

export interface ClusterOptions { minSim?: number; maxSim?: number; step?: number }

/**
 * Groups (index lists, size ≥ 2) and the threshold used. Points in no group fit nowhere ("Other");
 * the cut aims to group at least 80% of them.
 * Takes the tightest cut that still groups most conversations, without one group swallowing the
 * project or splitting it into more groups than a sidebar can show.
 */
export function clusterVectors(vectors: Float32Array[], opts: ClusterOptions = {}): { groups: number[][]; threshold: number } {
  const n = vectors.length;
  if (n < 3) return { groups: [], threshold: 1 };
  const merges = dendrogram(vectors);
  // Defaults are for centred vectors (centerVectors).
  const minSim = opts.minSim ?? 0, maxSim = opts.maxSim ?? 0.6, step = opts.step ?? 0.01;
  const maxGroups = Math.max(3, Math.round(Math.sqrt(n) * 1.5));
  type Cand = { t: number; groups: number[][]; coverage: number; maxShare: number };
  const cands: Cand[] = [];
  for (let t = maxSim; t >= minSim - 1e-9; t -= step) {
    const labels = cut(n, merges, t);
    const byRoot = new Map<number, number[]>();
    labels.forEach((r, i) => (byRoot.get(r) ?? byRoot.set(r, []).get(r)!).push(i));
    const groups = [...byRoot.values()].filter((g) => g.length >= 2).sort((x, y) => y.length - x.length);
    const covered = groups.reduce((s, g) => s + g.length, 0);
    cands.push({ t, groups, coverage: covered / n, maxShare: (groups[0]?.length ?? 0) / n });
  }
  const shareCap = n < 8 ? 1 : 0.5;
  const valid = cands.filter((c) => c.maxShare <= shareCap && c.groups.length <= maxGroups && c.groups.length > 0);
  const pick = valid.find((c) => c.coverage >= 0.8)
    ?? [...valid].sort((x, y) => y.coverage - x.coverage)[0]
    ?? [...cands].sort((x, y) => y.coverage * (1 - y.maxShare) - x.coverage * (1 - x.maxShare))[0];
  return { groups: pick.groups, threshold: pick.t };
}

// ── Naming ───────────────────────────────────────────────────────────────────

const STOP = new Set((
  "the and for with from into onto this that these those what when where which while about after before over under "
  + "your you our are was were has have had not but can could should would will just then than them they their there "
  + "its it's how why who all any some more most other new add adds added use using used make making get set fix fixes fixed "
  + "via per off out up down also only into chat session sessions coding conversation thread untitled task ad-hoc adhoc "
  + "help need want please let lets let's like look check update updates updated change changes run running work working "
  + "issue issues question questions thing things stuff one two does did done doing "
  + "i'm i've we're there here today tomorrow yesterday week now know think see try give show tell find create "
  + "write read able sure okay yes hey hello thanks thank going into been being very really much many"
).split(/\s+/));

export function titleTokens(title: string): string[] {
  return [...new Set(title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)))];
}

/**
 * A short name per group from the words its members' titles share, weighted against how common
 * each word is across the whole project. Falls back to the most central member's title.
 */
export function nameGroups(groups: Array<{ titles: string[]; centralTitle: string }>, allTitles: string[]): string[] {
  const df = new Map<string, number>();
  for (const t of allTitles) for (const w of titleTokens(t)) df.set(w, (df.get(w) ?? 0) + 1);
  const N = Math.max(1, allTitles.length);
  const used = new Set<string>();
  return groups.map((g) => {
    const tf = new Map<string, number>();
    for (const t of g.titles) for (const w of titleTokens(t)) tf.set(w, (tf.get(w) ?? 0) + 1);
    const minHits = g.titles.length >= 3 ? 2 : 1;
    const ranked = [...tf.entries()]
      .filter(([, c]) => c >= minHits)
      .map(([w, c]) => ({ w, s: (c / g.titles.length) * Math.log(1 + N / (df.get(w) ?? 1)) }))
      .sort((a, b) => b.s - a.s || a.w.localeCompare(b.w))
      .map((x) => x.w);
    let name = "";
    for (let k = Math.min(2, ranked.length); k >= 1 && k <= Math.min(4, ranked.length); k++) {
      name = cap(ranked.slice(0, k).join(", "));
      if (!used.has(name.toLowerCase())) break;
    }
    if (!name || used.has(name.toLowerCase())) name = shorten(g.centralTitle) || "Untitled group";
    used.add(name.toLowerCase());
    return name;
  });
}

function cap(s: string): string { return s.charAt(0).toUpperCase() + s.slice(1); }
function shorten(s: string): string { const t = s.trim(); return t.length > 40 ? `${t.slice(0, 39)}…` : t; }
