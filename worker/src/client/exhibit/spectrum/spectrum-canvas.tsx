import { useEffect, useRef } from 'react';
import type { SignalBuffer } from '@/client/radio/session-state.ts';

/** Draw the board's bands directly. Only an active receiver needs an animation loop. */
export function SpectrumCanvas({ signal, live }: { signal: SignalBuffer; live: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const shown = new Float32Array(32);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0,
      last = 0;
    let width = 0,
      height = 0;
    const paint = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      context.clearRect(0, 0, width, height);
      context.fillStyle = '#ffffff18';
      for (let row = 0; row < 4; row++)
        context.fillRect(0, Math.round((row * height) / 4), width, 1);
      const fresh = live && signal.at > 0 && now - signal.at < 1200;
      for (let i = 0; i < shown.length; i++) {
        const target = fresh && signal.frame ? signal.frame.bands[i] / 255 : 0;
        shown[i] = reduced.matches
          ? target
          : shown[i] + (target - shown[i]) * Math.min(1, dt * (target > shown[i] ? 22 : 8));
        const x = Math.round((i * width) / shown.length);
        const barWidth = Math.max(1, Math.round(((i + 1) * width) / shown.length) - x - 3);
        const barHeight = Math.max(2, Math.round(shown[i] * height));
        context.fillStyle = fresh ? '#b9ed98' : '#749285';
        context.fillRect(x, height - barHeight, barWidth, barHeight);
      }
    };
    const resize = new ResizeObserver(() => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const scale = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      paint(performance.now());
    });
    resize.observe(canvas);
    const draw = (now: number) => {
      if (!document.hidden && now - last >= (reduced.matches ? 100 : 32)) paint(now);
      frame = requestAnimationFrame(draw);
    };
    if (live) frame = requestAnimationFrame(draw);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [signal, live]);
  return (
    <canvas
      ref={ref}
      className="block h-28 w-full sm:h-32"
      role="img"
      aria-label="32 frequency bands calculated on core 1 of the ESP32-S3"
    />
  );
}
