import type { ArmorId, EquipmentId } from "../../equipment";
import type { HeroClass } from "../../models";
import type { RelicId } from "../../relics";

type IconPainter = { rect(x: number, y: number, w: number, h: number, color: string): void };

// Hand-drawn pixel masks. Each icon has its own silhouette and shares the same
// grid, so the art is legible at the game's native scale in every row.
type Icon = readonly [main: string, shadow: string, highlight: string, rows: string];
const WEAPON_ICONS = {
  range: {
    standard: ["#c78a55", "#76503b", "#e9dac0", ".....h.../....ms.../...m.s.../..m..s.../..m..s.../..m..s.../...m.s.../....ms.../.....h..."],
    forge: ["#90b16b", "#4f6944", "#e9dac0", "......h../....mmh../...m..h../..mh..h../.m.h..h../..mh..h../...m..h../....mmh../......h.."],
  },
  magic: {
    standard: ["#af8766", "#684936", "#7ef2e5", ".....hh../....hmh../.....hh../....m..../....m..../...ms..../...m...../..ms...../..m......"],
    forge: ["#fa8852", "#944831", "#ffdf8e", "......h../....hmm../...hmmm../....mss../....m..../...ms..../...m...../..ms...../..m......"],
  },
  melee: {
    standard: ["#bac7d3", "#8e5b3b", "#eef1da", ".....mmm./....mhhm./....smhm./...s.mmm./...s...../..s....../..s....../.s......./.s......."],
    forge: ["#df9a61", "#70413d", "#ffe391", "...h..h../....hhhm./.m..hmhm./.mm.mhmm./..ssmmm../...sm..../..ss...../..s....../.s......."],
  },
  keeper: {
    standard: ["#ffd24a", "#9c6b1c", "#ffffff", "...h.h.../..mhhhm../...mhm.../....m..../....m..../...ms..../...m...../..ms...../..m......"],
    forge: ["#ffe066", "#b87320", "#ffffff", "..h...h../.mmhhhmm./.mhhhhhm./..mmmmm../....s..../...ms..../...m...../..ms...../..m......"],
  },
} satisfies Record<HeroClass, Record<"standard" | "forge", Icon>>;

const ARMOR_ICONS = {
  clothes: ["#b28158", "#70523f", "#e8ba7d", "...h.h.../..mmmmm../.mmhmhmm./.mmsmsmm./.s.mmm.s./...mhm.../...mmm.../...sss..."],
  trailcoat: ["#9cb078", "#4e694d", "#d5bb83", "...mmm.../..mhhhm../.mmsmmmm./.smhmsms./...mms.../..mmms.../..mssmm../..ms.mm.."],
  hearthplate: ["#afc5d5", "#566b87", "#efbb7b", ".m.hhh.m./mmmmmmmmm/.smmmmms./..mhmhm../..mmmmm../..shhhs../..mmmmm../...sss..."],
} satisfies Record<ArmorId, Icon>;

const RELIC_ICONS = {
  "heavy-edge": ["#b8c2cd", "#71513f", "#f8ead0", ".....hh../....hmm../...hmm.../..hmm..../.hmm...../..s....../.sss...../.s......."],
  "long-reach": ["#bfcbd3", "#806245", "#eae6c5", ".......h./......hm./.....ms../....s..../...s...../..s....../.s......./s........"],
  "basalt-lining": ["#777e89", "#464c59", "#c6c5cf", "..hhhhh../.hmmmmms./.mmsmsms./.msmmsss./.mmmmsms./..mmsss../...mss.../....s...."],
  "silk-lining": ["#b794d3", "#6d538a", "#f4d3e9", "....hhh../..hmmmm../.hmssmm../.hmsmmm../..hmmm.../....msm../...mmsm../..mmsm..."],
  deepwell: ["#5cbbc9", "#524f72", "#c9fcff", "....h..../...hmh.../...hmm.../..hmmms../..hmmms../...mms.../.sssssss./..sssss.."],
  dawnlight: ["#e9a35e", "#a76753", "#fff1a6", "....h..../.h.....h./...hhh.../..hmmmh../.hmmmmmh./sssssssss/..ss.ss.."],
  "pitch-fletching": ["#e5a64d", "#7b5545", "#ffeaa2", ".......h./.....hhh./......hm./.....s.../....s..../.m.s...../.ms....../.mm......"],
  "blast-powder": ["#b67856", "#5f4140", "#ffe294", "...h..h../....hh.../...s.s.../..mmmm.../.mhmmsm../.mhmmss../.msmsss../..ssss..."],
  "rune-axe": ["#9aafc5", "#7b503a", "#9bf7d9", "....mmm../...mhhmm./...mhhms./...smmm../..s....../..s....../.s......./.s......."],
  "hearth-iron": ["#8ba8bf", "#4f6783", "#ffc47c", ".mmmmmmm./.mmmmmmm./.mmhmmms./.mhhhmms./..mhmms../..mhmss../...mss.../....s...."],
  "ember-heart": ["#ed714c", "#9d4652", "#ffd38a", ".hm...mh./hmmm.hmmm/hmhmmmmmm/.mmmmmmm./..mmmmm../...mmm.../....m...."],
  "storm-glass": ["#66b9d6", "#4b648d", "#ddfeec", "....hh.../...hms.../..hms..../.hmhhm.../...hmms../...hms.../..hms..../..s......"],
  "stormcaller-coil": ["#ffe066", "#8c5c18", "#ffffff", "....hh.../...hh..../..hhhhh../....hh.../...hh..../..hh...../.h......./........."],
  "solar-ember": ["#ffb347", "#9c3e1c", "#fff6b8", "....h..../.h..m..h./..mmhmm../.mmhhhmm./..mmhmm../.h..m..h./....h..../........."],
  "slow-coal": ["#e47747", "#5a3a32", "#ffd278", ".....h.../..ssss.../.ssmmss../.smhhms../.smmmss../..ssss..."],
  tallow: ["#e7c583", "#947459", "#fff0a9", "..h..h.../.hm..hm../.mm..mm../.mhs.mhm./.mms.mms./.mms.mms./sssssssss"],
  woodsman: ["#b59657", "#664e36", "#ecd599", "...hm..../..hmmh.../.hmssmh../.msmssh../.msmmsm../.hmsmmh../..hmmh.../...ss...."],
  "ashen-crown": ["#dd8189", "#633b54", "#ffd6ae", "h...h...h/mm.mmm.mm/mmmmmmmmm/msmmhmmsm/mmmmhmmmm/.sssssss."],
} satisfies Record<RelicId, Icon>;

function drawIcon(f: IconPainter, [main, shadow, highlight, rows]: Icon, x: number, y: number): void {
  const pixels = rows.split("/");
  const width = Math.max(...pixels.map(row => row.length));
  const left = Math.round(x - width / 2), top = Math.round(y - pixels.length / 2);
  const palette: Record<string, string> = { m: main, s: shadow, h: highlight };
  pixels.forEach((row, dy) => {
    for (let dx = 0; dx < row.length;) {
      const ink = row[dx];
      let end = dx + 1;
      while (row[end] === ink) end++;
      if (palette[ink]) f.rect(left + dx, top + dy, end - dx, 1, palette[ink]);
      dx = end;
    }
  });
}

export function drawEquipmentIcon(f: IconPainter, cls: HeroClass, id: EquipmentId, x: number, y: number): void {
  drawIcon(f, id === "standard" || id === "forge" ? WEAPON_ICONS[cls][id] : ARMOR_ICONS[id], x, y);
}

export function drawRelicIcon(f: IconPainter, id: RelicId, x: number, y: number): void {
  drawIcon(f, RELIC_ICONS[id], x, y);
}
