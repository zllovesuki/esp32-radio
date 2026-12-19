import { BRANCHES } from './diagram-model.ts';
import type { Branch, Output } from './diagram-model.ts';

export type Point = { x: number; y: number };
export type BranchPoints = { source: Point; relayIn: Point; relayOut: Point };
export type Wire = { branch: Output; segment: 'source' | 'receiver'; d: string };
export type WireLayout = {
  branches: Record<Branch, BranchPoints>;
  receivers?: Record<Output, Point>;
};

/** Coordinates are relative to the diagram's inner border, independent of DOM measurement. */
export function layoutWires({ branches, receivers }: WireLayout): Wire[] {
  const curve = (a: Point, b: Point) => {
    const midpoint = (a.x + b.x) / 2;
    return `M ${a.x} ${a.y} C ${midpoint} ${a.y}, ${midpoint} ${b.y}, ${b.x} ${b.y}`;
  };
  const wires: Wire[] = [];
  for (const branch of BRANCHES) {
    const { source, relayIn, relayOut } = branches[branch];
    wires.push({ branch, segment: 'source', d: curve(source, relayIn) });
    if (receivers) {
      wires.push({ branch, segment: 'receiver', d: curve(relayOut, receivers[branch]) });
    }
  }
  if (receivers) {
    wires.push({
      branch: 'phone',
      segment: 'receiver',
      d: curve(branches.audio.relayOut, receivers.phone),
    });
  }
  return wires;
}
