/**
 * Trees and the wood they give: chopping and felling, logs scattering, being
 * picked up or rotting away, and trees growing back. The trees and drops stay
 * on the sim (the renderer draws them and a cave expedition swaps them out).
 */
import type { TreeNode, WoodDrop } from "../sim";
import { MAX_WOOD_DROPS, TREE_RESPAWN_FRAMES, WOOD_DROP_TTL } from "../tuning";
import type { SimCtx } from "./ctx";

export type WoodlandCtx = Pick<SimCtx,
  | "soundAt" | "addScore" | "drops" | "events" | "hero" | "turnToNearest" | "turnBack" | "heroChopDamage" | "heroClass" | "nextId" | "burst"
  | "pops" | "rand" | "relicLevel" | "surfaceZ" | "t" | "trees" | "treesChopped">;

export class WoodlandSystem {
  constructor(private readonly ctx: WoodlandCtx) {}

  pushDrop(d: WoodDrop): void {
    if (this.ctx.drops.length >= MAX_WOOD_DROPS) this.ctx.drops.shift();
    this.ctx.drops.push(d);
  }

  chopTree(tr: TreeNode): void {
    const dmg = this.ctx.heroChopDamage;
    tr.hp -= dmg;
    tr.shake = 10;
    this.ctx.hero.yaw = Math.atan2(tr.x - this.ctx.hero.x, tr.y - this.ctx.hero.y);
    this.ctx.events.push("chop");

    const chipCol = this.ctx.heroClass === "magic" ? "#2ee6c8" : "#d9b078";
    this.ctx.burst(tr.x, tr.y, tr.z + 10, chipCol, 7);

    if (tr.hp <= 0) this.fell(tr, true);
  }

  /** The tree comes down and scatters its logs: chopped by the hero, or burned through by lightning. */
  fell(tr: TreeNode, chopped: boolean): void {
    {
      tr.hp = 0;
      tr.burn = 0;
      tr.respawnTimer = TREE_RESPAWN_FRAMES;
      if (chopped) {
        this.ctx.treesChopped++;
        this.ctx.addScore(25 + tr.ring * 15);
      }
      this.ctx.events.push("fell");
      this.ctx.soundAt("amb-scatter", tr, .75);
      this.ctx.pops.push({
        text: `+${tr.wood} WOOD`,
        color: "#d9b078",
        x: tr.x,
        y: tr.y,
        z: tr.z + 22,
        life: 55,
      });
      // The woodsman's charm: a log or two more from each felled tree.
      const logs = tr.wood + this.ctx.relicLevel("woodsman");
      for (let i = 0; i < logs; i++) {
        const a = (i / logs) * Math.PI * 2 + this.ctx.rand() * 0.8;
        this.pushDrop({
          id: this.ctx.nextId(),
          x: tr.x + Math.cos(a) * 6,
          y: tr.y + Math.sin(a) * 6,
          z: tr.z + 4,
          vx: Math.cos(a) * (1.1 + this.ctx.rand() * 0.8),
          vy: Math.sin(a) * (1.1 + this.ctx.rand() * 0.8),
          bob: this.ctx.rand() * Math.PI * 2,
          ttl: WOOD_DROP_TTL,
        });
      }
    }
  }

  stepTreesAndDrops(): void {
    for (const tr of this.ctx.trees) {
      if (tr.shake > 0) tr.shake--;
      // Struck by lightning: it burns, then falls.
      if (tr.burn && --tr.burn <= 0 && tr.hp > 0) this.fell(tr, false);
      if (tr.respawnTimer > 0) {
        tr.respawnTimer--;
        if (tr.respawnTimer === 0) {
          tr.hp = tr.maxHp;
          this.ctx.burst(tr.x, tr.y, tr.z + 12, "#7cc46a", 6);
        }
      }
    }

    for (let i = this.ctx.drops.length - 1; i >= 0; i--) {
      const d = this.ctx.drops[i];
      if (d.ttl !== undefined && --d.ttl <= 0) {
        this.ctx.drops.splice(i, 1);
        continue;
      }
      d.x += d.vx;
      d.y += d.vy;
      d.vx *= 0.84;
      d.vy *= 0.84;
      this.ctx.turnToNearest(d.x, d.y, true);
      const dist = Math.hypot(this.ctx.hero.x - d.x, this.ctx.hero.y - d.y);
      // One at rest keeps its height, checked now and then in case the ground or a bridge changed.
      if (dist < 40 || Math.abs(d.vx) + Math.abs(d.vy) > 0.001 || this.ctx.t % 16 === i % 16) d.z = this.ctx.surfaceZ(d.x, d.y);
      d.bob += 0.1;

      if (this.ctx.hero.wood < this.ctx.hero.maxWood) {
        if (dist < 36) {
          d.x += ((this.ctx.hero.x - d.x) / (dist || 1)) * 2.6;
          d.y += ((this.ctx.hero.y - d.y) / (dist || 1)) * 2.6;
        }
        if (dist < 15) {
          this.ctx.hero.wood++;
          this.ctx.addScore(10);
          this.ctx.events.push("wood-pickup");
          this.ctx.drops.splice(i, 1);
        }
      }
    }
    this.ctx.turnBack();
  }
}
