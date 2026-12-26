/**
 * The meeting place for A Little Fire in browsers, small enough for a Raspberry Pi.
 * It introduces players, lists open games, and passes messages along for those who
 * cannot or should not connect directly. It keeps nothing: no accounts, no log of
 * who came. The rules are in `shared/arcade/little-fire/net/relay.ts`.
 */
import { randomBytes, randomInt } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { RelayRooms, type RelayNews, type RelayWish } from "../../shared/arcade/little-fire/net/relay";

const env = process.env, PORT = Number(env.PORT ?? 4392);
/** Pages that may use this, besides ones on this computer when `LOCAL` is set. */
const SITES = new Set((env.SITES ?? "https://ddutchie.github.io").split(","));
const LOCAL = env.LOCAL === "1";
const MOST_SOCKETS = 200, MOST_EACH = 12, LONGEST = 64 * 1024;
/** What one browser may send, a second and at once: about five times a host's busiest. */
const RATE = { messages: 300, bytes: 300_000 }, BURST = 3;
/** Wrong room codes from one address in a minute before it is turned away, so codes cannot be guessed. */
const MOST_WRONG = 20;
/** This far behind, a browser is not listening any more. */
const MOST_WAITING = 1024 * 1024;

interface Guest { socket: WebSocket; from: string; alive: boolean; messages: number; bytes: number; at: number }
const guests = new Map<string, Guest>(), wrong = new Map<string, number>();

const rooms = new RelayRooms((id: string, news: RelayNews) => {
  const socket = guests.get(id)?.socket;
  if (!socket) return;
  if (socket.bufferedAmount > MOST_WAITING) socket.terminate(); else socket.send(JSON.stringify(news));
}, Date.now, n => randomInt(n));

const welcome = (origin?: string) => !!origin && (SITES.has(origin) || (LOCAL && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)));

/** Behind a tunnel every caller is this machine, and the tunnel says who it was: the last name on the list is its own word. */
function caller(req: IncomingMessage): string {
  const near = req.socket.remoteAddress ?? "", said = req.headers["x-forwarded-for"];
  return /^(::1|(::ffff:)?127\.)/.test(near) && said ? String(said).split(",").at(-1)!.trim() : near;
}

const http = createServer((req, res) => {
  const { origin } = req.headers;
  if (welcome(origin)) res.setHeader("Access-Control-Allow-Origin", origin!);
  res.setHeader("Vary", "Origin");
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" || req.url !== "/games") { res.writeHead(404).end(); return; }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ games: rooms.list().slice(0, 20) }));
});
http.maxConnections = MOST_SOCKETS * 2;
http.headersTimeout = http.requestTimeout = 10_000;

const sockets = new WebSocketServer({ noServer: true, maxPayload: LONGEST, perMessageDeflate: false });
http.on("upgrade", (req, socket, head) => {
  const from = caller(req);
  const full = guests.size >= MOST_SOCKETS || [...guests.values()].filter(guest => guest.from === from).length >= MOST_EACH || (wrong.get(from) ?? 0) >= MOST_WRONG;
  if (!welcome(req.headers.origin) || full) { socket.end(`HTTP/1.1 ${full ? "429 Too Many Requests" : "403 Forbidden"}\r\nConnection: close\r\n\r\n`); return; }
  sockets.handleUpgrade(req, socket, head, ws => seat(ws, from));
});

function seat(socket: WebSocket, from: string): void {
  const id = randomBytes(6).toString("hex"), guest: Guest = { socket, from, alive: true, messages: RATE.messages * BURST, bytes: RATE.bytes * BURST, at: Date.now() };
  guests.set(id, guest);
  socket.on("pong", () => { guest.alive = true; });
  socket.on("error", () => socket.terminate());
  socket.on("close", () => { rooms.leave(id); guests.delete(id); });
  socket.on("message", (data, binary) => {
    const text = data.toString(), now = Date.now(), seconds = (now - guest.at) / 1000;
    guest.at = now;
    guest.messages = Math.min(RATE.messages * BURST, guest.messages + seconds * RATE.messages) - 1;
    guest.bytes = Math.min(RATE.bytes * BURST, guest.bytes + seconds * RATE.bytes) - text.length;
    if (binary || guest.messages < 0 || guest.bytes < 0) { socket.close(1008); return; }
    let wish: RelayWish;
    try { wish = JSON.parse(text); } catch { socket.close(1007); return; }
    if (!rooms.hear(id, wish) && wish?.do === "join") wrong.set(from, (wrong.get(from) ?? 0) + 1);
  });
}

setInterval(() => {
  for (const guest of guests.values()) {
    if (!guest.alive) { guest.socket.terminate(); continue; }
    guest.alive = false;
    guest.socket.ping();
  }
  for (const id of rooms.overdue) guests.get(id)?.socket.close(1000);
}, 20_000);
setInterval(() => wrong.clear(), 60_000);

// Only this machine can reach it: the tunnel is the way in.
http.listen(PORT, "127.0.0.1", () => console.log(`A Little Fire's relay is on port ${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(0));
