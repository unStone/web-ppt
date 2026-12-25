import { writeFileSync } from 'node:fs';
import { makeWav } from './lib/ooxml.mjs';
writeFileSync(new URL('../fixtures/sample-export-pulse.wav', import.meta.url), makeWav(0.5, 48000));
