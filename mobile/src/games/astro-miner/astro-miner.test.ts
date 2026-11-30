import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { AstroMinerRenderer } from "@cairn/shared/arcade/astro-miner/render";
import { AstroMinerSim, LOCK_FRAMES, WARP_DURATION } from "@cairn/shared/arcade/astro-miner/sim";
import { CRYSTAL_TIERS, buildPortraitRGBA, tierForPriority } from "@cairn/shared/arcade/astro-miner/models";

const noopBackend: PixelBackend<unknown, number> = {
  createSurface(width, height): PixelSurface<unknown, number> {
    let w = width;
    let h = height;
    return {
      get W() { return w; },
      get H() { return h; },
      resize(nw, nh) { w = nw; h = nh; },
      clear() {},
      snapshot() { return 1; },
      toImage() { return null; },
      drawRect() {},
      drawStrokeRect() {},
      drawCircle() {},
      drawLine() {},
      drawImage() {},
      drawImageRect() {},
      drawTintedImage() {},
      drawSprite() {},
      drawStack() {},
      drawShadow() {},
      drawGlyphs() {},
      clipRect(_x, _y, _w, _h, fn) { fn(); },
    };
  },
  makeImage: () => ({}),
  makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
};

describe("astro-miner simulation & renderer", () => {
  it("builds seeded project star systems, wikilink trade routes, and priority crystal tiers", () => {
    const sim = new AstroMinerSim({ width: 233, height: 339, projects: DEMO_ARCADE_PROJECTS });
    expect(sim.systems.length).toBe(DEMO_ARCADE_PROJECTS.length);
    for (const sys of sim.systems) {
      expect(sys.tradeRoutes.length).toBeGreaterThanOrEqual(1);
    }
    expect(tierForPriority("low")).toBe("emerald");
    expect(tierForPriority("medium")).toBe("sapphire");
    expect(tierForPriority("high")).toBe("ruby");
    expect(tierForPriority("urgent")).toBe("amethyst");
    expect(CRYSTAL_TIERS.gold.value).toBeGreaterThan(CRYSTAL_TIERS.carbon.value);
  });

  it("mines a nearby contract asteroid into shards, collects cargo, and clears the task", () => {
    const sim = new AstroMinerSim({ width: 233, height: 339, projects: DEMO_ARCADE_PROJECTS });
    sim.startRun();
    // Dismiss opening comms so movement/CTA aren't obscured
    while (sim.comms) sim.advanceComms();
    // The beam is locked out briefly on arrival; skip the grace so this tests mining, not waiting.
    sim.arrivalGrace = 0;

    const target = sim.asteroids.find((a) => Boolean(a.taskTitle))!;
    expect(target).toBeDefined();
    target.hp = 0.25;
    // The ship faces +Y on arrival, so sit below the rock to keep it in the beam cone.
    sim.ship.x = target.x;
    sim.ship.y = target.y - 24;

    for (let i = 0; i < LOCK_FRAMES + 8; i++) sim.step();
    expect(sim.asteroids.some((a) => a.id === target.id)).toBe(false);
    expect(sim.cleared).toContain(target.taskTitle);

    // Let shards magnetize into the ship
    sim.ship.x = target.x;
    sim.ship.y = target.y;
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.cargoCount).toBeGreaterThan(0);
    expect(sim.score).toBeGreaterThan(0);
  });

  it("triggers EMP PULSE to blast nearby asteroids & drones and enters cooldown", () => {
    const sim = new AstroMinerSim({ width: 233, height: 339, projects: DEMO_ARCADE_PROJECTS });
    sim.startRun();
    const drone = sim.drones[0]!;
    sim.ship.x = drone.x - 30;
    sim.ship.y = drone.y;
    const beforeHp = drone.hp;

    expect(sim.triggerPulse()).toBe(true);
    expect(sim.ship.pulseCd).toBeGreaterThan(0);
    expect(sim.pulseWave).not.toBeNull();
    expect(sim.drones.find((d) => d.id === drone.id)?.hp ?? 0).toBeLessThan(beforeHp);
    expect(sim.triggerPulse()).toBe(false);
  });

  it("damages hull & subsystem on hit, and repairs via Carbon or free Beacon dock", () => {
    const sim = new AstroMinerSim({ width: 233, height: 339, projects: DEMO_ARCADE_PROJECTS });
    sim.startRun();
    sim.applyShipDamage();
    expect(sim.ship.hull).toBe(4);
    const dmgList = sim.damagedSystems;
    expect(dmgList.length).toBe(1);
    const brokenKey = dmgList[0]!.key;

    // Far from beacon with no carbon/credits -> cannot repair
    sim.ship.x = 200;
    sim.ship.y = 200;
    sim.beaconDocked = false;
    expect(sim.repairSubsystem(brokenKey)).toBe(false);

    // Dock at beacon -> free repair restores subsystem and +1 hull
    sim.ship.x = 0;
    sim.ship.y = 0;
    sim.step();
    expect(sim.beaconDocked).toBe(true);
    expect(sim.repairSubsystem(brokenKey)).toBe(true);
    expect(sim.damagedSystems.length).toBe(0);
    expect(sim.ship.hull).toBe(5);
  });

  it("wraps long Orbital Comms messages cleanly, advances on tap, and dismisses", () => {
    const sim = new AstroMinerSim({ width: 233, height: 339, projects: DEMO_ARCADE_PROJECTS });
    sim.startRun();
    sim.queueComms(
      "vex",
      "HELLO MINER THIS IS A VERY LONG SECTOR DISPATCH THAT MUST WRAP ACROSS MULTIPLE LINES AND PAGES WITHOUT EVER BEING CUT OFF AT THE EDGE OF A NARROW SCREEN",
      true,
    );
    expect(sim.comms).not.toBeNull();
    expect(sim.comms!.pages.length).toBeGreaterThanOrEqual(2);
    for (const page of sim.comms!.pages) {
      expect(page.length).toBeLessThanOrEqual(3);
      for (const line of page) expect(line.length).toBeLessThanOrEqual(sim.comms!.wrapCols);
    }

    const box = sim.commsBoxRect();
    // Tap once to finish typing page 1
    sim.down(box.x + 10, box.y + 10);
    expect(sim.comms!.page).toBe(0);
    // Tap to advance page 2 -> complete typing -> dismiss
    let safety = 0;
    while (sim.comms && safety < 12) {
      sim.down(box.x + 10, box.y + 10);
      safety++;
    }
    expect(sim.comms).toBeNull();
  });

  it("warps to a linked trade-route system, awards bonus credits, and preserves score", () => {
    const sim = new AstroMinerSim({ width: 320, height: 320, projects: DEMO_ARCADE_PROJECTS });
    sim.startRun();
    const target = sim.systems[0]!.tradeRoutes[0]!;
    sim.cargo.sapphire = 2;
    sim.warpCharge = 100;

    expect(sim.warpReady).toBe(true);
    expect(sim.launchWarp(target)).toBe(true);
    expect(sim.state).toBe("warp");
    expect(sim.warpTradeRoute).toBe(true);
    expect(sim.warpSwapped).toBe(false);
    expect(sim.credits).toBeGreaterThan(150);

    // Mid-tunnel swap check
    for (let i = 0; i < Math.ceil(WARP_DURATION * 0.62); i++) sim.step();
    expect(sim.state).toBe("warp");
    expect(sim.warpSwapped).toBe(true);
    expect(sim.curSystemIdx).toBe(target);

    for (let i = 0; i < WARP_DURATION; i++) sim.step();
    expect(sim.state).toBe("play");
    expect(sim.curSystemIdx).toBe(target);
    expect(sim.ship.x).toBe(0);
    expect(sim.ship.y).toBe(-52);
    expect(sim.comms?.speaker).toBe("nova");
    expect(sim.best).toBeGreaterThanOrEqual(sim.score);
  });

  it("renders title, active comms, map overlay, ship overlay, all 3 warp phases, and game over without errors", () => {
    for (const speaker of ["nova", "unit7", "vex", "kai"] as const) {
      expect(buildPortraitRGBA(speaker, "base").length).toBe(16 * 16 * 4);
      expect(buildPortraitRGBA(speaker, "talk").length).toBe(16 * 16 * 4);
      expect(buildPortraitRGBA(speaker, "blink").length).toBe(16 * 16 * 4);
    }

    const sim = new AstroMinerSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
    const ren = new AstroMinerRenderer(noopBackend, sim);
    expect(ren.draw()).toBe(1);

    sim.startRun();
    for (let i = 0; i < 8; i++) sim.step();
    expect(ren.draw()).toBe(1);

    sim.showMap = true;
    expect(ren.draw()).toBe(1);
    sim.showMap = false;

    sim.showShip = true;
    expect(ren.draw()).toBe(1);
    sim.showShip = false;

    sim.showStation = true;
    sim.stationTab = "market";
    expect(ren.draw()).toBe(1);
    sim.stationTab = "upgrades";
    expect(ren.draw()).toBe(1);
    sim.showStation = false;

    sim.warpCharge = 100;
    sim.launchWarp();
    // Draw spool-up, tunnel peak, and drop-out arrival phases
    for (let i = 0; i < Math.round(WARP_DURATION * 0.2); i++) sim.step();
    expect(ren.draw()).toBe(1);
    for (let i = 0; i < Math.round(WARP_DURATION * 0.42); i++) sim.step();
    expect(ren.draw()).toBe(1);
    for (let i = 0; i < Math.round(WARP_DURATION * 0.24); i++) sim.step();
    expect(ren.draw()).toBe(1);

    sim.state = "over";
    sim.stateT = 30;
    expect(ren.draw()).toBe(1);
  });

  it("keeps STATION TRADE visible when docked alongside WARP JUMP and supports trading and ship upgrades", () => {
    const sim = new AstroMinerSim({ width: 320, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startRun();
    while (sim.comms) sim.advanceComms();

    // Dock at Sector Relay Beacon with warp ready (regression check for user's screenshot)
    sim.ship.x = 0;
    sim.ship.y = -30;
    sim.warpCharge = 100;
    sim.credits = 500;
    sim.step();

    expect(sim.beaconDocked).toBe(true);
    expect(sim.warpReady).toBe(true);
    const stBtn = sim.stationBtnRect();
    const ctaBtn = sim.ctaBtnRect();
    expect(stBtn).not.toBeNull();
    expect(ctaBtn).not.toBeNull();
    // Stacked cleanly above WARP JUMP with zero overlap
    expect(stBtn!.y + stBtn!.h).toBeLessThanOrEqual(ctaBtn!.y);

    // Tap STATION TRADE button
    sim.down(stBtn!.x + 10, stBtn!.y + 8);
    expect(sim.showStation).toBe(true);

    // Buy surplus crystal at discount and sell demand crystal at +60% markup
    const sys = sim.currentSystem;
    const surplus = sys.surplusTier;
    const demand = sys.demandTier;
    const creditsBeforeBuy = sim.credits;
    expect(sim.buyCrystal(surplus)).toBe(true);
    expect(sim.credits).toBe(creditsBeforeBuy - sim.buyPrice(surplus));
    expect(sim.cargo[surplus]).toBe(1);

    sim.cargo[demand] = 2;
    const expectedAll = sim.stationCargoValue();
    expect(sim.sellAllAtStation()).toBe(expectedAll);
    expect(sim.cargo[demand]).toBe(0);

    // Upgrade laser, thrusters, and magnet
    sim.credits = 600;
    expect(sim.buyUpgrade("laser")).toBe(true);
    expect(sim.upgrades.laser).toBe(2);
    expect(sim.buyUpgrade("thrusters")).toBe(true);
    expect(sim.upgrades.thrusters).toBe(2);
    expect(sim.buyUpgrade("magnet")).toBe(true);
    expect(sim.upgrades.magnet).toBe(2);

    // Free station overhaul repairs damaged subsystems & full hull
    sim.applyShipDamage();
    expect(sim.damagedSystems.length).toBeGreaterThan(0);
    expect(sim.stationOverhaul()).toBe(true);
    expect(sim.damagedSystems.length).toBe(0);
    expect(sim.ship.hull).toBe(sim.ship.maxHull);

    // Buy warp cell when warpCharge < 100
    sim.warpCharge = 40;
    expect(sim.buyWarpCell()).toBe(true);
    expect(sim.warpCharge).toBe(75);
  });
});
