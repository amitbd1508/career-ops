import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../lib/walk-tree.mjs";

// Status colors are design tokens (src/app/tokens.css): components use
// `text-success-text`, `bg-warning/10`, … and never a raw palette class.
// These tests read the token values straight from tokens.css.
const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = join(WEB, "src");
const TOKENS = readFileSync(join(SRC, "app", "tokens.css"), "utf8");

// Text token -> the mode-invariant hue its chips are tinted with.
const STATUS_TEXT = {
  "success-text": "success",
  "success-text-emphasis": "success",
  "warning-text": "warning",
  "warning-text-emphasis": "warning",
  "danger-text": "danger",
  "danger-text-emphasis": "danger",
  "info-text": "info",
  "error-text": "error",
};

const RAW_PALETTE_CLASS =
  /(?<![\w-])(?:[a-z-]+:)*(?:text|bg|border(?:-[lrtbxy])?|ring|fill|stroke|decoration|outline|divide|from|via|to|accent|caret)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}(?![\w-])/g;

function oklchToSrgb(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((c) => {
    const v = Math.min(1, Math.max(0, c));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  });
}

function block(selector) {
  // `.dark` sits inside `@media screen` so print stays on the light palette.
  const m = TOKENS.match(new RegExp(`^\\s*${selector.replace(".", "\\.")} \\{([^}]*)\\}`, "m"));
  assert.ok(m, `tokens.css has a ${selector} block`);
  return m[1];
}

function parseColor(value, where) {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16) / 255);
  const ok = value.match(/^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/);
  assert.ok(ok, `${where} is a hex or oklch() color, got ${value}`);
  return oklchToSrgb(Number(ok[1]) / 100, Number(ok[2]), Number(ok[3]));
}

function runtimeVar(selector, name) {
  const m = block(selector).match(new RegExp(`--${name}:\\s*([^;]+);`));
  assert.ok(m, `tokens.css declares --${name} under ${selector}`);
  return parseColor(m[1].trim(), `--${name} (${selector})`);
}

function hue(name) {
  const m = TOKENS.match(new RegExp(`--color-${name}:\\s*([^;]+);`));
  assert.ok(m, `tokens.css declares --color-${name}`);
  return parseColor(m[1].trim(), `--color-${name}`);
}

const over = (fg, alpha, bg) => fg.map((c, i) => c * alpha + bg[i] * (1 - alpha));

function luminance(rgb) {
  const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("components use status tokens, not raw Tailwind palette classes", () => {
  const raw = [];
  for (const file of listTree(SRC, { match: /\.(tsx?|jsx?|mjs)$/ })) {
    readFileSync(file, "utf8").split("\n").forEach((text, i) => {
      for (const [cls] of text.matchAll(RAW_PALETTE_CLASS)) raw.push(`${relative(WEB, file)}:${i + 1} ${cls}`);
    });
  }
  assert.deepEqual(raw, [], "add or reuse a token in src/app/tokens.css instead");
});

test("every status text token is wired into the Tailwind theme", () => {
  for (const name of Object.keys(STATUS_TEXT)) {
    assert.match(TOKENS, new RegExp(`--color-${name}:\\s*var\\(--${name}\\)`), `--color-${name} -> var(--${name})`);
  }
});

test("light-mode status text reaches 4.5:1 on the page and on its own tinted chip", () => {
  const bg = runtimeVar(":root", "bg");
  const failures = [];
  for (const [name, tint] of Object.entries(STATUS_TEXT)) {
    const fg = runtimeVar(":root", name);
    const surfaces = { page: bg, "tint/15": over(hue(tint), 0.15, bg), "tint/10": over(hue(tint), 0.1, bg) };
    for (const [where, surface] of Object.entries(surfaces)) {
      const ratio = contrast(fg, surface);
      if (ratio < 4.5) failures.push(`${name} on ${where}: ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("dark-mode status text reaches 4.5:1 on the dark page, surface and tinted chip", () => {
  const bg = runtimeVar(".dark", "bg");
  const failures = [];
  for (const [name, tint] of Object.entries(STATUS_TEXT)) {
    const fg = runtimeVar(".dark", name);
    const surfaces = { page: bg, surface: runtimeVar(".dark", "surface"), "tint/15": over(hue(tint), 0.15, bg) };
    for (const [where, surface] of Object.entries(surfaces)) {
      const ratio = contrast(fg, surface);
      if (ratio < 4.5) failures.push(`${name} on dark ${where}: ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});
