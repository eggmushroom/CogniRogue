import { G } from '../core/infra';
import { refreshServiceInfo, serviceModelBase, serviceModelName, serviceReady, setGenConfig } from '../core/library';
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
export const MODEL_FIELD_LIMITS = [220, 80, 220] as const;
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
  };
  say('');
}

export function closeModelForm() {
  const p = pane();
  if (!p) return;
  p.form = undefined;
  say('');
}

export function toggleReveal() {
  const f = pane()?.form;
  if (f) f.reveal = !f.reveal;
}

export async function saveModelForm() {
  const p = pane();
  const f = p?.form;
  if (!p || !f) return;
  const base = f.base.value.trim();
  const model = f.model.value.trim();
  const key = f.key.value.trim();
  if (base && !/^https?:\/\//i.test(base)) {
    say('接口地址要以 http:// 或 https:// 开头。', false);
    return;
  }
  say('正在保存 …');
  if (!(await setGenConfig({ baseUrl: base, key, model }))) {
    say('保存失败，请稍后重试', false);
    return;
  }
  await refreshServiceInfo();
  p.form = undefined;
  const ready = serviceReady();
  say(ready
    ? '已保存'
    : '已保存，请填写模型密钥', ready);
}
