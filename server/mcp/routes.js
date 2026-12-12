'use strict';

const express = require('express');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { buildServer } = require('./server');
const tokens = require('./token');
const oauth = require('./oauth');

const router = express.Router();

// Aceita o token no header (Authorization: Bearer kbn_...) ou no caminho (/api/mcp/kbn_...),
// já que alguns clientes (ex.: conectores personalizados do Claude) só permitem informar uma URL.
async function resolveUser(req) {
	const header = req.headers.authorization || '';
	const fromHeader = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
	const token = req.params.token || fromHeader;
	if (token && token.startsWith('kat_')) return oauth.findUserByAccessToken(token);
	return tokens.findUser(token);
}

async function handle(req, res) {
	try {
		const user = await resolveUser(req);
		if (!user) {
			// O cabeçalho WWW-Authenticate aponta para os metadados OAuth: é assim que o Claude
			// descobre que precisa abrir a tela de login do Kanban.
			res.set('WWW-Authenticate', `Bearer resource_metadata="${oauth.resourceMetadataUrl(req)}"`);
			return res.status(401).json({
				jsonrpc: '2.0',
				error: { code: -32001, message: 'Não autorizado. Conecte-se pelo login do Kanban ou use um token de Perfil > Conectar ao Claude.' },
				id: null,
			});
		}
		// Modo stateless: um servidor/transporte por requisição (ideal para serverless)
		const server = buildServer(user);
		const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
		res.on('close', () => { transport.close(); server.close(); });
		await server.connect(transport);
		await transport.handleRequest(req, res, req.body);
	} catch (e) {
		console.error('Erro no endpoint MCP:', e);
		if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Erro interno' }, id: null });
	}
}

function methodNotAllowed(req, res) {
	res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Método não permitido.' }, id: null });
}

router.post('/', handle);
router.post('/:token', handle);
router.get(['/', '/:token'], methodNotAllowed);
router.delete(['/', '/:token'], methodNotAllowed);

module.exports = router;
