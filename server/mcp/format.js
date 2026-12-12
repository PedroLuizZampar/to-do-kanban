'use strict';

const { marked } = require('marked');

// Cores de etiqueta do Trello -> hex (aceita também hex direto)
const TRELLO_COLORS = {
	green: '#4BCE97', green_dark: '#1F845A', green_light: '#BAF3DB',
	yellow: '#F5CD47', yellow_dark: '#946F00', yellow_light: '#F8E6A0',
	orange: '#FEA362', orange_dark: '#C25100', orange_light: '#FEDEC8',
	red: '#F87168', red_dark: '#C9372C', red_light: '#FFD5D2',
	purple: '#9F8FEF', purple_dark: '#6E5DC6', purple_light: '#DFD8FD',
	blue: '#579DFF', blue_dark: '#0C66E4', blue_light: '#CCE0FF',
	sky: '#6CC3E0', sky_dark: '#227D9B', sky_light: '#C6EDFB',
	lime: '#94C748', lime_dark: '#5B7F24', lime_light: '#D3F1A7',
	pink: '#E774BB', pink_dark: '#AE4787', pink_light: '#FDD0EC',
	black: '#8590A2', black_dark: '#626F86', black_light: '#DCDFE4',
};

const DEFAULT_COLORS = ['#3B82F6', '#F59E0B', '#6BB96A', '#FD5D5D', '#8B5CF6', '#06B6D4', '#EC4899', '#64748B'];

function normalizeColor(color, fallbackIndex = 0) {
	if (typeof color === 'string') {
		const c = color.trim();
		if (/^#[0-9a-f]{6}$/i.test(c)) return c.toUpperCase();
		if (/^#[0-9a-f]{3}$/i.test(c)) return ('#' + c.slice(1).split('').map((x) => x + x).join('')).toUpperCase();
		const key = c.toLowerCase().replace(/[\s-]+/g, '_');
		if (TRELLO_COLORS[key]) return TRELLO_COLORS[key];
	}
	return DEFAULT_COLORS[Math.abs(fallbackIndex) % DEFAULT_COLORS.length];
}

function escapeHtml(s) {
	return String(s)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

// A descrição das tarefas é HTML (editor rico do frontend).
function toHtml(text, format = 'markdown') {
	if (text == null) return null;
	const s = String(text);
	if (!s.trim()) return null;
	if (format === 'html') return s;
	if (format === 'text') return escapeHtml(s).replace(/\r?\n/g, '<br>');
	return marked.parse(s, { gfm: true, breaks: true, async: false }).trim();
}

// Converte o HTML da descrição em texto legível para a IA.
function htmlToText(html) {
	if (!html) return '';
	return String(html)
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre)>/gi, '\n')
		.replace(/<li[^>]*>/gi, '- ')
		.replace(/<[^>]+>/g, '')
		.replace(/&nbsp;/g, ' ')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&amp;/g, '&')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

function toDate(value) {
	if (value == null || value === '') return null;
	const d = new Date(value);
	if (Number.isNaN(d.getTime())) {
		const err = new Error(`Data inválida: "${value}". Use ISO 8601, ex.: 2026-12-31T18:00:00-03:00`);
		err.expose = true;
		throw err;
	}
	return d.toISOString();
}

module.exports = { normalizeColor, toHtml, htmlToText, escapeHtml, toDate, TRELLO_COLORS };
