/* Service worker do Kanban (PWA)
 * - Páginas e arquivos do app: rede primeiro, cache como reserva (sempre atualizado, funciona offline)
 * - Fontes/ícones de CDN: cache primeiro
 * - /api e /uploads: nunca passam pelo cache (dados sempre frescos e privados)
 */
const VERSION = 'v3';
const CACHE = `kanban-${VERSION}`;
const SHELL = [
	'/',
	'/index.html',
	'/login.html',
	'/register.html',
	'/profile.html',
	'/offline.html',
	'/css/style.css',
	'/css/auth.css',
	'/css/text-editor.css',
	'/css/mobile.css',
	'/css/pages.css',
	'/css/dark.css',
	'/js/auth.js',
	'/js/utils.js',
	'/js/modals.js',
	'/js/kanban.js',
	'/js/app.js',
	'/js/user-menu.js',
	'/js/mobile.js',
	'/js/pwa.js',
	'/js/theme.js',
	'/favicon.svg',
	'/manifest.webmanifest',
	'/icons/icon-192.png',
	'/icons/icon-512.png',
	'/icons/apple-touch-icon.png',
];
const CDN_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com'];

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches.open(CACHE)
			.then((cache) => Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => null))))
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches.keys()
			.then((keys) => Promise.all(keys.filter((k) => k.startsWith('kanban-') && k !== CACHE).map((k) => caches.delete(k))))
			.then(() => self.clients.claim())
	);
});

async function networkFirst(request) {
	const cache = await caches.open(CACHE);
	try {
		const response = await fetch(request);
		if (response && response.ok) cache.put(request, response.clone());
		return response;
	} catch (err) {
		const cached = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
		if (cached) return cached;
		if (request.mode === 'navigate') {
			const offline = await cache.match('/offline.html');
			if (offline) return offline;
		}
		throw err;
	}
}

async function cacheFirst(request) {
	const cache = await caches.open(CACHE);
	const cached = await cache.match(request);
	if (cached) return cached;
	const response = await fetch(request);
	if (response && (response.ok || response.type === 'opaque')) cache.put(request, response.clone());
	return response;
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);

	if (url.origin === self.location.origin) {
		if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) return;
		event.respondWith(networkFirst(request));
		return;
	}
	if (CDN_HOSTS.includes(url.hostname)) {
		event.respondWith(cacheFirst(request));
	}
});

self.addEventListener('message', (event) => {
	if (event.data === 'skipWaiting') self.skipWaiting();
});
