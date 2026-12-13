const db = require('./database');

// Carrega tags, subtarefas, responsáveis e anexos de várias tarefas com 4 consultas no total
// (antes eram 4 consultas por tarefa, em sequência).
async function hydrate(tasks, { full = true } = {}) {
	if (!tasks.length) return tasks;
	const ids = tasks.map((t) => t.id);
	const byTask = (rows) => {
		const m = new Map();
		for (const r of rows) {
			const { __task_id, ...rest } = r;
			if (!m.has(__task_id)) m.set(__task_id, []);
			m.get(__task_id).push(rest);
		}
		return m;
	};
	const [tags, subtasks, assignees, atts] = await Promise.all([
		db.query(
			`SELECT tt.task_id AS __task_id, tg.* FROM task_tags tt INNER JOIN tags tg ON tg.id = tt.tag_id
			  WHERE tt.task_id = ANY(?::int[]) ORDER BY tt.task_id, tt.position ASC, tg.id ASC`,
			[ids]
		),
		full ? db.query('SELECT task_id AS __task_id, * FROM subtasks WHERE task_id = ANY(?::int[]) ORDER BY task_id, position ASC, id ASC', [ids]) : [],
		full ? db.query(
			`SELECT ta.task_id AS __task_id, u.id, u.username, u.email, u.avatar_url
			   FROM task_assignees ta JOIN users u ON u.id = ta.user_id
			  WHERE ta.task_id = ANY(?::int[]) ORDER BY ta.task_id, u.username ASC`,
			[ids]
		) : [],
		full ? db.query('SELECT task_id AS __task_id, id, filename, mime, size_bytes, created_at FROM task_attachments WHERE task_id = ANY(?::int[]) ORDER BY task_id, id ASC', [ids]) : [],
	]);
	const mTags = byTask(tags), mSub = byTask(subtasks), mAss = byTask(assignees), mAtt = byTask(atts);
	for (const t of tasks) {
		t.tags = mTags.get(t.id) || [];
		if (full) {
			t.subtasks = mSub.get(t.id) || [];
			t.assignees = mAss.get(t.id) || [];
			t.attachments = (mAtt.get(t.id) || []).map((a) => ({ ...a, url: `/api/attachments/${a.id}` }));
		}
	}
	return tasks;
}

async function list(boardId) {
	let tasks;
	if (boardId) {
		tasks = await db.query(
			'SELECT t.* FROM tasks t INNER JOIN categories c ON c.id = t.category_id WHERE c.board_id = ? ORDER BY t.position ASC, t.id ASC',
			[boardId]
		);
	} else {
		tasks = await db.query('SELECT * FROM tasks ORDER BY position ASC, id ASC');
	}
	return hydrate(tasks);
}

async function listByCategory(categoryId) {
	const tasks = await db.query('SELECT * FROM tasks WHERE category_id = ? ORDER BY position ASC, id ASC', [categoryId]);
	return hydrate(tasks, { full: false });
}

async function get(id) {
	const rows = await db.query('SELECT * FROM tasks WHERE id = ?', [id]);
	if (!rows[0]) return null;
	await hydrate(rows);
	return rows[0];
}

async function create({ title, description, category_id, due_at }) {
	let position = 1;
	if (category_id) {
		const max = await db.query('SELECT COALESCE(MAX(position),0) AS maxp FROM tasks WHERE category_id = ?', [category_id]);
		position = (max[0]?.maxp || 0) + 1;
	}
	const result = await db.query('INSERT INTO tasks (title, description, category_id, due_at, position) VALUES (?,?,?,?,?)', [title, description || null, category_id, due_at || null, position]);
	return get(result.insertId);
}

async function update(id, { title, description, category_id, due_at }) {
	await db.query('UPDATE tasks SET title = ?, description = ?, category_id = ?, due_at = ? WHERE id = ?', [title, description || null, category_id, due_at || null, id]);
	return get(id);
}

async function remove(id) {
	await db.query('DELETE FROM tasks WHERE id = ?', [id]);
}

// Grava as posições 1..n na ordem dada, num único UPDATE (antes era um UPDATE por tarefa)
async function setPositions(ids) {
	if (!ids.length) return;
	await db.query(
		`UPDATE tasks t SET position = v.pos
		   FROM unnest(?::int[]) WITH ORDINALITY AS v(id, pos)
		  WHERE t.id = v.id AND t.position IS DISTINCT FROM v.pos`,
		[ids]
	);
}

async function move(id, toCategoryId, toPosition) {
	// Reposiciona task na nova categoria e reorganiza posições corretamente
	const task = await get(id);
	if (!task) return null;

	const fromCategoryId = task.category_id;

	// 1) Compacta posições na categoria de origem (excluindo a task a mover)
	if (fromCategoryId && Number(fromCategoryId) !== Number(toCategoryId)) {
		const others = await db.query('SELECT id FROM tasks WHERE category_id = ? AND id <> ? ORDER BY position ASC', [fromCategoryId, id]);
		await setPositions(others.map((o) => o.id));
	}

	// 2) Monta a nova ordem na categoria destino (sem a task, e insere na posição desejada)
	const dest = await db.query('SELECT id FROM tasks WHERE category_id = ? AND id <> ? ORDER BY position ASC', [toCategoryId, id]);
	const destIds = dest.map(r => r.id);
	const maxPos = destIds.length + 1;
	const clamped = Math.max(1, Math.min(Number(toPosition) || 1, maxPos));
	// insere a task no índice (posição - 1)
	destIds.splice(clamped - 1, 0, id);

	// 3) Garante a categoria da task e aplica as posições finais no destino
	await db.query('UPDATE tasks SET category_id = ? WHERE id = ?', [toCategoryId, id]);
	await setPositions(destIds);

	return get(id);
}

async function reorder(categoryId, orderIds) {
	const existing = await db.query('SELECT id FROM tasks WHERE category_id = ? ORDER BY position ASC', [categoryId]);
	const map = new Set(existing.map((r) => r.id));
	// ordem pedida primeiro; as que ficaram de fora mantêm a ordem relativa no fim
	const ordered = orderIds.filter((tid) => map.has(tid));
	const seen = new Set(ordered);
	existing.forEach((r) => { if (!seen.has(r.id)) ordered.push(r.id); });
	await setPositions(ordered);
	return listByCategory(categoryId);
}

async function setTags(taskId, tagIds) {
	await db.query('DELETE FROM task_tags WHERE task_id = ?', [taskId]);
	let pos = 1;
	for (const tid of tagIds || []) {
		await db.query('INSERT INTO task_tags (task_id, tag_id, position) VALUES (?,?,?)', [taskId, tid, pos++]);
	}
	return get(taskId);
}

async function setAssignees(taskId, userIds) {
	await db.query('DELETE FROM task_assignees WHERE task_id = ?', [taskId]);
	for (const uid of userIds || []) {
		await db.query('INSERT INTO task_assignees (task_id, user_id) VALUES (?,?) ON CONFLICT (task_id, user_id) DO NOTHING', [taskId, uid]);
	}
	// Criar notificações para os usuários atribuídos
	const task = await get(taskId);
	// Descobrir board_id a partir da categoria
	const boardRow = await db.query('SELECT c.board_id FROM tasks t JOIN categories c ON c.id = t.category_id WHERE t.id = ?', [taskId]);
	const boardId = boardRow[0]?.board_id || null;
	for (const uid of userIds || []) {
		await db.query('INSERT INTO user_notifications (user_id, type, message, board_id, task_id) VALUES (?,?,?,?,?)', [uid, 'assignment', `Você foi atribuído à tarefa "${task.title}".`, boardId, taskId]);
	}
	return get(taskId);
}

module.exports = { list, listByCategory, get, create, update, remove, move, reorder, setTags, setAssignees };
