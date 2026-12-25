/** A pretend connection between games in one process, as slow and as leaky as a test wants. */
import { mulberry32 } from "../../pixel/terrain";
import type { Link } from "./link";

export interface LinkWeather {
  /** One way, in ms, and how much more it may take. */
  delay: number;
  jitter: number;
  /** Share of quick messages that never arrive; a sure one is late instead. */
  loss: number;
  /** Share of sure messages swallowed without a word, as Game Center does with one that is too big. */
  swallowed?: number;
}

interface Mail { at: number; from: string; text: string }

export class TestNetwork {
  now = 0;
  /** Messages and characters sent, by kind. */
  readonly sent = { quick: 0, quickChars: 0, sure: 0, sureChars: 0, largest: 0 };
  private readonly boxes = new Map<string, Mail[]>();
  private readonly lastSure = new Map<string, number>();
  private readonly roll: () => number;

  constructor(public weather: LinkWeather, seed = 1) { this.roll = mulberry32(seed); }

  join(id: string): Link {
    this.boxes.set(id, []);
    const { boxes } = this;
    return {
      me: id,
      get peers() { return [...boxes.keys()].filter(other => other !== id); },
      send: (to, text, sure) => this.send(id, to, text, sure),
      receive: take => {
        const box = this.boxes.get(id)!;
        const due = box.filter(mail => mail.at <= this.now).sort((a, b) => a.at - b.at);
        this.boxes.set(id, box.filter(mail => mail.at > this.now));
        for (const mail of due) take(mail.from, mail.text);
      },
    };
  }

  private send(from: string, to: string, text: string, sure: boolean): void {
    const { delay, jitter, loss, swallowed = 0 } = this.weather;
    const lost = this.roll() < loss;
    let at = this.now + delay + this.roll() * jitter;
    this.sent[sure ? "sure" : "quick"]++;
    this.sent[sure ? "sureChars" : "quickChars"] += text.length;
    this.sent.largest = Math.max(this.sent.largest, text.length);
    if (sure) {
      if (this.roll() < swallowed) return;
      // A lost one is sent again below us, and holds up those behind it.
      const lane = `${from}>${to}`;
      if (lost) at += delay * 2 + 60;
      at = Math.max(at, (this.lastSure.get(lane) ?? 0) + 0.01);
      this.lastSure.set(lane, at);
    } else if (lost) return;
    this.boxes.get(to)?.push({ at, from, text });
  }
}
