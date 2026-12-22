/// <reference lib="es2022.intl" />
import type { AnimStep } from '@web-ppt/core';

/** 每个源文本节点保留自身样式和父级，取消或切页时归还原节点。 */
export function splitPlaybackText(nodes: Element[], mode: NonNullable<AnimStep['iterate']>) {
  const spans: Element[] = [];
  const restore: (() => void)[] = [];
  const segmenter = new Intl.Segmenter(undefined, { granularity: mode === 'word' ? 'word' : 'grapheme' });
  for (const node of nodes) {
    const doc = node.ownerDocument;
    const walker = doc.createTreeWalker(node, 4);
    const texts: Text[] = [];
    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      const text = current as Text;
      if (text.data.trim() && !text.parentElement?.closest('style,script,defs')) texts.push(text);
    }
    for (const text of texts) {
      const svg = text.parentElement?.namespaceURI === 'http://www.w3.org/2000/svg';
      const chunks = Array.from(segmenter.segment(text.data), ({ segment }) => {
        const child = svg ? doc.createElementNS('http://www.w3.org/2000/svg', 'tspan') : doc.createElement('span');
        if (!svg) child.style.display = 'inline-block';
        child.textContent = segment;
        if (segment.trim()) spans.push(child);
        return child;
      });
      text.replaceWith(...chunks);
      restore.push(() => {
        chunks[0].replaceWith(text);
        for (const child of chunks.slice(1)) child.remove();
      });
    }
  }
  return { spans, restore: () => restore.forEach((release) => release()) };
}
