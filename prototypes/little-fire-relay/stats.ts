/** The page of figures: one plain page, drawn afresh for each visit. Everything on it is a checked number or a word from here. */
import { DEVICES, GROUP_HEROES, PICTURES, SHARPEST, type Device, type GameRecord, type PlayedOn } from "../../shared/arcade/little-fire/net/relay-log";
import { HERO_SPECS } from "../../shared/arcade/little-fire/models";
import { drawClassEmblem } from "../../shared/arcade/little-fire/passes/hud/emblem";
import { ADVANCE, FONT, fontSafe, GLYPH_H, GLYPH_W, textWidth } from "../../shared/arcade/pixel/font";

const DAY = 86_400_000;
const ENDS: Record<GameRecord["end"], string> = { fire: "The fire went out", hero: "The heroes fell", left: "The host left", nobody: "Nobody came" };
const DEVICE: Record<Device, string> = { iphone: "iPhone", ipad: "iPad", android: "Android", mac: "Mac", windows: "Windows", linux: "Linux", deck: "Steam Deck", other: "Something else" };
const PICTURE: Record<PlayedOn["picture"], string> = { low: "Low", balanced: "Balanced", high: "High" };
const sharpness = (sharp: number) => sharp < 2 ? "Pixel look" : `Sharp ${sharp}×`;
type Played = GameRecord & { game: NonNullable<GameRecord["game"]> };

const number = (n: number) => n.toLocaleString("en");
const plural = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
const length = (s: number) => s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`;
const hero = (id: (typeof GROUP_HEROES)[number]) => { const { name } = HERO_SPECS[id]; return name[0] + name.slice(1).toLowerCase(); };
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** Words in the game's own letters, `k` screen pixels to one of theirs; read aloud as written. */
function letters(text: string, k: number): string {
  const said = fontSafe(text);
  const path = [...said].flatMap((ch, at) => [...FONT[ch] ?? FONT["?"]].map((on, i) => on === "1" ? `M${at * ADVANCE + i % GLYPH_W} ${Math.floor(i / GLYPH_W)}h1v1h-1z` : "")).join("");
  const w = textWidth(said);
  return `<svg class="letters" role="img" aria-label="${text}" viewBox="0 0 ${w} ${GLYPH_H}" width="${w * k}" height="${GLYPH_H * k}"><path d="${path}"/></svg>`;
}

/** A hero's emblem, as the game draws it. */
function emblem(id: (typeof GROUP_HEROES)[number]): string {
  let shapes = "";
  const rect = (x: number, y: number, w: number, h: number, color: string) => { shapes += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`; };
  drawClassEmblem({
    rect, px: (x, y, color, size = 1) => rect(x, y, size, size, color),
    circle: (x, y, r, color, alpha = 1) => { shapes += `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" opacity="${alpha}"/>`; },
    line: (x0, y0, x1, y1, color) => { shapes += `<path d="M${x0} ${y0}L${x1} ${y1}" stroke="${color}" stroke-width="1.4"/>`; },
  }, id, 10, 10);
  return `<svg class="emblem" aria-hidden="true" viewBox="0 0 20 20" width="24" height="24">${shapes}</svg>`;
}

const tile = (label: string, value: string, more = "") => `<div class="tile"><span>${label}</span><strong>${letters(value, 4)}</strong>${more && `<small>${more}</small>`}</div>`;

/** Named rows, each with its bar and its figure beside it. */
function rows(title: string, note: string, list: [name: string, n: number][]): string {
  const most = Math.max(1, ...list.map(([, n]) => n)), all = sum(list.map(([, n]) => n));
  return `<section><h2>${letters(title, 3)}</h2><p>${note}</p><dl>${list.map(([name, n]) =>
    `<dt>${name}</dt><dd><i style="width:calc((100% - 5.5rem) * ${(n / most).toFixed(3)})"></i><b>${number(n)}${all ? `<span> · ${Math.round(n / all * 100)}%</span>` : ""}</b></dd>`).join("")}</dl></section>`;
}

/** A column a day. The figure is on hover and focus, and the tallest wears its own. */
function columns(title: string, note: string, list: [name: string, n: number][]): string {
  const most = Math.max(1, ...list.map(([, n]) => n)), top = list.findIndex(([, n]) => n === most);
  return `<section class="wide"><h2>${letters(title, 3)}</h2><p>${note}</p><div class="columns">${list.map(([name, n], i) =>
    `<div tabindex="0" aria-label="${name}: ${plural(n, "game")}"><em${i === top ? ' class="top"' : ""}>${n}</em><i style="height:${n / most * 100}%"></i><u>${name}: ${plural(n, "game")}</u></div>`).join("")}</div>
    <div class="ends"><span>${list[0][0]}</span><span>${list.at(-1)![0]}</span></div></section>`;
}

export function statsPage(records: readonly GameRecord[], now: { playing: number; waiting: number }, days: number, at: number): string {
  const date = (ms: number) => new Date(ms).toLocaleDateString("en", { month: "short", day: "numeric" });
  const today = new Date(at).setHours(0, 0, 0, 0);
  // Noon, so that a day an hour longer or shorter still counts as one.
  const dates = Array.from({ length: days }, (_, i) => date(today + DAY / 2 - (days - 1 - i) * DAY));
  const from = new Date(today + DAY / 2 - (days - 1) * DAY).setHours(0, 0, 0, 0);
  const recent = records.filter(r => r.at >= from), played = recent.filter((r): r is Played => !!r.game);
  const perDay = new Map(dates.map(d => [d, 0]));
  for (const { at: ended } of played) perDay.set(date(ended), (perDay.get(date(ended)) ?? 0) + 1);
  const heroes = played.flatMap(r => r.game.heroes), best = Math.max(0, ...played.map(r => r.game.day)), slain = sum(played.map(r => r.game.slain));
  const on = played.flatMap(r => r.on ?? []).filter(one => one !== null), chosen = on.filter(({ auto }) => auto).length;
  const reached: [string, number][] = [[1, 1], [2, 3], [4, 6], [7, 9], [10, 12], [13, Infinity]].map(([a, b]) =>
    [a === b ? `Day ${a}` : b === Infinity ? `Day ${a} on` : `Days ${a} to ${b}`, played.filter(({ game }) => game.day >= a && game.day <= b).length]);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>A Little Fire · games</title><link rel="icon" href="icon.png"><style>
:root{color-scheme:dark;--bg:#0a0f1e;--card:#1c1a2a;--line:#3a3650;--ink:#fff0c8;--dim:#a3aed0;--gold:#ffd58c;--bar:#e8872e}
*{box-sizing:border-box;margin:0;padding:0}body{background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif;padding:2rem 1.25rem 3rem}
main{max-width:1000px;margin:auto;display:grid;gap:1rem;grid-template-columns:repeat(3,minmax(0,1fr))}header,.tiles,.wide{grid-column:1/-1}
header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1.5rem}h1{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem .9rem;font-size:1rem;font-weight:500;color:var(--dim)}h1 img{display:block}h1 img:first-child{border-radius:12px}.letters{display:block;max-width:100%;fill:var(--gold);shape-rendering:crispEdges}.tile .letters{fill:var(--ink)}.emblem{vertical-align:middle;margin-right:.4rem}.who{display:flex;align-items:center;padding:.1rem 0}.who small{color:var(--dim);margin-left:.5rem}nav{display:flex;gap:.25rem}nav a{color:var(--dim);text-decoration:none;padding:.35rem .7rem;border-radius:3px}nav a[aria-current]{color:var(--ink);background:var(--card);box-shadow:inset 0 0 0 1px var(--line);font-weight:600}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:1rem}.tile,section{background:var(--card);border:2px solid var(--line);border-top-color:var(--bar);border-radius:3px;padding:1rem 1.1rem}.tile span,.tile small,section p{color:var(--dim);font-size:.85rem;display:block}.tile strong{display:block;padding:.45rem 0 .5rem}
h2{padding:.2rem 0 .5rem}section p{margin-bottom:.9rem}dt{font-size:.9rem;margin-top:.55rem}dd{display:flex;align-items:center;gap:.5rem;height:1.2rem}dd i{background:var(--bar);height:12px;border-radius:0 2px 2px 0;flex:none}dd b{font-size:.85rem;white-space:nowrap}dd b span{color:var(--dim);font-weight:400}
.columns{display:flex;align-items:flex-end;gap:2px;height:150px;border-bottom:1px solid var(--line);margin-top:1.6rem}.columns div{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;position:relative;outline-offset:2px}.columns i{background:var(--bar);width:100%;max-width:24px;border-radius:2px 2px 0 0}.columns em{font:600 .8rem system-ui;visibility:hidden}.columns em.top{visibility:visible}
.columns u{display:none;position:absolute;bottom:100%;left:50%;transform:translateX(-50%);background:var(--ink);color:var(--bg);text-decoration:none;font-size:.8rem;padding:.2rem .5rem;border-radius:5px;white-space:nowrap;z-index:1}.columns div:nth-child(-n+4) u{left:0;transform:none}.columns div:nth-last-child(-n+4) u{left:auto;right:0;transform:none}.columns div:hover u,.columns div:focus u{display:block}.columns div:hover i{filter:brightness(1.2)}.ends{display:flex;justify-content:space-between;color:var(--dim);font-size:.8rem;margin-top:.3rem}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{text-align:left;padding:.45rem .8rem .45rem 0;border-top:1px solid var(--line);white-space:nowrap}th{color:var(--dim);font-weight:500;border:0}.n{text-align:right;font-variant-numeric:tabular-nums}
@media(max-width:720px){main{grid-template-columns:minmax(0,1fr)}}</style></head><body><main id="all">
<header><h1><img src="icon.png" alt="" width="56" height="56"><img class="logo" src="logo.png" alt="A Little Fire" width="177" height="56"><span>Online browser games</span></h1><nav aria-label="Period">${[7, 30, 90].map(d => `<a href="?days=${d}"${d === days ? ' aria-current="page"' : ""}>${d} days</a>`).join("")}</nav></header>
<div class="tiles">${tile("Playing now", number(now.playing), `${number(now.waiting)} waiting`)}${tile("Games", number(played.length), `${plural(heroes.length, "seat")} filled`)}${tile("Foes defeated", number(slain), played.length ? `${number(Math.round(slain / played.length))} a game` : "")}${tile("Furthest day", best ? number(best) : "None yet")}${tile("Typical length", played.length ? length(middle(played.map(r => r.seconds))) : "None yet", played.length ? "Half are longer" : "")}${tile("Best score", number(Math.max(0, ...played.map(r => r.game.score))))}</div>
${columns("Games a day", "By the day they ended", [...perDay])}
${rows("Heroes chosen", "Seats filled by each hero", GROUP_HEROES.map(id => [emblem(id) + hero(id), heroes.filter(h => h === id).length]))}
${rows("How games ended", "And waits that nobody answered", (["fire", "hero", "left", "nobody"] as const).map(end => [ENDS[end], recent.filter(r => r.end === end).length]))}
${rows("How far they got", "The day each game ended on", reached)}
${rows("Devices", on.length < heroes.length ? `Known for ${number(on.length)} of ${plural(heroes.length, "seat")}: not bots, or games before this was kept` : "Seats played on each", DEVICES.map((id): [string, number] => [DEVICE[id], on.filter(({ device }) => device === id).length]).filter(([, n]) => n || !on.length))}
${rows("Starting graphics", on.length ? `The game chose for ${number(chosen)}, the player for ${number(on.length - chosen)}` : "The quality each game began with", PICTURES.map(id => [PICTURE[id], on.filter(({ picture }) => picture === id).length]))}
${rows("Sharpness", "How fine the picture began", Array.from({ length: SHARPEST + 1 }, (_, sharp) => sharp).filter(sharp => sharp !== 1).map(sharp => [sharpness(sharp), on.filter(one => one.sharp === sharp).length]))}
<section class="wide"><h2>${letters("Latest games", 3)}</h2><p>${played.length ? "Newest first, up to 25" : "No games in this period yet."}</p>${played.length ? `<div class="scroll"><table><tr><th>Ended<th>Heroes<th class="n">Day<th class="n">Foes<th class="n">Score<th class="n">Length<th>Ending<th>Met by<th>Connection</tr>${played.slice(-25).reverse().map(({ at: ended, game, seconds, end, how, on }) =>
    `<tr><td>${date(ended)}, ${new Date(ended).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}<td>${game.heroes.map((id, i) => `<span class="who">${emblem(id)}${hero(id)}${on?.[i] ? `<small>${DEVICE[on[i].device]}, ${PICTURE[on[i].picture].toLowerCase()}, ${sharpness(on[i].sharp).toLowerCase()}${on[i].auto ? "" : " (own choice)"}</small>` : ""}</span>`).join("")}<td class="n">${game.day}<td class="n">${number(game.slain)}<td class="n">${number(game.score)}<td class="n">${length(seconds)}<td>${ENDS[end]}<td>${how === "link" ? "Link" : "Open game"}<td>${game.direct ? "Direct" : "Through the Pi"}</tr>`).join("")}</table></div>` : ""}</section>
</main><script>setInterval(async()=>{if(document.hidden||document.querySelector(".columns :focus,.columns :hover"))return;try{const page=new DOMParser().parseFromString(await(await fetch(location.href)).text(),"text/html");document.getElementById("all").replaceWith(page.getElementById("all"))}catch{}},15000)</script></body></html>`;
}
