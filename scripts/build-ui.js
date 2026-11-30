#!/usr/bin/env node
// Builds the dashboard assets that are inlined into every report:
//   src/ui/dist/app.js     bundled dashboard script (Motion + Lucide icons, minified)
//   src/ui/dist/fonts.css  @font-face rules with the woff2 files embedded as data: URIs
//   src/ui/dist/NOTICES.txt licenses of the bundled third-party code and fonts
// Dev-only (esbuild and the font/icon packages are devDependencies). The output
// is committed, so the CLI itself keeps zero runtime dependencies.

import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'src', 'ui', 'dist');
const NM = join(ROOT, 'node_modules');
mkdirSync(DIST, { recursive: true });

await build({
  entryPoints: [join(ROOT, 'src', 'ui', 'app.js')],
  outfile: join(DIST, 'app.js'),
  bundle: true,
  format: 'iife',
  minify: true,
  target: ['es2020'],
  legalComments: 'none',
  charset: 'utf8',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
});

// Fonts: latin + latin-ext subsets, selected by unicode-range so the browser
// only decodes what the page uses. All OFL-1.1.
const LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
const LATIN_EXT = 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF';
const faces = [
  ['Geist', '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', '100 900', 'normal', LATIN],
  ['Geist', '@fontsource-variable/geist/files/geist-latin-ext-wght-normal.woff2', '100 900', 'normal', LATIN_EXT],
  ['Geist Mono', '@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2', '100 900', 'normal', LATIN],
  ['Geist Mono', '@fontsource-variable/geist-mono/files/geist-mono-latin-ext-wght-normal.woff2', '100 900', 'normal', LATIN_EXT],
  ['Instrument Serif', '@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2', '400', 'normal', LATIN],
  ['Instrument Serif', '@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2', '400', 'italic', LATIN],
];
const css = faces.map(([family, file, weight, style, range]) => {
  const b64 = readFileSync(join(NM, file)).toString('base64');
  return `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${b64}) format('woff2');unicode-range:${range}}`;
}).join('\n');
writeFileSync(join(DIST, 'fonts.css'), css + '\n');

const notice = (name, file) => `${name}\n${'-'.repeat(name.length)}\n${readFileSync(join(NM, file), 'utf8').replace(/\r\n?/g, '\n').trim()}\n`;
const notices = [
  'Third-party software and fonts bundled in AI Session Doctor reports.\n',
  notice('Motion (motion, motion-dom, motion-utils) - MIT License', 'motion/LICENSE.md'),
  notice('Framer Motion (framer-motion, bundled by motion) - MIT License', 'framer-motion/LICENSE.md'),
  notice('Lucide (lucide) - ISC License', 'lucide/LICENSE'),
  notice('Geist (@fontsource-variable/geist) - SIL Open Font License 1.1', '@fontsource-variable/geist/LICENSE'),
  notice('Geist Mono (@fontsource-variable/geist-mono) - SIL Open Font License 1.1', '@fontsource-variable/geist-mono/LICENSE'),
  notice('Instrument Serif (@fontsource/instrument-serif) - SIL Open Font License 1.1', '@fontsource/instrument-serif/LICENSE'),
].join('\n');
writeFileSync(join(DIST, 'NOTICES.txt'), notices);

const size = (f) => (readFileSync(join(DIST, f)).length / 1024).toFixed(0) + ' KB';
console.log(`ui built: app.js ${size('app.js')}, fonts.css ${size('fonts.css')}, NOTICES.txt ${size('NOTICES.txt')}`);
