const { Pool } = require('pg');

const {
	DATABASE_URL,
	DB_HOST = 'localhost',
	DB_USER = 'postgres',
	DB_PASSWORD = '',
	DB_NAME = 'kanban',
	DB_PORT = 5432,
	DB_SSL = 'false',
} = process.env;

// Em ambiente serverless (Vercel) cada instância da função tem seu próprio pool,
// então mantemos poucas conexões por instância.
const IS_SERVERLESS = !!process.env.VERCEL;

let pool;

function buildConfig() {
	if (DATABASE_URL) {
		const needsSsl = !/sslmode=disable/i.test(DATABASE_URL) && !/localhost|127\.0\.0\.1/.test(DATABASE_URL);
		return {
			connectionString: DATABASE_URL,
			ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
		};
	}
	return {
		host: DB_HOST,
		user: DB_USER,
		password: DB_PASSWORD,
		database: DB_NAME,
		port: Number(DB_PORT),
		ssl: /^true$/i.test(DB_SSL) ? { rejectUnauthorized: false } : undefined,
	};
}

async function getPool() {
	if (!pool) {
		pool = new Pool({
			...buildConfig(),
			max: IS_SERVERLESS ? 3 : 10,
			idleTimeoutMillis: IS_SERVERLESS ? 10000 : 30000,
			connectionTimeoutMillis: 15000,
		});
		// Evita derrubar o processo se uma conexão ociosa cair (ex.: Neon suspendeu o compute)
		pool.on('error', (err) => console.error('Erro no pool do Postgres:', err.message));
	}
	return pool;
}

module.exports = { getPool, buildConfig };
