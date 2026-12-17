/**
 * Exact arithmetic for the agent's `calculate` tool.
 *
 * Models get close on money math (raises on raises, monthly vs yearly, tax
 * brackets) and then slip a digit. This evaluates the expression the model
 * writes with exact fractions (BigInt numerator / denominator), so
 * `0.1 + 0.2` is `0.3` and `85000 * 1.035 ^ 3` is the exact figure. Anything
 * that can't stay exact (a square root of a non-square, a fractional power,
 * pi) falls back to floating point and the answer says it is approximate.
 *
 * A small recursive-descent parser over a fixed grammar: never `eval`, no
 * variables, no property access. Pure, so the desktop agent, the MCP server
 * and mobile can share it.
 *
 * Grammar:
 *   expr    := term (("+" | "-") term)*
 *   term    := unary (("*" | "/" | "//" | "mod") unary)*
 *   unary   := ("+" | "-") unary | power
 *   power   := postfix (("^" | "**") unary)?        (right-associative)
 *   postfix := primary "%"*                         (50% = 0.5)
 *   primary := number | constant | func "(" args ")" | "(" expr ")"
 */

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const FIVE = BigInt(5);
const TEN = BigInt(10);

/** Largest number of digits a numerator or denominator may grow to. */
const MAX_DIGITS = 2000;
/** Largest integer exponent evaluated exactly. */
const MAX_EXPONENT = 1000;
const MAX_EXPRESSION_LENGTH = 1000;

interface Num {
  /** Exact value as a reduced fraction, when known. */
  n: bigint;
  d: bigint;
  /** False once a step could only be computed in floating point. */
  exact: boolean;
}

export interface CalcResult {
  expression: string;
  /** The answer as a decimal, rounded to `decimals` places when it doesn't terminate. */
  result: string;
  /** True when `result` is the exact value. */
  exact: boolean;
  /** The exact value as a fraction, when it is a fraction whose decimal doesn't terminate. */
  fraction?: string;
  /** Set when a step used floating point (sqrt of a non-square, a fractional power, pi). */
  approximate?: true;
}

export class CalcError extends Error {}

const abs = (x: bigint): bigint => (x < ZERO ? -x : x);

function gcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b !== ZERO) [a, b] = [b, a % b];
  return a;
}

function make(n: bigint, d: bigint, exact = true): Num {
  if (d === ZERO) throw new CalcError("Division by zero");
  if (d < ZERO) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  if (g > ONE) {
    n /= g;
    d /= g;
  }
  if (n.toString().length > MAX_DIGITS + 1 || d.toString().length > MAX_DIGITS) {
    throw new CalcError("Number too large");
  }
  return { n, d, exact };
}

const int = (v: bigint | number, exact = true): Num => make(BigInt(v), ONE, exact);

function fromFloat(x: number): Num {
  if (!Number.isFinite(x)) throw new CalcError("Result is not a finite number");
  const r = parseDecimal(x.toPrecision(17));
  return { ...r, exact: false };
}

const toFloat = (x: Num): number => {
  // Divide as integers scaled to ~20 significant digits, then put the power of ten back
  // in the number's text, so neither side overflows or underflows on its own.
  if (x.n === ZERO) return 0;
  const neg = x.n < ZERO;
  const n = abs(x.n);
  const shift = 20 - (n.toString().length - x.d.toString().length);
  const q = shift >= 0 ? (n * TEN ** BigInt(shift)) / x.d : n / (x.d * TEN ** BigInt(-shift));
  return Number(`${neg ? "-" : ""}${q}e${-shift}`);
};

const both = (a: Num, b: Num) => a.exact && b.exact;
const add = (a: Num, b: Num) => make(a.n * b.d + b.n * a.d, a.d * b.d, both(a, b));
const sub = (a: Num, b: Num) => make(a.n * b.d - b.n * a.d, a.d * b.d, both(a, b));
const mul = (a: Num, b: Num) => make(a.n * b.n, a.d * b.d, both(a, b));
const div = (a: Num, b: Num) => {
  if (b.n === ZERO) throw new CalcError("Division by zero");
  return make(a.n * b.d, a.d * b.n, both(a, b));
};
const cmp = (a: Num, b: Num): number => {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
};

/** Floor of a fraction (rounds toward negative infinity). */
function floorDiv(n: bigint, d: bigint): bigint {
  const q = n / d;
  return n % d !== ZERO && (n < ZERO) !== (d < ZERO) ? q - ONE : q;
}

const floor = (x: Num) => make(floorDiv(x.n, x.d), ONE, x.exact);
const ceil = (x: Num) => make(-floorDiv(-x.n, x.d), ONE, x.exact);
const trunc = (x: Num) => make(x.n / x.d, ONE, x.exact);

/** Round half away from zero to `places` decimal places (negative places round to tens, hundreds…). */
function round(x: Num, places: number): Num {
  const scale = places >= 0 ? make(TEN ** BigInt(places), ONE) : make(ONE, TEN ** BigInt(-places));
  const scaled = mul(x, scale);
  const sign = scaled.n < ZERO ? -ONE : ONE;
  const a = abs(scaled.n);
  const whole = (TWO * a + scaled.d) / (TWO * scaled.d);
  return { ...div(make(sign * whole, ONE), scale), exact: x.exact };
}

function pow(base: Num, exp: Num): Num {
  if (exp.d === ONE && exp.exact && abs(exp.n) <= BigInt(MAX_EXPONENT)) {
    const e = exp.n;
    if (e === ZERO) return int(1, base.exact);
    const p = abs(e);
    // Reject before computing when the result would be absurdly long.
    const digits = Math.max(base.n.toString().length, base.d.toString().length) * Number(p);
    if (digits > MAX_DIGITS * 2) throw new CalcError("Number too large");
    const r = make(base.n ** p, base.d ** p, base.exact);
    return e < ZERO ? div(int(1), r) : r;
  }
  const v = Math.pow(toFloat(base), toFloat(exp));
  if (Number.isNaN(v)) throw new CalcError("Power of a negative number to a fractional exponent");
  return fromFloat(v);
}

function isqrt(n: bigint): bigint {
  if (n < TWO) return n;
  const approx = Math.sqrt(Number(n));
  // Past float range, start from a power of two at or above the root: Newton's method then only decreases.
  let x = Number.isFinite(approx) ? BigInt(Math.floor(approx)) : ONE << BigInt(Math.ceil(n.toString(2).length / 2));
  // Newton steps to correct float error on big numbers.
  for (;;) {
    const y = (x + n / x) / TWO;
    if (abs(y - x) <= ONE) {
      x = y;
      break;
    }
    x = y;
  }
  while (x * x > n) x -= ONE;
  while ((x + ONE) * (x + ONE) <= n) x += ONE;
  return x;
}

function sqrt(x: Num): Num {
  if (x.n < ZERO) throw new CalcError("Square root of a negative number");
  const rn = isqrt(x.n);
  const rd = isqrt(x.d);
  if (rn * rn === x.n && rd * rd === x.d) return make(rn, rd, x.exact);
  return fromFloat(Math.sqrt(toFloat(x)));
}

/** "12.5", "1e6", "3.2E-4", ".5" → exact fraction. */
function parseDecimal(text: string): Num {
  const m = /^(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text.replace(/^-/, ""));
  if (!m || (m[1] === "" && (m[2] ?? "") === "")) throw new CalcError(`Not a number: ${text}`);
  const neg = text.startsWith("-");
  const whole = m[1] || "0";
  const frac = m[2] ?? "";
  const e = m[3] ? Number(m[3]) : 0;
  if (Math.abs(e) > MAX_DIGITS) throw new CalcError("Number too large");
  let n = BigInt(whole + frac);
  let d = TEN ** BigInt(frac.length);
  if (e > 0) n *= TEN ** BigInt(e);
  if (e < 0) d *= TEN ** BigInt(-e);
  return make(neg ? -n : n, d);
}

// ── Tokenizer ──────────────────────────────────────────────────────────────

type Tok = { t: "num"; v: string } | { t: "id"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  // One entry per open parenthesis: true when it opens a function call, where "," separates arguments.
  const parens: boolean[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c) || c === "$" || c === "€" || c === "£") {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = /^(?:\d[\d_]*)?(?:\.\d[\d_]*|\.)?(?:[eE][+-]?\d+)?/.exec(src.slice(i))!;
      const raw = m[0];
      if (!raw || raw === ".") throw new CalcError(`Unexpected "." at ${i + 1}`);
      if (!parens.includes(true) && src[i + raw.length] === "," && /\d{3}/.test(src.slice(i + raw.length + 1, i + raw.length + 4)) && !/\./.test(raw)) {
        throw new CalcError("Write numbers without thousands separators (85000, not 85,000)");
      }
      out.push({ t: "num", v: raw.replace(/_/g, "") });
      i += raw.length;
      continue;
    }
    if (/[A-Za-z]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: "id", v: m[0].toLowerCase() });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "**" || two === "//") {
      out.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/^%(),×÷−".includes(c)) {
      if (c === "(") parens.push(out[out.length - 1]?.t === "id");
      if (c === ")") parens.pop();
      out.push({ t: "op", v: c === "×" ? "*" : c === "÷" ? "/" : c === "−" ? "-" : c });
      i++;
      continue;
    }
    throw new CalcError(`Unexpected "${c}" at ${i + 1}`);
  }
  return out;
}

// ── Parser / evaluator ─────────────────────────────────────────────────────

const CONSTANTS: Record<string, () => Num> = {
  pi: () => fromFloat(Math.PI),
  e: () => fromFloat(Math.E),
};

function mean(args: Num[]): Num {
  return div(args.reduce(add), int(args.length));
}

const FUNCTIONS: Record<string, { min: number; max: number; run: (a: Num[]) => Num }> = {
  abs: { min: 1, max: 1, run: ([x]) => make(abs(x.n), x.d, x.exact) },
  floor: { min: 1, max: 1, run: ([x]) => floor(x) },
  ceil: { min: 1, max: 1, run: ([x]) => ceil(x) },
  trunc: { min: 1, max: 1, run: ([x]) => trunc(x) },
  round: {
    min: 1,
    max: 2,
    run: ([x, p]) => {
      const places = p ? toFloat(p) : 0;
      if (!Number.isInteger(places) || Math.abs(places) > 100) throw new CalcError("round(x, places): places must be a whole number");
      return round(x, places);
    },
  },
  sqrt: { min: 1, max: 1, run: ([x]) => sqrt(x) },
  pow: { min: 2, max: 2, run: ([a, b]) => pow(a, b) },
  mod: {
    min: 2,
    max: 2,
    run: ([a, b]) => sub(a, mul(b, floor(div(a, b)))),
  },
  min: { min: 1, max: Infinity, run: (a) => a.reduce((x, y) => (cmp(y, x) < 0 ? y : x)) },
  max: { min: 1, max: Infinity, run: (a) => a.reduce((x, y) => (cmp(y, x) > 0 ? y : x)) },
  sum: { min: 1, max: Infinity, run: (a) => a.reduce(add) },
  avg: { min: 1, max: Infinity, run: mean },
  mean: { min: 1, max: Infinity, run: mean },
};

class Parser {
  private i = 0;
  constructor(private readonly toks: Tok[]) {}

  parse(): Num {
    if (this.toks.length === 0) throw new CalcError("Empty expression");
    const v = this.expr();
    if (this.i < this.toks.length) throw new CalcError(`Unexpected "${this.toks[this.i].v}"`);
    return v;
  }

  private peek(): Tok | undefined {
    return this.toks[this.i];
  }

  private isOp(v: string): boolean {
    const t = this.peek();
    return !!t && t.t === "op" && t.v === v;
  }

  private expect(v: string): void {
    if (!this.isOp(v)) throw new CalcError(`Expected "${v}"`);
    this.i++;
  }

  private expr(): Num {
    let v = this.term();
    while (this.isOp("+") || this.isOp("-")) {
      const op = this.toks[this.i++].v;
      const r = this.term();
      v = op === "+" ? add(v, r) : sub(v, r);
    }
    return v;
  }

  private term(): Num {
    let v = this.unary();
    for (;;) {
      const t = this.peek();
      if (t?.t === "op" && (t.v === "*" || t.v === "/" || t.v === "//")) {
        this.i++;
        const r = this.unary();
        v = t.v === "*" ? mul(v, r) : t.v === "/" ? div(v, r) : floor(div(v, r));
      } else if (t?.t === "id" && t.v === "mod") {
        this.i++;
        v = FUNCTIONS.mod.run([v, this.unary()]);
      } else {
        return v;
      }
    }
  }

  private unary(): Num {
    if (this.isOp("-")) {
      this.i++;
      const v = this.unary();
      return make(-v.n, v.d, v.exact);
    }
    if (this.isOp("+")) {
      this.i++;
      return this.unary();
    }
    return this.power();
  }

  private power(): Num {
    const base = this.postfix();
    if (this.isOp("^") || this.isOp("**")) {
      this.i++;
      return pow(base, this.unary());
    }
    return base;
  }

  private postfix(): Num {
    let v = this.primary();
    while (this.isOp("%")) {
      this.i++;
      v = div(v, int(100));
    }
    return v;
  }

  private primary(): Num {
    const t = this.peek();
    if (!t) throw new CalcError("Expression ends too early");
    if (t.t === "num") {
      this.i++;
      return parseDecimal(t.v);
    }
    if (this.isOp("(")) {
      this.i++;
      const v = this.expr();
      this.expect(")");
      return v;
    }
    if (t.t === "id") {
      this.i++;
      const fn = FUNCTIONS[t.v];
      if (fn && this.isOp("(")) {
        this.i++;
        const args: Num[] = [];
        if (!this.isOp(")")) {
          args.push(this.expr());
          while (this.isOp(",")) {
            this.i++;
            args.push(this.expr());
          }
        }
        this.expect(")");
        if (args.length < fn.min || args.length > fn.max) throw new CalcError(`${t.v}() takes ${fn.min === fn.max ? fn.min : `${fn.min} or more`} argument${fn.max === 1 ? "" : "s"}`);
        return fn.run(args);
      }
      const c = CONSTANTS[t.v];
      if (c) return c();
      throw new CalcError(`Unknown name "${t.v}". Functions: ${Object.keys(FUNCTIONS).join(", ")}; constants: pi, e`);
    }
    throw new CalcError(`Unexpected "${t.v}"`);
  }
}

/** The exact decimal of a fraction, or null when it doesn't terminate. */
function terminatingDecimal(x: Num): string | null {
  let d = x.d;
  let twos = 0;
  let fives = 0;
  while (d % TWO === ZERO) {
    d /= TWO;
    twos++;
  }
  while (d % FIVE === ZERO) {
    d /= FIVE;
    fives++;
  }
  if (d !== ONE) return null;
  return fixed(x, Math.max(twos, fives));
}

/** `x` to `places` decimal places (half away from zero), trailing zeros trimmed. */
function fixed(x: Num, places: number): string {
  const r = round({ ...x, exact: true }, places);
  const neg = r.n < ZERO;
  const scaled = abs(r.n) * TEN ** BigInt(places) / r.d;
  let s = scaled.toString().padStart(places + 1, "0");
  if (places > 0) s = `${s.slice(0, -places)}.${s.slice(-places)}`.replace(/\.?0+$/, "");
  return neg && s !== "0" ? `-${s}` : s;
}

/**
 * Evaluate a math expression exactly.
 * `decimals` is how many places a non-terminating answer is rounded to (default 10).
 */
export function calculate(expression: string, decimals = 10): CalcResult {
  const src = String(expression ?? "").trim();
  if (src.length > MAX_EXPRESSION_LENGTH) throw new CalcError(`Expression too long (max ${MAX_EXPRESSION_LENGTH} characters)`);
  const places = Math.min(Math.max(Math.trunc(decimals), 0), 50);
  const v = new Parser(tokenize(src)).parse();
  if (!v.exact) {
    return { expression: src, result: fixed(v, places), exact: false, approximate: true };
  }
  const exactDecimal = terminatingDecimal(v);
  if (exactDecimal !== null) return { expression: src, result: exactDecimal, exact: true };
  return { expression: src, result: fixed(v, places), exact: false, fraction: `${v.n}/${v.d}` };
}
