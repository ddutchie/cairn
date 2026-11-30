export interface BridgeSpec {
  id: string;
  x: number;
  y: number;
  yaw: number;
  halfLen: number;
  halfW: number;
  archH: number;
  projectName: string;
  accent: string;
}

/** Walkable center corridor, with room between a character's feet and the rail. */
export function bridgeBounds(bridge: BridgeSpec) {
  return { halfW: bridge.halfW - 3.5, halfLen: bridge.halfLen, railLen: bridge.halfLen - 2 };
}

export function bridgeRailHit(b: BridgeSpec, px: number, py: number, nx: number, ny: number): boolean {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
  const ax = (px - b.x) * c + (py - b.y) * s;
  const ay = (py - b.y) * c - (px - b.x) * s;
  const bx = (nx - b.x) * c + (ny - b.y) * s;
  const by = (ny - b.y) * c - (nx - b.x) * s;
  const { halfW, railLen } = bridgeBounds(b);
  const crossesSide = (side: number) => {
    if ((ax * side <= halfW) === (bx * side <= halfW)) return false;
    const edge = halfW * side;
    const t = (edge - ax) / (bx - ax);
    return Math.abs(ay + (by - ay) * t) <= railLen;
  };
  return crossesSide(-1) || crossesSide(1);
}
