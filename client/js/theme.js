// Tema claro/escuro. Carregado no <head> (antes do CSS) para não piscar a tela clara.
// Preferência salva em localStorage: 'light' | 'dark' | 'system' (padrão).
(function () {
	var KEY = 'theme';
	var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
	function pref() { try { return localStorage.getItem(KEY) || 'system'; } catch (e) { return 'system'; } }
	function resolved(p) { p = p || pref(); return p === 'system' ? (mq && mq.matches ? 'dark' : 'light') : p; }
	function apply() {
		var t = resolved();
		document.documentElement.setAttribute('data-theme', t);
		// Mesma cor das barras do app (topo e barra inferior), nunca roxo
		var color = t === 'dark' ? '#151d2e' : '#ffffff';
		var metas = document.querySelectorAll('meta[name="theme-color"]');
		for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', color);
		document.dispatchEvent(new CustomEvent('themechange', { detail: { theme: t, preference: pref() } }));
	}
	function set(p) { try { localStorage.setItem(KEY, p); } catch (e) {} apply(); }
	function toggle() { set(resolved() === 'dark' ? 'light' : 'dark'); }
	if (mq && mq.addEventListener) mq.addEventListener('change', function () { if (pref() === 'system') apply(); });
	window.addEventListener('storage', function (e) { if (e.key === KEY) apply(); });
	document.addEventListener('DOMContentLoaded', apply);
	window.$theme = { get: function () { return resolved(); }, preference: pref, set: set, toggle: toggle };
	apply();
})();
