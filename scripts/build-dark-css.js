#!/usr/bin/env node
// Gera client/css/dark.css a partir das folhas de estilo claras:
// cada declaração de cor clara recebe uma versão escura sob [data-theme="dark"].
// Rode depois de mudar cores nos CSS: `npm run build:dark`
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'client', 'css');
const SOURCES = ['style.css', 'auth.css', 'text-editor.css', 'mobile.css', 'pages.css'];
const OUT = path.join(ROOT, 'dark.css');
const MANUAL = path.join(ROOT, 'dark.manual.css');

const P = {
	bg: '#0b1120', bg2: '#0e1526', surface: '#151d2e', surface2: '#1a2436', hover: '#222d42',
	chip: '#25304a', border: '#2a3548', border2: '#3a475e', text: '#e5e7eb', muted: '#94a3b8', faint: '#64748b',
};

const norm = (c) => c.toLowerCase().replace(/\s+/g, '');

// Cores de fundo / superfícies
const BG = {
	'#fff': P.surface, '#ffffff': P.surface, 'white': P.surface, 'rgba(255,255,255,1)': P.surface,
	'#f7f8fb': P.bg, '#eef2f7': P.bg2,
	'#f9fafb': P.surface2, '#f8fafc': P.surface2, '#fafbfc': P.surface2, '#f8f9fa': P.surface2, '#fafbff': P.surface2,
	'#f3f6fb': P.hover, '#f1f5f9': P.hover, '#eef4ff': '#1e2b48', '#e8eef7': P.chip, '#f0f7ff': '#1a2a47', '#f8fbff': '#1a2a47', '#f0f3f7': P.bg,
	'#eef2ff': P.chip, '#e5e7eb': P.hover, '#e9ecef': P.hover, '#dee2e6': P.border, '#e2e8f0': P.hover, '#e2e2e2': P.hover,
	'#d4dbe4': P.border2, '#cbd5e1': P.border2, '#c7d2fe': '#312e81',
	'#ecfdf5': '#052e1f', '#fffbeb': '#33260a', '#fef2f2': '#3a1010', '#fee2e2': '#3a1010',
	'rgba(247,248,251,0)': 'rgba(11,17,32,0)', 'rgba(248,250,252,.8)': 'rgba(26,36,54,.8)',
};
// Cores de texto
const FG = {
	'#0f172a': P.text, '#111827': P.text, '#111': P.text, '#000': P.text, '#000000': P.text, 'black': P.text,
	'#212529': P.text, '#333': P.text, '#1e293b': P.text, '#2c3e50': P.text, '#34495e': P.text, '#334155': P.text,
	'#495057': P.muted, '#475569': P.muted, '#64748b': P.muted, '#666': P.muted, '#6c757d': P.muted, '#5b6472': P.muted,
	'#9aa3b2': P.faint, '#adb5bd': P.faint, '#1e3a8a': '#c7d2fe',
	'#065f46': '#6ee7b7', '#92400e': '#fcd34d', '#991b1b': '#fca5a5',
};
// Bordas
const BORDER = {
	'#e5e7eb': P.border, '#e9ecef': P.border, '#dee2e6': P.border, '#e2e8f0': P.border, '#f1f5f9': P.border,
	'#cbd5e1': P.border2, '#d4dbe4': P.border2, '#bbb': P.border2, '#adb5bd': P.border2,
	'#fff': P.surface, '#ffffff': P.surface, 'white': P.surface, '#f0f3f7': P.bg,
	'#a7f3d0': '#065f46', '#fde68a': '#854d0e', '#fecaca': '#7f1d1d', '#1e3a8a': '#6366f1',
};

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\bwhite\b|\bblack\b/g;

function mapValue(prop, value) {
	let table = null;
	if (/^(background|background-color)$/.test(prop)) table = BG;
	else if (prop === 'color' || prop === 'caret-color') table = FG;
	else if (/^(border|border-(top|right|bottom|left)|border(-[a-z]+)?-color|outline|outline-color)$/.test(prop)) table = BORDER;
	else if (prop === 'box-shadow') {
		// sombras com anel branco (ex.: avatares sobrepostos) passam a usar a cor da superfície
		table = { '#fff': P.surface, 'white': P.surface, '#ffffff': P.surface };
	} else return null;
	let changed = false;
	const out = value.replace(COLOR_RE, (m) => {
		const r = table[norm(m)];
		if (r && norm(r) !== norm(m)) { changed = true; return r; }
		// rgba branco translúcido em fundos (barras com blur)
		if (table === BG) {
			const mm = norm(m).match(/^rgba\(255,255,255,([\d.]+)\)$/);
			if (mm) { changed = true; return `rgba(21,29,46,${mm[1]})`; }
		}
		return m;
	});
	return changed ? out : null;
}

function prefixSelector(sel) {
	return sel.split(',').map((s) => {
		s = s.trim();
		if (!s) return s;
		if (/^:root\b/.test(s)) return null;
		if (/^html\b/.test(s)) return s.replace(/^html/, 'html[data-theme="dark"]');
		return `[data-theme="dark"] ${s}`;
	}).filter(Boolean).join(',\n');
}

// Parser simples: regras e blocos @media/@supports (um nível)
function parse(css) {
	css = css.replace(/\/\*[\s\S]*?\*\//g, '');
	const out = [];
	let i = 0;
	function readBlock(start) {
		let depth = 0;
		for (let j = start; j < css.length; j++) {
			if (css[j] === '{') depth++;
			else if (css[j] === '}') { depth--; if (depth === 0) return j; }
		}
		return css.length;
	}
	function walk(text, media) {
		let k = 0;
		while (k < text.length) {
			const open = text.indexOf('{', k);
			if (open === -1) break;
			const head = text.slice(k, open).trim();
			let depth = 0; let end = open;
			for (let j = open; j < text.length; j++) {
				if (text[j] === '{') depth++;
				else if (text[j] === '}') { depth--; if (depth === 0) { end = j; break; } }
			}
			const body = text.slice(open + 1, end);
			if (head.startsWith('@media') || head.startsWith('@supports')) walk(body, head);
			else if (!head.startsWith('@')) out.push({ media, selector: head, body });
			k = end + 1;
		}
	}
	walk(css, null);
	void i; void readBlock;
	return out;
}

let result = '/* ARQUIVO GERADO por scripts/build-dark-css.js — não edite à mão.\n   Ajustes finos vão em dark.manual.css (anexado ao final). */\n\n';
result += `:root[data-theme="dark"] {\n\tcolor-scheme: dark;\n\t--bg: ${P.bg};\n\t--fg: ${P.text};\n\t--muted: ${P.muted};\n\t--surface: ${P.surface};\n\t--border: ${P.border};\n\t--shadow: 0 8px 24px rgba(0, 0, 0, .35);\n}\n\n`;

for (const file of SOURCES) {
	const rules = parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
	const byMedia = new Map();
	for (const r of rules) {
		const decls = [];
		r.body.split(';').forEach((d) => {
			const idx = d.indexOf(':');
			if (idx === -1) return;
			const prop = d.slice(0, idx).trim().toLowerCase();
			let value = d.slice(idx + 1).trim();
			const important = /!important/.test(value);
			value = value.replace(/\s*!important\s*/, '');
			const mapped = mapValue(prop, value);
			if (mapped) decls.push(`\t${prop}: ${mapped}${important ? ' !important' : ''};`);
		});
		if (!decls.length) continue;
		const sel = prefixSelector(r.selector);
		if (!sel) continue;
		const key = r.media || '';
		if (!byMedia.has(key)) byMedia.set(key, []);
		byMedia.get(key).push(`${sel} {\n${decls.join('\n')}\n}`);
	}
	result += `/* ---- ${file} ---- */\n`;
	for (const [media, blocks] of byMedia) {
		if (!media) result += blocks.join('\n') + '\n';
		else result += `${media} {\n${blocks.join('\n')}\n}\n`;
	}
	result += '\n';
}

if (fs.existsSync(MANUAL)) result += '/* ---- dark.manual.css ---- */\n' + fs.readFileSync(MANUAL, 'utf8');
fs.writeFileSync(OUT, result);
console.log('dark.css gerado:', result.split('\n').length, 'linhas');
