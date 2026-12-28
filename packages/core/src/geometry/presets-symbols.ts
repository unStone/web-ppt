import { PathFn, Pt, n, open, av, pinAdj, poly, arcSeg, seg, ell, waveEdge } from './path-kit';

/** 数学符号、括号与缎带 / 卷轴 / 波浪 */
export const SYMBOL_PRESETS: Record<string, PathFn> = {
  // 数学符号
  mathPlus: (w, h, a) => {
    const t = (Math.min(w, h) * av(a, 'adj1', 23520)) / 2;
    const cx = w / 2,
      cy = h / 2;
    const ax = w * 0.45,
      ay = h * 0.45;
    return poly([
      [cx - t, cy - ay],
      [cx + t, cy - ay],
      [cx + t, cy - t],
      [cx + ax, cy - t],
      [cx + ax, cy + t],
      [cx + t, cy + t],
      [cx + t, cy + ay],
      [cx - t, cy + ay],
      [cx - t, cy + t],
      [cx - ax, cy + t],
      [cx - ax, cy - t],
      [cx - t, cy - t],
    ]);
  },
  mathMinus: (w, h, a) => {
    const t = (Math.min(w, h) * av(a, 'adj1', 23520)) / 2;
    return poly([
      [w * 0.05, h / 2 - t],
      [w * 0.95, h / 2 - t],
      [w * 0.95, h / 2 + t],
      [w * 0.05, h / 2 + t],
    ]);
  },
  mathMultiply: (w, h, a) => {
    const t = (Math.min(w, h) * av(a, 'adj1', 23520)) / 2;
    const cx = w / 2,
      cy = h / 2;
    const d = Math.min(w, h) * 0.42;
    const k = t * Math.SQRT2;
    return poly([
      [cx - d, cy - d + k],
      [cx - d + k, cy - d],
      [cx, cy - k],
      [cx + d - k, cy - d],
      [cx + d, cy - d + k],
      [cx + k, cy],
      [cx + d, cy + d - k],
      [cx + d - k, cy + d],
      [cx, cy + k],
      [cx - d + k, cy + d],
      [cx - d, cy + d - k],
      [cx - k, cy],
    ]);
  },
  mathDivide: (w, h, a) => {
    const t = (Math.min(w, h) * av(a, 'adj1', 23520)) / 2;
    const r = Math.min(w, h) * 0.09;
    return (
      poly([
        [w * 0.08, h / 2 - t],
        [w * 0.92, h / 2 - t],
        [w * 0.92, h / 2 + t],
        [w * 0.08, h / 2 + t],
      ])
      + ' '
      + ell(w / 2, h * 0.22, r, r)
      + ' '
      + ell(w / 2, h * 0.78, r, r)
    );
  },
  mathEqual: (w, h, a) => {
    const t = (Math.min(w, h) * av(a, 'adj1', 23520)) / 2;
    const gap = h * av(a, 'adj2', 11760);
    return (
      poly([
        [w * 0.05, h / 2 - gap - t],
        [w * 0.95, h / 2 - gap - t],
        [w * 0.95, h / 2 - gap + t],
        [w * 0.05, h / 2 - gap + t],
      ])
      + ' '
      + poly([
        [w * 0.05, h / 2 + gap - t],
        [w * 0.95, h / 2 + gap - t],
        [w * 0.95, h / 2 + gap + t],
        [w * 0.05, h / 2 + gap + t],
      ])
    );
  },
  mathNotEqual: (w, h, a) => {
    const t = (Math.min(w, h) * av(a, 'adj1', 23520)) / 2;
    const gap = h * 0.16;
    return (
      poly([
        [w * 0.05, h / 2 - gap - t],
        [w * 0.95, h / 2 - gap - t],
        [w * 0.95, h / 2 - gap + t],
        [w * 0.05, h / 2 - gap + t],
      ])
      + ' '
      + poly([
        [w * 0.05, h / 2 + gap - t],
        [w * 0.95, h / 2 + gap - t],
        [w * 0.95, h / 2 + gap + t],
        [w * 0.05, h / 2 + gap + t],
      ])
      + ' '
      + poly([
        [w * 0.42, 0],
        [w * 0.56, 0],
        [w * 0.62, h],
        [w * 0.48, h],
      ])
    );
  },

  // 括号
  leftBracket: (w, h, a) => {
    const c = Math.min(h / 2, h * av(a, 'adj', 8333));
    return open(
      `M ${n(w)} 0 L ${n(c)} 0 A ${n(c)} ${n(c)} 0 0 0 0 ${n(c)} L 0 ${n(h - c)} A ${n(c)} ${n(c)} 0 0 0 ${n(c)} ${n(h)} L ${n(w)} ${n(h)}`,
    );
  },
  rightBracket: (w, h, a) => {
    const c = Math.min(h / 2, h * av(a, 'adj', 8333));
    return open(
      `M 0 0 L ${n(w - c)} 0 A ${n(c)} ${n(c)} 0 0 1 ${n(w)} ${n(c)} L ${n(w)} ${n(h - c)} A ${n(c)} ${n(c)} 0 0 1 ${n(w - c)} ${n(h)} L 0 ${n(h)}`,
    );
  },
  bracketPair: (w, h, a) => {
    const c = Math.min(Math.min(w, h) / 2, Math.min(w, h) * av(a, 'adj', 16667));
    return open(
      `M ${n(c)} 0 A ${n(c)} ${n(c)} 0 0 0 0 ${n(c)} L 0 ${n(h - c)} A ${n(c)} ${n(c)} 0 0 0 ${n(c)} ${n(h)} `
        + `M ${n(w - c)} 0 A ${n(c)} ${n(c)} 0 0 1 ${n(w)} ${n(c)} L ${n(w)} ${n(h - c)} A ${n(c)} ${n(c)} 0 0 1 ${n(w - c)} ${n(h)}`,
    );
  },
  leftBrace: (w, h, a) => {
    const c = Math.min(h / 4, h * av(a, 'adj1', 8333));
    const mid = h * av(a, 'adj2', 50000);
    return open(
      `M ${n(w)} 0 A ${n(w)} ${n(c)} 0 0 0 ${n(w / 2)} ${n(c)} L ${n(w / 2)} ${n(mid - c)} `
        + `A ${n(w / 2)} ${n(c)} 0 0 1 0 ${n(mid)} A ${n(w / 2)} ${n(c)} 0 0 1 ${n(w / 2)} ${n(mid + c)} `
        + `L ${n(w / 2)} ${n(h - c)} A ${n(w)} ${n(c)} 0 0 0 ${n(w)} ${n(h)}`,
    );
  },
  rightBrace: (w, h, a) => {
    const c = Math.min(h / 4, h * av(a, 'adj1', 8333));
    const mid = h * av(a, 'adj2', 50000);
    return open(
      `M 0 0 A ${n(w)} ${n(c)} 0 0 1 ${n(w / 2)} ${n(c)} L ${n(w / 2)} ${n(mid - c)} `
        + `A ${n(w / 2)} ${n(c)} 0 0 0 ${n(w)} ${n(mid)} A ${n(w / 2)} ${n(c)} 0 0 0 ${n(w / 2)} ${n(mid + c)} `
        + `L ${n(w / 2)} ${n(h - c)} A ${n(w)} ${n(c)} 0 0 1 0 ${n(h)}`,
    );
  },
  bracePair: (w, h, a) => {
    const c = Math.min(h / 4, h * av(a, 'adj', 8333));
    const q = w / 4;
    return open(
      `M ${n(q)} 0 A ${n(q)} ${n(c)} 0 0 0 ${n(q)} ${n(c)} L ${n(q)} ${n(h / 2 - c)} A ${n(q)} ${n(c)} 0 0 1 0 ${n(h / 2)} `
        + `A ${n(q)} ${n(c)} 0 0 1 ${n(q)} ${n(h / 2 + c)} L ${n(q)} ${n(h - c)} A ${n(q)} ${n(c)} 0 0 0 ${n(q)} ${n(h)} `
        + `M ${n(w - q)} 0 A ${n(q)} ${n(c)} 0 0 1 ${n(w - q)} ${n(c)} L ${n(w - q)} ${n(h / 2 - c)} A ${n(q)} ${n(c)} 0 0 0 ${n(w)} ${n(h / 2)} `
        + `A ${n(q)} ${n(c)} 0 0 0 ${n(w - q)} ${n(h / 2 + c)} L ${n(w - q)} ${n(h - c)} A ${n(q)} ${n(c)} 0 0 1 ${n(w - q)} ${n(h)}`,
    );
  },

  // 缎带 / 卷轴 / 波浪
  ribbon: (w, h, a) => {
    const t = h * av(a, 'adj1', 16667);
    const wing = (w * av(a, 'adj2', 50000)) / 2;
    const cx = w / 2;
    const left: Pt[] = [
      [0, 0],
      [cx - wing, 0],
      [cx - wing + t, h * 0.5],
      [cx - wing, h],
      [0, h],
      [t, h * 0.5],
    ];
    const right: Pt[] = [
      [w, 0],
      [cx + wing, 0],
      [cx + wing - t, h * 0.5],
      [cx + wing, h],
      [w, h],
      [w - t, h * 0.5],
    ];
    const mid: Pt[] = [
      [cx - wing, 0],
      [cx + wing, 0],
      [cx + wing, h],
      [cx - wing, h],
    ];
    return poly(left) + ' ' + poly(right) + ' ' + poly(mid);
  },
  ribbon2: (w, h, a) => {
    const t = h * av(a, 'adj1', 16667);
    const wing = (w * av(a, 'adj2', 50000)) / 2;
    const cx = w / 2;
    const mid: Pt[] = [
      [cx - wing, h],
      [cx + wing, h],
      [cx + wing, 0],
      [cx - wing, 0],
    ];
    const left: Pt[] = [
      [0, h],
      [cx - wing, h],
      [cx - wing + t, h * 0.5],
      [cx - wing, 0],
      [0, 0],
      [t, h * 0.5],
    ];
    const right: Pt[] = [
      [w, h],
      [cx + wing, h],
      [cx + wing - t, h * 0.5],
      [cx + wing, 0],
      [w, 0],
      [w - t, h * 0.5],
    ];
    return poly(mid) + ' ' + poly(left) + ' ' + poly(right);
  },
  ellipseRibbon: (w, h, a) => {
    // 弧形缎带：主带两端下沉 sag，两侧尾翼垂到底边并开 V 口
    const t = h * Math.min(av(a, 'adj3', 12500) * 2, 0.5);
    const sag = h * Math.min(av(a, 'adj1', 25000), 0.35);
    const ww = w * Math.min(av(a, 'adj2', 50000) / 2, 0.3);
    const notch = h * 0.12;
    const band =
      `M 0 ${n(sag)} Q ${n(w / 2)} ${n(-sag)} ${n(w)} ${n(sag)} ` + `L ${n(w)} ${n(sag + t)} Q ${n(w / 2)} ${n(t - sag)} 0 ${n(sag + t)} Z`;
    const tail = (x0: number): string =>
      poly([
        [x0, sag + t * 0.2],
        [x0 + ww, sag + t * 0.2],
        [x0 + ww, h],
        [x0 + ww / 2, h - notch],
        [x0, h],
      ]);
    return `${band} ${tail(0)} ${tail(w - ww)}`;
  },
  ellipseRibbon2: (w, h, a) => {
    // ellipseRibbon 的垂直镜像
    const t = h * Math.min(av(a, 'adj3', 12500) * 2, 0.5);
    const sag = h * Math.min(av(a, 'adj1', 25000), 0.35);
    const ww = w * Math.min(av(a, 'adj2', 50000) / 2, 0.3);
    const notch = h * 0.12;
    const band =
      `M 0 ${n(h - sag)} Q ${n(w / 2)} ${n(h + sag)} ${n(w)} ${n(h - sag)} `
      + `L ${n(w)} ${n(h - sag - t)} Q ${n(w / 2)} ${n(h + sag - t)} 0 ${n(h - sag - t)} Z`;
    const tail = (x0: number): string =>
      poly([
        [x0, h - sag - t * 0.2],
        [x0 + ww, h - sag - t * 0.2],
        [x0 + ww, 0],
        [x0 + ww / 2, notch],
        [x0, 0],
      ]);
    return `${band} ${tail(0)} ${tail(w - ww)}`;
  },
  leftRightRibbon: (w, h, a) => {
    // 中央块 + 两端箭头臂；箭头外翻量取 s，故 s 上限为 h/4
    const s = Math.min((h * Math.min(av(a, 'adj1', 50000), 1)) / 2, h / 4);
    const cw = (w * Math.min(av(a, 'adj2', 50000), 0.9)) / 2;
    // 箭头只能占臂长的一部分，否则中央块与箭头贴死、看不出是缎带
    const head = Math.min((w / 2 - cw) * 0.6, Math.max(h * av(a, 'adj3', 16667) * 2, 1));
    // 箭头外翻量必须小于中央块高度，否则两者顶边齐平、整体并成一个六边形
    const fl = s * 1.8;
    const cx = w / 2,
      cy = h / 2;
    return poly([
      [0, cy],
      [head, cy - fl],
      [head, cy - s],
      [cx - cw, cy - s],
      [cx - cw, 0],
      [cx + cw, 0],
      [cx + cw, cy - s],
      [w - head, cy - s],
      [w - head, cy - fl],
      [w, cy],
      [w - head, cy + fl],
      [w - head, cy + s],
      [cx + cw, cy + s],
      [cx + cw, h],
      [cx - cw, h],
      [cx - cw, cy + s],
      [head, cy + s],
      [head, cy + fl],
    ]);
  },
  verticalScroll: (w, h, a) => {
    // ECMA-376 <verticalScroll>（guide 见 handles/generated.ts）：
    // ch 为卷筒直径（默认 adj=12500，限幅 [0, 25000]），ch2/ch4 为外/内卷半径；
    // 单 <path fill-rule="nonzero"> 下，内折卷描边采用零面积往返路径，保留折线且绝不挖空主体。
    const ch = (Math.min(w, h) * pinAdj(a, 'adj', 12500, 0, 25000)) / 100000;
    if (ch <= 0) {
      return poly([
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ]);
    }
    const ch2 = ch / 2;
    const ch4 = ch / 4;
    const x3 = ch + ch2;
    const x4 = ch + ch;
    const x6 = w - ch;
    const x7 = w - ch2;
    const x5 = x6 - ch2;
    const y3 = h - ch;
    const y4 = h - ch2;

    const body =
      `M ${n(ch2)} ${n(h)} ${arcSeg(ch2, y4, ch2, ch2, 90, 180)} `
      + `L ${n(ch)} ${n(y3)} L ${n(ch)} ${n(ch2)} ${arcSeg(x3, ch2, ch2, ch2, 180, 90)} `
      + `L ${n(x7)} 0 ${arcSeg(x7, ch2, ch2, ch2, 270, 180)} `
      + `L ${n(x6)} ${n(ch)} L ${n(x6)} ${n(y4)} ${arcSeg(x5, y4, ch2, ch2, 0, 90)} Z`;

    const topCurl =
      `M ${n(x3)} 0 ${arcSeg(x3, ch2, ch2, ch2, 270, 180)} ${arcSeg(x3, ch2 + ch4, ch4, ch4, 90, 180)} `
      + `L ${n(x4)} ${n(ch2)} L ${n(x3)} ${n(ch2)} `
      + `${arcSeg(x3, ch2 + ch4, ch4, ch4, 270, -180)} ${arcSeg(x3, ch2, ch2, ch2, 90, -180)}`;

    const topCrease = seg([
      [x3, ch],
      [x6, ch],
    ]);

    const botWall =
      `M ${n(ch)} ${n(y3)} L ${n(ch)} ${n(y4)} ${arcSeg(ch2, y4, ch2, ch2, 0, 90)} `
      + `${arcSeg(ch2, y4, ch2, ch2, 90, -90)} L ${n(ch)} ${n(y3)}`;

    const botCurl =
      `M ${n(ch2)} ${n(y3)} ${arcSeg(ch2, y3 + ch4, ch4, ch4, 270, 180)} `
      + `L ${n(ch)} ${n(y4)} L ${n(ch2)} ${n(y4)} ${arcSeg(ch2, y3 + ch4, ch4, ch4, 90, -180)}`;

    return `${body} ${topCurl} ${topCrease} ${botWall} ${botCurl}`;
  },
  horizontalScroll: (w, h, a) => {
    // ECMA-376 <horizontalScroll>（guide 见 handles/generated.ts），与 verticalScroll 成 X↔Y 转置
    const ch = (Math.min(w, h) * pinAdj(a, 'adj', 12500, 0, 25000)) / 100000;
    if (ch <= 0) {
      return poly([
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ]);
    }
    const ch2 = ch / 2;
    const ch4 = ch / 4;
    const y3 = ch + ch2;
    const y4 = ch + ch;
    const y6 = h - ch;
    const y7 = h - ch2;
    const y5 = y6 - ch2;
    const x3 = w - ch;
    const x4 = w - ch2;

    const body =
      `M 0 ${n(y3)} ${arcSeg(ch2, y3, ch2, ch2, 180, 90)} `
      + `L ${n(x3)} ${n(ch)} L ${n(x3)} ${n(ch2)} ${arcSeg(x4, ch2, ch2, ch2, 180, 180)} `
      + `L ${n(w)} ${n(y5)} ${arcSeg(x4, y5, ch2, ch2, 0, 90)} `
      + `L ${n(ch)} ${n(y6)} L ${n(ch)} ${n(y7)} ${arcSeg(ch2, y7, ch2, ch2, 0, 180)} Z`;

    const leftCurl =
      `M 0 ${n(y3)} ${arcSeg(ch2, y3, ch2, ch2, 180, -180)} ${arcSeg(ch2 + ch4, y3, ch4, ch4, 0, -180)} `
      + `L ${n(ch2)} ${n(y4)} L ${n(ch2)} ${n(y3)} `
      + `${arcSeg(ch2 + ch4, y3, ch4, ch4, 180, 180)} ${arcSeg(ch2, y3, ch2, ch2, 0, 180)}`;

    const leftCrease = seg([
      [ch, y3],
      [ch, y6],
    ]);

    const rightWall =
      `M ${n(x3)} ${n(ch)} L ${n(x4)} ${n(ch)} ${arcSeg(x4, ch2, ch2, ch2, 90, -90)} `
      + `${arcSeg(x4, ch2, ch2, ch2, 0, 90)} L ${n(x3)} ${n(ch)}`;

    const rightCurl =
      `M ${n(x3)} ${n(ch2)} ${arcSeg(x3 + ch4, ch2, ch4, ch4, 180, -180)} `
      + `L ${n(x4)} ${n(ch)} L ${n(x4)} ${n(ch2)} ${arcSeg(x3 + ch4, ch2, ch4, ch4, 0, 180)}`;

    return `${body} ${leftCurl} ${leftCrease} ${rightWall} ${rightCurl}`;
  },
  wave: (w, h, a) => {
    // ECMA-376 <wave>（guide 见 handles/generated.ts）：adj1 限幅 [0, 20000]，adj2 水平错切限幅 [-10000, 10000]
    const a1 = pinAdj(a, 'adj1', 12500, 0, 20000);
    const a2 = pinAdj(a, 'adj2', 0, -10000, 10000);
    const y1 = (h * a1) / 100000;
    const dy2 = (y1 * 10) / 3;
    const y4 = h - y1;
    const of2 = (w * a2) / 50000;
    const dx2 = of2 > 0 ? 0 : of2;
    const dx5 = of2 > 0 ? of2 : 0;
    const x2 = -dx2;
    const x5 = w - dx5;
    const x6 = dx5;
    const x10 = w + dx2;
    return `M ${n(x2)} ${n(y1)} ${waveEdge(x2, x5, y1, dy2, false)} L ${n(x10)} ${n(y4)} ${waveEdge(x6, x10, y4, dy2, true)} Z`;
  },
  doubleWave: (w, h, a) => {
    // ECMA-376 <doubleWave>（guide 见 handles/generated.ts）：adj1 限幅 [0, 12500]，adj2 水平错切限幅 [-10000, 10000]
    const a1 = pinAdj(a, 'adj1', 6250, 0, 12500);
    const a2 = pinAdj(a, 'adj2', 0, -10000, 10000);
    const y1 = (h * a1) / 100000;
    const dy2 = (y1 * 10) / 3;
    const y4 = h - y1;
    const of2 = (w * a2) / 50000;
    const dx2 = of2 > 0 ? 0 : of2;
    const dx8 = of2 > 0 ? of2 : 0;
    const x2 = -dx2;
    const x8 = w - dx8;
    const x5 = (x2 + x8) / 2;
    const x9 = dx8;
    const x15 = w + dx2;
    const x12 = (x9 + x15) / 2;
    return (
      `M ${n(x2)} ${n(y1)} ${waveEdge(x2, x5, y1, dy2, false)} ${waveEdge(x5, x8, y1, dy2, false)} `
      + `L ${n(x15)} ${n(y4)} ${waveEdge(x12, x15, y4, dy2, true)} ${waveEdge(x9, x12, y4, dy2, true)} Z`
    );
  },
};
