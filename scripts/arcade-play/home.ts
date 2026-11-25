/**
 * The harness home page (no `?g=`): one card per game, plus the size and input
 * options, which are kept in the URL so a reload or a shared link holds them.
 */
import { GAMES } from "./games";

const SIZES: [string, string, string][] = [
  ["233x320", "233", "Duo folded (233×320)"],
  ["320x320", "320", "Duo unfolded (320×320)"],
];

export function showHome(): void {
  const q = new URLSearchParams(location.search);
  const opts = { w: q.get("w") ?? "233", h: q.get("h") ?? "320", k: q.get("k") ?? "2", touch: q.get("touch") === "1", duo: q.get("duo") === "1" };

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };

  const params = (): URLSearchParams => {
    const p = new URLSearchParams({ w: opts.w, h: opts.h, k: opts.k });
    if (opts.touch) p.set("touch", "1");
    if (opts.duo) p.set("duo", "1");
    return p;
  };

  const cards = GAMES.map((g) => {
    const a = el("a", { className: "card" }, el("b", {}, g.title), el("span", {}, g.blurb), el("code", {}, `g=${g.id}`));
    a.style.setProperty("--accent", g.accent);
    a.dataset.id = g.id;
    return a;
  });

  const update = () => {
    history.replaceState(null, "", `?${params()}`);
    for (const a of cards) a.href = `?g=${a.dataset.id}&${params()}`;
  };

  const size = el("select", {}, ...SIZES.map(([value, , label]) => el("option", { value }, label)));
  const current = `${opts.w}x${opts.h}`;
  if (!SIZES.some(([v]) => v === current)) size.append(el("option", { value: current }, current.replace("x", "×")));
  size.value = current;
  size.onchange = () => {
    [opts.w, opts.h] = size.value.split("x");
    update();
  };
  const zoom = el("select", {}, ...["1", "2", "3", "4"].map((value) => el("option", { value }, `${value}×`)));
  zoom.value = opts.k;
  zoom.onchange = () => {
    opts.k = zoom.value;
    update();
  };
  const check = (key: "touch" | "duo", label: string) => {
    const box = el("input", { type: "checkbox", checked: opts[key] });
    box.onchange = () => {
      opts[key] = box.checked;
      update();
    };
    return el("label", {}, box, ` ${label}`);
  };

  document.body.append(
    el(
      "main",
      {},
      el("h1", {}, "Cairn Arcade play"),
      el("div", { className: "opts" }, el("label", {}, "Size ", size), el("label", {}, "Zoom ", zoom), check("touch", "Touch input"), check("duo", "Duo cut-out")),
      el("div", { className: "grid" }, ...cards),
    ),
  );
  update();
}
