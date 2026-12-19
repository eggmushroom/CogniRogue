import { g, VH, VW, wrapText } from '../../gfx/canvas';
import { ARCHIVE, C, font, FONT_TITLE, FONT_UI } from '../../gfx/theme';
import { paperFace } from '../../gfx/foreground';
import { action, BTN_H, cutRule, text } from '../../gfx/ui';
import { drawArtIcon } from '../../gfx/art/icons';
import { hover, onClick } from '../../input';
import { BAL } from '../../core/model';
import { BASICS, rulesStatic } from '../../core/cards';
import { basicsSummary } from '../../core/combat/preview';
import type { Panel } from '../../core/model';
import { menuFace, menuFrame, overflowAffordance, PANEL_W, resetScroll, scrollArea } from './common';

export function drawHelp(panel: Extract<Panel, { k: 'help' }>) {
  const w = PANEL_W.menu, h = 700;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const blocks: Array<[string, string[]]> = [
    ['先排牌，再答题', [
      `默认牌组有 ${BASICS.length} 张卡牌（${basicsSummary()}）。每打出一张牌，就答一道题。`,
      '按想要的顺序点选手牌；再点一次取消，重新选会排到末尾。提交后锁定顺序。',
      '答错后在题面查看正解，点击继续。整组答完后依次盖章，答对的牌按顺序生效。',
      '攻击、格挡的蓄势各自叠加，留给下一张有对应效果的牌；答错不消耗，换场清空。',
      '新抽到的牌从下一批开始选。',
    ]],
    ['体力只在答错时扣除', [
      `每回合恢复 ${BAL.staminaPerTurn} 点体力，抽 ${rulesStatic().draw} 张牌（宝物可增加抽牌）。`,
      '答错：当前牌失效，扣 1 点体力。体力耗尽后，跳过未回答的牌，不能再出牌。',
      '答对不消耗体力。即使没牌或没体力，也要手动结束回合。',
    ]],
    ['题目跟章走，牌不绑定题目', [
      '学习按章节顺序开始，不用选题；复习和测试可自行选主题。',
      '新题用完会复用旧题，不会堵住连招；体力耗尽后没问的牌不计入答题记录。',
    ]],
    ['战后奖励与宝物', [
      '卡牌可精炼或遗忘，也可从战后奖励、商店、事件和部分宝物中获得。',
      '学习开局有课表与镇纸，复习只有课表，测试没有初始宝物。',
      '宝物不进牌组，同种只能持有一件。精英与过幕首领会掉落，商店也会出售。',
      `商店提供当前尚未拥有的宝物，每件 ${BAL.economy.relicPrice} 金币，可购买多件。`,
      `开局有 ${BAL.economy.start} 金币；普通战、精英和过幕各给 ${BAL.economy.fight} / ${BAL.economy.elite} / ${BAL.economy.boss} 金币。余额跨幕保留。`,
    ]],
    ['地图与无尽测试', [
      '学习和复习走地图；测试可用已解锁的牌自组牌组，直接开战。',
      '测试打赢后直接换敌并重抽手牌，生命不自动恢复，也没有战后掉落。',
      '测试中可主动结束，阵亡自动结算；只有每道题的首次作答计入成绩。',
      '节点类型全部可见：战斗、精英、营地、事件、商店、Boss。',
      '营地三选一：休息（楼层越高，回复越多）、精炼一张卡，或遗忘一张卡。',
      '精炼只强化选中的那一张牌。高亮牌名代表已精炼，同名的其他牌保持原样。',
    ]],
    ['记录与复习', [
      '复习进度保存在本地。下次进入时，可以继续上次的进度。',
      '从首页的答题记录进入作答详情。同一题按最后一次作答归类，可以逐次回看你的选择。',
      '结算页给出本局答题数、正确率和答错次数。',
    ]],
  ];

  const tabs = ['出牌顺序', '体力与回合', '学习与选题', '奖励与宝物', '地图与测试', '记录与复习'];
  const icons = ['cards', 'flame', 'book', 'crown', 'map', 'records'] as const;
  const page = panel.page ?? 0;
  const open = (i: number) => { panel.page = i; resetScroll('help'); };
  menuFrame(x, y, w, h, '玩法说明', { icon: 'book' });
  const start = x + 312, width = w - 352;
  tabs.forEach((tab, i) => {
    const top = y + 106 + i * 82, active = i === page;
    const lit = hover(x + 40, top, 244, 70);
    menuFace(x + 40, top, 244, 70, lit, active);
    drawArtIcon(icons[i], x + 77, top + 35, 34, active ? C.numRule : C.ink2);
    text(tab, x + 110, top + 35, { size: 20, weight: 600, color: active ? C.numRule : C.ink });
    onClick(x + 40, top, 244, 70, () => open(i), tab);
  });
  const [title, lines] = blocks[page];
  paperFace(start, y + 106, width, 480, ARCHIVE.paper, ARCHIVE.rim, 3, true);
  text(title, start + 36, y + 153, { size: 27, color: ARCHIVE.ink, weight: 700, family: FONT_TITLE });
  cutRule(start + 36, y + 187, width - 72, ARCHIVE.rim);
  g.save();
  g.font = font(20, 400, FONT_UI);
  const paragraphs = lines.map(line => wrapText(line, width - 104));
  g.restore();
  const need = paragraphs.reduce((sum, lines) => sum + lines.length * 31 + 18, 0) - 14;
  const area = scrollArea(start + 26, y + 202, width - 52, 360, need, 'help');
  let top = area.y + 16;
  paragraphs.forEach(lines => {
    drawArtIcon('forward', start + 43, top, 18, ARCHIVE.mutedInk);
    lines.forEach(line => {
      text(line, start + 65, top, { size: 20, color: ARCHIVE.ink });
      top += 31;
    });
    top += 18;
  });
  area.restore();
  overflowAffordance(area, area.x, area.w, { fill: ARCHIVE.paper });
  cutRule(x + 40, y + 608, w - 80, ARCHIVE.rim);
  text(`第 ${page + 1} / ${tabs.length} 节`, x + 44, y + 648, { size: 18, color: C.ink2 });
  action(x + w - 316, y + 626, 130, BTN_H, '上一节', () => open(page - 1), 'ghost', { disabled: !page });
  action(x + w - 170, y + 626, 130, BTN_H, '下一节', () => open(page + 1), 'primary', { disabled: page === tabs.length - 1 });
}
