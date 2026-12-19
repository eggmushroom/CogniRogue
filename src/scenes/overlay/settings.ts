import { version } from '../../../package.json';
import { g, RENDER_RESOLUTIONS, renderResolution, resolutionSize, setRenderResolution, VH, VW, wrapText } from '../../gfx/canvas';
import { C, FONT_NUM, font, FONT_UI, PRINT, UI_EDGE } from '../../gfx/theme';
import { cutRule, action, BTN_H, text } from '../../gfx/ui';
import { controlFace, fader, switchPlate } from '../../gfx/controls';
import { drawArtIcon } from '../../gfx/art/icons';
import { hudMark } from '../../gfx/art/run-hud';
import { legend, workbench } from './workbench';
import { battleSoundEnabled, musicEnabled, toggleBattleSound, toggleMusic, volume, setVolume } from '../../gfx/battle-audio';
import { hover, onClick, onDrag, pointer } from '../../input';
import { G } from '../../core/infra';
import { serviceModelName, serviceReady } from '../../core/library';
import type { ModelForm } from '../../core/model';
import {
  hint, menuFace, MENU_GAP, MENU_PAD,
} from './common';
import {
  openDisplaySettings, openModelForm, toggleFullscreen, MODEL_FIELD_LIMITS, requestModel,
  editModel, chooseModel, type ModelField,
} from '../settings';
import { drawShortcutSettings } from './shortcuts';
import { drawField } from '../textfield';

export function drawSettingsPanel(showLibraryTools: boolean) {
  const p = G.panel;
  if (p.k !== 'settings') return;
  if (p.shortcuts) return drawShortcutSettings(p.shortcuts);
  if (p.display) return drawDisplaySettings(p.msg);
  if (showLibraryTools && p.form) return drawModelForm(p.form, p.msg, p.ok);
  const w = 720;
  const rowH = 66;
  const rows = [
    {
      name: '玩法说明',
      icon: 'book',
      run: () => { G.panel = { k: 'help', fromSettings: { msg: p.msg, ok: p.ok } }; },
    },
    ...(showLibraryTools ? [{
      name: '全局模型',
      icon: 'settings' as const,
      status: serviceReady() ? serviceModelName() || '默认模型' : '未配置',
      run: openModelForm,
    }] : []),
    { name: '显示', icon: 'monitor', run: openDisplaySettings },
    { name: '快捷键', icon: 'keyboard', run: () => { p.shortcuts = {}; } },
    {
      name: '游戏音效',
      icon: 'sound',
      toggle: battleSoundEnabled(),
      run: toggleBattleSound,
    },
    { name: '背景音乐', icon: 'music', toggle: musicEnabled(), run: toggleMusic },
  ] as const;
  const rowSpace = rows.length * (rowH + MENU_GAP) - MENU_GAP;
  const h = 102 + rowSpace + 20 + (p.msg ? 78 : 40);
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  workbench(x, y, w, h, '设置', 'settings');
  text(`v${version} · MIT License`, x + w - 90, y + 44, { size: 14, color: C.dim, align: 'right' });
  const start = x + MENU_PAD, width = w - 2 * MENU_PAD;
  rows.forEach((r, i) => {
    const sound = 'toggle' in r;
    const top = y + 102 + i * (rowH + MENU_GAP) + (sound ? 20 : 0);
    const cy = top + rowH / 2, right = start + width;
    const lit = hover(start, top, width, rowH);
    if (r.icon === 'sound') cutRule(start, top - 15, width);
    menuFace(start, top, width, rowH, lit);
    drawArtIcon(r.icon, start + 32, cy, 26, lit ? C.numRule : PRINT.parchment);
    text(r.name, start + 60, cy, { size: 19, weight: 600 });
    if (!sound) {
      if ('status' in r) text(r.status, right - 58, cy, {
        size: 16, align: 'right', color: C.ink2, maxW: width - 270,
      });
      drawArtIcon('forward', right - 30, cy, 24, lit ? C.numRule : C.ink2);
      onClick(start, top, width, rowH, r.run, r.name);
      return;
    }
    const channel = r.run === toggleMusic ? 'music' : 'effects';
    const value = volume(channel);
    const left = start + 195, track = width - 390;
    const sliding = hover(left - 14, top, track + 28, rowH);
    const ink = r.toggle ? C.numRule : C.dim;
    fader(left, cy, track, value, r.toggle, sliding);
    text(`${value}%`, right - 115, cy, { size: 18, weight: 600, family: FONT_NUM, align: 'right', color: ink });
    const tx = right - 90;
    const switching = hover(tx - 10, top, 100, rowH) || hover(start, top, left - 14 - start, rowH);
    switchPlate(tx, cy, r.toggle, switching);
    text(r.toggle ? '开' : '关', tx + (r.toggle ? 22 : 50), cy, { size: 16, weight: 600, align: 'center' });
    onClick(start, top, left - 14 - start, rowH, r.run, r.name);
    onClick(tx - 10, top, 100, rowH, r.run, r.name + '开关');
    onDrag(left - 14, top, track + 28, rowH,
      () => setVolume(channel, (pointer.x - left) / track * 100), `${r.name}音量`);
  });

  const fy = y + h - 36;
  if (p.msg) {
    g.font = font(15, 400, FONT_UI);
    const lines = wrapText(p.msg, w - MENU_PAD * 2).slice(0, 2);
    lines.forEach((ln, i) => hint(ln, x + MENU_PAD, fy - (lines.length - 1 - i) * 21, p.ok));
  }
}

function drawDisplaySettings(msg: string) {
  const w = 720, h = msg ? 432 : 390;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + MENU_PAD, width = w - MENU_PAD * 2;
  workbench(x, y, w, h, '显示', 'monitor');
  const fullscreen = !!document.fullscreenElement;
  action(left, y + 106, width, BTN_H, fullscreen ? '退出全屏' : '进入全屏',
    () => { void toggleFullscreen(); }, 'primary');

  legend('渲染分辨率', left, y + 193, width);
  const current = renderResolution();
  const optionWidth = (width - MENU_GAP) / 2;
  RENDER_RESOLUTIONS.forEach((option, i) => {
    const ox = left + (i % 2) * (optionWidth + MENU_GAP);
    const oy = y + 225 + Math.floor(i / 2) * 64;
    const { width: renderWidth, height } = resolutionSize(option);
    const label = `${renderWidth} × ${height}`;
    const on = option === current, lit = hover(ox, oy, optionWidth, 54);
    const top = controlFace(ox, oy, optionWidth, 54, on ? 'selected' : 'ghost', lit);
    text(label, ox + 31, top + 27, { size: 20, family: FONT_NUM, weight: on ? 700 : 500 });
    if (on) hudMark('right', ox + optionWidth - 39, top + 27, .86);
    onClick(ox, oy, optionWidth, 54, () => setRenderResolution(option), label);
  });
  if (msg) hint(msg, left, y + h - 44, false, width);
}

function drawModelForm(f: ModelForm, msg: string, ok: boolean) {
  const w = 720, h = f.picking ? 660 : f.connection ? 552 : 466;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + MENU_PAD, width = w - MENU_PAD * 2, right = left + width;
  const bottom = y + h - 72;
  workbench(x, y, w, h, f.picking ? '选择模型' : '全局模型', 'settings');
  g.fillStyle = UI_EDGE.divider;
  g.fillRect(left, bottom - 22, width, 1);
  if (msg) hint(msg, left, bottom - 44, ok, width);
  const disabled = !!f.busy;
  if (f.picking) {
    const query = f.search.trim().toLowerCase();
    const ids = query ? f.ids.filter(id => id.toLowerCase().includes(query)) : f.ids;
    const pages = Math.max(1, Math.ceil(ids.length / 7));
    drawField(left, y + 102, width - 128, BTN_H, f.search, {
      label: '搜索模型', placeholder: '搜索模型名称', maxLength: 512,
      update: value => { f.search = value; f.page = 0; },
    });
    action(right - 116, y + 102, 116, BTN_H, '刷新列表', () => void requestModel('models', true), 'ghost', { disabled });
    ids.slice(f.page * 7, f.page * 7 + 7).forEach((id, i) => {
      const active = id === f.model.trim();
      action(left, y + 166 + i * 51, width, BTN_H, id, () => chooseModel(f, id), active ? 'primary' : 'ghost', { disabled, size: 15 });
    });
    if (!ids.length) text('没有匹配的模型，可返回手动填写', left + width / 2, y + 320, { align: 'center', color: C.dim, size: 16 });
    text(`共 ${ids.length} 个模型`, left, bottom + BTN_H / 2, { size: 15, color: C.ink2 });
    action(right - 310, bottom, 100, BTN_H, '上一页', () => { f.page--; }, 'ghost', { disabled: !f.page || disabled });
    text(`${f.page + 1} / ${pages}`, right - 155, bottom + BTN_H / 2, { size: 15, align: 'center' });
    action(right - 100, bottom, 100, BTN_H, '下一页', () => { f.page++; }, 'ghost', { disabled: f.page + 1 >= pages || disabled });
    return;
  }
  const field = (name: ModelField, top: number, label: string, placeholder: string, gap: number) => {
    const value = f[name];
    const fw = width - gap;
    text(label, left, top - 18, { size: 16, weight: 600, color: C.ink2 });
    drawField(left, top, fw, BTN_H, value, {
      label, placeholder, masked: name === 'key' && !f.reveal, rightGap: 36,
      maxLength: MODEL_FIELD_LIMITS[name], update: disabled ? undefined : v => editModel(f, name, v),
    });
    if (value && !disabled) {
      const cx = left + fw - 20;
      text('×', cx, top + BTN_H / 2, { align: 'center', size: 19, color: hover(cx - 16, top, 32, BTN_H) ? C.gold : C.dim });
      onClick(cx - 16, top, 32, BTN_H, () => editModel(f, name, ''), '清空' + label);
    }
  };
  field('model', y + 122, '模型名称', '填写模型 ID，或从列表选择', 136);
  action(right - 124, y + 122, 124, BTN_H, f.ids.length ? '选择模型' : '获取模型', () => void requestModel('models'), 'ghost', { disabled });
  field('key', y + 208, '密钥', serviceReady() ? '地址不变时，留空沿用已保存密钥' : '输入 API 密钥', 136);
  action(right - 124, y + 208, 124, BTN_H, f.reveal ? '隐藏密钥' : '显示密钥', () => { f.reveal = !f.reveal; }, 'ghost', { disabled });
  const cy = y + 288;
  text(f.connection ? '▾' : '▸', left + 8, cy, { size: 18, color: C.gold });
  text('连接设置', left + 26, cy, { size: 16, color: hover(left, cy - 18, width, 36) ? C.gold : C.ink });
  if (!f.connection) text(f.baseUrl || '填写接口地址', right, cy, { size: 14, color: C.dim, align: 'right', maxW: width - 144 });
  onClick(left, cy - 18, width, 36, () => { f.connection = !f.connection; }, '连接设置');
  if (f.connection) field('baseUrl', y + 346, '接口地址', 'https://api.deepseek.com/v1', 0);
  if (!msg) text('分章、出题、补题和审核共用此模型。测试连接可能产生少量费用。', left, bottom - 44, { size: 14, color: C.dim });
  action(left, bottom, 132, BTN_H, '测试连接', () => void requestModel('test'), 'ghost', { disabled });
  action(right - 124, bottom, 124, BTN_H, '保存', () => void requestModel('save'), 'primary', { disabled });
}
