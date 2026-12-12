'use strict';

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { z } = require('zod');
const k = require('./kanban');

const INSTRUCTIONS = `Servidor MCP do Kanban de Tarefas (to-do-kanban) do usuário.
Hierarquia: quadro (board) > colunas (columns) > tarefas (tasks/cards) > subtarefas (checklist). Tags são por quadro.
- Comece com list_boards; use get_board para ver colunas e tarefas com seus ids.
- Descrições aceitam Markdown (padrão), HTML ou texto puro (description_format).
- Datas (due_at) em ISO 8601; sem fuso, são interpretadas como UTC.
- Migração do Trello: para cada quadro do Trello leia listas, cartões, etiquetas, checklists e (opcionalmente) comentários e anexos-link,
  e chame import_board UMA vez por quadro com tudo (listas -> columns, cartões -> cards, etiquetas -> tags com a cor do Trello,
  checklists -> checklists). Cartões/listas arquivados normalmente não devem ser importados.
  Quadros grandes podem ser enviados em partes: a primeira chamada cria o quadro, as seguintes passam board_id para anexar colunas/cartões
  (colunas com o mesmo nome são reaproveitadas).`;

const color = z.string().optional().describe('Hex (#3B82F6) ou nome de cor do Trello (green, red_dark, sky...)');
const tagInput = z.union([z.string(), z.object({ name: z.string(), color })]);
const subtaskInput = z.union([z.string(), z.object({ title: z.string(), done: z.boolean().optional() })]);
const descFormat = z.enum(['markdown', 'html', 'text']).optional().describe('Formato da descrição. Padrão: markdown');

const cardShape = {
	title: z.string().describe('Título do cartão'),
	description: z.string().optional(),
	description_format: descFormat,
	due_at: z.string().optional().describe('Prazo em ISO 8601'),
	tags: z.array(tagInput).optional().describe('Nomes das tags (criadas no quadro se não existirem)'),
	subtasks: z.array(subtaskInput).optional(),
	checklists: z.array(z.object({ name: z.string().optional(), items: z.array(subtaskInput) })).optional()
		.describe('Checklists estilo Trello; viram subtarefas'),
	comments: z.array(z.object({ author: z.string().optional(), date: z.string().optional(), text: z.string() })).optional()
		.describe('Comentários; são anexados ao fim da descrição'),
	links: z.array(z.object({ name: z.string().optional(), url: z.string() })).optional()
		.describe('Anexos do tipo link; são anexados ao fim da descrição'),
};

function ok(data) {
	return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function wrap(fn) {
	return async (args) => {
		try {
			return ok(await fn(args));
		} catch (e) {
			const known = e instanceof k.McpError || e.expose;
			const msg = known ? e.message : `Erro: ${e.message}`;
			if (!known) console.error('MCP tool error:', e);
			return { content: [{ type: 'text', text: msg }], isError: true };
		}
	};
}

function buildServer(user) {
	const uid = user.id;
	const server = new McpServer({ name: 'to-do-kanban', version: '1.0.0' }, { instructions: INSTRUCTIONS });
	const ro = { readOnlyHint: true };

	server.registerTool('list_boards', {
		title: 'Listar quadros',
		description: 'Lista os quadros do usuário (próprios e compartilhados) com contagem de colunas e tarefas.',
		inputSchema: {},
		annotations: ro,
	}, wrap(() => k.listBoards(uid)));

	server.registerTool('get_board', {
		title: 'Ver quadro',
		description: 'Retorna colunas, tags e tarefas de um quadro (com ids). Use include_descriptions para trazer o texto das descrições.',
		inputSchema: { board_id: z.number().int(), include_descriptions: z.boolean().optional() },
		annotations: ro,
	}, wrap(({ board_id, include_descriptions }) => k.getBoard(uid, board_id, { includeDescriptions: !!include_descriptions })));

	server.registerTool('get_task', {
		title: 'Ver tarefa',
		description: 'Detalhes de uma tarefa: descrição, tags, subtarefas, prazo e coluna.',
		inputSchema: { task_id: z.number().int() },
		annotations: ro,
	}, wrap(({ task_id }) => k.getTask(uid, task_id)));

	server.registerTool('search_tasks', {
		title: 'Buscar tarefas',
		description: 'Busca tarefas por texto no título, descrição ou nome de tag (em todos os quadros ou em um).',
		inputSchema: { query: z.string().min(1), board_id: z.number().int().optional() },
		annotations: ro,
	}, wrap(({ query, board_id }) => k.searchTasks(uid, query, board_id)));

	server.registerTool('create_board', {
		title: 'Criar quadro',
		description: 'Cria um quadro, opcionalmente já com colunas. Se o nome já existir, recebe um sufixo "(2)".',
		inputSchema: {
			name: z.string(), description: z.string().optional(), color,
			columns: z.array(z.object({ name: z.string(), description: z.string().optional(), color })).optional(),
		},
	}, wrap((a) => k.createBoard(uid, a)));

	server.registerTool('update_board', {
		title: 'Editar quadro',
		description: 'Altera nome, descrição ou cor de um quadro.',
		inputSchema: { board_id: z.number().int(), name: z.string().optional(), description: z.string().optional(), color },
	}, wrap(({ board_id, ...patch }) => k.updateBoard(uid, board_id, patch)));

	server.registerTool('create_column', {
		title: 'Criar coluna',
		description: 'Cria uma coluna no quadro (no fim, ou na posição indicada, 1 = primeira).',
		inputSchema: { board_id: z.number().int(), name: z.string(), description: z.string().optional(), color, position: z.number().int().min(1).optional() },
	}, wrap(({ board_id, ...rest }) => k.createColumn(uid, board_id, rest)));

	server.registerTool('update_column', {
		title: 'Editar coluna',
		description: 'Renomeia, muda cor/descrição ou reposiciona uma coluna.',
		inputSchema: { column_id: z.number().int(), name: z.string().optional(), description: z.string().optional(), color, position: z.number().int().min(1).optional() },
	}, wrap(({ column_id, ...patch }) => k.updateColumn(uid, column_id, patch)));

	server.registerTool('delete_column', {
		title: 'Excluir coluna',
		description: 'Exclui uma coluna E TODAS as tarefas dela. Irreversível.',
		inputSchema: { column_id: z.number().int() },
		annotations: { destructiveHint: true },
	}, wrap(({ column_id }) => k.deleteColumn(uid, column_id)));

	server.registerTool('create_tag', {
		title: 'Criar tag',
		description: 'Cria uma tag no quadro (ou retorna a existente com o mesmo nome).',
		inputSchema: { board_id: z.number().int(), name: z.string(), color },
	}, wrap(({ board_id, ...rest }) => k.createTag(uid, board_id, rest)));

	server.registerTool('create_task', {
		title: 'Criar tarefa',
		description: 'Cria uma tarefa numa coluna, com descrição, prazo, tags e subtarefas. position: 1 = topo; padrão = fim.',
		inputSchema: { column_id: z.number().int(), position: z.number().int().min(1).optional(), ...cardShape },
	}, wrap(({ column_id, ...card }) => k.createTask(uid, column_id, card)));

	server.registerTool('update_task', {
		title: 'Editar tarefa',
		description: 'Altera título, descrição, prazo (null remove) ou substitui a lista de tags de uma tarefa.',
		inputSchema: {
			task_id: z.number().int(), title: z.string().optional(), description: z.string().optional(), description_format: descFormat,
			due_at: z.string().nullable().optional(), tags: z.array(tagInput).optional(),
		},
	}, wrap(({ task_id, ...patch }) => k.updateTask(uid, task_id, patch)));

	server.registerTool('move_task', {
		title: 'Mover tarefa',
		description: 'Move uma tarefa para outra coluna (do mesmo quadro ou de outro) e/ou posição.',
		inputSchema: { task_id: z.number().int(), column_id: z.number().int(), position: z.number().int().min(1).optional() },
	}, wrap(({ task_id, column_id, position }) => k.moveTask(uid, task_id, column_id, position)));

	server.registerTool('delete_task', {
		title: 'Excluir tarefa',
		description: 'Exclui uma tarefa. Irreversível.',
		inputSchema: { task_id: z.number().int() },
		annotations: { destructiveHint: true },
	}, wrap(({ task_id }) => k.deleteTask(uid, task_id)));

	server.registerTool('add_subtasks', {
		title: 'Adicionar subtarefas',
		description: 'Adiciona itens de checklist (subtarefas) a uma tarefa. Títulos repetidos na mesma tarefa são ignorados.',
		inputSchema: { task_id: z.number().int(), items: z.array(subtaskInput).min(1) },
	}, wrap(({ task_id, items }) => k.addSubtasks(uid, task_id, items)));

	server.registerTool('update_subtask', {
		title: 'Editar subtarefa',
		description: 'Marca/desmarca, renomeia ou exclui (delete: true) uma subtarefa.',
		inputSchema: { subtask_id: z.number().int(), title: z.string().optional(), done: z.boolean().optional(), delete: z.boolean().optional() },
	}, wrap(({ subtask_id, ...patch }) => k.updateSubtask(uid, subtask_id, patch)));

	server.registerTool('import_board', {
		title: 'Importar quadro (ex.: Trello)',
		description: 'Importa um quadro inteiro numa única transação: colunas na ordem dada, cartões na ordem dada, com tags, checklists, '
			+ 'prazos, comentários e links. Ideal para migrar do Trello. Sem board_id cria um quadro novo; com board_id anexa a um existente '
			+ '(reaproveitando colunas de mesmo nome) — útil para enviar quadros grandes em partes.',
		inputSchema: {
			name: z.string().optional().describe('Nome do quadro novo (obrigatório se não houver board_id)'),
			board_id: z.number().int().optional(),
			description: z.string().optional(),
			color,
			labels: z.array(z.object({ name: z.string(), color })).optional().describe('Etiquetas do quadro com suas cores'),
			columns: z.array(z.object({
				name: z.string(), description: z.string().optional(), color,
				cards: z.array(z.object(cardShape)).optional(),
			})),
		},
	}, wrap(async (a) => {
		if (!a.board_id && !a.name) throw new k.McpError('Informe name (quadro novo) ou board_id (quadro existente).');
		return k.importBoard(uid, a);
	}));

	return server;
}

module.exports = { buildServer };
