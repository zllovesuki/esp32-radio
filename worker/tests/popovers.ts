import assert from 'node:assert/strict';
import { runOfflineTest } from './helpers/browser.ts';

type PopoverCase = {
  width: number;
  selector: string;
  contained: boolean;
  escape: boolean;
  focusRestored: boolean;
  outsideDismiss: boolean;
};
const result: { cases: PopoverCase[] } = { cases: [] };

await runOfflineTest('popovers', result, async (openPage) => {
  for (const width of [320, 390, 1380]) {
    const page = await openPage({
      viewport: { width, height: 844 },
      isMobile: width < 600,
      hasTouch: width < 600,
    });
    for (const selector of [
      '[aria-labelledby="board-title"] button',
      '[aria-label="Cloudflare Realtime SFU relay"] button',
      '[data-anchor="leaf-audio"] button[aria-haspopup]',
      '[data-anchor="leaf-phone"] button[aria-haspopup]',
      '[data-anchor="leaf-spectrum"] button[aria-haspopup]',
      '[data-anchor="leaf-robot"] button[aria-haspopup]',
    ]) {
      const trigger = page.locator(selector).first();
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      const popup = page.getByRole('dialog');
      await popup.waitFor();
      await page.waitForTimeout(100);
      const box = await popup.boundingBox();
      assert.ok(
        box &&
          box.x >= 10 &&
          box.y >= 10 &&
          box.x + box.width <= width - 10 &&
          box.y + box.height <= 846,
        JSON.stringify({ width, selector, box }),
      );
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      if (selector.includes('leaf-spectrum'))
        await page.screenshot({ path: `../artifacts/worker/popover-${width}.png` });
      await page.keyboard.press('Escape');
      await popup.waitFor({ state: 'detached' });
      assert.equal(await trigger.evaluate((el) => el === document.activeElement), true);
      await trigger.click();
      await popup.waitFor();
      await page.mouse.click(3, 3);
      await popup.waitFor({ state: 'detached' });
      result.cases.push({
        width,
        selector,
        contained: true,
        escape: true,
        focusRestored: true,
        outsideDismiss: true,
      });
    }
    if (width === 1380) assert.equal(await page.locator('.wire-robot .wire-track').count(), 2);
    assert.equal(await page.getByText('REAL HARDWARE. REAL SIGNALS.', { exact: true }).count(), 0);
  }
});
