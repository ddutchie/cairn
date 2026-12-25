/**
 * Keeping a copy of the game's state on another device. `Watcher` remembers what
 * it last sent of each value and finds what has changed; `Mirror` puts those
 * changes into the copy.
 *
 * Most of what changes is a timer. A number that moves by the same amount every
 * tick is sent once with its pace, and the copy moves it on by itself, so a
 * hundred running timers cost nothing until one of them is reset.
 *
 * A change is JSON, read by what it lands on:
 *   3, "a", null        a new value                 [3, -1]   a value, and its pace per tick
 *   { key: change }     inside an object or array, which is made if it is not there ("-" keys gone, "#" an array's length)
 *   { "+": [...], "-": [...], "@": [[id, change]] }   a list, set or map: added, gone, and changed ("0": emptied first)
 *   { "=": ... }        the whole of something small
 */

/** How to watch a value. Without a rule a value is watched for what it is: numbers, plain objects, arrays, sets, maps. */
export type Rule =
  /** Sent whole whenever anything in it changes: for small things with no timers. */
  | "whole"
  | "skip"
  /** Sent when its owner appears, and never again. */
  | "born"
  /** A foe or nothing: sent as its id. */
  | "foe"
  | Shape;

export interface Shape {
  /** Rules for particular keys. */
  keys?: Readonly<Record<string, Rule>>;
  /** Watch only the keys named above. */
  only?: boolean;
  /** The rule for each element of an array, list or map. */
  each?: Rule;
  /** An array whose elements come and go: known by their `id`. */
  list?: boolean;
  /** A set that only grows: looked through when its size changes. */
  grows?: boolean;
  /** A map from foes to something: the keys are sent as their ids. */
  foes?: boolean;
  /** New elements move at once: the keys that do, and their pace or the key that holds it. */
  drift?: Readonly<Record<string, string | number>>;
}

export type Change = unknown;
type Json = Record<string, unknown>;
type Obj = Record<string, unknown>;

const NONE: Shape = {};
const shapeOf = (rule: Rule | undefined): Shape => typeof rule === "object" ? rule : NONE;
const plain = (v: object): boolean => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };
const idOf = (v: unknown): string | number => (v as { id: string | number }).id;
/** To a thousandth: finer than anything drawn, and short to write. */
const round = (n: number): number => Number.isInteger(n) ? n : Math.round(n * 1000) / 1000;
/** A timer stops at nought; both sides know it. */
export const paced = (value: number, pace: number, ticks: number): number =>
  pace < 0 && value >= 0 ? Math.max(0, value + pace * ticks) : value + pace * ticks;

// ── Writing values ───────────────────────────────────────────────────────────

/** A value as JSON, leaving out what its rule leaves out. */
export function pack(v: unknown, rule?: Rule): unknown {
  if (typeof v === "number") return Number.isFinite(v) ? round(v) : { "~n": String(v) };
  if (v === null || typeof v !== "object") return v;
  if (rule === "foe") return { "~foe": idOf(v) };
  const { keys, only, each, foes } = shapeOf(rule);
  if (v instanceof Set) return { "~s": [...v] };
  if (v instanceof Map) return { "~m": [...v].map(([k, x]) => [foes ? idOf(k) : k, pack(x, each)]) };
  if (Array.isArray(v)) return v.map(x => pack(x, each));
  const out: Obj = {};
  for (const key in v) {
    const kid = keys?.[key], x = (v as Obj)[key];
    if (kid === "skip" || (only && !kid) || typeof x === "function" || x === undefined) continue;
    out[key] = pack(x, kid);
  }
  return out;
}

// ── Finding changes ──────────────────────────────────────────────────────────

/** A number as last sent: its value then, its pace, and the tick; and as last seen, with the step it took. */
interface Num { n: number; pace: number; at: number; seen: number; seenAt: number; step: number }
type Shadow =
  | { is: "value"; v: unknown }
  | { is: "number"; num: Num }
  | { is: "whole"; text: string }
  | { is: "object"; kids: Map<string, Shadow> }
  | { is: "array"; kids: Shadow[] }
  | { is: "list"; kids: Map<string | number, Shadow> }
  | { is: "set"; of: Set<unknown> }
  | { is: "map"; kids: Map<unknown, Shadow> };

const newNumber = (n: number, at: number, pace = 0): Shadow => ({ is: "number", num: { n: round(n), pace, at, seen: n, seenAt: at, step: pace } });

/** Changes smaller than this are left until they add up. */
const CLOSE = 0.004;

const paceOf = (v: Obj, pace: string | number): number => round(typeof pace === "number" ? pace : v[pace] as number);

/** What `v` looks like once sent. */
function shadowOf(v: unknown, rule: Rule | undefined, at: number, drift?: Shape["drift"]): Shadow {
  if (typeof v === "number") return newNumber(v, at);
  if (v === null || typeof v !== "object") return { is: "value", v };
  if (typeof rule === "string") return { is: "whole", text: JSON.stringify(pack(v, rule)) };
  const { keys, only, each, list, drift: moves } = shapeOf(rule);
  if (v instanceof Set) return { is: "set", of: new Set(v) };
  if (v instanceof Map) return { is: "map", kids: new Map([...v].map(([k, x]) => [k, shadowOf(x, each, at)])) };
  if (Array.isArray(v)) {
    return list ? { is: "list", kids: new Map(v.map(x => [idOf(x), shadowOf(x, each, at, moves)])) } : { is: "array", kids: v.map(x => shadowOf(x, each, at)) };
  }
  const kids = new Map<string, Shadow>();
  for (const key in v) {
    const kid = keys?.[key], x = (v as Obj)[key];
    if (kid === "skip" || kid === "born" || (only && !kid) || typeof x === "function" || x === undefined) continue;
    const pace = drift?.[key];
    kids.set(key, pace !== undefined && typeof x === "number" ? newNumber(x, at, paceOf(v as Obj, pace)) : shadowOf(x, kid, at));
  }
  return { is: "object", kids };
}

export class Watcher {
  private shadow: Shadow | undefined;

  constructor(private readonly rule: Shape) {}

  /** What has changed in `of` since the last look, or undefined. The first look finds everything. */
  look(of: object, tick: number): Change | undefined {
    return this.compare(this.shadow, of, this.rule, tick, now => { this.shadow = now; });
  }

  /** The change from `was` to `v`, and what to remember. */
  private compare(was: Shadow | undefined, v: unknown, rule: Rule | undefined, tick: number, keep: (now: Shadow) => void): Change | undefined {
    if (typeof v === "number") {
      if (was?.is === "number") return this.number(was.num, v, tick);
      keep(newNumber(v, tick));
      return pack(v);
    }
    if (v === null || typeof v !== "object") {
      if (was?.is === "value" && was.v === v) return undefined;
      keep({ is: "value", v });
      return v;
    }
    if (typeof rule === "string") {
      const packed = pack(v, rule), text = JSON.stringify(packed);
      if (was?.is === "whole" && was.text === text) return undefined;
      keep({ is: "whole", text });
      return { "=": packed };
    }
    // Something new is described like a change to something empty.
    const shape = shapeOf(rule), fresh = <T extends Shadow>(now: T): T => { keep(now); return now; };
    if (v instanceof Set) return was?.is === "set" ? this.set(was.of, v, shape) : { "0": 1, ...this.set(fresh({ is: "set", of: new Set() }).of, v, shape) as Json | undefined };
    if (v instanceof Map) return was?.is === "map" ? this.map(was.kids, v, shape, tick) : { "0": 1, ...this.map(fresh({ is: "map", kids: new Map() }).kids, v, shape, tick) as Json | undefined };
    if (Array.isArray(v)) {
      if (shape.list) return was?.is === "list" ? this.list(was.kids, v, shape, tick) : { "0": 1, ...this.list(fresh({ is: "list", kids: new Map() }).kids, v, shape, tick) as Json | undefined };
      return was?.is === "array" ? this.array(was.kids, v, shape, tick)
        : { "#": v.length, ...this.array(fresh({ is: "array", kids: [] }).kids, v, shape, tick) as Json | undefined };
    }
    if (was?.is === "object") return this.object(was, v as Obj, shape, tick);
    // Machinery with a class of its own is watched only where a rule says so.
    if (!rule && !plain(v)) return undefined;
    return this.object(fresh({ is: "object", kids: new Map() }), v as Obj, shape, tick) ?? {};
  }

  private number(was: Num, v: number, tick: number): Change | undefined {
    const since = tick - was.seenAt, step = since > 0 ? (v - was.seen) / since : 0, last = was.step;
    const off = Math.abs(v - paced(was.n, was.pace, tick - was.at));
    was.seen = v;
    was.seenAt = tick;
    was.step = step;
    // NaN is never close, and never equal to itself.
    if (off <= CLOSE || (v !== v && was.n !== was.n)) return undefined;
    if (!Number.isFinite(v) && Object.is(v, was.n)) return undefined;
    // A pace is believed once two looks in a row agree on it: one step alone may be a count going up.
    const pace = step && Math.abs(step - last) < 1e-7 ? step : 0;
    was.n = round(v);
    was.at = tick;
    was.pace = pace;
    return pace ? [was.n, pace] : pack(v);
  }

  private object(was: Extract<Shadow, { is: "object" }>, v: Obj, { keys, only }: Shape, tick: number): Change | undefined {
    let out: Json | undefined, gone: string[] | undefined;
    const { kids } = was;
    const look = (key: string, rule: Rule | undefined) => {
      const x = v[key];
      if (typeof x === "function") return;
      if (x === undefined) {
        if (kids.delete(key)) (gone ??= []).push(key);
        return;
      }
      const change = this.compare(kids.get(key), x, rule, tick, now => { kids.set(key, now); });
      if (change !== undefined) (out ??= {})[key] = change;
    };
    if (only) { for (const key in keys) if (keys[key] !== "skip" && keys[key] !== "born") look(key, keys[key]); }
    else {
      for (const key in v) {
        const rule = keys?.[key];
        if (rule !== "skip" && rule !== "born") look(key, rule);
      }
      if (kids.size) for (const key of kids.keys()) if (!(key in v)) look(key, undefined);
    }
    if (gone) (out ??= {})["-"] = gone;
    return out;
  }

  private array(was: Shadow[], v: readonly unknown[], { each }: Shape, tick: number): Change | undefined {
    let out: Json | undefined;
    if (was.length > v.length) { was.length = v.length; out = { "#": v.length }; }
    for (let i = 0; i < v.length; i++) {
      const change = this.compare(was[i], v[i] === undefined ? null : v[i], each, tick, now => { was[i] = now; });
      if (change !== undefined) (out ??= {})[i] = change;
    }
    return out;
  }

  private list(was: Map<string | number, Shadow>, v: readonly unknown[], { each, drift }: Shape, tick: number): Change | undefined {
    let added: unknown[] | undefined, changed: [string | number, Change][] | undefined, gone: (string | number)[] | undefined;
    for (const x of v) {
      const id = idOf(x), old = was.get(id);
      if (!old) {
        was.set(id, shadowOf(x, each, tick, drift));
        (added ??= []).push(pack(x, each));
        continue;
      }
      const change = this.compare(old, x, each, tick, now => { was.set(id, now); });
      if (change !== undefined) (changed ??= []).push([id, change]);
    }
    if (was.size > v.length) {
      const here = new Set(v.map(idOf));
      for (const id of was.keys()) if (!here.has(id)) { was.delete(id); (gone ??= []).push(id); }
    }
    return added || changed || gone ? { ...added && { "+": added }, ...gone && { "-": gone }, ...changed && { "@": changed } } : undefined;
  }

  private set(was: Set<unknown>, v: ReadonlySet<unknown>, { grows }: Shape): Change | undefined {
    if (grows && was.size === v.size) return undefined;
    let added: unknown[] | undefined, gone: unknown[] | undefined;
    for (const x of v) if (!was.has(x)) { was.add(x); (added ??= []).push(x); }
    if (was.size > v.size) for (const x of was) if (!v.has(x)) { was.delete(x); (gone ??= []).push(x); }
    return added || gone ? { ...added && { "+": added }, ...gone && { "-": gone } } : undefined;
  }

  private map(was: Map<unknown, Shadow>, v: ReadonlyMap<unknown, unknown>, { each, foes }: Shape, tick: number): Change | undefined {
    let changed: [unknown, Change][] | undefined, gone: unknown[] | undefined;
    for (const [key, x] of v) {
      const change = this.compare(was.get(key), x, each, tick, now => { was.set(key, now); });
      if (change !== undefined) (changed ??= []).push([foes ? idOf(key) : key, change]);
    }
    if (was.size > v.size) for (const key of was.keys()) if (!v.has(key)) { was.delete(key); (gone ??= []).push(foes ? idOf(key) : key); }
    return changed || gone ? { ...gone && { "-": gone }, ...changed && { "@": changed } } : undefined;
  }
}

// ── Making changes ───────────────────────────────────────────────────────────

export class Mirror {
  /** What moves by itself: each object's keys, and their pace. */
  private readonly paces = new Map<object, Map<string | number, number>>();

  /** `foe` finds a foe by id. */
  constructor(private readonly foe: (id: number) => object | undefined) {}

  /** Everything paced moves on a tick. */
  step(): void {
    for (const [of, keys] of this.paces) {
      for (const [key, pace] of keys) (of as Obj)[key] = paced((of as Obj)[key] as number, pace, 1);
    }
  }

  /** Forget every pace: the place they were in is gone. */
  reset(): void { this.paces.clear(); }

  unpack(v: unknown): unknown {
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(x => this.unpack(x));
    const o = v as Obj;
    if ("~n" in o) return Number(o["~n"]);
    if ("~foe" in o) return this.foe(o["~foe"] as number) ?? null;
    if ("~s" in o) return new Set(o["~s"] as unknown[]);
    if ("~m" in o) return new Map((o["~m"] as [unknown, unknown][]).map(([k, x]) => [k, this.unpack(x)]));
    const out: Obj = {};
    for (const key in o) out[key] = this.unpack(o[key]);
    return out;
  }

  /** Put `change`, `ago` ticks old, into `target`. */
  apply(target: object, change: Change, rule: Shape, ago: number): void {
    if (Array.isArray(target) && rule.list) this.list(target, change as Json, rule, ago);
    else if (target instanceof Set) {
      if ("0" in (change as Json)) target.clear();
      for (const x of ((change as Json)["-"] ?? []) as unknown[]) target.delete(x);
      for (const x of ((change as Json)["+"] ?? []) as unknown[]) target.add(x);
    } else if (target instanceof Map) {
      if ("0" in (change as Json)) { this.forget([...target.values()]); target.clear(); }
      for (const sent of ((change as Json)["-"] ?? []) as unknown[]) {
        const key = rule.foes ? [...target.keys()].find(foe => idOf(foe) === sent) : sent;
        this.forget(target.get(key));
        target.delete(key);
      }
      for (const [sent, x] of ((change as Json)["@"] ?? []) as [unknown, Change][]) {
        const key = rule.foes ? this.foe(sent as number) : sent;
        if (key === undefined) continue;
        // A map's values go through a holder, since only objects can be put into.
        const holder = { v: target.get(key) as unknown };
        this.put(holder, "v", Array.isArray(x) ? x[0] : x, rule.each, ago);
        target.set(key, holder.v);
      }
    } else {
      const of = target as Obj, from = change as Json;
      for (const key in from) {
        if (key === "-") { for (const gone of from[key] as string[]) { this.still(of, gone); delete of[gone]; } }
        else if (key === "#") (target as unknown[]).length = from[key] as number;
        else this.put(of, Array.isArray(target) ? Number(key) : key, from[key], Array.isArray(target) ? rule.each : rule.keys?.[key], ago);
      }
    }
  }

  private put(of: Obj, key: string | number, change: Change, rule: Rule | undefined, ago: number): void {
    if (Array.isArray(change)) {
      const [value, pace] = change as [number, number];
      of[key] = paced(value, pace, ago);
      let keys = this.paces.get(of);
      if (!keys) this.paces.set(of, keys = new Map());
      keys.set(key, pace);
      return;
    }
    this.still(of, key);
    if (!nested(change)) { this.forget(of[key]); of[key] = this.unpack(change); return; }
    let now = of[key];
    if ("=" in (change as Json)) {
      this.forget(now);
      of[key] = this.unpack((change as Json)["="]);
      return;
    }
    if (now === null || typeof now !== "object") now = of[key] = "#" in (change as Json) || shapeOf(rule).list ? [] : {};
    this.apply(now as object, change, shapeOf(rule), ago);
  }

  private list(target: unknown[], change: Json, { each, drift }: Shape, ago: number): void {
    if ("0" in change) { this.forget(target); target.length = 0; }
    if (change["-"]) {
      const gone = new Set(change["-"] as unknown[]);
      for (let i = target.length - 1; i >= 0; i--) if (gone.has(idOf(target[i]))) this.forget(target.splice(i, 1)[0]);
    }
    for (const packed of (change["+"] ?? []) as unknown[]) {
      const x = this.unpack(packed) as Obj;
      if (drift) for (const key in drift) if (typeof x[key] === "number") this.put(x, key, [x[key], paceOf(x, drift[key])], undefined, ago);
      const at = target.findIndex(old => idOf(old) === x.id);
      if (at >= 0) { this.forget(target[at]); target[at] = x; } else target.push(x);
    }
    for (const [id, x] of (change["@"] ?? []) as [unknown, Change][]) {
      const now = target.find(old => idOf(old) === id);
      if (now) this.apply(now as object, x, shapeOf(each), ago);
    }
  }

  private still(of: object, key: string | number): void {
    const keys = this.paces.get(of);
    if (keys?.delete(key) && !keys.size) this.paces.delete(of);
  }

  /** Nothing in `v` moves any more. */
  private forget(v: unknown): void {
    if (v === null || typeof v !== "object" || !this.paces.size) return;
    this.paces.delete(v);
    if (Array.isArray(v)) v.forEach(x => this.forget(x));
    else if (plain(v)) for (const key in v) { const x = (v as Obj)[key]; if (x !== null && typeof x === "object" && !("kind" in x && "hp" in x)) this.forget(x); }
  }
}

/** Whether a change goes inside what is there, or replaces it with an object. */
const nested = (change: Change): boolean => change !== null && typeof change === "object" && !Array.isArray(change) && !("~n" in change) && !("~foe" in change);
