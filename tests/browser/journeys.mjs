import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { player } from './player.mjs';

async function browse({ page, url }) {
  const { button, click, text } = await player(page, url);
  await button('开始游戏');
  await click('设置');
  await click('玩法说明');
  await click('返回');
  await button('全局模型');
  await page.keyboard.press('Escape');
  await click('题库');
  await click('bank:words');
  await click('topic:基础动词');
  await click('q:');
  await text('常见中文释义');
  await click('返回');
  await button('topic:基础动词');
  await click('返回');
  await button('bank:words');
  await click('×');
  await button('开始游戏');
}

async function firstQuestion(page, { button, click, text }) {
  await click('node');
  await button('card');
  await page.keyboard.press('Digit1');
  await click('submit-combo');
  await button('opt');
  return text('中文意思是');
}

async function study({ page, url }) {
  const ui = await player(page, url);
  const { button, click, text } = ui;
  await click('开始游戏');
  await click('mode:study');
  await button('node');
  await page.reload();
  await click('继续这一局');
  const question = await firstQuestion(page, ui);
  await click('回到首页');
  await click('留下');
  await button('opt');
  await text(question);
  await click('opt');
  // 选项会打乱；无论对错，最终都应能在首页回顾刚才的作答。
  const result = await button(['quiz-continue', 'endturn']);
  const wrong = result.label === 'quiz-continue';
  if (wrong) await click('quiz-continue');
  await button('endturn');
  await click('回到首页');
  await click('确认返回首页');
  await click('答题记录');
  await click('答题局:');
  await text('作答详情');
  await text(question);
  await text(wrong ? '正确答案' : '回答正确');
  await text('常见中文释义');
}

async function practice({ page, url }) {
  const ui = await player(page, url);
  const { button, click } = ui;
  await click('开始游戏');
  await click('mode:review');
  await click('topic:0');
  await click('开始这一局');
  await firstQuestion(page, ui);
  await click('回到首页');
  await click('确认返回首页');
  await click('继续这一局');
  await button('node');
}

async function model({ page, url }) {
  // 只替代第三方供应商；配置读写、模型列表和连通性检查均走真实本地服务。
  const calls = [];
  const provider = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    calls.push(`${req.method} ${req.url}`);
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== 'Bearer test-key') return res.writeHead(401).end('{}');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'demo-model' }] }));
    if (req.url !== '/v1/chat/completions' || !body) return res.writeHead(400).end('{}');
    try { assert.equal(JSON.parse(body).model, 'demo-model'); }
    catch { return res.writeHead(400).end('{}'); }
    if (calls.length === 2) return res.writeHead(503).end('{}');
    res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
  }).listen(0, '127.0.0.1');
  await once(provider, 'listening');
  try {
    const { click, text, button } = await player(page, url);
    const key = page.getByLabel('密钥', { exact: true });
    const base = page.getByLabel('接口地址');
    const modelName = page.getByLabel('模型名称');
    await click('设置');
    await click('全局模型');
    await key.fill('discard');
    assert.equal(await key.getAttribute('type'), 'password');
    await click('清空密钥');
    await page.waitForFunction(() => document.querySelector('[aria-label="密钥"]')?.value === '');
    await key.fill('test-key');
    await click('连接设置');
    await base.fill(`http://127.0.0.1:${provider.address().port}/v1`);
    await click('连接设置');
    await base.waitFor({ state: 'hidden' });
    await click('获取模型');
    await click('demo-model');
    await click('测试连接');
    await text('503');
    await click('测试连接');
    await text('连接成功 · demo-model');
    await click('保存');
    await text('已保存全局模型');
    await page.reload();
    await click('设置');
    await click('全局模型');
    await button('测试连接');
    assert.equal(await modelName.inputValue(), 'demo-model');
    assert.equal(await key.inputValue(), '');
    await click('测试连接');
    await text('连接成功 · demo-model');
    assert.deepEqual(calls, ['GET /v1/models', ...Array(3).fill('POST /v1/chat/completions')]);
  } finally {
    provider.close();
  }
}

async function pdf({ page, url, python, dir }) {
  const path = join(dir, '课程.pdf');
  execFileSync(python, ['-c', `
import pymupdf, sys
with pymupdf.open() as doc:
    for i in range(8):
        doc.new_page().insert_text((72, 80), f'Course material on page {i + 1}')
    doc.set_toc([[1, 'Chapter 1 Algebra', 2], [2, '1.1 Vectors', 3], [2, '1.2 Matrices', 6]])
    doc.save(sys.argv[1])`, path]);
  const posts = [];
  let removed = false, refreshes = 0;
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (req.method() === 'POST' && path.startsWith('/api/')) posts.push(path);
    if (req.method() === 'DELETE') removed = true;
    if (removed && path === '/api/docs' && req.method() === 'GET') refreshes++;
  });
  const { click, text, button } = await player(page, url);
  await click('题库');
  const chooser = page.waitForEvent('filechooser');
  await click('从文档建题库');
  await (await chooser).setFiles(path);
  await text('Algebra');
  await click('第 1 级划分');
  await button('第 2 级划分');
  await text('Vectors');
  await text('Matrices');
  await click('select-topic:1');
  await text('已选 1 / 2 个单元');
  await click('调整页码');
  const select = page.getByRole('combobox', { name: '选择编号区间或目录条目' });
  const option = select.getByRole('option', { name: /PDF 3 .*Vectors/ });
  await select.selectOption({ label: await option.textContent() });
  await page.getByRole('spinbutton').fill('4');
  await page.getByRole('button', { name: '应用到预览' }).click();
  await text('已更新预览和章节范围');
  await click('保存目录并选章');
  await button('删除文档');
  await click('select-topic:0');
  await text('已选 1 个主题');
  await text('Vectors');
  // 教材相邻两节共用交界页，保存后应保留调整后的起始页和交界页。
  await text('第 4–6 页');
  assert.ok(!await page.evaluate(() => window.painted.some(line => line.includes('Matrices'))), '未选的小节不应出现在选章页');
  assert.deepEqual(posts, ['/api/docs/parse-toc', '/api/docs/adjust-pdf', '/api/docs/confirm-pdf']);
  await click('删除文档');
  await click('确认删除');
  await button('从文档建题库');
  assert.equal(refreshes, 1);
}

export const journeys = { browse, study, practice, model, pdf };
