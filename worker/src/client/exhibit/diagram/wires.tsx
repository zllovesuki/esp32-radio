import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { anchors } from './diagram-model.ts';
import type { Branch, Output, Selection } from './diagram-model.ts';
import { layoutWires } from './wire-layout.ts';
import type { BranchPoints, Point, Wire, WireLayout } from './wire-layout.ts';

function measureLayout(root: HTMLDivElement, desktop: boolean): WireLayout {
  const bounds = root.getBoundingClientRect();
  // The overlay starts inside the container border, like absolute children.
  const base = { left: bounds.left + root.clientLeft, top: bounds.top + root.clientTop };
  const rect = (anchor: string) => {
    const node = root.querySelector(`[data-anchor="${anchor}"]`);
    if (!node) throw new Error(`Missing diagram anchor: ${anchor}`);
    return node.getBoundingClientRect();
  };
  const point = (anchor: string, edge: 'left' | 'right'): Point => {
    const box = rect(anchor);
    return {
      x: (edge === 'left' ? box.left : box.right) - base.left,
      y: box.top + box.height / 2 - base.top,
    };
  };
  const branch = (name: Branch): BranchPoints => ({
    source: point(anchors.sources[name], 'right'),
    relayIn: point(anchors.relay[name], 'left'),
    relayOut: point(anchors.relay[name], 'right'),
  });
  return {
    branches: { audio: branch('audio'), spectrum: branch('spectrum'), robot: branch('robot') },
    receivers: desktop
      ? {
          audio: point(anchors.receivers.audio, 'left'),
          spectrum: point(anchors.receivers.spectrum, 'left'),
          robot: point(anchors.receivers.robot, 'left'),
          phone: point(anchors.receivers.phone, 'left'),
        }
      : undefined,
  };
}

export function Wires({
  container,
  active,
  selected,
  returning,
}: {
  container: RefObject<HTMLDivElement | null>;
  active: Record<Output, boolean>;
  selected: Selection | null;
  returning: boolean;
}) {
  const [wires, setWires] = useState<Wire[]>([]);
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    // Keep the drawing's orientation aligned with Tailwind's lg breakpoint.
    const desktop = matchMedia('(min-width: 64rem)');
    const measure = () => setWires(layoutWires(measureLayout(root, desktop.matches)));
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    root.querySelectorAll('[data-anchor]').forEach((node) => observer.observe(node));
    desktop.addEventListener('change', measure);
    measure();
    return () => {
      observer.disconnect();
      desktop.removeEventListener('change', measure);
    };
  }, [container]);
  return (
    <svg className="wires" aria-hidden="true">
      {wires.map((wire) => {
        const feedsPhone = wire.branch === 'audio' && wire.segment === 'source';
        const lit = active[wire.branch] || (feedsPhone && active.phone);
        const reverse = returning && wire.branch === 'robot';
        const dim =
          selected &&
          selected !== wire.branch &&
          !(feedsPhone && selected === 'phone') &&
          selected !== 'sfu' &&
          selected !== 'board';
        return (
          <g
            key={`${wire.branch}-${wire.segment}`}
            className={`wire wire-${wire.branch} ${dim ? 'wire-dim' : ''}`}
            data-wire={`${wire.branch}-${wire.segment}`}
          >
            <path d={wire.d} className="wire-track" />
            {lit || reverse ? (
              <path d={wire.d} className={`wire-flow ${reverse ? 'wire-return' : ''}`} />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
