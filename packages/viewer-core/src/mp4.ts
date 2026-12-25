import type { Presentation } from '@web-ppt/core';
import { presentationToVideo, type VideoOptions } from '@web-ppt/viewer-core/video';

export function presentationToMp4(pres: Presentation, options: Omit<VideoOptions, 'container'> = {}): Promise<Blob> {
  return presentationToVideo(pres, { ...options, container: 'mp4' });
}
