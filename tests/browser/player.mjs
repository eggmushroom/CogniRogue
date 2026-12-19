// Canvas 没有 DOM 按钮。只把当前可点击区域换算成屏幕坐标，操作仍交给浏览器。
export async function player(page, url) {
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.fillText;
    let frame;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
      if (this.canvas.id === 'game') {
        if (!frame) {
          frame = [];
          requestAnimationFrame(() => { window.painted = frame; frame = undefined; });
        }
        frame.push(String(text));
      }
      return original.call(this, text, ...rest);
    };
  });
  await page.goto(url);
  async function wait(description, predicate, arg) {
    try {
      const handle = await page.waitForFunction(predicate, arg, { timeout: 12000 });
      const result = await handle.jsonValue();
      await handle.dispose();
      return result;
    } catch (cause) {
      const labels = await page.evaluate(() => window.cog?.hots().map(h => h.label));
      throw Error(`未找到${description}，当前控件：${labels?.join(' / ')}`, { cause });
    }
  }
  function button(label) {
    const labels = [label].flat();
    return wait(`按钮「${labels.join(' 或 ')}」`, labels => {
      const ui = window.cog;
      if (!ui || ui.locked()) return;
      const h = ui.hots().find(h => labels.some(name => name.endsWith(':') ? h.label.startsWith(name) : h.label === name));
      if (!h) return;
      const x = h.x + h.w / 2, y = h.y + h.h / 2;
      if (ui.probe(x, y)?.label === h.label) return { ...ui.toScreen(x, y), label: h.label };
    }, labels);
  }
  async function click(label) {
    const { x, y } = await button(label);
    await page.mouse.click(x, y);
  }
  const text = hint => wait(`文字「${hint}」`, hint => window.painted?.find(s => s.includes(hint)), hint);
  return { button, click, text };
}
