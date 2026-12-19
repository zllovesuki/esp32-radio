// Visual/accessibility states with an explicitly offline board fixture.
import assert from 'node:assert/strict';
import { runOfflineTest, waitForPaint } from './helpers/browser.ts';

const result: {
  viewports: { width: number; overflow: boolean; wiresAligned: boolean }[];
  keyboard?: boolean;
} = { viewports: [] };

await runOfflineTest('layout', result, async (openPage) => {
  for (const width of [320, 390, 768, 1024, 1380]) {
    const page = await openPage({
      viewport: { width, height: 900 },
    });
    await page.getByText('Board offline.', { exact: false }).waitFor();
    assert.equal(await page.locator('#connect').isDisabled(), true);
    assert.equal(await page.getByTestId('chip-temperature').textContent(), '–– °C');
    await page.getByRole('button', { name: 'Spectrum', exact: true }).click();
    await page.getByRole('heading', { name: 'Live spectrum' }).waitFor();
    await waitForPaint(page);
    const metrics = await page.evaluate(() => ({
      width: innerWidth,
      overflow: document.documentElement.scrollWidth > innerWidth,
      allButtonWidths: [...document.querySelectorAll('button')]
        .filter((x) => x.checkVisibility())
        .map((x) => Math.round(x.getBoundingClientRect().width)),
      motion: [...document.querySelectorAll('.wire-flow')].map(
        (x) => getComputedStyle(x).animationName,
      ),
      wires: [...document.querySelectorAll<SVGPathElement>('.wire-track')].map((path) => {
        const wire = path.parentElement?.dataset.wire;
        const matrix = path.getScreenCTM();
        if (!wire || !matrix) throw new Error('Expected a rendered wire with a data-wire label');
        const [branch, segment] = wire.split('-');
        const startAnchor =
          segment === 'source'
            ? `source-${branch}`
            : branch === 'phone'
              ? 'sfu-audio'
              : `sfu-${branch}`;
        const endAnchor = segment === 'source' ? `sfu-${branch}` : `leaf-${branch}`;
        const start = path.getPointAtLength(0).matrixTransform(matrix);
        const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
        const anchor = (name: string) => {
          const element = document.querySelector(`[data-anchor="${name}"]`);
          if (!element) throw new Error(`Missing wire anchor ${name}`);
          return element.getBoundingClientRect();
        };
        const source = anchor(startAnchor);
        const target = anchor(endAnchor);
        return {
          branch,
          segment,
          startDistance: Math.hypot(
            start.x - source.right,
            start.y - (source.top + source.height / 2),
          ),
          endDistance: Math.hypot(end.x - target.left, end.y - (target.top + target.height / 2)),
        };
      }),
    }));
    assert.equal(metrics.overflow, false);
    assert.ok(metrics.motion.every((x) => x === 'none'));
    assert.equal(metrics.wires.length, width >= 1024 ? 7 : 3);
    assert.deepEqual(
      metrics.wires
        .filter((wire) => wire.segment === 'source')
        .map((wire) => wire.branch)
        .sort(),
      ['audio', 'robot', 'spectrum'],
    );
    assert.equal(
      await page.locator('[data-anchor^="sfu-"] i:visible').count(),
      width >= 1024 ? 6 : 3,
    );
    assert.equal(await page.getByRole('img', { name: 'Phone dial-in' }).count(), 0);
    assert.equal(await page.getByText('SIP not configured').count(), 1);
    assert.ok(metrics.wires.every((wire) => wire.startDistance < 0.75 && wire.endDistance < 0.75));
    assert.equal(
      metrics.wires.filter((wire) => wire.branch === 'robot').length,
      width >= 1024 ? 2 : 1,
    );
    result.viewports.push({ width, overflow: metrics.overflow, wiresAligned: true });
    await page.getByRole('button', { name: 'Close signal explanation' }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.keyboard.press('Control+Home');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Tab');
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent),
      'Skip to the exhibit',
    );
    await page.keyboard.press('Enter');
    assert.equal(new URL(page.url()).hash, '#exhibit');
    result.keyboard = true;
    if (width === 390)
      await page.screenshot({ path: '../artifacts/worker/mobile-offline.png', fullPage: true });
  }
});
