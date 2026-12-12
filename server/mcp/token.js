'use strict';

const crypto = require('crypto');
const db = require('../models/database');

const PREFIX = 'kbn_';

function hash(token) {
	return crypto.createHash('sha256').update(token).digest('hex');
}

// Gera um novo token (invalida o anterior). O token em texto só é mostrado uma vez.
async function issue(userId) {
	const token = PREFIX + crypto.randomBytes(24).toString('base64url');
	await db.query('UPDATE users SET mcp_token_hash = ?, mcp_token_created_at = now() WHERE id = ?', [hash(token), userId]);
	return token;
}

async function revoke(userId) {
	await db.query('UPDATE users SET mcp_token_hash = NULL, mcp_token_created_at = NULL WHERE id = ?', [userId]);
}

async function status(userId) {
	const row = await db.queryOne('SELECT mcp_token_created_at FROM users WHERE id = ?', [userId]);
	return { active: !!row?.mcp_token_created_at, created_at: row?.mcp_token_created_at || null };
}

async function findUser(token) {
	if (!token || !token.startsWith(PREFIX)) return null;
	return db.queryOne('SELECT id, username, email, is_admin FROM users WHERE mcp_token_hash = ?', [hash(token)]);
}

module.exports = { issue, revoke, status, findUser };
