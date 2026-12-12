'use strict';

const express = require('express');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { buildServer } = require('./server');
const tokens = require('./token');

const router = express.Router();

// Aceita o token no header (Authorization: Bearer kbn_...) ou no caminho (/api/mcp/kbn_...),
// já que alguns clientes (ex.: conectores personalizados do Claude) só permitem informar uma URL.
async function resolveUser(req) {
	const header = req.headers.authorization || '';
	const fromHeader = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
	const token = req.params.token || fromHeader;
	return tokens.findUser(token);
}

async function handle(req, res) {
	try {
		const user = await resolveUser(req);
		if (!user) {
			return res.status(401).json({
				jsonrpc: '2.0',
				error: { code: -32001, message: 'Token MCP inválido. Gere um em Perfil > Integração MCP.' },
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
