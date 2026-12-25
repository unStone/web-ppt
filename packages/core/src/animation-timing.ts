import { parseSlideTiming } from './pptx/animation';
import { parseXml } from './xml';
import type { AnimStep, InteractiveSequence } from './types';

export function parseAnimationTiming(
  timing: string,
  width: number,
  height: number,
): { animations?: AnimStep[]; interactive?: InteractiveSequence[] } {
  const root = parseXml(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">${timing}</p:sld>`);
  const { animations, interactive } = parseSlideTiming(root, width, height);
  return { animations, interactive };
}
