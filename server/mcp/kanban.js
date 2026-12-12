'use strict';

// Camada de dados usada pelas ferramentas MCP.
// Todas as funções recebem o userId e validam o acesso ao quadro (dono ou membro).

const { getPool } = require('../config/database');
const { normalizeColor, toHtml, htmlToText, toDate } = require('./format');

const LIMITS = { title: 200, board: 150, column: 150, tag: 100, subtask: 255 };

function clip(s, n) {
	const v = String(s ?? '').trim();
	return v.length > n ? v.slice(0, n - 1) + '…' : v;
}

class McpError extends Error {}

async function q(client, text, params = []) {
	const res = await client.query(text, params);
	return res.rows;
}

async function withTx(fn) {
	const pool = await getPool();
	const client = await pool.connect();
	try {
		await client.query('BEGIN');
		const out = await fn(client);
		await client.query('COMMIT');
		return out;
	} catch (e) {
		try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
		throw e;
	} finally {
		client.release();
	}
}

async function withClient(fn) {
	const pool = await getPool();
	return fn(pool);
}

// ---------- Controle de acesso ----------

async function assertBoard(c, boardId, userId) {
	const rows = await q(c,
		`SELECT b.* FROM boards b
		 LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = $1
		 WHERE b.id = $2 AND (b.user_id = $1 OR bm.user_id IS NOT NULL) LIMIT 1`,
		[userId, boardId]);
	if (!rows[0]) throw new McpError(`Quadro ${boardId} não encontrado ou sem acesso.`);
	return rows[0];
}

async function assertColumn(c, columnId, userId) {
	const rows = await q(c, 'SELECT * FROM categories WHERE id = $1', [columnId]);
	if (!rows[0] || !rows[0].board_id) throw new McpError(`Coluna ${columnId} não encontrada.`);
	await assertBoard(c, rows[0].board_id, userId);
	return rows[0];
}

async function assertTask(c, taskId, userId) {
	const rows = await q(c,
		'SELECT t.*, c.board_id FROM tasks t JOIN categories c ON c.id = t.category_id WHERE t.id = $1',
		[taskId]);
	if (!rows[0]) throw new McpError(`Tarefa ${taskId} não encontrada.`);
	await assertBoard(c, rows[0].board_id, userId);
	return rows[0];
}

// ---------- Helpers de escrita ----------

async function nextPos(c, table, col, id) {
	const r = await q(c, `SELECT COALESCE(MAX(position),0)+1 AS p FROM ${table} WHERE ${col} = $1`, [id]);
	return Number(r[0].p);
}

async function uniqueBoardName(c, userId, name) {
	const base = clip(name, LIMITS.board - 6) || 'Quadro';
	let candidate = base;
	for (let i = 2; i < 100; i++) {
		const r = await q(c, 'SELECT 1 FROM boards WHERE user_id = $1 AND name = $2', [userId, candidate]);
		if (!r[0]) return candidate;
		candidate = `${base} (${i})`;
	}
	return `${base} ${Date.now()}`;
}

// Encontra (ignorando maiúsculas) ou cria tags por nome no quadro. Retorna ids na ordem.
async function ensureTags(c, boardId, tags) {
	const ids = [];
	let pos = await nextPos(c, 'tags', 'board_id', boardId);
	for (const [i, t] of (tags || []).entries()) {
		const name = clip(typeof t === 'string' ? t : t.name, LIMITS.tag);
		const color = typeof t === 'string' ? null : t.color;
		if (!name) continue;
		const found = await q(c, 'SELECT id FROM tags WHERE board_id = $1 AND lower(name) = lower($2) LIMIT 1', [boardId, name]);
		if (found[0]) { ids.push(found[0].id); continue; }
		const ins = await q(c,
			'INSERT INTO tags (name, color, board_id, position) VALUES ($1,$2,$3,$4) RETURNING id',
			[name, normalizeColor(color, pos + i), boardId, pos++]);
		ids.push(ins[0].id);
	}
	return [...new Set(ids)];
}

async function setTaskTags(c, taskId, tagIds) {
	await q(c, 'DELETE FROM task_tags WHERE task_id = $1', [taskId]);
	let pos = 1;
	for (const tid of tagIds) {
		await q(c, 'INSERT INTO task_tags (task_id, tag_id, position) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [taskId, tid, pos++]);
	}
}

async function addSubtasksTx(c, taskId, items) {
	let pos = await nextPos(c, 'subtasks', 'task_id', taskId);
	const created = [];
	for (const it of items || []) {
		const title = clip(typeof it === 'string' ? it : it.title, LIMITS.subtask);
		if (!title) continue;
		const done = typeof it === 'object' && !!it.done;
		const r = await q(c,
			'INSERT INTO subtasks (task_id, title, done, position) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id, title, done',
			[taskId, title, done, pos]);
		if (r[0]) { created.push(r[0]); pos++; }
	}
	return created;
}

// Achata checklists do Trello em subtarefas (prefixa com o nome quando há mais de uma)
function checklistsToSubtasks(checklists) {
	const lists = (checklists || []).filter((cl) => cl && Array.isArray(cl.items) && cl.items.length);
	const multi = lists.length > 1;
	const out = [];
	for (const cl of lists) {
		for (const it of cl.items) {
			const title = typeof it === 'string' ? it : it.title;
			if (!title) continue;
			out.push({ title: multi && cl.name ? `${cl.name}: ${title}` : title, done: !!(it && it.done) });
		}
	}
	return out;
}

// Monta a descrição final (HTML), anexando links e comentários quando vierem do Trello
function buildDescription(card) {
	const parts = [];
	const main = toHtml(card.description, card.description_format || 'markdown');
	if (main) parts.push(main);
	const links = (card.links || []).filter((l) => l && l.url);
	if (links.length) {
		const md = '**Anexos/links:**\n' + links.map((l) => `- [${(l.name || l.url).replace(/[[\]]/g, '')}](${l.url})`).join('\n');
		parts.push(toHtml(md));
	}
	const comments = (card.comments || []).filter((cm) => cm && cm.text);
	if (comments.length) {
		const md = '**Comentários:**\n' + comments.map((cm) => {
			const who = [cm.author, cm.date ? String(cm.date).slice(0, 10) : null].filter(Boolean).join(', ');
			return `> ${who ? `*${who}:* ` : ''}${String(cm.text).replace(/\n/g, '\n> ')}`;
		}).join('\n\n');
		parts.push(toHtml(md));
	}
	return parts.length ? parts.join('<br>') : null;
}

async function createTaskTx(c, boardId, columnId, card, position) {
	const pos = position ?? await nextPos(c, 'tasks', 'category_id', columnId);
	const ins = await q(c,
		'INSERT INTO tasks (title, description, category_id, due_at, position) VALUES ($1,$2,$3,$4,$5) RETURNING id',
		[clip(card.title, LIMITS.title) || 'Sem título', buildDescription(card), columnId, toDate(card.due_at), pos]);
	const taskId = ins[0].id;
	if (card.tags && card.tags.length) await setTaskTags(c, taskId, await ensureTags(c, boardId, card.tags));
	const subs = [...(card.subtasks || []), ...checklistsToSubtasks(card.checklists)];
	if (subs.length) await addSubtasksTx(c, taskId, subs);
	return taskId;
}

// Reposiciona uma tarefa dentro da coluna (1 = topo)
async function placeTask(c, taskId, columnId, position) {
	const rows = await q(c, 'SELECT id FROM tasks WHERE category_id = $1 AND id <> $2 ORDER BY position ASC, id ASC', [columnId, taskId]);
	const ids = rows.map((r) => r.id);
	const at = position == null ? ids.length : Math.max(0, Math.min(Number(position) - 1, ids.length));
	ids.splice(at, 0, taskId);
	await q(c, 'UPDATE tasks SET category_id = $1 WHERE id = $2', [columnId, taskId]);
	for (let i = 0; i < ids.length; i++) await q(c, 'UPDATE tasks SET position = $1 WHERE id = $2', [i + 1, ids[i]]);
}

// ---------- Leitura ----------

async function listBoards(userId) {
	return withClient(async (c) => {
		const rows = await q(c,
			`SELECT DISTINCT b.id, b.name, b.description, b.color, b.position, (b.user_id = $1) AS is_owner,
			        (SELECT COUNT(*) FROM categories c WHERE c.board_id = b.id)::int AS columns,
			        (SELECT COUNT(*) FROM tasks t JOIN categories c ON c.id = t.category_id WHERE c.board_id = b.id)::int AS tasks
			 FROM boards b LEFT JOIN board_members bm ON bm.board_id = b.id
			 WHERE b.user_id = $1 OR bm.user_id = $1
			 ORDER BY b.position ASC, b.id ASC`, [userId]);
		return rows;
	});
}

async function getBoard(userId, boardId, { includeDescriptions = false } = {}) {
	return withClient(async (c) => {
		const board = await assertBoard(c, boardId, userId);
		const columns = await q(c, 'SELECT id, name, description, color, position FROM categories WHERE board_id = $1 ORDER BY position, id', [boardId]);
		const tags = await q(c, 'SELECT id, name, color FROM tags WHERE board_id = $1 ORDER BY position, id', [boardId]);
		const tasks = await q(c,
			`SELECT t.id, t.title, t.description, t.category_id, t.due_at, t.position,
			        COALESCE((SELECT json_agg(tg.name ORDER BY tt.position) FROM task_tags tt JOIN tags tg ON tg.id = tt.tag_id WHERE tt.task_id = t.id), '[]') AS tags,
			        (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id)::int AS subtasks_total,
			        (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id AND s.done)::int AS subtasks_done
			 FROM tasks t JOIN categories c ON c.id = t.category_id
			 WHERE c.board_id = $1 ORDER BY t.position, t.id`, [boardId]);
		const byCol = new Map(columns.map((col) => [col.id, { ...col, tasks: [] }]));
		for (const t of tasks) {
			const col = byCol.get(t.category_id);
			if (!col) continue;
			const item = { id: t.id, title: t.title, due_at: t.due_at, tags: t.tags };
			if (t.subtasks_total) item.subtasks = `${t.subtasks_done}/${t.subtasks_total}`;
			if (includeDescriptions) item.description = htmlToText(t.description);
			else if (t.description) item.has_description = true;
			col.tasks.push(item);
		}
		return { id: board.id, name: board.name, description: board.description, color: board.color, tags, columns: [...byCol.values()] };
	});
}

async function getTask(userId, taskId) {
	return withClient(async (c) => {
		const t = await assertTask(c, taskId, userId);
		const tags = await q(c, 'SELECT tg.id, tg.name, tg.color FROM task_tags tt JOIN tags tg ON tg.id = tt.tag_id WHERE tt.task_id = $1 ORDER BY tt.position', [taskId]);
		const subtasks = await q(c, 'SELECT id, title, done FROM subtasks WHERE task_id = $1 ORDER BY position, id', [taskId]);
		const col = await q(c, 'SELECT name FROM categories WHERE id = $1', [t.category_id]);
		return {
			id: t.id, title: t.title, board_id: t.board_id, column_id: t.category_id, column: col[0]?.name,
			position: t.position, due_at: t.due_at, tags, subtasks,
			description: htmlToText(t.description), created_at: t.created_at, updated_at: t.updated_at,
		};
	});
}

async function searchTasks(userId, query, boardId) {
	return withClient(async (c) => {
		if (boardId) await assertBoard(c, boardId, userId);
		const like = `%${query}%`;
		return q(c,
			`SELECT t.id, t.title, t.due_at, c.id AS column_id, c.name AS column, b.id AS board_id, b.name AS board
			 FROM tasks t JOIN categories c ON c.id = t.category_id JOIN boards b ON b.id = c.board_id
			 LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = $1
			 WHERE (b.user_id = $1 OR bm.user_id IS NOT NULL)
			   AND ($3::int IS NULL OR b.id = $3)
			   AND (t.title ILIKE $2 OR t.description ILIKE $2
			        OR EXISTS (SELECT 1 FROM task_tags tt JOIN tags tg ON tg.id = tt.tag_id WHERE tt.task_id = t.id AND tg.name ILIKE $2))
			 ORDER BY b.id, c.position, t.position LIMIT 100`,
			[userId, like, boardId ?? null]);
	});
}

// ---------- Escrita ----------

async function createBoard(userId, { name, description, color, columns }) {
	return withTx(async (c) => {
		const finalName = await uniqueBoardName(c, userId, name);
		const pos = await q(c, 'SELECT COALESCE(MAX(position),0)+1 AS p FROM boards WHERE user_id = $1', [userId]);
		const b = await q(c, 'INSERT INTO boards (name, description, color, position, user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id, name',
			[finalName, description || null, normalizeColor(color, 0), Number(pos[0].p), userId]);
		const cols = [];
		for (const [i, col] of (columns || []).entries()) {
			const r = await q(c, 'INSERT INTO categories (name, description, color, board_id, position) VALUES ($1,$2,$3,$4,$5) RETURNING id, name',
				[clip(col.name, LIMITS.column), col.description || null, normalizeColor(col.color, i), b[0].id, i + 1]);
			cols.push(r[0]);
		}
		return { ...b[0], columns: cols };
	});
}

async function updateBoard(userId, boardId, patch) {
	return withTx(async (c) => {
		const b = await assertBoard(c, boardId, userId);
		let name = b.name;
		if (patch.name && patch.name !== b.name) {
			const clash = await q(c, 'SELECT 1 FROM boards WHERE user_id = $1 AND name = $2 AND id <> $3', [b.user_id, patch.name, boardId]);
			if (clash[0]) throw new McpError(`Já existe um quadro chamado "${patch.name}".`);
			name = clip(patch.name, LIMITS.board);
		}
		await q(c, 'UPDATE boards SET name = $1, description = $2, color = $3 WHERE id = $4', [
			name,
			patch.description !== undefined ? patch.description || null : b.description,
			patch.color !== undefined ? normalizeColor(patch.color) : b.color,
			boardId,
		]);
		return { id: boardId, name };
	});
}

async function createColumn(userId, boardId, { name, description, color, position }) {
	return withTx(async (c) => {
		await assertBoard(c, boardId, userId);
		const cols = await q(c, 'SELECT id FROM categories WHERE board_id = $1 ORDER BY position, id', [boardId]);
		const r = await q(c, 'INSERT INTO categories (name, description, color, board_id, position) VALUES ($1,$2,$3,$4,$5) RETURNING id, name',
			[clip(name, LIMITS.column), description || null, normalizeColor(color, cols.length), boardId, cols.length + 1]);
		if (position != null) {
			const ids = cols.map((x) => x.id);
			ids.splice(Math.max(0, Math.min(Number(position) - 1, ids.length)), 0, r[0].id);
			for (let i = 0; i < ids.length; i++) await q(c, 'UPDATE categories SET position = $1 WHERE id = $2', [i + 1, ids[i]]);
		}
		return r[0];
	});
}

async function updateColumn(userId, columnId, patch) {
	return withTx(async (c) => {
		const col = await assertColumn(c, columnId, userId);
		await q(c, 'UPDATE categories SET name = $1, description = $2, color = $3 WHERE id = $4', [
			patch.name ? clip(patch.name, LIMITS.column) : col.name,
			patch.description !== undefined ? patch.description || null : col.description,
			patch.color !== undefined ? normalizeColor(patch.color) : col.color,
			columnId,
		]);
		if (patch.position != null) {
			const rows = await q(c, 'SELECT id FROM categories WHERE board_id = $1 AND id <> $2 ORDER BY position, id', [col.board_id, columnId]);
			const ids = rows.map((r) => r.id);
			ids.splice(Math.max(0, Math.min(Number(patch.position) - 1, ids.length)), 0, columnId);
			for (let i = 0; i < ids.length; i++) await q(c, 'UPDATE categories SET position = $1 WHERE id = $2', [i + 1, ids[i]]);
		}
		return { id: columnId };
	});
}

async function deleteColumn(userId, columnId) {
	return withTx(async (c) => {
		await assertColumn(c, columnId, userId);
		const n = await q(c, 'SELECT COUNT(*)::int AS n FROM tasks WHERE category_id = $1', [columnId]);
		await q(c, 'DELETE FROM tasks WHERE category_id = $1', [columnId]);
		await q(c, 'DELETE FROM categories WHERE id = $1', [columnId]);
		return { deleted_column: columnId, deleted_tasks: n[0].n };
	});
}

async function createTag(userId, boardId, { name, color }) {
	return withTx(async (c) => {
		await assertBoard(c, boardId, userId);
		const [id] = await ensureTags(c, boardId, [{ name, color }]);
		return { id, name };
	});
}

async function createTask(userId, columnId, card) {
	return withTx(async (c) => {
		const col = await assertColumn(c, columnId, userId);
		const taskId = await createTaskTx(c, col.board_id, columnId, card);
		if (card.position != null) await placeTask(c, taskId, columnId, card.position);
		return { id: taskId };
	});
}

async function updateTask(userId, taskId, patch) {
	return withTx(async (c) => {
		const t = await assertTask(c, taskId, userId);
		const description = patch.description !== undefined
			? toHtml(patch.description, patch.description_format || 'markdown')
			: t.description;
		await q(c, 'UPDATE tasks SET title = $1, description = $2, due_at = $3 WHERE id = $4', [
			patch.title ? clip(patch.title, LIMITS.title) : t.title,
			description,
			patch.due_at !== undefined ? toDate(patch.due_at) : t.due_at,
			taskId,
		]);
		if (patch.tags) await setTaskTags(c, taskId, await ensureTags(c, t.board_id, patch.tags));
		return { id: taskId };
	});
}

async function moveTask(userId, taskId, columnId, position) {
	return withTx(async (c) => {
		const t = await assertTask(c, taskId, userId);
		await assertColumn(c, columnId, userId);
		await placeTask(c, taskId, columnId, position);
		// compacta a coluna de origem
		if (t.category_id !== columnId) {
			const rest = await q(c, 'SELECT id FROM tasks WHERE category_id = $1 ORDER BY position, id', [t.category_id]);
			for (let i = 0; i < rest.length; i++) await q(c, 'UPDATE tasks SET position = $1 WHERE id = $2', [i + 1, rest[i].id]);
		}
		return { id: taskId, column_id: columnId };
	});
}

async function deleteTask(userId, taskId) {
	return withTx(async (c) => {
		await assertTask(c, taskId, userId);
		await q(c, 'DELETE FROM tasks WHERE id = $1', [taskId]);
		return { deleted: taskId };
	});
}

async function addSubtasks(userId, taskId, items) {
	return withTx(async (c) => {
		await assertTask(c, taskId, userId);
		return addSubtasksTx(c, taskId, items);
	});
}

async function updateSubtask(userId, subtaskId, patch) {
	return withTx(async (c) => {
		const s = await q(c, 'SELECT * FROM subtasks WHERE id = $1', [subtaskId]);
		if (!s[0]) throw new McpError(`Subtarefa ${subtaskId} não encontrada.`);
		await assertTask(c, s[0].task_id, userId);
		if (patch.delete) {
			await q(c, 'DELETE FROM subtasks WHERE id = $1', [subtaskId]);
			return { deleted: subtaskId };
		}
		await q(c, 'UPDATE subtasks SET title = $1, done = $2 WHERE id = $3', [
			patch.title ? clip(patch.title, LIMITS.subtask) : s[0].title,
			typeof patch.done === 'boolean' ? patch.done : s[0].done,
			subtaskId,
		]);
		return { id: subtaskId };
	});
}

// Importa um quadro inteiro (ex.: vindo do Trello) numa única transação.
// Se board_id for informado, adiciona as colunas/cartões a um quadro existente.
async function importBoard(userId, data) {
	return withTx(async (c) => {
		let boardId = data.board_id;
		let boardName;
		if (boardId) {
			const b = await assertBoard(c, boardId, userId);
			boardName = b.name;
		} else {
			boardName = await uniqueBoardName(c, userId, data.name);
			const pos = await q(c, 'SELECT COALESCE(MAX(position),0)+1 AS p FROM boards WHERE user_id = $1', [userId]);
			const b = await q(c, 'INSERT INTO boards (name, description, color, position, user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id',
				[boardName, data.description || null, normalizeColor(data.color, 0), Number(pos[0].p), userId]);
			boardId = b[0].id;
		}

		// Etiquetas declaradas no quadro (mantém cores do Trello mesmo sem uso)
		if (data.labels && data.labels.length) await ensureTags(c, boardId, data.labels);

		let colPos = await nextPos(c, 'categories', 'board_id', boardId);
		const summary = { board_id: boardId, board_name: boardName, columns: [] };
		for (const [i, col] of (data.columns || []).entries()) {
			let columnId;
			let columnName = clip(col.name, LIMITS.column) || `Coluna ${i + 1}`;
			const existing = data.board_id
				? await q(c, 'SELECT id, name FROM categories WHERE board_id = $1 AND lower(name) = lower($2) LIMIT 1', [boardId, clip(col.name, LIMITS.column)])
				: [];
			if (existing[0]) {
				columnId = existing[0].id;
				columnName = existing[0].name;
			} else {
				const r = await q(c, 'INSERT INTO categories (name, description, color, board_id, position) VALUES ($1,$2,$3,$4,$5) RETURNING id',
					[columnName, col.description || null, normalizeColor(col.color, colPos - 1), boardId, colPos++]);
				columnId = r[0].id;
			}
			let taskPos = await nextPos(c, 'tasks', 'category_id', columnId);
			for (const card of col.cards || []) {
				await createTaskTx(c, boardId, columnId, card, taskPos++);
			}
			summary.columns.push({ id: columnId, name: columnName, cards: (col.cards || []).length });
		}
		summary.total_cards = summary.columns.reduce((a, x) => a + x.cards, 0);
		return summary;
	});
}

module.exports = {
	McpError,
	listBoards, getBoard, getTask, searchTasks,
	createBoard, updateBoard, createColumn, updateColumn, deleteColumn, createTag,
	createTask, updateTask, moveTask, deleteTask, addSubtasks, updateSubtask,
	importBoard,
	// helpers reaproveitados por scripts de migração
	buildDescription, checklistsToSubtasks,
};
