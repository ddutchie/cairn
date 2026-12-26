/**
 * Carries a fellowship between browsers: finds players through the relay
 * (`prototypes/little-fire-relay/`), and passes text between their games. Friends
 * who came by a link connect to each other directly where their networks allow it;
 * everyone else's messages go through the relay, which keeps their addresses apart.
 * It decides nothing about the game (`net/session.ts` does).
 */
import type { LinkNews, LinkWish } from "@cairn/shared/arcade/bridge";
import type { RelayNews, RelayWish } from "@cairn/shared/arcade/little-fire/net/relay";
import type { Device, PlayedOn } from "@cairn/shared/arcade/little-fire/net/relay-log";

const NO_ANSWER = 8000;
/** Tells a browser its own address as others see it, which a direct connection needs. */
const ADDRESS_FINDER = "stun:stun.l.google.com:19302";

/** The kind of device this is, and no more than that. */
export function deviceKind(): Device {
  const { userAgent: ua, maxTouchPoints } = navigator;
  if (window.__littleFireApp) return "deck";
  if (/iPhone|iPod/.test(ua)) return "iphone";
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return "ipad";
  return /Android/.test(ua) ? "android" : /Macintosh/.test(ua) ? "mac" : /Windows/.test(ua) ? "windows" : /Linux|CrOS|X11/.test(ua) ? "linux" : "other";
}

type Signal = { sdp: RTCSessionDescriptionInit } | { ice: RTCIceCandidateInit };

/** A direct connection to one friend: one channel for quick messages, one for sure ones. */
class Direct {
  private readonly pc = new RTCPeerConnection({ iceServers: [{ urls: ADDRESS_FINDER }] });
  private readonly sure = this.pc.createDataChannel("sure", { negotiated: true, id: 0 });
  private readonly quick = this.pc.createDataChannel("quick", { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
  /** Signals are taken one after another: a candidate means nothing before the offer it belongs to. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private readonly signal: (signal: Signal) => void, take: (text: string) => void, closed: () => void) {
    this.pc.onicecandidate = ({ candidate }) => { if (candidate) signal({ ice: candidate.toJSON() }); };
    for (const channel of [this.sure, this.quick]) {
      channel.onmessage = ({ data }) => { if (typeof data === "string") take(data); };
      channel.onclose = closed;
    }
    this.pc.onconnectionstatechange = () => { if (this.pc.connectionState === "failed") closed(); };
  }

  get up(): boolean { return this.pc.connectionState === "connected" && this.sure.readyState === "open" && this.quick.readyState === "open"; }

  offer(): void { this.next(() => this.describe()); }

  hear(signal: Signal): void {
    this.next(async () => {
      if ("ice" in signal) return this.pc.addIceCandidate(signal.ice);
      await this.pc.setRemoteDescription(signal.sdp);
      if (signal.sdp.type === "offer") await this.describe();
    });
  }

  send(text: string, sure: boolean): boolean {
    if (!this.up) return false;
    try { (sure ? this.sure : this.quick).send(text); return true; } catch { return false; }
  }

  close(): void {
    this.pc.onicecandidate = this.pc.onconnectionstatechange = this.sure.onclose = this.quick.onclose = null;
    this.pc.close();
  }

  private async describe(): Promise<void> {
    await this.pc.setLocalDescription();
    this.signal({ sdp: this.pc.localDescription!.toJSON() });
  }
  // The relay carries what a direct connection cannot, so one that fails to come about is no error.
  private next(step: () => Promise<unknown>): void { this.turn = this.turn.then(step).catch(() => {}); }
}

interface Peer { direct: Direct | null; /** Still at the relay. */ there: boolean }

export class WebLink {
  private socket: WebSocket | null = null;
  private inRoom = false;
  private direct = false;
  /** Someone here was reached directly, though they may have gone since. */
  private wasDirect = false;
  private readonly peers = new Map<string, Peer>();
  private timer = 0;

  constructor(private readonly url: string, private readonly touch: boolean, private readonly hear: (news: LinkNews) => void,
    private readonly on: () => PlayedOn | undefined = () => undefined) {}

  handle(wish: LinkWish): void {
    switch (wish.do) {
      case "find": case "invite": return this.look({ do: wish.do, version: wish.version });
      case "join": return this.look({ do: "join", version: wish.version, code: wish.code });
      case "send": return this.send(wish.to, wish.text, wish.sure);
      case "close": return this.ask({ do: "close", on: this.on() });
      case "leave": return this.leave();
      case "tell":
        this.wasDirect ||= this.ways.includes("direct");
        return this.ask({ do: "tell", game: { ...wish.game, direct: this.wasDirect } });
      case "share": return void this.share(wish.code);
    }
  }

  /** How each friend is reached, for a test. */
  get ways(): string[] { return [...this.peers.values()].map(({ direct }) => direct?.up ? "direct" : "relay"); }

  private ask(wish: RelayWish): void { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(wish)); }

  private look(wish: RelayWish): void {
    this.leave();
    const socket = this.socket = new WebSocket(this.url);
    this.timer = window.setTimeout(() => socket.close(), NO_ANSWER);
    socket.onopen = () => this.ask(wish);
    socket.onmessage = ({ data }) => { if (this.socket === socket) this.news(JSON.parse(data as string) as RelayNews); };
    socket.onclose = () => { if (this.socket === socket) this.cutOff(); };
  }

  private news(news: RelayNews): void {
    switch (news.is) {
      case "room":
        clearTimeout(this.timer);
        this.inRoom = true;
        this.direct = news.direct && "RTCPeerConnection" in window;
        this.hear({ type: "link", is: "found", me: news.me, code: news.code });
        // The newcomer calls those already here, so nobody calls twice.
        for (const id of news.here) this.arrived(id)?.offer();
        break;
      case "here": this.arrived(news.id); break;
      case "gone": {
        const peer = this.peers.get(news.id);
        if (peer) peer.there = false;
        this.checkGone(news.id);
        break;
      }
      case "signal": this.peers.get(news.from)?.direct?.hear(news.data as Signal); break;
      case "got": this.hear({ type: "link", is: "got", from: news.from, text: news.text }); break;
      case "refused":
        this.leave();
        this.hear({ type: "link", is: "refused", why: news.why, final: true });
        break;
    }
  }

  private arrived(id: string): Direct | null {
    const direct: Direct | null = this.direct ? new Direct(
      data => this.ask({ do: "signal", to: id, data }),
      text => { if (this.peers.get(id)?.direct === direct) this.hear({ type: "link", is: "got", from: id, text }); },
      () => this.checkGone(id, true),
    ) : null;
    this.peers.set(id, { direct, there: true });
    this.hear({ type: "link", is: "here", id });
    return direct;
  }

  /** A friend is gone once neither the relay nor a direct connection reaches them. */
  private checkGone(id: string, dropped = false): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    if (dropped) { peer.direct?.close(); peer.direct = null; }
    if (peer.there || peer.direct?.up) return;
    peer.direct?.close();
    this.peers.delete(id);
    this.hear({ type: "link", is: "gone", id });
  }

  /** The relay is out of reach. Those connected directly play on. */
  private cutOff(): void {
    clearTimeout(this.timer);
    this.socket = null;
    const why = "THE MEETING PLACE IS OUT OF REACH";
    if (!this.inRoom) return this.hear({ type: "link", is: "refused", why });
    const alone = !this.peers.size;
    for (const [id, peer] of [...this.peers]) { peer.there = false; this.checkGone(id); }
    if (alone) { this.leave(); this.hear({ type: "link", is: "refused", why, final: true }); }
  }

  private send(to: string, text: string, sure: boolean): void {
    if (this.peers.get(to)?.direct?.send(text, sure)) return;
    this.ask({ do: "send", to, text });
  }

  private leave(): void {
    clearTimeout(this.timer);
    const { socket } = this;
    this.socket = null;
    this.inRoom = this.direct = this.wasDirect = false;
    socket?.close();
    for (const { direct } of this.peers.values()) direct?.close();
    this.peers.clear();
  }

  private async share(code: string): Promise<void> {
    const app = window.__littleFireApp, url = `${app?.site ?? location.origin + location.pathname}?join=${code}`;
    // A controller's press counts for nothing with the browser, so the app does the copying.
    if (app?.copy) { app.copy(url); this.hear({ type: "link", is: "shared" }); return; }
    // A browser gives the clipboard only to a finished tap or click, and this may be the start of one.
    const give = async (): Promise<void> => {
      if (this.touch && navigator.share) await navigator.share({ title: "A Little Fire", url });
      else await navigator.clipboard.writeText(url);
      this.hear({ type: "link", is: "shared" });
    };
    if (!this.touch) try { return await give(); } catch { /* With the end of the click, then. */ }
    window.addEventListener(this.touch ? "touchend" : "pointerup", () => void give().catch(() => {}), { once: true });
  }
}

/** Call `tick` about 30 times a second, in a hidden page too: a worker's timer is not slowed as the page's own are. */
export function onTicks(tick: () => void): void {
  const worker = new Worker(URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 33)"], { type: "text/javascript" })));
  worker.onmessage = tick;
}
