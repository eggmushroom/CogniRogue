import { panelOf } from '../core/infra';
import { refreshServiceInfo, serviceModelBase, serviceModelName, serviceReady, configureModel } from '../core/library';
import type { ModelForm } from '../core/model';

/** 设置面板统一在底部反馈操作结果。 */
function say(msg: string, ok = true) {
  const p = panelOf('settings');
  if (!p) return;
  p.msg = msg;
  p.ok = ok;
}

export function openDisplaySettings() {
  const p = panelOf('settings');
  if (!p) return;
  p.display = true;
  say('');
}

export async function toggleFullscreen() {
  const p = panelOf('settings');
  if (!p?.display) return;
  say('');
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    if (panelOf('settings') === p && p.display) say('无法切换全屏，请在系统浏览器中打开游戏后重试。', false);
  }
}

export const MODEL_FIELD_LIMITS = { baseUrl: 2048, model: 512, key: 4096 };
export type ModelField = keyof typeof MODEL_FIELD_LIMITS;

export function openModelForm() {
  const p = panelOf('settings');
  if (!p) return;
  // 地址和模型名拿服务报上来的当前值当默认值；密钥永远是空的 —— 服务从不下发它
  p.form = {
    baseUrl: serviceModelBase(), model: serviceModelName(), key: '',
    reveal: false,
    connection: false,
    ids: [], search: '', page: 0, picking: false,
  };
  say('');
}

export function backInSettings() {
  const p = panelOf('settings');
  if (!p) return;
  if (p.shortcuts) {
    p.shortcuts = undefined;
    return;
  }
  if (p.display) p.display = undefined;
  else if (p.form?.picking) {
    p.form.picking = false;
    p.form.search = '';
    p.form.page = 0;
  } else p.form = undefined;
  say('');
}

export function editModel(f: ModelForm, field: ModelField, value: string) {
  f[field] = value;
  if (field !== 'model') f.ids = [];
  say('');
}

export function chooseModel(f: ModelForm, id: string) {
  editModel(f, 'model', id);
  f.picking = false;
}

export async function requestModel(action: 'models' | 'test' | 'save', refresh = false) {
  const p = panelOf('settings'), f = p?.form;
  if (!p || !f || f.busy) return;
  if (action === 'models' && f.ids.length && !refresh) {
    f.picking = true;
    say('');
    return;
  }
  const baseUrl = f.baseUrl.trim(), model = f.model.trim(), key = f.key.trim();
  if (!/^https?:\/\//i.test(baseUrl)) {
    f.connection = true;
    return say('请填写以 http:// 或 https:// 开头的接口地址。', false);
  }
  if (action !== 'models' && !model) return say('请选择或填写模型名称。', false);
  f.busy = true;
  say(action === 'models' ? '正在获取模型…' : action === 'test' ? '正在等待模型回复…' : '正在保存…');
  const result = await configureModel(action, { baseUrl, key, model });
  if (action === 'save' && result.ok) await refreshServiceInfo();
  f.busy = false;
  if (panelOf('settings') !== p || p.form !== f || (refresh && !f.picking)) return;
  if (!result.ok) return say(result.error || '请求失败，请检查配置。', false);
  if (action === 'models') {
    f.ids = result.models ?? [];
    f.page = 0;
    f.search = '';
    f.picking = true;
    say('');
  } else if (action === 'test') {
    say(`连接成功 · ${model} 已回复 · ${result.elapsedMs} ms`);
  } else {
    p.form = undefined;
    say(serviceReady() ? '已保存全局模型' : '已保存，请填写模型密钥', serviceReady());
  }
}
