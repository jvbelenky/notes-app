// Rasterises src/lib/assets/favicon.svg into the install icons in static/.
// Run once with `node scripts/icons.mjs`; the PNGs are committed.
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const svg = readFileSync(new URL('../src/lib/assets/favicon.svg', import.meta.url), 'utf8');
const out = (name) => new URL(`../static/${name}`, import.meta.url).pathname;

// glyph is the share of the canvas the SVG fills. The plain icons are transparent around
// the note; iOS fills transparency with black and Android masks need a full square, so
// those two keep a white background.
const icons = [
	['icon-192.png', 192, 1, false],
	['icon-512.png', 512, 1, false],
	['icon-1024.png', 1024, 1, false],
	['apple-touch-icon.png', 180, 1, true],
	['icon-maskable-512.png', 512, 0.7, true]
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, glyph, white] of icons) {
	const inner = Math.round(size * glyph);
	await page.setViewportSize({ width: size, height: size });
	await page.setContent(
		`<body style="margin:0;background:${white ? '#fff' : 'transparent'};display:grid;place-items:center;width:${size}px;height:${size}px">` +
			`<div style="width:${inner}px;height:${inner}px">${svg.replace('<svg ', '<svg width="100%" height="100%" ')}</div></body>`
	);
	await page.screenshot({ path: out(name), omitBackground: !white });
}
await browser.close();
