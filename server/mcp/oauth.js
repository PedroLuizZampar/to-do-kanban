'use strict';

// Servidor de autorização OAuth 2.1 (com PKCE e registro dinâmico de clientes) para o MCP.
// Fluxo usado pelos conectores do Claude: o cliente descobre os metadados em /.well-known,
// registra-se em /api/oauth/register, abre /api/oauth/authorize no navegador (tela de login
// do Kanban em /authorize.html) e troca o código por tokens em /api/oauth/token.

const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../models/database');

const JWT_SECRET = process.env.JWT_SECRET || 'kanban-app-secret-key-default';
const ACCESS_PREFIX = 'kat_';
const REFRESH_PREFIX = 'krt_';
const ACCESS_TTL_S = 60 * 60 * 24; // 1 dia
const REFRESH_TTL_S = 60 * 60 * 24 * 180; // 180 dias
const CODE_TTL_S = 300;
const SCOPE = 'kanban';

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');

function origin(req) {
	if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
	const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
	const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
	return `${proto}://${host}`;
}

function resourceMetadataUrl(req) {
	return `${origin(req)}/.well-known/oauth-protected-resource/api/mcp`;
}

function protectedResource(req) {
	const o = origin(req);
	return {
		resource: `${o}/api/mcp`,
		authorization_servers: [o],
		bearer_methods_supported: ['header'],
		scopes_supported: [SCOPE],
		resource_name: 'Kanban de Tarefas',
	};
}

function authServer(req) {
	const o = origin(req);
	return {
		issuer: o,
		authorization_endpoint: `${o}/api/oauth/authorize`,
		token_endpoint: `${o}/api/oauth/token`,
		registration_endpoint: `${o}/api/oauth/register`,
		revocation_endpoint: `${o}/api/oauth/revoke`,
		response_types_supported: ['code'],
		response_modes_supported: ['query'],
		grant_types_supported: ['authorization_code', 'refresh_token'],
		code_challenge_methods_supported: ['S256'],
		token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
		scopes_supported: [SCOPE],
	};
}

function oauthError(res, status, error, description) {
	return res.status(status).set('Cache-Control', 'no-store').json({ error, error_description: description });
}

// Aceita https em qualquer host e http apenas em localhost (clientes locais / Claude Code)
function validRedirect(uri) {
	try {
		const u = new URL(uri);
		if (u.hash) return false;
		if (u.protocol === 'https:') return true;
		if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return true;
		// esquemas próprios de apps nativos (ex.: claude://, cursor://)
		return /^[a-z][a-z0-9+.-]*:$/i.test(u.protocol) && !['javascript:', 'data:', 'file:', 'http:'].includes(u.protocol);
	} catch { return false; }
}

// Para loopback, a porta pode variar entre o registro e a autorização (RFC 8252)
function redirectMatches(registered, given) {
	if (registered.includes(given)) return true;
	try {
		const g = new URL(given);
		if (!['localhost', '127.0.0.1', '[::1]'].includes(g.hostname)) return false;
		return registered.some((r) => {
			try {
				const u = new URL(r);
				return u.hostname === g.hostname && u.pathname === g.pathname && u.protocol === g.protocol;
			} catch { return false; }
		});
	} catch { return false; }
}

async function getClient(clientId) {
	if (!clientId) return null;
	const row = await db.queryOne('SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id = ?', [clientId]);
	if (!row) return null;
	const uris = typeof row.redirect_uris === 'string' ? JSON.parse(row.redirect_uris) : row.redirect_uris;
	return { ...row, redirect_uris: uris || [] };
}

async function issueTokens(clientId, userId, scope) {
	const access = ACCESS_PREFIX + rand(32);
	const refresh = REFRESH_PREFIX + rand(32);
	await db.query(
		`INSERT INTO oauth_tokens (client_id, user_id, access_token_hash, refresh_token_hash, scope, access_expires_at, refresh_expires_at)
		 VALUES (?, ?, ?, ?, ?, now() + (? || ' seconds')::interval, now() + (? || ' seconds')::interval)`,
		[clientId, userId, sha(access), sha(refresh), scope || SCOPE, String(ACCESS_TTL_S), String(REFRESH_TTL_S)]
	);
	return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: scope || SCOPE };
}

// Usado pelo endpoint MCP: devolve o usuário dono de um access token válido
async function findUserByAccessToken(token) {
	if (!token || !token.startsWith(ACCESS_PREFIX)) return null;
	const row = await db.queryOne(
		`SELECT t.id AS token_id, u.id, u.username, u.email, u.is_admin
		   FROM oauth_tokens t JOIN users u ON u.id = t.user_id
		  WHERE t.access_token_hash = ? AND t.revoked_at IS NULL AND t.access_expires_at > now()`,
		[sha(token)]
	);
	if (!row) return null;
	db.query('UPDATE oauth_tokens SET last_used_at = now() WHERE id = ?', [row.token_id]).catch(() => {});
	const { token_id, ...user } = row;
	return user;
}

/* ------------------------------ Rotas ------------------------------ */

const wellKnown = express.Router();
const allowAll = (req, res, next) => { res.set('Access-Control-Allow-Origin', '*'); next(); };
wellKnown.use(allowAll);
wellKnown.get(['/oauth-protected-resource', '/oauth-protected-resource/*'], (req, res) => res.json(protectedResource(req)));
wellKnown.get(['/oauth-authorization-server', '/oauth-authorization-server/*', '/openid-configuration', '/openid-configuration/*'], (req, res) => res.json(authServer(req)));

const router = express.Router();
router.use(allowAll);
router.use(express.urlencoded({ extended: false }));

// Registro dinâmico de clientes (RFC 7591)
router.post('/register', async (req, res) => {
	try {
		const body = req.body || {};
		const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u) => typeof u === 'string') : [];
		if (!uris.length || !uris.every(validRedirect)) return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris inválidas.');
		const clientId = 'kbc_' + rand(16);
		const name = String(body.client_name || 'Cliente MCP').slice(0, 200);
		await db.query('INSERT INTO oauth_clients (client_id, client_name, redirect_uris) VALUES (?, ?, ?::jsonb)', [clientId, name, JSON.stringify(uris)]);
		res.status(201).set('Cache-Control', 'no-store').json({
			client_id: clientId,
			client_id_issued_at: Math.floor(Date.now() / 1000),
			client_name: name,
			redirect_uris: uris,
			grant_types: ['authorization_code', 'refresh_token'],
			response_types: ['code'],
			token_endpoint_auth_method: 'none',
		});
	} catch (e) {
		console.error('oauth register', e);
		oauthError(res, 500, 'server_error', 'Falha ao registrar cliente.');
	}
});

// Valida os parâmetros da autorização; usado pelo GET (navegador) e pelo POST de aprovação
async function checkAuthorizeParams(q) {
	const client = await getClient(q.client_id);
	if (!client) return { fatal: 'Aplicativo não reconhecido (client_id inválido). Tente conectar novamente.' };
	if (!q.redirect_uri || !redirectMatches(client.redirect_uris, q.redirect_uri)) return { fatal: 'Endereço de retorno (redirect_uri) não autorizado para este aplicativo.' };
	if (q.response_type !== 'code') return { client, error: 'unsupported_response_type' };
	if (!q.code_challenge || (q.code_challenge_method && q.code_challenge_method !== 'S256')) return { client, error: 'invalid_request', description: 'PKCE (S256) é obrigatório.' };
	return { client };
}

function redirectWith(uri, params) {
	const u = new URL(uri);
	Object.entries(params).forEach(([k, v]) => { if (v != null) u.searchParams.set(k, v); });
	return u.toString();
}

router.get('/authorize', async (req, res) => {
	try {
		const q = req.query;
		const chk = await checkAuthorizeParams(q);
		if (chk.fatal) return res.redirect(302, `/authorize.html?error=${encodeURIComponent(chk.fatal)}`);
		if (chk.error) return res.redirect(302, redirectWith(q.redirect_uri, { error: chk.error, error_description: chk.description, state: q.state }));
		const params = new URLSearchParams();
		['client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'resource'].forEach((k) => { if (q[k]) params.set(k, q[k]); });
		params.set('client_name', chk.client.client_name || 'Cliente MCP');
		res.redirect(302, `/authorize.html?${params.toString()}`);
	} catch (e) {
		console.error('oauth authorize', e);
		res.redirect(302, `/authorize.html?error=${encodeURIComponent('Erro interno. Tente novamente.')}`);
	}
});

// Chamado pela tela /authorize.html com o login do usuário (JWT do app)
router.post('/authorize/decision', express.json(), async (req, res) => {
	try {
		const header = req.headers.authorization || '';
		let userId;
		try { userId = jwt.verify(header.replace(/^Bearer\s+/i, ''), JWT_SECRET).id; } catch { return res.status(401).json({ error: 'Faça login para continuar.' }); }
		const q = req.body || {};
		const chk = await checkAuthorizeParams(q);
		if (chk.fatal) return res.status(400).json({ error: chk.fatal });
		if (chk.error) return res.json({ redirect: redirectWith(q.redirect_uri, { error: chk.error, error_description: chk.description, state: q.state }) });
		if (!q.approve) return res.json({ redirect: redirectWith(q.redirect_uri, { error: 'access_denied', error_description: 'O usuário negou o acesso.', state: q.state }) });
		const code = 'kco_' + rand(32);
		await db.query(
			`INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, expires_at)
			 VALUES (?, ?, ?, ?, ?, ?, now() + (? || ' seconds')::interval)`,
			[sha(code), q.client_id, userId, q.redirect_uri, q.code_challenge, q.scope || SCOPE, String(CODE_TTL_S)]
		);
		res.json({ redirect: redirectWith(q.redirect_uri, { code, state: q.state }) });
	} catch (e) {
		console.error('oauth decision', e);
		res.status(500).json({ error: 'Erro interno. Tente novamente.' });
	}
});

function clientIdFrom(req) {
	const basic = (req.headers.authorization || '').match(/^Basic\s+(.+)$/i);
	if (basic) {
		try { return decodeURIComponent(Buffer.from(basic[1], 'base64').toString().split(':')[0]); } catch { /* ignore */ }
	}
	return req.body?.client_id;
}

router.post('/token', async (req, res) => {
	try {
		const body = req.body || {};
		const clientId = clientIdFrom(req);
		if (body.grant_type === 'authorization_code') {
			if (!body.code || !body.code_verifier) return oauthError(res, 400, 'invalid_request', 'code e code_verifier são obrigatórios.');
			const row = await db.queryOne(
				`UPDATE oauth_codes SET used_at = now()
				  WHERE code_hash = ? AND used_at IS NULL AND expires_at > now()
				  RETURNING client_id, user_id, redirect_uri, code_challenge, scope`,
				[sha(body.code)]
			);
			if (!row) return oauthError(res, 400, 'invalid_grant', 'Código inválido, expirado ou já utilizado.');
			if (clientId && clientId !== row.client_id) return oauthError(res, 400, 'invalid_grant', 'Código emitido para outro cliente.');
			if (body.redirect_uri && body.redirect_uri !== row.redirect_uri) return oauthError(res, 400, 'invalid_grant', 'redirect_uri diferente.');
			const challenge = crypto.createHash('sha256').update(body.code_verifier).digest('base64url');
			if (challenge !== row.code_challenge) return oauthError(res, 400, 'invalid_grant', 'code_verifier inválido.');
			const tokens = await issueTokens(row.client_id, row.user_id, row.scope);
			return res.set('Cache-Control', 'no-store').json(tokens);
		}
		if (body.grant_type === 'refresh_token') {
			if (!body.refresh_token) return oauthError(res, 400, 'invalid_request', 'refresh_token é obrigatório.');
			// Rotação: o refresh token antigo é revogado e um novo par é emitido
			const row = await db.queryOne(
				`UPDATE oauth_tokens SET revoked_at = now()
				  WHERE refresh_token_hash = ? AND revoked_at IS NULL AND refresh_expires_at > now()
				  RETURNING client_id, user_id, scope`,
				[sha(body.refresh_token)]
			);
			if (!row) return oauthError(res, 400, 'invalid_grant', 'Refresh token inválido ou expirado.');
			if (clientId && clientId !== row.client_id) return oauthError(res, 400, 'invalid_grant', 'Token emitido para outro cliente.');
			const tokens = await issueTokens(row.client_id, row.user_id, row.scope);
			return res.set('Cache-Control', 'no-store').json(tokens);
		}
		return oauthError(res, 400, 'unsupported_grant_type', 'Use authorization_code ou refresh_token.');
	} catch (e) {
		console.error('oauth token', e);
		oauthError(res, 500, 'server_error', 'Erro interno.');
	}
});

router.post('/revoke', async (req, res) => {
	const t = req.body?.token;
	if (t) {
		await db.query('UPDATE oauth_tokens SET revoked_at = now() WHERE (access_token_hash = ? OR refresh_token_hash = ?) AND revoked_at IS NULL', [sha(t), sha(t)]).catch(() => {});
	}
	res.status(200).end();
});

/* ------------------- Conexões do usuário (tela de perfil) ------------------- */

// Agrupa por nome do app: o Claude pode registrar mais de um cliente para a mesma conexão
async function listConnections(userId) {
	return db.query(
		`SELECT MIN(t.client_id) AS client_id, COALESCE(c.client_name, 'Cliente MCP') AS client_name,
		        MIN(t.created_at) AS connected_at, MAX(COALESCE(t.last_used_at, t.created_at)) AS last_used_at
		   FROM oauth_tokens t LEFT JOIN oauth_clients c ON c.client_id = t.client_id
		  WHERE t.user_id = ? AND t.revoked_at IS NULL AND t.refresh_expires_at > now()
		  GROUP BY COALESCE(c.client_name, 'Cliente MCP')
		  ORDER BY last_used_at DESC`,
		[userId]
	);
}

// Desconecta o app (todos os clientes com o mesmo nome) para este usuário
async function revokeConnection(userId, clientId) {
	await db.query(
		`UPDATE oauth_tokens t SET revoked_at = now()
		  WHERE t.user_id = ? AND t.revoked_at IS NULL
		    AND (t.client_id = ? OR t.client_id IN (
		          SELECT c2.client_id FROM oauth_clients c2
		           WHERE c2.client_name = (SELECT c1.client_name FROM oauth_clients c1 WHERE c1.client_id = ?)))`,
		[userId, clientId, clientId]
	);
}

module.exports = { router, wellKnown, findUserByAccessToken, resourceMetadataUrl, listConnections, revokeConnection };
