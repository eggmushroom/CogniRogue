import { G } from '../core/infra';
import { refreshServiceInfo, serviceModelBase, serviceModelName, serviceReady, configureModel } from '../core/library';
import type { ModelForm } from '../core/model';

/**
 * 设置面板的动作。和题库面板一样，失败就写在面板底部那行，不弹窗、不 toast。
 *
 * 模型参数只在编辑页修改，连接状态由实际请求反馈。
 */
const pane = () => (G.panel.k === 'settings' ? G.panel : null);

export function say(msg: string, ok = true) {
  const p = pane();
  if (!p) return;
  p.msg = msg;
  p.ok = ok;
}

export function openDisplaySettings() {
  const p = pane();
  if (!p) return;
  p.display = true;
  say('');
}

export function closeDisplaySettings() {
  const p = pane();
  if (!p) return;
  p.display = undefined;
  say('');
}

export async function toggleFullscreen() {
  const p = pane();
  if (!p?.display) return;
  say('');
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    if (pane() === p && p.display) say('无法切换全屏，请在系统浏览器中打开游戏后重试。', false);
  }
}

/** 三个字段的长度上限：URL 和 key 够长，模型名短得多。 */
export const MODEL_FIELD_LIMITS = [2048, 512, 4096] as const;
export const modelFields = (f: ModelForm) => [f.base, f.model, f.key];

export function openModelForm() {
  const p = pane();
  if (!p) return;
  // 地址和模型名拿服务报上来的当前值当默认值；密钥永远是空的 —— 服务从不下发它
  p.form = {
    base: { value: serviceModelBase() },
    model: { value: serviceModelName() },
    key: { value: '' },
    reveal: false,
    connection: false,
    ids: [], search: '', page: 0, picking: false,
  };
  say('');
}

export function closeModelForm() {
  const p = pane();
  if (!p) return;
  if (p.form?.picking) { p.form.picking = false; p.form.search = ''; p.form.page = 0; }
  else p.form = undefined;
  say('');
}

export function editModel(f: ModelForm, index: number, value: string) {
  modelFields(f)[index].value = value;
  if (index !== 1) f.ids = [];
  say('');
}

export function chooseModel(f: ModelForm, id: string) {
  editModel(f, 1, id);
  f.picking = false;
}

export async function requestModel(action: 'models' | 'test' | 'save', refresh = false) {
  const p = pane(), f = p?.form;
  if (!p || !f || f.busy) return;
  if (action === 'models' && f.ids.length && !refresh) {
    f.picking = true;
    say('');
    return;
  }
  const baseUrl = f.base.value.trim(), model = f.model.value.trim(), key = f.key.value.trim();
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
  if (pane() !== p || p.form !== f || (refresh && !f.picking)) return;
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
    say(serviceReady() ? '已保存出题模型' : '已保存，请填写模型密钥', serviceReady());
  }
}
