// PWA: registra o service worker e controla o convite de instalação do app
(function () {
	let deferredPrompt = null;
	const listeners = new Set();

	const isStandalone = () =>
		window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
	const isIOS = () =>
		/iphone|ipad|ipod/i.test(navigator.userAgent) ||
		(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

	function notify() { listeners.forEach((fn) => { try { fn(); } catch {} }); }

	window.addEventListener('beforeinstallprompt', (e) => {
		e.preventDefault();
		deferredPrompt = e;
		notify();
	});
	window.addEventListener('appinstalled', () => {
		deferredPrompt = null;
		try { localStorage.setItem('pwa:installed', '1'); } catch {}
		notify();
	});

	async function install() {
		if (deferredPrompt) {
			deferredPrompt.prompt();
			const choice = await deferredPrompt.userChoice.catch(() => null);
			deferredPrompt = null;
			notify();
			return choice && choice.outcome === 'accepted';
		}
		// iOS (Safari) e navegadores sem o prompt nativo: mostra instruções
		const ios = isIOS();
		const msg = ios
			? 'No Safari, toque em <b>Compartilhar</b> <span class="material-symbols-outlined" style="font-size:18px">ios_share</span> e depois em <b>Adicionar à Tela de Início</b>.'
			: 'Abra o menu do navegador <span class="material-symbols-outlined" style="font-size:18px">more_vert</span> e toque em <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.';
		if (typeof Modal !== 'undefined' && typeof el === 'function') {
			const root = el('div', { class: 'install-help' });
			root.append(el('h3', { class: 'card-title' }, 'Instalar o Kanban'));
			const p = el('p'); p.innerHTML = msg; root.append(p);
			root.append(el('footer', {}, [el('button', { onclick: () => Modal.close() }, 'Entendi')]));
			Modal.open(root);
		} else {
			alert(msg.replace(/<[^>]+>/g, ''));
		}
		return false;
	}

	window.$pwa = {
		isStandalone,
		isIOS,
		canPrompt: () => !!deferredPrompt,
		// Mostra a opção "Instalar" quando o app ainda não está instalado
		canInstall: () => !isStandalone() && (!!deferredPrompt || isIOS() || 'serviceWorker' in navigator),
		install,
		onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
	};

	if (isStandalone()) document.documentElement.classList.add('is-standalone');

	if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
		window.addEventListener('load', () => {
			navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('Service worker não registrado:', err));
		});
	}
})();
