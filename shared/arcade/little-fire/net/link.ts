/**
 * The connection between players, whatever carries it: Game Center in the apps, a
 * pretend one in tests. The game asks only for text to be sent, quickly or surely;
 * `SureChannel` checks for itself that the sure ones arrived.
 */

export interface Link {
  /** This device's id, and the other players' while they are connected. */
  readonly me: string;
  readonly peers: readonly string[];
  /** Send text to one player. `sure` arrives, in order, unless the link breaks; without it, sooner or not at all. */
  send(to: string, text: string, sure: boolean): void;
  /** Hand over everything that has arrived since the last call, oldest first. */
  receive(take: (from: string, text: string) => void): void;
}

/** The longest piece sent at once. A Game Center message over about 100 KB never arrives, and nothing says so. */
export const PIECE = 16_000;
/** Milliseconds before a piece nobody confirmed is sent again: at first, and at most. */
const RESEND_FIRST = 400, RESEND_MOST = 2500;
/** Pieces under way at once. */
const WINDOW = 64;

interface Piece { seq: number; frame: string; sentAt: number; wait: number; again: boolean }

/**
 * Guaranteed messages to one player: numbered, confirmed, sent again when no
 * confirmation comes, and handed over whole and in order.
 *
 *   S<number>,<1 when more of this message follows>;<text>     A<the next number expected>
 */
export class SureChannel {
  private nextOut = 0;
  private readonly out: Piece[] = [];
  private nextIn = 0;
  private readonly early = new Map<number, string>();
  private parts = "";
  private owed = false;
  /** The usual time a confirmation takes, in ms; 0 until one has come. */
  trip = 0;

  constructor(private readonly post: (frame: string, sure: boolean) => void, private readonly deliver: (text: string) => void) {}

  /** How long the oldest message has waited to be confirmed, in ms. */
  waiting(now: number): number {
    const [oldest] = this.out;
    return oldest?.sentAt ? now - oldest.sentAt : 0;
  }

  send(text: string): void {
    for (let at = 0; at === 0 || at < text.length; at += PIECE) {
      const seq = this.nextOut++, more = at + PIECE < text.length ? 1 : 0;
      this.out.push({ seq, frame: `S${seq},${more};${text.slice(at, at + PIECE)}`, sentAt: 0, wait: RESEND_FIRST, again: false });
    }
  }

  /** Send what is due. Call once a frame with a clock in ms. */
  step(now: number): void {
    for (let i = 0; i < Math.min(WINDOW, this.out.length); i++) {
      const piece = this.out[i];
      if (piece.sentAt && now - piece.sentAt < piece.wait) continue;
      if (piece.sentAt) {
        piece.again = true;
        piece.wait = Math.min(RESEND_MOST, piece.wait * 1.6);
      } else piece.wait = Math.max(RESEND_FIRST, this.trip * 3);
      piece.sentAt = now;
      this.post(piece.frame, true);
    }
    if (this.owed) {
      this.owed = false;
      this.post(`A${this.nextIn}`, false);
    }
  }

  /** Take a frame meant for this channel. False when it is not one. */
  take(frame: string, now: number): boolean {
    if (frame[0] === "A") {
      const upTo = Number(frame.slice(1));
      while (this.out.length && this.out[0].seq < upTo) {
        const piece = this.out.shift()!;
        // Only a piece sent once says how long the way there and back takes.
        if (!piece.again && piece.sentAt) this.trip += (now - piece.sentAt - this.trip) * (this.trip ? 0.15 : 1);
      }
      return true;
    }
    if (frame[0] !== "S") return false;
    const comma = frame.indexOf(","), seq = Number(frame.slice(1, comma));
    this.owed = true;
    if (!(seq >= this.nextIn)) return true;
    this.early.set(seq, frame.slice(comma + 1));
    for (let piece = this.early.get(this.nextIn); piece !== undefined; piece = this.early.get(this.nextIn)) {
      this.early.delete(this.nextIn++);
      this.parts += piece.slice(2);
      if (piece[0] === "1") continue;
      const whole = this.parts;
      this.parts = "";
      this.deliver(whole);
    }
    return true;
  }
}
