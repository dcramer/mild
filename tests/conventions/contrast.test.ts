import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// The theme's contrast, from web/src/index.css. On a dark page the lines and fills are what went faint first: a field's
// edge at 1.9:1, a selected row at 1.13:1. Ratios are WCAG's, a mix of the ink drawn over the colour beneath it.

const CSS = readFileSync(new URL('../../web/src/index.css', import.meta.url), 'utf8');

function token(name: string): string {
  const found = new RegExp(`\\n\\s*--${name}:\\s*([^;]+);`).exec(CSS);
  if (!found?.[1]) throw new Error(`--${name} is not in index.css`);
  return found[1].trim();
}

type Rgb = readonly [number, number, number];

const hex = (value: string): Rgb => {
  const n = Number.parseInt(value.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

/** A token: a hex colour, or the foreground mixed with transparent (a line or fill), drawn over `under`. */
function colour(name: string, under: Rgb): Rgb {
  const value = token(name);
  if (value.startsWith('#')) return hex(value);
  const mixed = /var\(--foreground\) (\d+)%, transparent/.exec(value);
  if (!mixed?.[1]) throw new Error(`--${name} is neither a colour nor the foreground thinned: ${value}`);
  const strength = Number(mixed[1]) / 100;
  const ink = hex(token('foreground'));
  return [0, 1, 2].map((i) => ink[i]! * strength + under[i]! * (1 - strength)) as unknown as Rgb;
}

const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const page = hex(token('background'));

test('every ink reads at 4.5:1 on every surface it is drawn on, rows the reader is on included', () => {
  for (const under of ['background', 'rail', 'card', 'popover', 'row', 'row-strong']) {
    const surface = colour(under, page);
    for (const ink of ['foreground', 'supporting', 'faint']) expect(ratio(colour(ink, surface), surface), `--${ink} on --${under}`).toBeGreaterThanOrEqual(4.5);
  }
});

test("a field's edge stands at 3:1 against the page, as WCAG asks of a control's boundary", () => {
  expect(ratio(colour('frame', page), page)).toBeGreaterThanOrEqual(3);
});

test('the row the reader is on, a selected one, and a control are each a step apart that can be seen', () => {
  const row = colour('row', page);
  const rowStrong = colour('row-strong', page);
  const fill = colour('fill', page);
  expect(ratio(row, page)).toBeGreaterThanOrEqual(1.2);
  expect(ratio(rowStrong, row)).toBeGreaterThanOrEqual(1.1);
  expect(ratio(fill, row)).toBeGreaterThanOrEqual(1.1);
});
