/** The river and the bridges over it: the first two generation steps. */
import type { ArcadeProject } from "../../pixel/arcade-data";
import { clamp } from "../../pixel/kinds";
import { WORLD_SCALE as WS } from "../ground";
import type { Terrain } from "./terrain";

/** Seeded river geometry per workspace (north or south of camp, gently slanted + winding). */
export function placeRiver(terrain: Terrain, rand: () => number): void {
    terrain.riverSide = rand() < 0.5 ? 1 : -1;
    terrain.riverBaseY = terrain.riverSide * Math.round((162 + rand() * 26) * WS);
    terrain.riverSlope = (rand() - 0.5) * 0.14;
    terrain.riverPhase1 = (rand() - 0.5) * 2.2;
    terrain.riverPhase2 = (rand() - 0.5) * 2.2;
    terrain.riverAmp1 = (30 + rand() * 18) * WS;
    terrain.riverAmp2 = (12 + rand() * 10) * WS;
}

/** Arched wooden bridges driven by active projects (2..4 crossings). */
export function placeBridges(terrain: Terrain, projects: ArcadeProject[], rand: () => number): void {
    const bridgeCount = clamp(projects.length, 2, 4);
    const bridgeAnchors = (bridgeCount === 2 ? [-120, 120] : bridgeCount === 3 ? [-170, 0, 170] : [-210, -70, 70, 210]).map((v) => v * WS);
    bridgeAnchors.forEach((baseX, i) => {
      const bx = Math.round(baseX + (rand() - 0.5) * 30);
      const by = terrain.riverCenterY(bx);
      const proj = projects[i % projects.length];
      terrain.bridges.push({
        id: `bridge-${i}`,
        x: bx,
        y: by,
        yaw: 0,
        halfLen: 40,
        halfW: 16,
        archH: 10,
        projectName: proj?.name ?? `CROSSING ${i + 1}`,
        accent: proj?.accent ?? "#d49b4b",
      });
    });
}
