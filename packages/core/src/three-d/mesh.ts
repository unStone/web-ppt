import type { ShapeElement, Shape3D } from '../types';
import type { Shape3DContext } from '../render/shape-3d';
import { cameraAngles, createCamera, normal } from './camera';
import type { Vector } from './camera';
import { flattenPath, inset } from './path';
import { number, polygon, warpFront } from './warp';

interface LightRigProfile {
  readonly ambient: number;
  readonly diffuse: number;
  readonly specular: number;
  readonly power: number;
}

interface DirectionalLight {
  readonly dir: Vector;
  readonly weight: number;
}

const DEFAULT_RIG: LightRigProfile = { ambient: 0.52, diffuse: 0.56, specular: 0.34, power: 28 };

const LIGHT_RIGS: Readonly<Record<string, LightRigProfile>> = {
  balanced: { ambient: 0.54, diffuse: 0.54, specular: 0.36, power: 28 },
  threePt: { ambient: 0.52, diffuse: 0.56, specular: 0.34, power: 28 },
  brightRoom: { ambient: 0.64, diffuse: 0.42, specular: 0.36, power: 24 },
  morning: { ambient: 0.58, diffuse: 0.48, specular: 0.3, power: 24 },
  flood: { ambient: 0.68, diffuse: 0.38, specular: 0.22, power: 18 },
  soft: { ambient: 0.6, diffuse: 0.44, specular: 0.16, power: 16 },
  warmMatte: { ambient: 0.58, diffuse: 0.46, specular: 0.14, power: 16 },
  harsh: { ambient: 0.3, diffuse: 0.74, specular: 0.5, power: 38 },
  contrasting: { ambient: 0.28, diffuse: 0.76, specular: 0.48, power: 36 },
  freezing: { ambient: 0.36, diffuse: 0.68, specular: 0.5, power: 38 },
  flat: { ambient: 1, diffuse: 0, specular: 0, power: 1 },
};

const DIR_ANGLES: Readonly<Record<string, number>> = {
  tl: -45,
  t: 0,
  tr: 45,
  r: 90,
  br: 135,
  b: 180,
  bl: 225,
  l: 270,
};

const CURVED_BEVELS = new Set(['circle', 'relaxedInset', 'softRound']);

function normalizeVec(x: number, y: number, z: number): Vector {
  const len = Math.hypot(x, y, z) || 1;
  return { x: x / len, y: y / len, z: z / len };
}

/** 绕 X(lat) → Y(lon) → Z(rev，屏幕平面顺时针) 旋转光照方向向量。 */
function rotateLight(v: Vector, rxDeg: number, ryDeg: number, rzDeg: number): Vector {
  let { x, y, z } = v;
  if (rxDeg) {
    const a = (rxDeg * Math.PI) / 180,
      ca = Math.cos(a),
      sa = Math.sin(a);
    [y, z] = [y * ca - z * sa, y * sa + z * ca];
  }
  if (ryDeg) {
    const b = (ryDeg * Math.PI) / 180,
      cb = Math.cos(b),
      sb = Math.sin(b);
    [x, z] = [x * cb + z * sb, -x * sb + z * cb];
  }
  if (rzDeg) {
    const c = (rzDeg * Math.PI) / 180,
      cc = Math.cos(c),
      sc = Math.sin(c);
    [x, y] = [x * cc - y * sc, x * sc + y * cc];
  }
  return normalizeVec(x, y, z);
}

/** 解析三维场景光源向量；balanced 依据 [MS-OI29500] §20.1.5.9 主辅双灯并在存在 rot 时覆盖 dir。 */
function resolveLights(scene: Shape3D): DirectionalLight[] {
  const hasRot = scene.lightRotX !== undefined || scene.lightRotY !== undefined || scene.lightRotZ !== undefined;
  const rx = scene.lightRotX ?? 0,
    ry = scene.lightRotY ?? 0,
    rz = scene.lightRotZ ?? 0;
  if (scene.lightRig === 'balanced') {
    // [MS-OI29500] balanced 在 dir="t" 基准态（对应 rev=90°）的主光与掠射补光；存在 rot 时按 rev-90° 覆盖 dir。
    const baseLights: DirectionalLight[] = [
      { dir: normalizeVec(-0.5263, -0.4092, 0.7453), weight: 1 },
      { dir: normalizeVec(0.9386, 0.3426, 0.041), weight: 0.35 },
    ];
    const deltaZ = hasRot ? rz - 90 : (DIR_ANGLES[scene.lightDirection ?? 't'] ?? 0);
    return baseLights.map((l) => ({
      dir: rotateLight(l.dir, hasRot ? rx : 0, hasRot ? ry : 0, deltaZ),
      weight: l.weight,
    }));
  }
  const dir = scene.lightDirection ?? 'tl';
  const bx = dir.includes('l') ? -0.5 : dir.includes('r') ? 0.5 : 0;
  const by = dir.includes('t') ? -0.5 : dir.includes('b') ? 0.5 : 0;
  const base = normalizeVec(bx, by, 0.8);
  return [{ dir: hasRot ? rotateLight(base, rx, ry, rz) : base, weight: 1 }];
}

function materialMultipliers(material: string | undefined): { spec: number; power: number } {
  if (!material) return { spec: 1, power: 1 };
  if (/flat/i.test(material)) return { spec: 0, power: 1 };
  if (/matte|powder/i.test(material)) return { spec: 0.35, power: 0.85 };
  if (/metal|plastic|clear/i.test(material)) return { spec: 1.45, power: 1.5 };
  return { spec: 1, power: 1 };
}

function shade(color: string, faceNormal: Vector, scene: Shape3D, lights: readonly DirectionalLight[]): string {
  const hex = color.replace('#', ''),
    channels = color.startsWith('#')
      ? hex.length === 3
        ? hex.split('').map((c) => parseInt(c + c, 16))
        : [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16))
      : (color.match(/[\d.]+/g) ?? ['128', '128', '128']).map(Number);
  const rig = LIGHT_RIGS[scene.lightRig ?? ''] ?? DEFAULT_RIG;
  const flat = scene.material === 'flat' || scene.lightRig === 'flat';
  if (flat) {
    return `rgba(${channels
      .slice(0, 3)
      .map((v) => Math.max(0, Math.min(255, Math.round(v))))
      .join(',')},${channels[3] ?? 1})`;
  }
  const mat = materialMultipliers(scene.material);
  const power = rig.power * mat.power;
  let diff = 0,
    spec = 0;
  for (const light of lights) {
    const l = light.dir;
    const ndl = Math.max(0, faceNormal.x * l.x + faceNormal.y * l.y + faceNormal.z * l.z);
    diff += light.weight * ndl;
    if (ndl > 0 && rig.specular > 0 && mat.spec > 0) {
      // Blinn-Phong 半程向量 H = normalize(L + V)，视线 V = (0, 0, 1)
      const hx = l.x,
        hy = l.y,
        hz = l.z + 1,
        hl = Math.hypot(hx, hy, hz) || 1;
      const ndh = Math.max(0, (faceNormal.x * hx + faceNormal.y * hy + faceNormal.z * hz) / hl);
      spec += light.weight * Math.pow(ndh, power);
    }
  }
  const factor = rig.ambient + diff * rig.diffuse;
  const shine = Math.min(0.65, spec * rig.specular * mat.spec);
  return `rgba(${channels
    .slice(0, 3)
    .map((v) => Math.max(0, Math.min(255, Math.round(v * factor + 255 * shine))))
    .join(',')},${channels[3] ?? 1})`;
}

/** 将正面拆为「底色表面」与「文字」两段，以便在底色之上、文字之下叠加球面光影遮罩。 */
function splitFrontSurface(front: string, surface: string | undefined): { base: string; text: string } {
  if (!surface) return { base: front, text: '' };
  const idx = front.indexOf(surface);
  if (idx < 0) return { base: front, text: '' };
  let end = idx + surface.length;
  // 若 surface 外包一层 flip <g transform="...">，遮罩插在 </g> 之后以避免翻转光照方向。
  if (idx > 0 && front.startsWith('<g transform="') && front.slice(end, end + 4) === '</g>') end += 4;
  return { base: front.slice(0, end), text: front.slice(end) };
}

/** 为 orthographicFront 无挤出斜角球体/按钮生成按外轮廓裁剪的矢量径向光影遮罩。 */
function sphericalLightOverlay(
  el: ShapeElement,
  outerPath: string,
  topW: number,
  topH: number,
  scene: Shape3D,
  keyLight: Vector,
  ctx: Shape3DContext,
): string {
  const rig = LIGHT_RIGS[scene.lightRig ?? ''] ?? DEFAULT_RIG;
  const mat = materialMultipliers(scene.material);
  const xyLen = Math.hypot(keyLight.x, keyLight.y);
  const lx = xyLen > 1e-4 ? keyLight.x / xyLen : 0;
  const ly = xyLen > 1e-4 ? keyLight.y / xyLen : -1;
  // 圆心沿背光方向微偏、外圆与向光缘相切，使高光沿向光弧自然包覆整段圆弧斜角（而非聚成中心亮点），背光半侧保留柔和暗部。
  const shift = 0.22;
  const cx = el.w * (0.5 - lx * shift);
  const cy = el.h * (0.5 - ly * shift);
  const radius = Math.max(el.w, el.h) * (0.5 + shift);
  const bevelFrac = Math.min(1, (topW * 2) / Math.max(1, Math.min(el.w, el.h)));
  const slopeBoost = Math.min(1.25, Math.max(0.75, 0.72 + (topH / Math.max(1, topW)) * 1.2));
  const hi = Math.min(0.55, Math.max(0.14, rig.specular * mat.spec * slopeBoost * 1.2));
  const lo = Math.min(0.14, Math.max(0.03, (1 - rig.ambient) * 0.14));
  const hiStart = Math.max(66, Math.min(90, Math.round((92 - bevelFrac * 44) * 10) / 10));
  const hiMid = Math.round(((hiStart + 100) / 2) * 10) / 10;
  const id = ctx.nextId('d3glow');
  ctx.defs.push(
    `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${number(cx)}" cy="${number(cy)}" r="${number(radius)}">`
      + `<stop offset="0%" stop-color="#000000" stop-opacity="${number(lo)}"/>`
      + `<stop offset="42%" stop-color="#000000" stop-opacity="${number(lo * 0.4)}"/>`
      + '<stop offset="62%" stop-color="#000000" stop-opacity="0"/>'
      + `<stop offset="${number(hiStart)}%" stop-color="#ffffff" stop-opacity="0"/>`
      + `<stop offset="${number(hiMid)}%" stop-color="#ffffff" stop-opacity="${number(hi * 0.42)}"/>`
      + `<stop offset="100%" stop-color="#ffffff" stop-opacity="${number(hi)}"/>`
      + '</radialGradient>',
  );
  return `<path d="${outerPath}" fill="url(#${id})" fill-rule="nonzero"/>`;
}

export function renderShape3D(el: ShapeElement, front: string, ctx: Shape3DContext, surface?: string): string {
  const scene = el.scene3d;
  if (!scene || !el.path || el.w <= 0 || el.h <= 0) return front;
  const camera = createCamera(el.w, el.h, scene),
    depth = scene.extrusion ?? 0;
  const topH = scene.bevelTop ?? 0,
    bottomH = scene.bevelBottom ?? 0;
  const widthLimit = Math.min(el.w, el.h) / 4,
    topW = Math.min(scene.bevelTopWidth ?? topH, widthLimit),
    bottomW = Math.min(scene.bevelBottomWidth ?? bottomH, widthLimit);
  const lights = resolveLights(scene);
  const curvedTop = topW > 0 && topH > 0 && (!scene.bevelTopPreset || CURVED_BEVELS.has(scene.bevelTopPreset));
  const angles = cameraAngles(scene);
  const isOrthoFrontButton =
    !camera.perspective
    && depth === 0
    && topW > 0
    && !el.openGeom
    && el.fill?.type !== 'none'
    && scene.material !== 'flat'
    && scene.lightRig !== 'flat'
    && scene.material !== 'legacyWireframe'
    && Math.abs(angles[0]) < 1e-3
    && Math.abs(angles[1]) < 1e-3
    && Math.abs(angles[2]) < 1e-3
    && Math.abs(camera.view.x) < 1e-3
    && Math.abs(camera.view.y) < 1e-3;
  // 正面正交无挤出圆弧斜角球体/按钮直接保留原始平滑矢量轮廓并叠径向光影，避免离散多边形棱角与内外圈接缝。
  const smoothOrthoButton = isOrthoFrontButton && curvedTop;
  const contours = flattenPath(el.path),
    rings = contours.filter((r) => r.closed || !el.openGeom);
  const base =
    scene.extrusionColor
    ?? (el.fill?.type === 'solid' ? el.fill.color : el.fill?.type === 'gradient' ? el.fill.stops[0]?.color : undefined)
    ?? '#808080';
  const faces: { z: number; svg: string }[] = [],
    frontPaths: string[] = [],
    outerPaths: string[] = [],
    projectedFront: string[] = [],
    backPaths: string[] = [];
  const flip = (p: { x: number; y: number }) => ({ x: el.flipH ? el.w - p.x : p.x, y: el.flipV ? el.h - p.y : p.y });
  const world = (p: { x: number; y: number; z: number }) => {
    const q = flip(p);
    return camera.world(q.x, q.y, p.z);
  };
  const project = (p: { x: number; y: number; z: number }) => {
    const q = flip(p);
    return camera.project(q.x, q.y, p.z);
  };
  const face = (vertices: Vector[]) => {
    const rotated = vertices.map(world),
      p = vertices.map(project),
      faceNormal = normal(rotated[0], rotated[1], rotated[2]);
    const center = rotated.reduce((sum, v) => ({ x: sum.x + v.x / 4, y: sum.y + v.y / 4, z: sum.z + v.z / 4 }), { x: 0, y: 0, z: 0 });
    const dot = camera.perspective
      ? faceNormal.z * (camera.distance - center.z) - faceNormal.x * center.x - faceNormal.y * center.y
      : faceNormal.x * camera.view.x + faceNormal.y * camera.view.y + faceNormal.z;
    const flipNormal = !!el.flipH !== !!el.flipV ? -1 : 1;
    if (dot * flipNormal <= 0) return;
    const lightNormal = { x: faceNormal.x * flipNormal, y: faceNormal.y * flipNormal, z: faceNormal.z * flipNormal };
    const color = shade(base, lightNormal, scene, lights);
    faces.push({
      z: center.z,
      svg: `<path d="${polygon(p)}" fill="${scene.material === 'legacyWireframe' ? 'none' : color}" stroke="${color}" stroke-width="${scene.material === 'legacyWireframe' ? 1 : 0.6}" stroke-linejoin="round"/>`,
    });
  };
  for (const ring of rings) {
    const points = ring.points,
      top = inset(points, topW),
      back = inset(points, bottomW);
    frontPaths.push(polygon(top.map(flip)));
    outerPaths.push(polygon(points.map(flip)));
    backPaths.push(polygon(back.map((p) => project({ ...p, z: -depth - bottomH }))));
    projectedFront.push(polygon(top.map((p) => project({ ...p, z: topH }))));
    const topLevels =
      curvedTop && !smoothOrthoButton
        ? [0, 1 / 3, 2 / 3, 1].map((t) => {
            const theta = (t * Math.PI) / 2;
            const r = topW * (1 - Math.cos(theta));
            return {
              pts: t === 0 ? points : t === 1 ? top : inset(points, r),
              z: topH * Math.sin(theta),
            };
          })
        : null;
    for (let i = 0; i < points.length; i++) {
      const j = (i + 1) % points.length,
        a = points[i],
        b = points[j];
      if (depth)
        face([
          { ...a, z: 0 },
          { ...a, z: -depth },
          { ...b, z: -depth },
          { ...b, z: 0 },
        ]);
      if (topLevels) {
        for (let k = 0; k < 3; k++) {
          const outer = topLevels[k],
            inner = topLevels[k + 1];
          face([
            { ...inner.pts[i], z: inner.z },
            { ...outer.pts[i], z: outer.z },
            { ...outer.pts[j], z: outer.z },
            { ...inner.pts[j], z: inner.z },
          ]);
        }
      } else if (!smoothOrthoButton && (topW || topH))
        face([
          { ...top[i], z: topH },
          { ...a, z: 0 },
          { ...b, z: 0 },
          { ...top[j], z: topH },
        ]);
      if (bottomW || bottomH)
        face([
          { ...a, z: -depth },
          { ...back[i], z: -depth - bottomH },
          { ...back[j], z: -depth - bottomH },
          { ...b, z: -depth },
        ]);
    }
  }
  const forward = camera.rotate({ x: 0, y: 0, z: 1 });
  if (forward.z >= 0) {
    let projected = '';
    // SVG 的三角裁剪在设计工具中仍会抗锯齿；轮廓直接投影，整片填充只合成一次。
    if (camera.perspective && surface && (!el.fill || el.fill.type === 'solid' || el.fill.type === 'none')) {
      const path = contours
        .map((ring) => {
          const d = polygon(ring.points.map((p) => project({ ...p, z: topH })));
          return ring.closed || !el.openGeom ? d : d.slice(0, -1);
        })
        .join('');
      projected = surface.replace(/d="[^"]*"/, `d="${path}"`);
      front = front.replace(surface, '');
      if (topW) {
        const clip = ctx.nextId('d3surface');
        ctx.defs.push(`<clipPath id="${clip}"><path d="${projectedFront.join('')}"/></clipPath>`);
        projected = `<g clip-path="url(#${clip})">${projected}</g>`;
      }
    }
    if (smoothOrthoButton) {
      const { base: basePart, text: textPart } = splitFrontSurface(front, surface);
      const overlayPath = !el.flipH && !el.flipV ? el.path : outerPaths.join('');
      const overlay = sphericalLightOverlay(el, overlayPath, topW, topH, scene, lights[0].dir, ctx);
      front = `${basePart}${overlay}${textPart}`;
    } else if (isOrthoFrontButton) {
      const { base: basePart, text: textPart } = splitFrontSurface(front, surface);
      const clip = ctx.nextId('d3bevel');
      ctx.defs.push(`<clipPath id="${clip}"><path d="${frontPaths.join('')}" fill-rule="nonzero"/></clipPath>`);
      const overlayPath = !el.flipH && !el.flipV ? el.path : outerPaths.join('');
      const overlay = sphericalLightOverlay(el, overlayPath, topW, topH, scene, lights[0].dir, ctx);
      front = `<g clip-path="url(#${clip})">${basePart}</g>${overlay}${textPart}`;
    } else if (topW) {
      const clip = ctx.nextId('d3bevel');
      ctx.defs.push(`<clipPath id="${clip}"><path d="${frontPaths.join('')}" fill-rule="nonzero"/></clipPath>`);
      front = `<g clip-path="url(#${clip})">${front}</g>`;
    }
    faces.push({ z: camera.world(el.w / 2, el.h / 2, topH).z, svg: projected + warpFront(front, el.w, el.h, topH, camera, ctx) });
  } else
    faces.push({
      z: camera.world(el.w / 2, el.h / 2, -depth - bottomH).z,
      svg: `<path d="${backPaths.join('')}" fill="${shade(base, { x: -forward.x, y: -forward.y, z: -forward.z }, scene, lights)}" fill-rule="nonzero"/>`,
    });
  return `<g data-projection="${camera.perspective ? 'perspective' : 'orthographic'}" data-depth="${number(depth)}">${faces
    .sort((a, b) => a.z - b.z)
    .map((f) => f.svg)
    .join('')}</g>`;
}
