import { motionPresets, reversePath, type Segment } from '@web-ppt/edit-core/animations';
import { setText } from './i18n/runtime';

export function motionEditor(panel: HTMLElement) {
  const names = {
    line: '直线路径',
    arc: '圆弧路径',
    circle: '圆形路径',
    rectangle: '矩形路径',
    triangle: '三角形路径',
    wave: '波浪路径',
    zigzag: '锯齿路径',
  } as const;
  const row = document.createElement('div');
  const preset = document.createElement('select');
  for (const [key, label] of Object.entries(names)) {
    const option = document.createElement('option');
    option.value = key;
    setText(option, label);
    preset.append(option);
  }
  const custom = document.createElement('option');
  custom.value = 'custom';
  setText(custom, '自定义路径');
  preset.append(custom);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.style.cssText = 'width:100%;height:160px;background:#f4f7fb;touch-action:none;cursor:crosshair';
  svg.setAttribute('viewBox', '-310 -180 620 360');
  const locked = document.createElement('input');
  locked.type = 'checkbox';
  const label = document.createElement('label'),
    title = document.createElement('span');
  setText(title, '锁定路径');
  label.append(locked, title);
  row.append(preset, label);
  panel.append(row, svg);
  const tools = document.createElement('div');
  panel.append(tools);
  let path: Segment[] = structuredClone(motionPresets.line),
    cubic = false;
  let drag: { index: number; control: number } | undefined;
  const redraw = () => {
    const d = path.map((s) => (s.kind === 'line' ? `L${s.x} ${s.y}` : `C${s.x1} ${s.y1} ${s.x2} ${s.y2} ${s.x} ${s.y}`)).join(' ');
    const coords = path.flatMap((s) => (s.kind === 'line' ? [s.x, s.y] : [s.x, s.y, s.x1, s.y1, s.x2, s.y2]));
    const radius = Math.max(310, ...coords.map((n) => Math.abs(n) * 1.9));
    if (!drag) svg.setAttribute('viewBox', [-radius, -radius * 0.58, radius * 2, radius * 1.16].join(' '));
    svg.innerHTML = `<path d="M-300 0H300M0 -170V170" stroke="#c9d4e4" fill="none"/><path d="M0 0 ${d}" fill="none" stroke="#315db1" stroke-width="4"/><circle r="8" fill="#208659"/>`;
    const point = (x: number, y: number, index: number, control: number) => {
      const handle = document.createElementNS(svg.namespaceURI, 'circle');
      for (const [attr, value] of Object.entries({
        cx: x,
        cy: y,
        r: control ? 8 : 11,
        fill: control ? '#91abd5' : '#d6491c',
        'data-index': index,
        'data-control': control,
      }))
        handle.setAttribute(attr, String(value));
      svg.append(handle);
    };
    path.forEach((s, index) => {
      if (s.kind === 'cubic') {
        point(s.x1, s.y1, index, 1);
        point(s.x2, s.y2, index, 2);
      }
      point(s.x, s.y, index, 0);
    });
  };
  const xy = (e: PointerEvent) => new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
  svg.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const element = e.target as Element;
    const p = xy(e);
    if (element.hasAttribute('data-index'))
      drag = { index: Number(element.getAttribute('data-index')), control: Number(element.getAttribute('data-control')) };
    else {
      const prev = path[path.length - 1] ?? { x: 0, y: 0 };
      const { x, y } = p;
      path.push(cubic ? { kind: 'cubic', x1: (prev.x + x) / 2, y1: prev.y, x2: (prev.x + x) / 2, y2: y, x, y } : { kind: 'line', x, y });
      drag = { index: path.length - 1, control: 0 };
    }
    preset.value = 'custom';
    svg.setPointerCapture(e.pointerId);
    redraw();
  };
  svg.onpointermove = (e) => {
    if (!drag) return;
    const { x, y } = xy(e),
      s = path[drag.index];
    if (!drag.control) {
      s.x = x;
      s.y = y;
    } else if (s.kind === 'cubic') {
      if (drag.control === 1) {
        s.x1 = x;
        s.y1 = y;
      } else {
        s.x2 = x;
        s.y2 = y;
      }
    }
    redraw();
  };
  svg.onlostpointercapture = () => {
    drag = undefined;
    redraw();
  };
  preset.onchange = () => {
    path = preset.value === 'custom' ? [] : structuredClone(motionPresets[preset.value as keyof typeof names]);
    redraw();
  };
  const tool = (name: '绘制折线' | '绘制曲线' | '反转路径' | '移除末段', act: () => void) => {
    const button = document.createElement('button');
    button.type = 'button';
    setText(button, name);
    button.onclick = () => {
      act();
      preset.value = 'custom';
      redraw();
    };
    tools.append(button);
  };
  tool('绘制折线', () => {
    path = [];
    cubic = false;
  });
  tool('绘制曲线', () => {
    path = [];
    cubic = true;
  });
  tool('反转路径', () => {
    if (path.length) path = reversePath(path);
  });
  tool('移除末段', () => path.pop());
  redraw();
  return {
    value: () => ({ path: structuredClone(path), locked: locked.checked }),
    load(value: readonly Segment[], fixed: boolean) {
      path = structuredClone([...value]);
      locked.checked = fixed;
      preset.value = 'custom';
      redraw();
    },
  };
}
