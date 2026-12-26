/**
 * Character / Gear / Camp sheet modal: layout math, camp site list,
 * gear slot selection and preview, and pointer + keyboard input handling.
 */
import { hudFrame, type PixelHud } from "../../pixel/hud";
import { clamp } from "../../pixel/kinds";
import { inRect } from "../../pixel/ui";
import { isWeapon, type ArmorId, type EquipmentId, type WeaponId } from "../equipment";
import type { Fog } from "../fog";
import { skillTier } from "../skills";
import type { CampId, RimNomad, WandererCamp } from "../sim";
import { graphicsSettingsRows } from "./settings";

export const SHEET_TABS = ["hero", "equipment", "camp", "map", "graphics"] as const;
export type SheetTab = (typeof SHEET_TABS)[number];
const SHEET_TABS_NO_GFX: readonly SheetTab[] = ["hero", "equipment", "camp", "map"];

export const GEAR_SLOTS = ["weapon", "armor", "relic0", "relic1", "relic2"] as const;
export type GearSlot = (typeof GEAR_SLOTS)[number];

export interface CampSite {
  id: CampId;
  name: string;
  accent: string;
  x: number;
  y: number;
  known: boolean;
  wanderer?: WandererCamp;
  nomad?: RimNomad;
}

export interface SheetCtx {
  readonly W: number;
  readonly H: number;
  readonly hud: PixelHud;
  /** The sheet reaches the screen's edges instead of floating as a card. */
  readonly edgeToEdge: boolean;
  /** A gamepad is driving: the tab row makes room for LB / RB labels. */
  readonly controllerConnected: boolean;
  readonly bumperHints: boolean;
  /** Embedded iOS app exposes its own JS-side settings sheet: omit the GFX tab. */
  readonly hideGraphicsMenu: boolean;
  readonly day: number;
  readonly cave: unknown;
  readonly realm: unknown;
  readonly fire: { x: number; y: number };
  readonly npcs: WandererCamp[];
  readonly rimNomad: RimNomad | null;
  readonly fog: Fog;
  readonly ownedEquipment: EquipmentId[];
  readonly weapon: WeaponId;
  readonly armor: ArmorId;
  readonly hasForgedWeapon: boolean;
  readonly newSkill: boolean;
  readonly newWeapon: boolean;
  readonly events: string[];
  readonly keys: Set<string>;
  showSheet: boolean;
  showMap: boolean;
  sheetTab: SheetTab;
  sheetFresh: number;
  skillsSeen: number;
  weaponSeen: boolean;
  gearSlot: GearSlot;
  selectedItem: EquipmentId;
  campSelection: CampId;
  settingsFocus: number;
  caveMapPan: number;
  caveMapPanX: number;
  moveTarget: { x: number; y: number } | null;
  equipItem(id: EquipmentId): boolean;
  stepSettingsRow(index: number, dir: 1 | -1): void;
  cancel(): void;
  clearMovementInput(): void;
  startCaveMapDrag(x: number, y: number): void;
  toggleCaveMap(): void;
  cycleMap(): void;
  retreatFromCave(): void;
}

/** The widest the controls get beside the portrait. */
const FULL_CONTROLS_W = 250;

export class SheetSystem {
  /** True when D-pad / Siri Remote focus sits on the top tab bar (Left/Right switches tabs). */
  tabFocus = false;

  constructor(private readonly ctx: SheetCtx) {}

  sheetLayout() {
    const s = this.ctx, full = s.edgeToEdge;
    const f = hudFrame(s.hud, s.W, s.H);
    const available = f.content.rx - f.content.lx - 6;
    const wide = available >= 292;
    // Full, the panel is all that the corners leave clear, and only its backdrop reaches the glass.
    const w = full ? s.W - s.hud.left - s.hud.right : Math.max(1, Math.min(wide ? 418 : 224, available));
    const h = full ? s.H - s.hud.top - s.hud.bottom : Math.min(314, s.H - s.hud.top - s.hud.bottom - 16);
    const x = full ? s.hud.left : Math.round(f.content.cx - w / 2);
    const y = s.hud.top + Math.round((s.H - s.hud.top - s.hud.bottom - h) / 2);
    const panel = { x, y, w, h };
    // On the expanded display the portrait may meet the fold, while every button stays to its right.
    const controlsX = wide ? Math.max(x + Math.floor(w / 2), Math.ceil(s.W / 2), x + w - 8 - FULL_CONTROLS_W) + 8 : x + 8;
    const controlsW = x + w - 8 - controlsX;
    const tabs = this.visibleTabs;
    const slotCount = tabs.length + 1;
    const tabGap = 2;
    // With a gamepad, an LB slot before the first tab and an RB slot after the last (before close).
    const bumperW = s.bumperHints ? 13 : 0, bumperSpan = s.bumperHints ? bumperW + tabGap : 0;
    // Full, the row stops short of a camera in the top right corner.
    const tabsW = full ? Math.min(x + w - 8, s.W - s.hud.topRight) - controlsX : controlsW;
    const tabW = Math.floor((tabsW - tabGap * (slotCount - 1) - bumperSpan * 2) / slotCount);
    const tab = (i: number) => ({ x: controlsX + bumperSpan + i * (tabW + tabGap) + (i === tabs.length ? bumperSpan : 0), y: y + 8, w: tabW, h: 21 });
    const lb = s.bumperHints ? { x: controlsX, y: y + 8, w: bumperW, h: 21 } : null;
    const rb = s.bumperHints ? { x: tab(tabs.length - 1).x + tabW + tabGap, y: y + 8, w: bumperW, h: 21 } : null;
    const close = tab(tabs.length);
    if (full) close.w = controlsX + tabsW - close.x;
    const choices = this.gearChoices;
    const split = choices.length > 3 && (!wide || h < 250);
    const gearRows = Math.max(3, split ? Math.ceil(choices.length / 2) : choices.length);
    const rowH = gearRows > 3 ? 16 : h >= 274 ? 23 : h >= 222 ? 19 : 15;
    const gearHeight = 25 + gearRows * (rowH + 3) + 5 + 36;
    const equipY = wide ? Math.min(y + h - 30, y + 54 + gearHeight) : y + h - 30;
    const equip = { x: controlsX, y: equipY, w: controlsW, h: 22 };
    const detailY = equipY - 36;
    const rowsY = detailY - 5 - gearRows * (rowH + 3);
    const categoryY = equipY - gearHeight;
    const window = wide
      ? { x: x + 4, y: y + 26, w: controlsX - x - 12, h: h - 31 }
      : { x: x + 4, y: y + 35, w: w - 8, h: Math.max(0, categoryY - y - 40) };
    // What the backdrop leaves open for the live view: full, it runs behind the tabs and off the screen's edges.
    const opening = !full ? window : wide ? { x: 0, y: 0, w: controlsX - 8, h: s.H } : { x: 0, y: 0, w: s.W, h: window.y + window.h };
    const categoryW = Math.floor((controlsW - 6) / 3);
    const slots = (["weapon", "armor", "relic0"] as const).map((id, i) => ({
      id, x: controlsX + i * (categoryW + 3), y: categoryY, w: categoryW, h: 21,
    }));
    const row = (i: number) => ({ x: controlsX, y: rowsY + i * (rowH + 3), w: controlsW, h: rowH });
    const items = choices.map((id, i) => {
      if (!split) return { id, ...row(i) };
      const w = Math.floor((controlsW - 3) / 2);
      return { id, ...row(i % gearRows), x: controlsX + Math.floor(i / gearRows) * (w + 3), w };
    });
    const relicRows = (["relic0", "relic1", "relic2"] as const).map((id, i) => ({ id, ...row(i) }));
    const gfxTop = y + 36;
    const gfxAvailH = h - 54;
    const gfxCount = graphicsSettingsRows().length + (s.cave ? 1 : 0);
    const gfxRowH = Math.max(12, Math.min(18, Math.floor((gfxAvailH - (gfxCount - 1) * 2) / gfxCount)));
    const gfxW = wide ? Math.min(260, w - 16) : w - 16;
    const gfxX = x + Math.floor((w - gfxW) / 2);
    const graphicsRows = graphicsSettingsRows().map((def, index) => ({
      def,
      index,
      x: gfxX,
      y: gfxTop + index * (gfxRowH + 2),
      w: gfxW,
      h: gfxRowH,
    }));
    const caveExit = s.cave
      ? { x: gfxX, y: gfxTop + graphicsSettingsRows().length * (gfxRowH + 2) + 2, w: gfxW, h: gfxRowH }
      : null;
    return { full, wide, panel, window, opening, slots, items, relicRows, graphicsRows, caveExit, equip, detailY,
      hero: tab(0),
      equipment: tab(1),
      camp: tabs.includes("camp") ? tab(tabs.indexOf("camp")) : null,
      map: tabs.includes("map") ? tab(tabs.indexOf("map")) : null,
      graphics: tabs.includes("graphics") ? tab(tabs.indexOf("graphics")) : null,
      close, lb, rb };
  }

  get visibleTabs(): readonly SheetTab[] {
    let tabs = this.ctx.hideGraphicsMenu ? SHEET_TABS_NO_GFX : SHEET_TABS;
    if (this.ctx.cave) tabs = tabs.filter(t => t !== "camp");
    // The valley's camps and map mean nothing up the World Tree.
    if (this.ctx.realm) tabs = tabs.filter(t => t !== "camp" && t !== "map");
    return tabs;
  }

  get campSites(): CampSite[] {
    const s = this.ctx;
    const sites: CampSite[] = [{ id: "hearth", name: "HEARTH", accent: "#ffb347",
      x: s.fire.x, y: s.fire.y, known: true }];
    for (const n of s.npcs) {
      sites.push({ id: n.id, name: n.name, accent: n.accent, x: n.fireX, y: n.fireY,
        known: n.discovered || s.fog.known(n.fireX, n.fireY), wanderer: n });
    }
    const n = s.rimNomad;
    if (n) sites.push({ id: "bram", name: n.name, accent: n.accent, x: n.fireX, y: n.fireY,
      known: n.discovered || s.fog.known(n.fireX, n.fireY), nomad: n });
    return sites;
  }

  get selectedCamp(): CampSite {
    const sites = this.campSites;
    return sites.find(site => site.id === this.ctx.campSelection) ?? sites[0];
  }

  campLayout() {
    const { panel, equip, slots, window, opening, wide } = this.sheetLayout();
    const extra = !wide && !this.ctx.cave ? clamp(panel.h - 260, 0, 40) : 0;
    const top = this.ctx.cave ? panel.y + 38 : slots[0].y + extra;
    const h = panel.h >= 244 ? 24 : 19;
    const w = Math.floor((equip.w - 4) / 2);
    const sites = this.campSites;
    const cards = sites.map((site, i) => ({
      site, x: equip.x + (i % 2) * (w + 4), y: top + Math.floor(i / 2) * (h + 3), w, h,
    }));
    return { cards, window: { ...window, h: window.h + extra }, opening: { ...opening, h: opening.h + extra }, x: equip.x, w: equip.w, detailY: top + Math.ceil(cards.length / 2) * (h + 3) + 5 };
  }

  /** What the selected gear slot can wear: the owned weapons or armor; a relic slot has no choices. */
  get gearChoices(): EquipmentId[] {
    const owned = this.ctx.ownedEquipment;
    if (this.ctx.gearSlot === "weapon") return owned.filter(isWeapon);
    if (this.ctx.gearSlot === "armor") return owned.filter(id => !isWeapon(id));
    return [];
  }

  /** The focused item may be from an older save or a different slot. */
  get gearChoice(): EquipmentId {
    return this.gearChoices.includes(this.ctx.selectedItem) ? this.ctx.selectedItem
      : this.ctx.gearSlot === "armor" ? this.ctx.armor : this.ctx.weapon;
  }

  get gearPreview(): EquipmentId | null {
    if (!this.ctx.showSheet || this.ctx.sheetTab !== "equipment" || !this.gearChoices.length) return null;
    const choice = this.gearChoice;
    return choice === this.ctx.weapon || choice === this.ctx.armor ? null : choice;
  }

  /** Selects a GEAR slot; a worn slot's choice starts at what is worn. */
  selectGearSlot(slot: GearSlot): void {
    this.ctx.gearSlot = slot;
    if (slot === "weapon") this.ctx.selectedItem = this.ctx.weapon;
    else if (slot === "armor") this.ctx.selectedItem = this.ctx.armor;
    this.ctx.events.push("select");
  }

  toggle(initialTab?: SheetTab): void {
    const s = this.ctx;
    s.showSheet = !s.showSheet;
    if (s.showSheet) {
      this.tabFocus = s.controllerConnected;
      s.campSelection = "hearth";
      if (initialTab && this.visibleTabs.includes(initialTab)) {
        s.sheetTab = initialTab;
        if (initialTab === "map") this.tabFocus = false;
      } else {
        // A skill come with the act opens the sheet on it, tagged NEW for this look.
        s.sheetFresh = s.newSkill ? skillTier(s.day) : 0;
        if (s.sheetFresh) {
          s.sheetTab = "hero";
          if (this.heroSkillCardFits(s.sheetFresh)) s.skillsSeen = s.sheetFresh;
        } else if (s.newWeapon) {
          s.sheetTab = "equipment";
          s.gearSlot = "weapon";
          s.selectedItem = "forge";
          s.weaponSeen = true;
        } else {
          s.sheetTab = "hero";
        }
      }
      s.clearMovementInput();
      s.cancel();
    }
    s.events.push("panel");
  }

  /** Whether the Hero sheet's skill card for `tier` (1..3) fits in the current panel height. */
  heroSkillCardFits(tier: number): boolean {
    const { panel, window: win, slots, wide } = this.sheetLayout();
    const bottomY = panel.y + panel.h - 8;
    const chipH = wide ? 17 : 15;
    const skillH = wide ? 24 : 21;
    let y = wide ? panel.y + 36 : slots[0].y;
    if (win.h < 38) y += 10;
    y += 10 + (chipH + 3) + (chipH + 6) + 9;
    return y + (tier - 1) * (skillH + 3) + skillH <= bottomY;
  }

  onDown(x: number, y: number): void {
    const s = this.ctx;
    const layout = this.sheetLayout();
    if (inRect(layout.close, x, y) || (!layout.full && !inRect(layout.panel, x, y))) {
      this.toggle();
    } else if (inRect(layout.hero, x, y)) {
      s.sheetTab = "hero";
      this.tabFocus = false;
    } else if (inRect(layout.equipment, x, y)) {
      s.sheetTab = "equipment";
      this.tabFocus = false;
      if (s.hasForgedWeapon) s.weaponSeen = true;
    } else if (layout.camp && inRect(layout.camp, x, y)) {
      s.sheetTab = "camp";
      this.tabFocus = false;
    } else if (layout.map && inRect(layout.map, x, y)) {
      s.sheetTab = "map";
      this.tabFocus = false;
    } else if (layout.graphics && inRect(layout.graphics, x, y)) {
      s.sheetTab = "graphics";
      this.tabFocus = false;
    } else if (s.sheetTab === "map" && s.cave) {
      s.startCaveMapDrag(x, y);
    } else if (s.sheetTab === "graphics") {
      if (layout.caveExit && inRect(layout.caveExit, x, y)) {
        s.showSheet = false;
        s.retreatFromCave();
        return;
      }
      const row = layout.graphicsRows.find((r) => inRect(r, x, y));
      if (row) {
        s.settingsFocus = row.index;
        s.stepSettingsRow(row.index, 1);
      }
    } else if (s.sheetTab === "camp") {
      const card = this.campLayout().cards.find(rect => inRect(rect, x, y));
      if (card && card.site.id !== s.campSelection) {
        s.campSelection = card.site.id;
        s.events.push("select");
      }
    } else if (s.sheetTab === "equipment") {
      const slot = layout.slots.find(rect => inRect(rect, x, y));
      if (slot) this.selectGearSlot(slot.id);
      else if (s.gearSlot.startsWith("relic")) {
        const relic = layout.relicRows.find(rect => inRect(rect, x, y));
        if (relic) this.selectGearSlot(relic.id);
      } else {
        const item = layout.items.find(rect => inRect(rect, x, y));
        if (item) s.selectedItem = item.id;
        else if (inRect(layout.equip, x, y) && this.gearPreview) s.equipItem(this.gearPreview);
      }
    }
  }

  private switchTab(dir: 1 | -1): void {
    const s = this.ctx;
    const tabs = this.visibleTabs;
    const idx = Math.max(0, tabs.indexOf(s.sheetTab));
    s.sheetTab = tabs[(idx + dir + tabs.length) % tabs.length];
    if (s.sheetTab === "equipment" && s.hasForgedWeapon) s.weaponSeen = true;
    s.events.push("select");
  }

  onKey(code: string, isDown: boolean): boolean {
    if (!isDown) return true;
    const s = this.ctx;
    if (code === "Escape" || code === "KeyC") {
      this.toggle();
      return true;
    }
    if (code === "Tab" || code === "TabPrev") {
      // RB / Tab: next tab; LB: previous.
      this.tabFocus = false;
      this.switchTab(code === "TabPrev" ? -1 : 1);
      return true;
    }
    if (code === "KeyM") {
      if (!this.visibleTabs.includes("map")) return true;
      if (s.sheetTab === "map") this.toggle();
      else {
        s.sheetTab = "map";
        this.tabFocus = false;
        s.events.push("select");
      }
      return true;
    }
    if (code === "KeyG") {
      if (s.hideGraphicsMenu) return true;
      if (s.sheetTab === "graphics") this.toggle();
      else {
        s.sheetTab = "graphics";
        this.tabFocus = false;
        s.events.push("select");
      }
      return true;
    }
    // Tab bar navigation (lets Siri Remote / D-pad switch all 5 tabs without shoulder buttons).
    if (!this.tabFocus && s.controllerConnected && (s.sheetTab === "hero" || s.sheetTab === "map")
        && (code === "ArrowUp" || code === "KeyW")) {
      this.tabFocus = true;
      s.events.push("select");
      return true;
    }
    if (!this.tabFocus && (s.sheetTab === "hero" || s.sheetTab === "map")) {
      // Cave-map panning first, so Left/Right pan the map instead of switching tabs there. While the tab bar
      // has focus, Left/Right keep moving through the tabs.
      if (s.sheetTab === "map" && s.cave) {
        if (code === "ArrowUp" || code === "KeyW") { s.caveMapPan += 24; return true; }
        if (code === "ArrowDown" || code === "KeyS") { s.caveMapPan -= 24; return true; }
        if (!this.tabFocus && (code === "ArrowRight" || code === "KeyD")) { s.caveMapPanX += 24; return true; }
        if (!this.tabFocus && (code === "ArrowLeft" || code === "KeyA")) { s.caveMapPanX -= 24; return true; }
      }
      if (code === "ArrowLeft" || code === "KeyA") { this.switchTab(-1); return true; }
      if (code === "ArrowRight" || code === "KeyD") { this.switchTab(1); return true; }
    }
    if (this.tabFocus) {
      if (code === "ArrowLeft" || code === "KeyA") { this.switchTab(-1); return true; }
      if (code === "ArrowRight" || code === "KeyD") { this.switchTab(1); return true; }
      if (code === "ArrowDown" || code === "KeyS" || code === "Enter" || code === "Space") {
        this.tabFocus = false;
        s.events.push("select");
        return true;
      }
      return true;
    }
    if (s.sheetTab === "graphics") {
      const n = graphicsSettingsRows().length;
      const total = n + (s.cave ? 1 : 0);
      if (code === "ArrowUp" || code === "KeyW") {
        if (s.settingsFocus === 0) { this.tabFocus = true; s.events.push("select"); return true; }
        s.settingsFocus = (s.settingsFocus - 1 + total) % total;
        s.events.push("select");
        return true;
      }
      if (code === "ArrowDown" || code === "KeyS") {
        s.settingsFocus = (s.settingsFocus + 1) % total;
        s.events.push("select");
        return true;
      }
      if (s.cave && s.settingsFocus === n) {
        if (code === "Space" || code === "Enter") {
          s.showSheet = false;
          s.retreatFromCave();
        }
        return true;
      }
      if (code === "ArrowLeft" || code === "KeyA") { s.stepSettingsRow(s.settingsFocus, -1); return true; }
      if (code === "ArrowRight" || code === "KeyD" || code === "Space" || code === "Enter") { s.stepSettingsRow(s.settingsFocus, 1); return true; }
      return true;
    }
    if (s.sheetTab === "camp" && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "KeyA", "KeyD", "KeyW", "KeyS"].includes(code)) {
      const sites = this.campSites;
      const current = Math.max(0, sites.findIndex(site => site.id === s.campSelection));
      const up = code === "ArrowUp" || code === "KeyW";
      const left = code === "ArrowLeft" || code === "KeyA";
      const right = code === "ArrowRight" || code === "KeyD";
      if (up && current < 2) { this.tabFocus = true; s.events.push("select"); return true; }
      const step = left ? -1 : right ? 1 : up ? -2 : 2;
      s.campSelection = sites[(current + step + sites.length) % sites.length].id;
      s.events.push("select");
      return true;
    }
    if (s.sheetTab === "equipment") {
      // Left and right move between the slots; up and down through a slot's choices.
      if (code === "ArrowLeft" || code === "ArrowRight" || code === "KeyA" || code === "KeyD") {
        const category = Math.min(2, GEAR_SLOTS.indexOf(s.gearSlot));
        const next = (category + (code === "ArrowLeft" || code === "KeyA" ? 2 : 1)) % 3;
        this.selectGearSlot(GEAR_SLOTS[next]);
        return true;
      }
      if (code === "ArrowUp" || code === "ArrowDown" || code === "KeyW" || code === "KeyS") {
        const items = this.gearChoices;
        const up = code === "ArrowUp" || code === "KeyW";
        const direction = up ? -1 : 1;
        if (items.length) {
          const curIdx = items.indexOf(this.gearChoice);
          if (up && curIdx <= 0) { this.tabFocus = true; s.events.push("select"); return true; }
          const next = curIdx + direction;
          s.selectedItem = items[(next + items.length) % items.length];
        } else {
          const idx = GEAR_SLOTS.indexOf(s.gearSlot) - 2;
          if (up && idx <= 0) { this.tabFocus = true; s.events.push("select"); return true; }
          this.selectGearSlot(GEAR_SLOTS[2 + (idx + direction + 3) % 3]);
        }
        return true;
      }
      if (code === "Enter" || code === "Space") {
        if (this.gearPreview) s.equipItem(this.gearPreview);
        return true;
      }
    }
    if (code === "Enter" || code === "Space") this.toggle();
    return true;
  }
}
