/**
 * The menu (`C`, HERO or MAP): its three pages' layout, what is chosen on them, and
 * pointer and key handling. HERO keeps the gear round the portrait; choosing a slot
 * opens it under the portrait, in place of the stats and skills.
 */
import { hudFrame, type PixelHud } from "../../pixel/hud";
import { clamp } from "../../pixel/kinds";
import { inRect, type Rect } from "../../pixel/ui";
import { isWeapon, type ArmorId, type EquipmentId, type WeaponId } from "../equipment";
import { skillTier } from "../skills";
import type { NextStep, Place } from "./places";
import { graphicsSettingsRows, SOUND_ROWS, type SettingsRowDef } from "./settings";

export const SHEET_TABS = ["hero", "world", "settings"] as const;
export type SheetTab = (typeof SHEET_TABS)[number];

export const GEAR_SLOTS = ["weapon", "armor", "relic0", "relic1", "relic2"] as const;
export type GearSlot = (typeof GEAR_SLOTS)[number];

export interface SheetCtx {
  readonly W: number;
  readonly H: number;
  readonly hud: PixelHud;
  /** The sheet reaches the screen's edges instead of floating as a card. */
  readonly edgeToEdge: boolean;
  /** A gamepad is driving: the tab row makes room for LB / RB labels. */
  readonly controllerConnected: boolean;
  readonly bumperHints: boolean;
  /** One camera shows two players (`net/couch.ts`). */
  readonly joined: boolean;
  /** The host picks the graphics itself: no graphics rows. */
  readonly hideGraphicsMenu: boolean;
  /** The host has no settings of its own, so sound and vibration are set here even with the graphics hidden. */
  readonly soundSettings: boolean;
  readonly day: number;
  readonly cave: unknown;
  readonly realm: unknown;
  /** The valley's known places; only read above ground. */
  readonly places: Place[];
  readonly nextStep: NextStep | null;
  readonly ownedEquipment: EquipmentId[];
  readonly weapon: WeaponId;
  readonly armor: ArmorId;
  readonly hasForgedWeapon: boolean;
  /** How good an item is, against others of its kind. */
  gearWorth(id: EquipmentId): number;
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
  placeId: string;
  settingsFocus: number;
  caveMapPan: number;
  caveMapPanX: number;
  moveTarget: { x: number; y: number } | null;
  equipItem(id: EquipmentId): boolean;
  stepSetting(row: SettingsRowDef, dir: 1 | -1): void;
  cancel(): void;
  clearMovementInput(): void;
  startCaveMapDrag(x: number, y: number): void;
  retreatFromCave(): void;
}

/** The HERO page under its next step: health, two rows of stats, the skills' heading, then a row per skill. */
export const STAT_H = 15;
export const SKILL_H = 21;
export const heroSkillY = (body: Rect, next: boolean, index: number): number =>
  body.y + (next ? 28 : 0) + 11 + (STAT_H + 3) * 2 + 11 + index * (SKILL_H + 3);

/** The widest the controls get beside the portrait. */
const FULL_CONTROLS_W = 250;
/** What stands under an upright portrait: the next step, health, stats, three skills and the way back. */
const UNDER_PORTRAIT = 188;
/** A slot's picture box, and the least room three of them stacked need. */
const SLOT = 20;
const SLOTS_H = SLOT * 3 + 18;
const HEADER = 36;
/** Narrower than this, the world's list goes without the ways there. */
const LIST_W = 142;

export class SheetSystem {
  /** True when D-pad / Siri Remote focus sits on the top tab bar (Left/Right switches tabs). */
  tabFocus = false;
  /** A gear slot is open under the portrait. */
  gearOpen = false;

  constructor(private readonly ctx: SheetCtx) {}

  sheetLayout() {
    const s = this.ctx, full = s.edgeToEdge;
    const f = hudFrame(s.hud, s.W, s.H);
    const available = f.content.rx - f.content.lx - 6;
    // With one camera for two players there is no close view of either to leave room for.
    const live = !s.joined, wide = live && available >= 292;
    // Full, the panel is all that the corners leave clear, and only its backdrop reaches the glass.
    const w = full ? s.W - s.hud.left - s.hud.right : Math.max(1, Math.min(wide ? 418 : 224, available));
    const h = full ? s.H - s.hud.top - s.hud.bottom : Math.min(314, s.H - s.hud.top - s.hud.bottom - 16);
    const x = full ? s.hud.left : Math.round(f.content.cx - w / 2);
    const y = s.hud.top + Math.round((s.H - s.hud.top - s.hud.bottom - h) / 2);
    const panel = { x, y, w, h };
    // On the expanded display the portrait may meet the fold, while every button stays to its right.
    const controlsX = wide ? Math.max(x + Math.floor(w / 2), Math.ceil(s.W / 2), x + w - 8 - FULL_CONTROLS_W) + 8 : x + 8;
    const controlsW = x + w - 8 - controlsX;

    const tabs = this.visibleTabs, gap = 3;
    // With a gamepad, LB before the first tab and RB after the last.
    const bumper = s.bumperHints ? 13 : 0, span = bumper ? bumper + gap : 0;
    // Full, the row stops short of a camera in the top right corner.
    const tabsW = full ? Math.min(x + w - 8, s.W - s.hud.topRight) - controlsX : controlsW;
    const tabW = Math.floor((tabsW - gap * (tabs.length - 1) - span * 2) / tabs.length);
    const tab = (id: SheetTab): Rect | null => {
      const i = tabs.indexOf(id);
      return i < 0 ? null : { x: controlsX + span + i * (tabW + gap), y: y + 8, w: tabW, h: 21 };
    };
    const lb = bumper ? { x: controlsX, y: y + 8, w: bumper, h: 21 } : null;
    const rb = bumper ? { x: controlsX + tabsW - bumper, y: y + 8, w: bumper, h: 21 } : null;

    const gear = s.sheetTab === "hero" && this.gearOpen;
    const closeY = y + h - 25;
    // With a slot open, the way back to the hero stands beside the way back to the game.
    const backW = gear ? Math.floor((controlsW - gap) * 0.36) : 0;
    const back = gear ? { x: controlsX, y: closeY, w: backW, h: 20 } : null;
    const close = { x: controlsX + (back ? backW + gap : 0), y: closeY, w: controlsW - (back ? backW + gap : 0), h: 20 };

    // The portrait: beside the controls, or above them when there is the height.
    const room = h - HEADER - 5 - clamp(Math.round(h * 0.52), UNDER_PORTRAIT, 250);
    const window = wide ? { x: x + 4, y: y + 5, w: controlsX - x - 12, h: h - 10 }
      : { x: x + 4, y: y + HEADER - 1, w: w - 8, h: live && room >= SLOTS_H + 14 ? room : 0 };
    // What the backdrop leaves open for the live view: full, it runs behind the tabs and off the screen's edges.
    const opening = !full || !window.h ? window : wide ? { x: 0, y: 0, w: controlsX - 8, h: s.H } : { x: 0, y: 0, w: s.W, h: window.y + window.h };
    let bodyY = window.h && !wide ? window.y + window.h + 6 : y + HEADER;

    // The slots stand round the portrait: what the hero wears to the left, relics to the right. Without the room, in a row.
    const beside = window.h >= SLOTS_H + 14 && window.w >= SLOT * 2 + 50;
    const pitch = Math.min(34, Math.floor((window.h - 14) / 3));
    const slotsTop = window.y + Math.max(2, Math.floor((window.h - 14 - pitch * 3) / 2));
    const slots = GEAR_SLOTS.map((id, i) => {
      if (!beside) {
        const each = Math.floor((controlsW - gap * 4) / 5), rect = { x: controlsX + i * (each + gap), y: bodyY, w: each, h: SLOT };
        return { id, ...rect, box: rect, named: false };
      }
      const left = i < 2, row = left ? i : i - 2;
      const bx = left ? window.x + 8 : window.x + window.w - 8 - SLOT, by = slotsTop + row * pitch;
      // The finger gets more than the picture.
      return { id, x: bx - 6, y: by - 2, w: SLOT + 12, h: pitch, box: { x: bx, y: by, w: SLOT, h: SLOT }, named: pitch >= SLOT + 9 };
    });
    if (!beside) bodyY += SLOT + 6;
    const body = { x: controlsX, y: bodyY, w: controlsW, h: closeY - 5 - bodyY };
    const next = !gear && s.nextStep ? { x: controlsX, y: bodyY, w: controlsW, h: 23 } : null;

    // An open slot: its choices from the top, then what the chosen one does, then the button that puts it on.
    const choices = this.gearChoices, relics = s.gearSlot.startsWith("relic");
    const equip = { x: controlsX, y: closeY - 24, w: controlsW, h: 20 };
    const detailY = equip.y - 36;
    const listH = detailY - 4 - bodyY;
    const count = relics ? 3 : Math.max(1, choices.length);
    const columns = Math.floor(listH / count) < 17 ? 2 : 1, rows = Math.ceil(count / columns);
    const rowH = clamp(Math.floor(listH / rows) - 3, 11, 23);
    const itemW = Math.floor((controlsW - gap * (columns - 1)) / columns);
    const cell = (i: number) => ({ x: controlsX + Math.floor(i / rows) * (itemW + gap), y: bodyY + (i % rows) * (rowH + 3), w: itemW, h: rowH });
    const items = choices.map((id, i) => ({ id, ...cell(i) }));
    const relicRows = relics ? (["relic0", "relic1", "relic2"] as const).map((id, i) => ({ id, ...cell(i) })) : [];

    // The settings keep the live view too, so a change shows at once: beside the rows, or over them where they still fit.
    const defs = this.settingsRows, setCount = defs.length + (s.cave ? 1 : 0);
    const over = !wide && window.h > 0 && setCount * 16 <= closeY - 5 - bodyY;
    const portrait = window.h > 0 && (s.sheetTab === "hero" || (s.sheetTab === "settings" && (wide || over)));
    const setTop = over ? bodyY : y + HEADER;
    const setRowH = clamp(Math.floor((closeY - 5 - setTop) / Math.max(1, setCount)) - 2, 9, 20);
    const setRow = (i: number) => ({ x: controlsX, y: setTop + i * (setRowH + 2), w: controlsW, h: setRowH });
    const settingRows = defs.map((def, index) => ({ def, index, ...setRow(index) }));
    const caveExit = s.cave ? setRow(defs.length) : null;
    return { full, wide, panel, window, opening, portrait, beside, slots, body, next, items, relicRows, settingRows, caveExit, equip, detailY,
      hero: tab("hero")!, world: tab("world"), settings: tab("settings"), close, back, lb, rb };
  }

  get settingsRows(): readonly SettingsRowDef[] {
    return this.ctx.hideGraphicsMenu ? this.ctx.soundSettings ? SOUND_ROWS : [] : graphicsSettingsRows();
  }

  get visibleTabs(): readonly SheetTab[] {
    // The valley's map means nothing up the World Tree.
    return SHEET_TABS.filter(t => t === "settings" ? this.settingsRows.length : t !== "world" || !this.ctx.realm);
  }

  /** The place chosen on the WORLD page. */
  get place(): Place {
    const { places, placeId } = this.ctx;
    return places.find(p => p.id === placeId) ?? places[0];
  }

  /** The WORLD page above ground: the map, a row per place, and room for what is chosen. */
  worldLayout() {
    const { panel, wide, close, body } = this.sheetLayout();
    const top = panel.y + HEADER, bottom = close.y - 5, detailH = 24;
    const places = this.ctx.places;
    // Two columns save height for the map, where a name and how it does still fit side by side.
    const columns = !wide && places.length > 5 && panel.w >= 216 ? 2 : 1, perColumn = Math.ceil(places.length / columns);
    const mapW = wide
      ? Math.max(52, Math.min(panel.w - 24 - LIST_W, close.x - 6 - panel.x - 8, panel.y + panel.h - 8 - top))
      : Math.max(52, Math.min(panel.w - 16, bottom - top - detailH - 8 - perColumn * 15));
    const map = { x: wide ? panel.x + 8 : panel.x + Math.floor((panel.w - mapW) / 2), y: top, w: mapW, h: mapW };
    const x = wide ? map.x + map.w + 8 : body.x, w = panel.x + panel.w - 8 - x;
    const listY = wide ? top : map.y + map.h + 5;
    const room = bottom - detailH - 4 - listY;
    const rowH = clamp(Math.floor(room / perColumn) - 2, 9, 17), rowW = Math.floor((w - (columns - 1) * 3) / columns);
    const rows = places.map((place, i) => ({
      place, x: x + Math.floor(i / perColumn) * (rowW + 3), y: listY + (i % perColumn) * (rowH + 2), w: rowW, h: rowH,
    }));
    return { map, rows, columns, perColumn, detail: { x, y: listY + perColumn * (rowH + 2) + 2, w, h: detailH } };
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
    if (!this.ctx.showSheet || this.ctx.sheetTab !== "hero" || !this.gearOpen || !this.gearChoices.length) return null;
    const choice = this.gearChoice;
    return choice === this.ctx.weapon || choice === this.ctx.armor ? null : choice;
  }

  /** The best of what is owned for a slot, when it beats what is worn. */
  betterGear(slot: "weapon" | "armor"): EquipmentId | null {
    const { ownedEquipment, weapon, armor } = this.ctx, worn = slot === "weapon" ? weapon : armor;
    const best = ownedEquipment.filter(id => isWeapon(id) === (slot === "weapon"))
      .reduce<EquipmentId>((a, b) => this.ctx.gearWorth(b) > this.ctx.gearWorth(a) ? b : a, worn);
    return best === worn ? null : best;
  }

  /** Opens a gear slot under the portrait; a worn slot's choice starts at what is worn. */
  selectGearSlot(slot: GearSlot): void {
    this.gearOpen = true;
    this.pointAtSlot(slot);
    if (slot === "weapon" && this.ctx.hasForgedWeapon) this.ctx.weaponSeen = true;
  }

  private pointAtSlot(slot: GearSlot): void {
    this.ctx.gearSlot = slot;
    if (slot === "weapon") this.ctx.selectedItem = this.ctx.weapon;
    else if (slot === "armor") this.ctx.selectedItem = this.ctx.armor;
    this.ctx.events.push("select");
  }

  private closeGear(): void {
    this.gearOpen = false;
    this.ctx.events.push("select");
  }

  private openTab(tab: SheetTab): void {
    this.ctx.sheetTab = tab;
    this.gearOpen = false;
    this.ctx.events.push("select");
  }

  /** To where the next step is done: the item tried on, or the place marked on the map. */
  private follow({ go }: NextStep): void {
    if ("gear" in go) {
      this.selectGearSlot(isWeapon(go.gear) ? "weapon" : "armor");
      this.ctx.selectedItem = go.gear;
    } else {
      this.openTab("world");
      this.ctx.placeId = go.place;
    }
  }

  toggle(initialTab?: SheetTab): void {
    const s = this.ctx;
    s.showSheet = !s.showSheet;
    if (s.showSheet) {
      this.tabFocus = s.controllerConnected;
      this.gearOpen = false;
      s.placeId = "hearth";
      if (initialTab && this.visibleTabs.includes(initialTab)) {
        s.sheetTab = initialTab;
        if (initialTab === "world") this.tabFocus = false;
      } else {
        // A skill come with the act opens the sheet on it, tagged NEW for this look.
        s.sheetFresh = s.newSkill ? skillTier(s.day) : 0;
        if (s.sheetFresh) {
          s.sheetTab = "hero";
          if (this.heroSkillCardFits(s.sheetFresh)) s.skillsSeen = s.sheetFresh;
        } else if (s.newWeapon) {
          s.sheetTab = "hero";
          this.gearOpen = true;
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
    const { body, next } = this.sheetLayout();
    return heroSkillY(body, !!next, tier - 1) + SKILL_H <= body.y + body.h;
  }

  onDown(x: number, y: number): void {
    const s = this.ctx;
    const layout = this.sheetLayout();
    const tab = this.visibleTabs.find(id => layout[id] && inRect(layout[id]!, x, y));
    if (inRect(layout.close, x, y) || (!layout.full && !inRect(layout.panel, x, y))) this.toggle();
    else if (tab) { this.openTab(tab); this.tabFocus = false; }
    else if (s.sheetTab === "world") {
      if (s.cave) { s.startCaveMapDrag(x, y); return; }
      const row = this.worldLayout().rows.find(rect => inRect(rect, x, y));
      if (row && row.place.id !== s.placeId) {
        s.placeId = row.place.id;
        s.events.push("select");
      }
    } else if (s.sheetTab === "settings") {
      if (layout.caveExit && inRect(layout.caveExit, x, y)) {
        s.showSheet = false;
        s.retreatFromCave();
        return;
      }
      const row = layout.settingRows.find(r => inRect(r, x, y));
      if (row) {
        s.settingsFocus = row.index;
        s.stepSetting(row.def, 1);
      }
    } else {
      const slot = layout.slots.find(rect => inRect(rect, x, y));
      if (slot) {
        // The open slot's own picture closes it again.
        if (this.gearOpen && s.gearSlot === slot.id) this.closeGear();
        else this.selectGearSlot(slot.id);
      } else if (!this.gearOpen) {
        if (layout.next && inRect(layout.next, x, y)) this.follow(s.nextStep!);
      } else if (layout.back && inRect(layout.back, x, y)) this.closeGear();
      else {
        const relic = layout.relicRows.find(rect => inRect(rect, x, y));
        const item = layout.items.find(rect => inRect(rect, x, y));
        if (relic) this.selectGearSlot(relic.id);
        else if (item) { s.selectedItem = item.id; s.events.push("select"); }
        else if (this.gearPreview && inRect(layout.equip, x, y)) s.equipItem(this.gearPreview);
      }
    }
  }

  private switchTab(dir: 1 | -1): void {
    const s = this.ctx;
    const tabs = this.visibleTabs;
    const idx = Math.max(0, tabs.indexOf(s.sheetTab));
    this.openTab(tabs[(idx + dir + tabs.length) % tabs.length]);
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
    const direct = code === "KeyM" ? "world" : code === "KeyG" ? "settings" : null;
    if (direct) {
      if (!this.visibleTabs.includes(direct)) return true;
      if (s.sheetTab === direct) this.toggle();
      else { this.openTab(direct); this.tabFocus = false; }
      return true;
    }
    const left = code === "ArrowLeft" || code === "KeyA", right = code === "ArrowRight" || code === "KeyD";
    const up = code === "ArrowUp" || code === "KeyW", down = code === "ArrowDown" || code === "KeyS";
    const enter = code === "Enter" || code === "Space";
    const toTabs = () => { this.tabFocus = true; s.events.push("select"); return true; };
    if (this.tabFocus) {
      if (left || right) this.switchTab(left ? -1 : 1);
      else if (down || enter) {
        this.tabFocus = false;
        s.events.push("select");
      }
      return true;
    }
    if (s.sheetTab === "settings") {
      const rows = this.settingsRows, total = rows.length + (s.cave ? 1 : 0);
      s.settingsFocus = Math.min(s.settingsFocus, total - 1);
      if (up && s.settingsFocus === 0) return toTabs();
      if (up || down) {
        s.settingsFocus = (s.settingsFocus + (up ? -1 : 1) + total) % total;
        s.events.push("select");
      } else if (s.settingsFocus === rows.length) {
        if (enter) {
          s.showSheet = false;
          s.retreatFromCave();
        }
      } else if (left || right || enter) s.stepSetting(rows[s.settingsFocus], left ? -1 : 1);
      return true;
    }
    if (s.sheetTab === "world") {
      if (enter) { this.toggle(); return true; }
      if (s.cave) {
        if (up && s.controllerConnected) return toTabs();
        if (up || down) s.caveMapPan += up ? 24 : -24;
        if (left || right) s.caveMapPanX += right ? 24 : -24;
        return true;
      }
      const { rows, columns, perColumn } = this.worldLayout();
      const at = Math.max(0, rows.findIndex(row => row.place.id === s.placeId));
      if (up && at % perColumn === 0) return toTabs();
      const step = up ? -1 : down ? 1 : columns === 1 ? 0 : left ? -perColumn : right ? perColumn : 0;
      const row = step ? rows[at + step] : undefined;
      if (row) {
        s.placeId = row.place.id;
        s.events.push("select");
      }
      return true;
    }
    // HERO: left and right move between the slots; up and down through an open slot's choices.
    if (left || right) {
      const slot = GEAR_SLOTS[(GEAR_SLOTS.indexOf(s.gearSlot) + (left ? GEAR_SLOTS.length - 1 : 1)) % GEAR_SLOTS.length];
      if (this.gearOpen) this.selectGearSlot(slot);
      else this.pointAtSlot(slot);
    } else if (!this.gearOpen) {
      if (up) return toTabs();
      if (down || enter) this.selectGearSlot(s.gearSlot);
    } else if (up || down) {
      const items = this.gearChoices, at = items.indexOf(this.gearChoice);
      if (up && at <= 0) this.closeGear();
      else if (items.length) {
        s.selectedItem = items[(at + (up ? -1 : 1) + items.length) % items.length];
        s.events.push("select");
      }
    } else if (enter) {
      if (this.gearPreview) s.equipItem(this.gearPreview);
      else this.closeGear();
    }
    return true;
  }
}
