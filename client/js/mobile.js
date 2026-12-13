// Experiência mobile: gaveta de quadros, abas de colunas, barra inferior,
// folhas de ações (bottom sheets), mover cartão sem arrastar e convite para instalar o app.
(function () {
	const mq = window.matchMedia('(max-width: 768px)');
	const isMobile = () => mq.matches;
	const $ = (sel, root = document) => root.querySelector(sel);
	const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

	document.addEventListener('DOMContentLoaded', () => {
		const board = $('#board');
		const tabs = $('#column-tabs');
		const sidebar = $('#sidebar');
		const boardsList = $('#boards-list');
		const drawerBackdrop = $('#drawer-backdrop');
		const sheet = $('#sheet');
		const sheetBackdrop = $('#sheet-backdrop');
		const modal = $('#modal');
		if (!board || !tabs) return;

		/* ---------------- Histórico: botão "voltar" do celular fecha a camada aberta ---------------- */
		const overlays = []; // pilha de nomes: 'drawer' | 'sheet' | 'modal' | 'search'
		let ignorePops = 0;
		function pushOverlay(name) {
			if (!isMobile()) return;
			overlays.push(name);
			try { history.pushState({ kanbanOverlay: name }, ''); } catch {}
		}
		function popOverlay(name) {
			const idx = overlays.lastIndexOf(name);
			if (idx === -1) return;
			overlays.splice(idx, 1);
			ignorePops++;
			try { history.back(); } catch { ignorePops--; }
		}
		window.addEventListener('popstate', () => {
			if (ignorePops > 0) { ignorePops--; return; }
			const top = overlays.pop();
			if (!top) return;
			if (top === 'sheet') closeSheet(true);
			else if (top === 'drawer') closeDrawer(true);
			else if (top === 'search') closeSearch(true);
			else if (top === 'modal' && typeof Modal !== 'undefined') {
				modalFromHistory = true;
				Modal.close();
				modalFromHistory = false;
				// Modal empilhado: ainda há um modal visível, então ele volta a ocupar o histórico
				if (!modal.classList.contains('hidden')) pushOverlay('modal');
			}
		});

		/* ---------------- Gaveta de quadros ---------------- */
		function openDrawer() {
			if (document.body.classList.contains('drawer-open')) return;
			document.body.classList.add('drawer-open');
			drawerBackdrop.classList.remove('hidden');
			$('.bn-item[data-action="boards"]')?.classList.add('active');
			pushOverlay('drawer');
		}
		function closeDrawer(fromHistory) {
			if (!document.body.classList.contains('drawer-open')) return;
			document.body.classList.remove('drawer-open');
			drawerBackdrop.classList.add('hidden');
			$('.bn-item[data-action="boards"]')?.classList.remove('active');
			if (!fromHistory) popOverlay('drawer');
		}
		$('#btn-close-drawer')?.addEventListener('click', () => closeDrawer());
		drawerBackdrop.addEventListener('click', () => closeDrawer());
		boardsList?.addEventListener('click', (e) => {
			if (!isMobile()) return;
			const item = e.target.closest('.board-item');
			if (item && !e.target.closest('.board-actions')) closeDrawer();
		});
		$('#btn-new-board')?.addEventListener('click', () => { if (isMobile()) closeDrawer(); });
		mq.addEventListener?.('change', () => { if (!isMobile()) { closeDrawer(); closeSheet(); closeSearch(); } });

		/* ---------------- Folha de ações (bottom sheet) ---------------- */
		function openSheet(title, items, opts = {}) {
			sheet.innerHTML = '';
			const head = el('div', { class: 'sheet-head' }, [
				el('div', { class: 'sheet-grabber', 'aria-hidden': 'true' }),
				el('h3', { class: 'sheet-title' }, title),
			]);
			if (opts.subtitle) head.append(el('p', { class: 'sheet-subtitle' }, opts.subtitle));
			const list = el('div', { class: 'sheet-list', role: 'menu' });
			items.forEach((it) => {
				if (it.separator) { list.append(el('div', { class: 'sheet-sep' })); return; }
				const btn = el('button', {
					type: 'button',
					role: 'menuitem',
					class: 'sheet-item' + (it.danger ? ' danger' : '') + (it.active ? ' active' : ''),
				}, [
					it.color
						? el('span', { class: 'sheet-dot', style: `background:${it.color}` })
						: el('span', { class: 'material-symbols-outlined', 'aria-hidden': 'true' }, it.icon || 'chevron_right'),
					el('span', { class: 'sheet-label' }, it.label),
					it.meta != null ? el('span', { class: 'sheet-meta' }, String(it.meta)) : '',
					it.active ? el('span', { class: 'material-symbols-outlined sheet-check', 'aria-hidden': 'true' }, 'check') : '',
				]);
				btn.addEventListener('click', async () => {
					if (!it.stay) closeSheet();
					try { await it.onClick?.(); } catch (err) { console.error(err); window.$modals?.toast?.show?.('Não foi possível concluir a ação.', { error: true }); }
				});
				list.append(btn);
			});
			sheet.append(head, list);
			const wasOpen = !sheet.classList.contains('hidden');
			sheet.classList.remove('hidden');
			sheetBackdrop.classList.remove('hidden');
			if (!wasOpen) pushOverlay('sheet');
		}
		function closeSheet(fromHistory) {
			if (sheet.classList.contains('hidden')) return;
			sheet.classList.add('hidden');
			sheetBackdrop.classList.add('hidden');
			if (!fromHistory) popOverlay('sheet');
		}
		sheetBackdrop.addEventListener('click', () => closeSheet());

		/* ---------------- Modais entram no histórico (voltar fecha o modal) ---------------- */
		let modalFromHistory = false;
		new MutationObserver(() => {
			const visible = !modal.classList.contains('hidden');
			const tracked = overlays.includes('modal');
			if (visible && !tracked) pushOverlay('modal');
			else if (!visible && tracked && !modalFromHistory) popOverlay('modal');
		}).observe(modal, { attributes: true, attributeFilter: ['class'] });

		/* ---------------- Busca ---------------- */
		const searchInput = $('#global-search');
		function openSearch() {
			if (document.body.classList.contains('search-open')) { searchInput?.focus(); return; }
			document.body.classList.add('search-open');
			pushOverlay('search');
			setTimeout(() => searchInput?.focus(), 30);
		}
		function closeSearch(fromHistory) {
			if (!document.body.classList.contains('search-open')) return;
			document.body.classList.remove('search-open');
			searchInput?.blur();
			if (!fromHistory) popOverlay('search');
		}
		searchInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchInput.blur(); });
		searchInput?.addEventListener('blur', () => {
			setTimeout(() => { if (isMobile() && !searchInput.value && document.activeElement !== searchInput) closeSearch(); }, 150);
		});
		$('#global-search-clear')?.addEventListener('click', () => { if (isMobile()) setTimeout(() => searchInput?.focus(), 0); });

		/* ---------------- Título do quadro (troca de quadro fica na aba "Quadros") ---------------- */
		const titleBtn = $('#mobile-board-title');
		function boardItems() {
			return $$('.board-item', boardsList).map((it) => ({
				id: Number(it.dataset.boardId),
				name: it.querySelector('.board-name')?.textContent || 'Quadro',
				color: it.style.getPropertyValue('--board-color') || '',
				active: it.classList.contains('active'),
				el: it,
			}));
		}
		function syncBoardTitle() {
			const cur = boardItems().find((b) => b.active);
			$('.mobile-board-name', titleBtn).textContent = cur ? cur.name : 'Kanban';
			$('.mobile-board-dot', titleBtn).style.background = cur?.color || 'var(--accent)';
			document.title = cur ? `${cur.name} · Kanban` : 'Kanban de Tarefas';
		}
		if (boardsList) new MutationObserver(syncBoardTitle).observe(boardsList, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });

		/* ---------------- Abas de colunas + rolagem por coluna ---------------- */
		let activeColId = null;
		const storeKey = () => `mobile:col:${window.$utils?.getBoardId?.() || 0}`;
		const columns = () => $$('.column[data-category-id]', board);

		function scrollToColumn(col, smooth) {
			if (!col) return;
			const left = col.offsetLeft - (board.clientWidth - col.offsetWidth) / 2;
			board.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
		}
		function setActive(id, persist = true) {
			activeColId = id;
			$$('.col-tab', tabs).forEach((t) => {
				const on = Number(t.dataset.colId) === id;
				t.classList.toggle('active', on);
				t.setAttribute('aria-selected', on ? 'true' : 'false');
				if (on) {
					const tl = t.offsetLeft - (tabs.clientWidth - t.offsetWidth) / 2;
					tabs.scrollTo({ left: Math.max(0, tl), behavior: 'smooth' });
				}
			});
			if (persist && id) try { sessionStorage.setItem(storeKey(), String(id)); } catch {}
		}
		function detectActive() {
			const cols = columns();
			if (!cols.length) return;
			const center = board.scrollLeft + board.clientWidth / 2;
			let best = cols[0]; let bestDist = Infinity;
			cols.forEach((c) => {
				const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - center);
				if (d < bestDist) { bestDist = d; best = c; }
			});
			const id = Number(best.dataset.categoryId);
			if (id !== activeColId) setActive(id);
		}
		let scrollRaf = 0;
		board.addEventListener('scroll', () => {
			if (!isMobile()) return;
			cancelAnimationFrame(scrollRaf);
			scrollRaf = requestAnimationFrame(detectActive);
		}, { passive: true });

		function buildTabs() {
			const cols = columns();
			tabs.innerHTML = '';
			tabs.setAttribute('role', 'tablist');
			cols.forEach((c) => {
				const id = Number(c.dataset.categoryId);
				const color = c.style.getPropertyValue('--col') || 'var(--accent)';
				const count = $$('.card', c).length;
				const tab = el('button', { type: 'button', class: 'col-tab', role: 'tab', 'data-col-id': String(id) }, [
					el('span', { class: 'col-tab-dot', style: `background:${color}` }),
					el('span', { class: 'col-tab-name' }, c.querySelector('.column-title')?.textContent || 'Coluna'),
					el('span', { class: 'col-tab-count' }, String(count)),
				]);
				tab.addEventListener('click', () => { setActive(id); scrollToColumn(c, true); });
				tabs.append(tab);
			});
			if (window.$utils?.getBoardId?.()) {
				const add = el('button', { type: 'button', class: 'col-tab col-tab-add', 'aria-label': 'Nova coluna' }, [
					el('span', { class: 'material-symbols-outlined', 'aria-hidden': 'true' }, 'add'),
					el('span', {}, 'Coluna'),
				]);
				add.addEventListener('click', () => $('#btn-new-category')?.click());
				tabs.append(add);
			}
			tabs.classList.toggle('is-empty', !cols.length);

			// Mantém a coluna em que o usuário estava (o quadro é redesenhado a cada alteração)
			let target = null;
			const saved = activeColId || Number(sessionStorage.getItem(storeKey()) || 0);
			if (saved) target = cols.find((c) => Number(c.dataset.categoryId) === saved);
			if (!target) target = cols[0];
			if (target) {
				if (isMobile()) scrollToColumn(target, false);
				setActive(Number(target.dataset.categoryId), false);
			} else {
				activeColId = null;
			}
		}
		let lastBoardId = window.$utils?.getBoardId?.();
		new MutationObserver(() => {
			const bid = window.$utils?.getBoardId?.();
			if (bid !== lastBoardId) { lastBoardId = bid; activeColId = null; }
			buildTabs();
			maybeRunStartAction();
		}).observe(board, { childList: true });

		/* ---------------- Cartões: toque abre; botão ⋮ abre as ações (sem arrastar no celular) ---------------- */
		board.addEventListener('click', (e) => {
			const menuBtn = e.target.closest('.btn-card-menu');
			if (menuBtn) {
				e.stopPropagation();
				openCardMenu(menuBtn.closest('.card'));
				return;
			}
			const card = e.target.closest('.card');
			if (!card || e.target.closest('button, a, input, .avatar-mini')) return;
			card.querySelector('.btn-edit')?.click();
		});

		// Tarefas da coluna na ordem salva (posição), independente de filtros visuais
		function columnTasks(catId) {
			const tasks = window.$board?._debugState?.().tasks || [];
			return tasks.filter((t) => t.category_id === catId).sort((a, b) => (a.position - b.position) || (a.id - b.id));
		}

		async function moveTask(taskId, toCategoryId, toPosition, message) {
			try {
				await api.post(`/api/tasks/${taskId}/move`, { toCategoryId, toPosition });
				await window.$board.load();
				if (message) window.$modals?.toast?.show?.(message);
			} catch (err) {
				console.error(err);
				window.$modals?.toast?.show?.('Não foi possível mover a tarefa.', { error: true });
			}
		}

		function openCardMenu(card) {
			const taskId = Number(card?.dataset.taskId);
			if (!taskId) return;
			const catId = Number(card.closest('.column')?.dataset.categoryId);
			const title = card.querySelector('.card-title')?.textContent || 'Tarefa';
			const list = columnTasks(catId);
			const idx = list.findIndex((t) => t.id === taskId); // 0-based
			const n = list.length;
			const pos = idx + 1;
			const items = [{ icon: 'edit', label: 'Abrir e editar', onClick: () => card.querySelector('.btn-edit')?.click() }];
			if (n > 1 && idx > -1) {
				items.push({ separator: true });
				if (idx > 0) items.push({ icon: 'arrow_upward', label: 'Subir uma posição', meta: `${pos}º → ${pos - 1}º`, onClick: () => moveTask(taskId, catId, pos - 1) });
				if (idx < n - 1) items.push({ icon: 'arrow_downward', label: 'Descer uma posição', meta: `${pos}º → ${pos + 1}º`, onClick: () => moveTask(taskId, catId, pos + 1) });
				if (idx > 1) items.push({ icon: 'vertical_align_top', label: 'Mover para o topo', onClick: () => moveTask(taskId, catId, 1, 'Movida para o topo') });
				if (idx < n - 2) items.push({ icon: 'vertical_align_bottom', label: 'Mover para o fim', onClick: () => moveTask(taskId, catId, n, 'Movida para o fim') });
			}
			if (columns().length > 1) {
				items.push({ separator: true });
				items.push({ icon: 'swap_horiz', label: 'Mover para outra coluna', stay: true, onClick: () => openMoveSheet(card) });
			}
			items.push({ separator: true });
			items.push({ icon: 'delete', label: 'Excluir tarefa', danger: true, onClick: () => card.querySelector('.btn-delete')?.click() });
			openSheet(title, items, { subtitle: n > 1 && idx > -1 ? `Posição ${pos} de ${n} nesta coluna` : '' });
		}

		function openMoveSheet(card) {
			const taskId = Number(card?.dataset.taskId);
			if (!taskId) return;
			const fromId = Number(card.closest('.column')?.dataset.categoryId);
			const title = card.querySelector('.card-title')?.textContent || 'Tarefa';
			const items = columns().map((c) => {
				const id = Number(c.dataset.categoryId);
				const name = c.querySelector('.column-title')?.textContent || 'Coluna';
				return {
					label: name,
					color: c.style.getPropertyValue('--col') || 'var(--accent)',
					meta: columnTasks(id).length,
					active: id === fromId,
					onClick: () => { if (id !== fromId) return moveTask(taskId, id, columnTasks(id).length + 1, `Movida para "${name}"`); },
				};
			});
			openSheet('Mover para…', items, { subtitle: title });
		}

		/* ---------------- Barra inferior ---------------- */
		async function newTask() {
			if (!window.$utils?.getBoardId?.()) { window.$modals?.toast?.show?.('Crie um quadro primeiro.'); openDrawer(); return; }
			const cols = columns();
			if (!cols.length) { window.$modals?.toast?.show?.('Crie uma coluna primeiro.'); $('#btn-new-category')?.click(); return; }
			const catId = activeColId || Number(cols[0].dataset.categoryId);
			Modal.open(await taskForm({ category_id: catId }));
		}
		function moreSheet() {
			const items = [
				{ icon: 'sell', label: 'Tags', onClick: () => $('#btn-new-tag')?.click() },
				{ icon: 'view_agenda', label: 'Templates', onClick: () => $('#btn-templates')?.click() },
				{ icon: 'person_add', label: 'Compartilhar quadro', onClick: () => $('#btn-share')?.click() },
				{ icon: 'refresh', label: 'Atualizar', onClick: () => document.dispatchEvent(new CustomEvent('refreshBoard')) },
				{ separator: true },
			];
			if (window.$pwa && !window.$pwa.isStandalone()) {
				items.push({ icon: 'install_mobile', label: 'Instalar aplicativo', onClick: () => window.$pwa.install() });
			}
			items.push(
				{ icon: 'help', label: 'Ajuda', onClick: () => $('#btn-help')?.click() },
			);
			openSheet('Mais opções', items);
		}
		$('#bottom-nav')?.addEventListener('click', (e) => {
			const btn = e.target.closest('[data-action]');
			if (!btn) return;
			const a = btn.dataset.action;
			if (a === 'boards') openDrawer();
			else if (a === 'search') openSearch();
			else if (a === 'new-task') newTask();
			else if (a === 'inbox') $('#btn-inbox')?.click();
			else if (a === 'more') moreSheet();
		});

		// Espelha o contador de convites na barra inferior
		const srcBadge = $('#inbox-badge');
		const dstBadge = $('#bottom-nav .bn-badge');
		function syncBadge() {
			if (!srcBadge || !dstBadge) return;
			const n = Number(srcBadge.textContent || 0);
			dstBadge.textContent = String(n);
			dstBadge.classList.toggle('hidden', !(n > 0 && srcBadge.style.display !== 'none'));
		}
		if (srcBadge) new MutationObserver(syncBadge).observe(srcBadge, { childList: true, characterData: true, subtree: true, attributes: true });

		/* ---------------- Atalho do app: /?action=new-task ---------------- */
		let startAction = new URLSearchParams(location.search).get('action');
		function maybeRunStartAction() {
			if (startAction !== 'new-task' || !columns().length) return;
			startAction = null;
			try { history.replaceState(history.state, '', location.pathname); } catch {}
			setTimeout(newTask, 50);
		}

		/* ---------------- Recarrega ao voltar para o app (sincroniza com outros aparelhos) ---------------- */
		let hiddenAt = 0;
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
			const modalOpen = !modal.classList.contains('hidden');
			if (hiddenAt && Date.now() - hiddenAt > 60_000 && !modalOpen && window.$auth?.isAuthenticated()) {
				document.dispatchEvent(new CustomEvent('refreshBoard'));
			}
		});

		/* ---------------- Convite para instalar o app ---------------- */
		function maybeShowInstallBanner() {
			const pwa = window.$pwa;
			if (!pwa || !isMobile() || pwa.isStandalone()) return;
			if (!(pwa.canPrompt() || pwa.isIOS())) return;
			const dismissed = Number(localStorage.getItem('pwa:bannerDismissed') || 0);
			if (dismissed && Date.now() - dismissed < 14 * 24 * 3600 * 1000) return;
			if ($('#install-banner')) return;
			const banner = el('div', { id: 'install-banner', class: 'install-banner', role: 'dialog', 'aria-label': 'Instalar aplicativo' }, [
				el('img', { src: '/icons/icon-192.png', alt: '' }),
				el('div', { class: 'ib-text' }, [el('strong', {}, 'Instale o Kanban'), el('span', {}, 'Acesso rápido, tela cheia e jeito de app.')]),
				el('button', { type: 'button', class: 'ib-install' }, 'Instalar'),
				el('button', { type: 'button', class: 'btn-ghost btn-icon ib-close', 'aria-label': 'Agora não' }, [el('span', { class: 'material-symbols-outlined', 'aria-hidden': 'true' }, 'close')]),
			]);
			const dismiss = () => { banner.remove(); try { localStorage.setItem('pwa:bannerDismissed', String(Date.now())); } catch {} };
			banner.querySelector('.ib-install').addEventListener('click', async () => { banner.remove(); await pwa.install(); });
			banner.querySelector('.ib-close').addEventListener('click', dismiss);
			document.body.append(banner);
		}
		window.$pwa?.onChange(() => {
			if (window.$pwa.isStandalone() || !window.$pwa.canPrompt()) { if (!window.$pwa.isIOS()) $('#install-banner')?.remove(); }
			setTimeout(maybeShowInstallBanner, 1500);
		});
		setTimeout(maybeShowInstallBanner, 2500);

		window.$mobile = { openSheet, closeSheet, openDrawer, closeDrawer, newTask };
	});
})();
