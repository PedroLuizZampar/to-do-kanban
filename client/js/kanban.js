const Board = (() => {
	const board = document.getElementById('board');
	const tplColumn = document.getElementById('tpl-column');
	const tplCard = document.getElementById('tpl-card');
	// Tipo de arrasto atual: 'card' | 'column' | null
	let DND_KIND = null;

	// Bloqueio global: evita que o browser insira texto (ex.: 'null') em qualquer área
	try {
		const preventOnly = (e) => { e.preventDefault(); };
		document.addEventListener('dragenter', preventOnly, true);
		document.addEventListener('dragover', preventOnly, true);
		document.addEventListener('drop', preventOnly, true);
	} catch {}

	// Evita que o navegador insira texto ('null' etc.) ao soltar fora do board; dentro do board permitimos DnD
	try {
		const allowInside = (e) => { e.stopPropagation(); e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; };
		board.addEventListener('dragover', allowInside);
		board.addEventListener('drop', allowInside);
	} catch {}

	let state = { categories: [], tasks: [], tags: [], boardId: null };
	// Celular/tablet: sem arrastar (segurar o cartão), as ações ficam em botões
	const TOUCH_UI = () => window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;

	// Busca global (termo digitado no campo da topbar)
	let searchTerm = '';
	function setSearchTerm(v) {
		searchTerm = (v || '').trim().toLowerCase();
		// re-render rápido sem refetch
		render();
		persistFilters();
	}
	function getSearchTerm() { return searchTerm; }

	// Filtros por coluna (estrutura: { [categoryId]: { tags: Set<tagId>, sort: { field, dir }, due: { mode }, created: {mode?}, ... } })
	let columnFilters = {};
	function getFilters(catId) { return columnFilters[catId] || null; }
	function ensureFilters(catId) { if (!columnFilters[catId]) columnFilters[catId] = { tags: new Set(), sort: { field: 'position', dir: 'asc' }, due: { mode: 'any' } }; return columnFilters[catId]; }
	function clearFilters(catId) { delete columnFilters[catId]; persistFilters(); render(); }
	function clearAllFilters() { columnFilters = {}; persistFilters(); render(); }
	function persistFilters() {
		try {
			const boardId = window.$utils.getBoardId();
			if (!boardId) return;
			const data = { searchTerm, columnFilters: Object.fromEntries(Object.entries(columnFilters).map(([cid, f]) => [cid, { ...f, tags: Array.from(f.tags), members: f.members || [] }])) };
			localStorage.setItem(`board:filters:${boardId}`, JSON.stringify(data));
		} catch {}
	}
	function loadPersistedFilters() {
		try {
			const boardId = window.$utils.getBoardId();
			if (!boardId) return;
			const raw = localStorage.getItem(`board:filters:${boardId}`);
			if (!raw) return;
			const data = JSON.parse(raw);
			searchTerm = data.searchTerm || '';
			columnFilters = {};
			for (const [cid, f] of Object.entries(data.columnFilters || {})) {
				columnFilters[cid] = { ...f, tags: new Set(f.tags||[]), members: f.members || [] };
			}
		} catch {}
	}

	function findCategory(id) { return state.categories.find(c => c.id === id); }
	function tasksByCategory(id) {
		let list = state.tasks.filter(t => t.category_id === id);
		// Busca global
		if (searchTerm) {
			list = list.filter(t => {
				const txt = (t.title + ' ' + (t.description||'')).toLowerCase();
				if (txt.includes(searchTerm)) return true;
				// busca em tags
				return (t.tags || []).some(tag => (tag.name||'').toLowerCase().includes(searchTerm));
			});
		}
		// Filtros da coluna
		const f = getFilters(id);
		if (f) {
			// tags (todas as selecionadas devem estar presentes)
			if (f.tags && f.tags.size) {
				list = list.filter(task => {
					const names = new Set((task.tags||[]).map(t => t.id));
					for (const tg of f.tags) if (!names.has(tg)) return false;
					return true;
				});
			}
			// members (qualquer um dos selecionados deve estar atribuído) - f.members é array
			if (f.members && Array.isArray(f.members) && f.members.length) {
				const sel = new Set(f.members.map(Number));
				list = list.filter(task => {
					if (!task.assignees || !task.assignees.length) return false;
					for (const a of task.assignees) { if (sel.has(Number(a.id))) return true; }
					return false;
				});
			}
			// due filter
			if (f.due && f.due.mode && f.due.mode !== 'any') {
				const now = new Date();
				list = list.filter(task => {
					// Sem prazo: manter apenas tasks SEM due_at
					if (f.due.mode === 'no-due') return !task.due_at;
					if (!task.due_at) return false;
					const due = new Date(task.due_at);
					const dueDate = new Date(due.getFullYear(), due.getMonth(), due.getDate());
					const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
					if (f.due.mode === 'overdue') return now.getTime() > due.getTime();
					if (f.due.mode === 'today') return dueDate.getTime() === today.getTime();
					if (f.due.mode === 'thisWeek') {
						const day = today.getDay();
						const diffToMonday = (day + 6) % 7; // monday based
						const monday = new Date(today); monday.setDate(today.getDate() - diffToMonday);
						const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
						return dueDate >= monday && dueDate <= sunday;
					}
					return true;
				});
			}
			// Ordenação
			if (f.sort) {
				const { field, dir } = f.sort;
				list = list.slice().sort((a,b) => {
					let va, vb;
					if (field === 'title') { va = a.title?.toLowerCase()||''; vb = b.title?.toLowerCase()||''; }
					else if (field === 'due_at') { va = a.due_at ? new Date(a.due_at).getTime() : Infinity; vb = b.due_at ? new Date(b.due_at).getTime() : Infinity; }
					else if (field === 'created_at') { va = a.created_at ? new Date(a.created_at).getTime() : 0; vb = b.created_at ? new Date(b.created_at).getTime() : 0; }
					else { va = a.position || 0; vb = b.position || 0; }
					if (va < vb) return dir === 'asc' ? -1 : 1;
					if (va > vb) return dir === 'asc' ? 1 : -1;
					return 0;
				});
			} else {
				list = list.sort(sortByPosition);
			}
		} else {
			list = list.sort(sortByPosition);
		}
		return list;
	}

	function render() {
		board.innerHTML = '';
		// Se não há board selecionado, mostra mensagem e sai
		if (!window.$utils.getBoardId()) {
			board.append(el('div', { class: 'empty-board' }, 'Nenhum quadro selecionado. Crie um quadro para começar.'));
			return;
		}
		state.categories.sort(sortByPosition).forEach(cat => {
			const $col = tplColumn.content.firstElementChild.cloneNode(true);
			$col.dataset.categoryId = cat.id;
			$col.querySelector('.column-title').textContent = cat.name;
			if (cat.color) $col.style.setProperty('--col', cat.color);
			// Botão filtro: aplica classe active se houver filtros ativos
			const filterBtn = $col.querySelector('.btn-filter');
			if (filterBtn) {
				const f = getFilters(cat.id);
				const activeFiltersCount = (() => {
					if (!f) return 0;
					let c = 0;
					if (f.tags && f.tags.size) c += f.tags.size; // conta cada tag
					if (f.members && Array.isArray(f.members) && f.members.length) c += f.members.length; // NOVO: conta membros
					if (f.due && f.due.mode && f.due.mode!=='any') c += 1;
					if (f.sort && (f.sort.field !== 'position' || f.sort.dir !== 'asc')) c += 1;
					return c;
				})();
				if (activeFiltersCount) {
					filterBtn.classList.add('active');
					// Badge
					let badge = filterBtn.querySelector('.filter-badge');
					if (!badge) {
						badge = document.createElement('span');
						badge.className = 'filter-badge';
						filterBtn.append(badge);
					}
					badge.textContent = activeFiltersCount;
				}
				filterBtn.addEventListener('click', (e) => {
					e.stopPropagation();
					openFilterPopover(cat.id, filterBtn);
				});
			}
			const cards = $col.querySelector('.cards');
			cards.addEventListener('dragover', (e) => { e.stopPropagation(); e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; cards.classList.add('drag-over'); });
			cards.addEventListener('dragleave', () => cards.classList.remove('drag-over'));
			cards.addEventListener('drop', async (e) => {
				e.stopPropagation(); e.preventDefault();
				cards.classList.remove('drag-over');
				const taskId = Number(e.dataTransfer.getData('text/plain'));
				const afterId = getCardAfter(cards, e.clientY);
				const toPosition = afterId ? positionAfter(cards, afterId) : tasksByCategory(cat.id).length + 1;
				await api.post(`/api/tasks/${taskId}/move`, { toCategoryId: cat.id, toPosition });
				await load();
			});
			// Permitir soltar em qualquer área da coluna (fora de .cards): move para o final
			$col.addEventListener('dragover', (e) => { e.stopPropagation(); e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; });
			$col.addEventListener('drop', async (e) => {
				e.stopPropagation(); e.preventDefault();
				// Se o alvo já for .cards, deixa o handler de .cards cuidar
				if (e.target && e.target.closest && e.target.closest('.cards')) return;
				const taskId = Number(e.dataTransfer.getData('text/plain'));
				if (!taskId) return;
				const toPosition = tasksByCategory(cat.id).length + 1;
				await api.post(`/api/tasks/${taskId}/move`, { toCategoryId: cat.id, toPosition });
				await load();
			});
			$col.querySelector('.btn-edit').addEventListener('click', () => Modal.open(categoryForm(cat)));
			$col.querySelector('.btn-delete').addEventListener('click', async () => {
				const ok = await $modals.confirm({
					title: 'Excluir coluna',
					message: 'Excluir esta coluna também excluirá todas as tarefas nela. Esta ação não pode ser desfeita.',
					confirmText: 'Excluir',
					cancelText: 'Cancelar'
				});
				if (!ok) return;
				await api.del(`/api/categories/${cat.id}`);
				$modals.toast.show('Coluna excluída');
				await load();
			});
			$col.querySelector('.btn-add-card').addEventListener('click', async () => {
				Modal.open(await taskForm({ category_id: cat.id }));
			});

			// Ajusta cor do texto do botão com base na cor da coluna
			const btnAdd = $col.querySelector('.btn-add-card');
			const colColor = cat.color || getComputedStyle($col).getPropertyValue('--col');
			if (colColor) {
				const txtColor = window.$utils.getContrastTextColor(String(colColor).trim());
				btnAdd.style.color = txtColor;
			}
			// Evita inserção de texto ao soltar sobre o botão e trata como soltar ao final da coluna
			btnAdd.addEventListener('dragover', (e) => { e.stopPropagation(); e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; });
			btnAdd.addEventListener('drop', async (e) => {
				e.stopPropagation(); e.preventDefault();
				const taskId = Number(e.dataTransfer.getData('text/plain'));
				if (!taskId) return;
				const toPosition = tasksByCategory(cat.id).length + 1;
				await api.post(`/api/tasks/${taskId}/move`, { toCategoryId: cat.id, toPosition });
				await load();
			});

			tasksByCategory(cat.id).forEach(t => cards.append(renderCard(t)));
			board.append($col);
		});
		// Tile de nova coluna ao final
		const addTile =	el('button', { class: 'btn-add-column', onclick: () => Modal.open(categoryForm()) }, [
				el('span', { class: 'material-symbols-outlined', 'aria-hidden': 'true' }, 'add'),
				'Nova coluna'
			]);
		// Evitar qualquer drop sobre o tile de nova coluna
	addTile.addEventListener('dragover', (e) => { e.stopPropagation(); e.preventDefault(); });
	addTile.addEventListener('drop', (e) => { e.stopPropagation(); e.preventDefault(); });
		board.append(addTile);

		enableColumnDrag();
	}

	function renderCard(task) {
		const $card = tplCard.content.firstElementChild.cloneNode(true);
		$card.dataset.taskId = task.id;
		$card.querySelector('.card-title').textContent = task.title;
		// Badge de prazo
		if (task.due_at) {
			const due = new Date(task.due_at);
			const now = new Date();
			const badge = document.createElement('div');
			badge.className = 'card-due';
			const icon = document.createElement('span');
			icon.className = 'material-symbols-outlined';
			icon.textContent = 'schedule';
			const time = document.createElement('span');
			time.className = 'card-due-text';
			const fmt = (d) => {
				try { return d.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }); } catch { return d.toISOString(); }
			};
			time.textContent = fmt(due);
			badge.append(icon, time);
			// status
			let cls = 'on-time';
			const dueMs = due.getTime();
			const nowMs = now.getTime();
			if (nowMs >= dueMs) {
				cls = 'overdue';
			} else {
				// usa created_at como início do intervalo
				const startDate = task.created_at ? new Date(task.created_at) : null;
				if (startDate) {
					const startMs = startDate.getTime();
					if (isFinite(startMs) && startMs < dueMs) {
						const threshold = startMs + 0.6 * (dueMs - startMs);
						if (nowMs >= threshold) cls = 'due-soon';
					}
				}
			}
			badge.classList.add(cls);
			$card.insertBefore(badge, $card.querySelector('.card-tags'));
		}
		// progresso de subtarefas
		const progress = $card.querySelector('.card-progress');
		const bar = $card.querySelector('.card-progress-bar');
		const txt = $card.querySelector('.card-progress-text');
		const total = (task.subtasks || []).length;
		const done = (task.subtasks || []).filter(s => s.done).length;
		if (total > 0) {
			const pct = Math.round((done / total) * 100);
			progress.classList.remove('hidden');
			const inner = document.createElement('div');
			inner.style.height = '100%';
			inner.style.width = pct + '%';
			inner.style.background = 'var(--accent)';
			inner.style.borderRadius = '999px';
			bar.innerHTML = '';
			bar.append(inner);
			txt.textContent = `${done}/${total}`;
		} else {
			progress.classList.add('hidden');
		}
		const tagsWrap = $card.querySelector('.card-tags');
		// Mantém ordem de vínculo (já vem do backend por tt.position)
		(task.tags || []).forEach(t => tagsWrap.append(pill(t.name, t.color)));
		// Avatares dos responsáveis
		const avatarsWrap = document.createElement('div');
		avatarsWrap.className = 'card-assignees';
		(task.assignees || []).slice(0,4).forEach((u, idx) => {
			const a = document.createElement('div');
			a.className = 'avatar-mini';
			// tooltip simples após 1s de hover
			let hoverTimer; let tip;
			a.addEventListener('mouseenter', () => { hoverTimer = setTimeout(() => {
				if (tip) return; tip = document.createElement('span'); tip.className = 'avatar-tip'; tip.textContent = u.username; a.appendChild(tip);
			}, 1000); });
			a.addEventListener('mouseleave', () => { clearTimeout(hoverTimer); if (tip) { tip.remove(); tip = null; } });
			if (u.avatar_url) {
				const img = document.createElement('img'); img.src = u.avatar_url; img.alt = u.username; a.append(img);
			} else {
				a.textContent = (u.username || '?').charAt(0).toUpperCase();
			}
			avatarsWrap.append(a);
		});
		if ((task.assignees || []).length > 4) {
			const more = document.createElement('div');
			more.className = 'avatar-mini more';
			more.textContent = `+${(task.assignees.length - 4)}`;
			avatarsWrap.append(more);
		}
		$card.insertBefore(avatarsWrap, $card.querySelector('.card-actions'));
		if (TOUCH_UI()) $card.removeAttribute('draggable');
		$card.addEventListener('dragstart', (e) => { DND_KIND = 'card'; e.dataTransfer.setData('text/plain', String(task.id)); });
		$card.addEventListener('dragend', () => { DND_KIND = null; });
		$card.querySelector('.btn-edit').addEventListener('click', async () => {
			const fresh = state.tasks.find(x => x.id === task.id);
			Modal.open(await taskForm(fresh));
		});
		$card.querySelector('.btn-delete').addEventListener('click', async () => {
			const ok = await $modals.confirm({ title: 'Excluir tarefa', message: 'Tem certeza que deseja excluir esta tarefa?', confirmText: 'Excluir' });
			if (!ok) return;
			await api.del(`/api/tasks/${task.id}`);
			$modals.toast.show('Tarefa excluída');
			await load();
		});
		return $card;
	}

	function getCardAfter(container, mouseY) {
		const els = [...container.querySelectorAll('.card')];
		let closest = null; let closestOffset = Number.NEGATIVE_INFINITY;
		for (const el of els) {
			const box = el.getBoundingClientRect();
			const offset = mouseY - box.top - box.height / 2;
			if (offset < 0 && offset > closestOffset) { closestOffset = offset; closest = el; }
		}
		return closest ? Number(closest.dataset.taskId) : null;
	}

	function positionAfter(container, afterId) {
		// compute position index if dropped before a specific card
		const ids = [...container.querySelectorAll('.card')].map(c => Number(c.dataset.taskId));
		const idx = ids.indexOf(afterId);
		return Math.max(1, idx + 1);
	}

	function enableColumnDrag() {
		let dragSrc = null;
		const columns = [...board.querySelectorAll('.column')];
		columns.forEach(col => {
			const header = col.querySelector('.column-header');
			if (!header) return; // ignora tiles sem header
			if (TOUCH_UI()) { header.removeAttribute('draggable'); return; }
			header.setAttribute('draggable', 'true');
			header.addEventListener('dragstart', () => { DND_KIND = 'column'; dragSrc = col; col.classList.add('dragging'); });
			// Quando arrastando cartão sobre o cabeçalho, impedir texto e permitir soltar (vai ao final da coluna)
			header.addEventListener('dragover', (e) => {
				if (DND_KIND === 'card') { e.stopPropagation(); e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; }
			});
			header.addEventListener('drop', async (e) => {
				if (DND_KIND === 'card') {
					e.stopPropagation(); e.preventDefault();
					const taskId = Number(e.dataTransfer.getData('text/plain'));
					if (taskId) {
						const catId = Number(col.dataset.categoryId);
						const toPosition = tasksByCategory(catId).length + 1;
						await api.post(`/api/tasks/${taskId}/move`, { toCategoryId: catId, toPosition });
						await load();
					}
				} else {
					// Durante DnD de colunas, evita inserção de texto no header
					e.preventDefault();
				}
			});
			header.addEventListener('dragend', async () => {
				col.classList.remove('dragging');
				DND_KIND = null;
				const order = [...board.querySelectorAll('.column[data-category-id]')]
					.map(c => Number(c.dataset.categoryId))
					.filter(id => Number.isInteger(id) && id > 0);
				await api.post('/api/categories/reorder', { order });
				await load();
			});
			col.addEventListener('dragover', (e) => {
				e.preventDefault();
				const siblings = [...board.querySelectorAll('.column')];
				const after = getColumnAfter(e.clientX);
				if (!after) board.append(dragSrc);
				else board.insertBefore(dragSrc, after);
			});
		});
	}

	function getColumnAfter(mouseX) {
		const els = [...board.querySelectorAll('.column:not(.dragging)')];
		let closest = null; let closestOffset = Number.NEGATIVE_INFINITY;
		for (const el of els) {
			const box = el.getBoundingClientRect();
			const offset = mouseX - box.left - box.width / 2;
			if (offset < 0 && offset > closestOffset) { closestOffset = offset; closest = el; }
		}
		return closest;
	}

	async function load() {
		const boardId = window.$utils.getBoardId();
		const [categories, tasks, tags] = await Promise.all([
			api.get('/api/categories'), api.get('/api/tasks'), api.get('/api/tags'),
		]);
		// Se o usuário trocou de quadro enquanto carregava, descarta esta resposta
		if (boardId !== window.$utils.getBoardId()) return;
		state = { categories, tasks, tags, boardId };
		loadPersistedFilters();
		// Preenche campo search se existir
		try {
			const input = document.getElementById('global-search');
			if (input) {
				input.value = searchTerm;
				const clearBtn = document.getElementById('global-search-clear');
				if (clearBtn) clearBtn.style.display = searchTerm ? 'inline-flex' : 'none';
			}
		} catch {}
		render();
	}

	// Inicializa listeners globais de busca (executa apenas uma vez)
	document.addEventListener('DOMContentLoaded', () => {
		const input = document.getElementById('global-search');
		const clearBtn = document.getElementById('global-search-clear');
		if (input) {
			let debounceTimer;
			input.addEventListener('input', () => {
				clearBtn && (clearBtn.style.display = input.value ? 'inline-flex' : 'none');
				clearTimeout(debounceTimer);
				debounceTimer = setTimeout(() => setSearchTerm(input.value), 250);
			});
			// Atalho Ctrl+/
			document.addEventListener('keydown', (e) => {
				if ((e.ctrlKey || e.metaKey) && e.key === '/') { e.preventDefault(); input.focus(); }
			});
		}
		if (clearBtn) clearBtn.addEventListener('click', () => { if (input) { input.value=''; setSearchTerm(''); clearBtn.style.display='none'; input.focus(); } });
	});

	function getAllTags() { return state.tags; }
	function _debugState() { return state; }
	return { load, getSearchTerm, setSearchTerm, getFilters, ensureFilters, clearFilters, clearAllFilters, getAllTags, _debugState };
})();

// Modal de filtros (agora substitui o popover) e inclui placeholder para membros
async function openFilterPopover(categoryId) {
	closeAnyFilterPopover();
	const f = window.$board.ensureFilters ? window.$board.ensureFilters(categoryId) : null;
	const root = document.createElement('div');
	root.className = 'filter-modal';
	root.innerHTML = `
		<h3 class="card-title" style="display:flex; align-items:center; justify-content:space-between; gap:12px;">
			<span>Filtros e Ordenação</span>
			<button type="button" class="btn-ghost btn-icon" data-close-filter title="Fechar"><span class="material-symbols-outlined">close</span></button>
		</h3>
		<div class="filter-sections" style="display:flex; flex-direction:column; gap:18px; max-height:60vh; overflow:auto; padding-right:4px;">
			<section>
				<label class="fp-label">Membros</label>
				<div class="fp-members" data-members>
					<div class="muted" data-loading-membros style="font-size:13px;">Carregando membros...</div>
				</div>
			</section>
			<section>
				<label class="fp-label">Tags</label>
				<div class="fp-tags" data-tags></div>
			</section>
			<section>
				<label class="fp-label">Prazo</label>
				<select data-due style="width:100%;">
					<option value="any">Qualquer</option>
					<option value="overdue">Atrasadas</option>
					<option value="today">Hoje</option>
					<option value="thisWeek">Esta semana</option>
					<option value="no-due">Sem prazo</option>
				</select>
			</section>
			<section>
				<label class="fp-label">Ordenar por</label>
				<div class="fp-row">
					<select data-sort-field>
						<option value="position">Posição</option>
						<option value="title">Título</option>
						<option value="due_at">Prazo</option>
						<option value="created_at">Criação</option>
					</select>
					<select data-sort-dir>
						<option value="asc">Crescente</option>
						<option value="desc">Decrescente</option>
					</select>
				</div>
			</section>
		</div>
		<div class="fp-actions" style="margin-top:12px; display:flex; justify-content:space-between; gap:12px;">
			<button class="fp-clear" title="Limpar filtros">Limpar Tudo</button>
			<div style="flex:1; display:flex; justify-content:flex-end, gap:8px;">
				<button class="btn-primary fp-apply">Aplicar Filtros</button>
			</div>
		</div>
	`;
	// Preenche tags
	try {
		const allTags = (window.$board && window.$board.getAllTags) ? window.$board.getAllTags() : [];
		const wrap = root.querySelector('[data-tags]');
		if (wrap) {
			allTags.forEach(t => {
				const id = `fp-tag-${categoryId}-${t.id}`;
				const tagColor = t.color || '#888';
				const textColor = window.$utils ? window.$utils.getContrastTextColor(tagColor) : '#000';
				const lab = document.createElement('label'); lab.className='fp-tag-item';
				lab.innerHTML = `<input type="checkbox" value="${t.id}" id="${id}"><span class="fp-tag-pill" style="--tag-color:${tagColor}; color:${textColor}">${t.name}</span>`;
				wrap.append(lab);
			});
			if (f && f.tags) wrap.querySelectorAll('input[type=checkbox]').forEach(ch => { if (f.tags.has(Number(ch.value))) ch.checked = true; });
		}
	} catch {}
	// Preenche selects
	if (f) {
		const dueSel = root.querySelector('[data-due]'); if (dueSel && f.due) dueSel.value = f.due.mode || 'any';
		const sf = root.querySelector('[data-sort-field]'); if (sf && f.sort) sf.value = f.sort.field || 'position';
		const sd = root.querySelector('[data-sort-dir]'); if (sd && f.sort) sd.value = f.sort.dir || 'asc';
	}
	// Carregar membros com fallback múltiplo (api, window.api, fetch manual)
	try {
		const boardId = window.$utils.getBoardId();
		const membersBox = root.querySelector('[data-members]');
		const stored = f && f.members ? new Set(f.members) : null;
		if (boardId && membersBox) {
			let users = [];
			const trySources = [
				async () => (window.api && window.api.get) ? await window.api.get(`/api/boards/${boardId}/invite/users?mode=members`) : [],
				async () => (window.api && window.api.fetchJson) ? await window.api.fetchJson(`/api/boards/${boardId}/invite/users?mode=members`) : [],
				async () => {
					// fetch manual com token de auth se disponível
					let headers = { 'Content-Type': 'application/json' };
					try { const token = window.$auth?.getToken?.(); if (token) headers['Authorization'] = `Bearer ${token}`; } catch {}
					const r = await fetch(`/api/boards/${boardId}/invite/users?mode=members`, { headers });
					if (!r.ok) throw new Error('HTTP ' + r.status);
					return await r.json();
				}
			];
			for (const fn of trySources) {
				try { users = await fn(); if (Array.isArray(users) && users.length) break; } catch { /* tenta próxima fonte */ }
			}
			membersBox.innerHTML = '';
			if (!Array.isArray(users)) users = [];
			if (!users.length) {
				membersBox.innerHTML = '<div class="muted" style="font-size:13px;">Nenhum membro encontrado.</div>';
			} else {
				users.forEach(u => {
					const row = document.createElement('label');
					// Usa mesmas classes base das tags para herdar estilo de "caixinha" (.fp-tag-item)
					row.className = 'fp-tag-item fp-member-tag';
					row.innerHTML = `
						<input type="checkbox" value="${u.id}">
						<span class="fp-member-avatar">${u.avatar_url ? `<img src="${u.avatar_url}" alt="${u.username}">` : (u.username||'?').charAt(0).toUpperCase()}</span>
						<span class="fp-member-name">${u.username || 'Usuário'}</span>
					`;
					const cb = row.querySelector('input');
					if (stored && stored.has(u.id)) cb.checked = true;
					membersBox.append(row);
				});
				// Atualiza aparência de seleção (caixinha)
				membersBox.querySelectorAll('.fp-member-tag input').forEach(cb => {
					const lab = cb.closest('.fp-member-tag');
					const sync = () => lab.classList.toggle('selected', cb.checked);
					cb.addEventListener('change', sync);
					sync();
				});
			}
		}
	} catch (err) {
		try { const box = root.querySelector('[data-members]'); if (box) box.innerHTML = '<div class="muted" style="font-size:13px;">Erro ao carregar membros.</div>'; } catch {}
	}
	// Eventos
	root.querySelector('[data-close-filter]')?.addEventListener('click', () => Modal.close());
	root.querySelector('.fp-clear').addEventListener('click', () => { window.$board.clearFilters(categoryId); Modal.close(); });
	root.querySelector('.fp-apply').addEventListener('click', () => {
		const filters = window.$board.ensureFilters(categoryId);
		filters.tags = new Set(Array.from(root.querySelectorAll('[data-tags] input:checked')).map(i => Number(i.value)));
		filters.due = { mode: root.querySelector('[data-due]')?.value || 'any' };
		filters.sort = { field: root.querySelector('[data-sort-field]')?.value || 'position', dir: root.querySelector('[data-sort-dir]')?.value || 'asc' };
		const membersSelected = Array.from(root.querySelectorAll('[data-members] input:checked')).map(i => Number(i.value));
		filters.members = membersSelected;
		setTimeout(() => { if (window.$board && window.$board.setSearchTerm) window.$board.setSearchTerm(window.$board.getSearchTerm()); }, 0);
		// Atualiza badge
		setTimeout(() => {
			const btn = document.querySelector(`.column[data-category-id='${categoryId}'] .btn-filter`);
			if (btn) {
				btn.classList.remove('active');
				btn.querySelector('.filter-badge')?.remove();
				const catFilters = window.$board.getFilters(categoryId);
				if (catFilters) {
					let count = 0;
					if (catFilters.tags?.size) count += catFilters.tags.size;
					if (catFilters.due?.mode && catFilters.due.mode!=='any') count += 1;
					if (catFilters.sort && (catFilters.sort.field!=='position' || catFilters.sort.dir!=='asc')) count += 1;
					if (catFilters.members && catFilters.members.length) count += catFilters.members.length;
					if (count) { btn.classList.add('active'); const b = document.createElement('span'); b.className='filter-badge'; b.textContent=count; btn.append(b); }
				}
			}
		}, 20);
		Modal.close();
	});
	Modal.open(root);
}

function handleDocClickOnce() { /* obsoleto após modal */ }
function closeAnyFilterPopover() { /* compat placeholder */ }
function positionPopover() { /* compat placeholder */ }

window.$board = Board;
