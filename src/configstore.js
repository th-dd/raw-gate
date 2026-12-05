// 配置存储：SQLite 后端 Durable Object，单实例，强一致（无 D1/KV 绑定）
import { DurableObject } from "cloudflare:workers";
import { maskSecret, open_, seal } from "./crypto.js";

const DEFAULTS = { domainMappings: {}, artifactProxy: true, browseEnabled: true };
const PUBLIC_FIELDS = ["domainMappings", "artifactProxy", "browseEnabled"];

function pick(record) {
	const out = { ...DEFAULTS };
	for (const field of PUBLIC_FIELDS) if (record[field] !== undefined) out[field] = record[field];
	return out;
}

export class ConfigStore extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
		ctx.storage.sql.exec(
			"CREATE TABLE IF NOT EXISTS secret (name TEXT PRIMARY KEY, salt TEXT NOT NULL, iv TEXT NOT NULL, ciphertext TEXT NOT NULL, key_version INTEGER NOT NULL, updated_at INTEGER NOT NULL)",
		);
	}

	async snapshot() {
		const rows = this.ctx.storage.sql.exec("SELECT key, value FROM config").toArray();
		const record = {};
		for (const row of rows) {
			try {
				record[row.key] = JSON.parse(row.value);
			} catch {
				// 损坏行按缺省
			}
		}
		return pick(record);
	}

	async get() {
		return this.snapshot();
	}

	async patch(patch) {
		for (const [key, value] of Object.entries(patch)) {
			this.ctx.storage.sql.exec(
				"INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
				key,
				JSON.stringify(value),
			);
		}
		return this.snapshot();
	}

	async tokenRow() {
		return this.ctx.storage.sql.exec("SELECT salt, iv, ciphertext, key_version, updated_at FROM secret WHERE name = ?", "githubToken").toArray()[0];
	}

	async setToken(token) {
		const sealed = await seal(this.env.ADMIN_TOKEN, token);
		this.ctx.storage.sql.exec(
			"INSERT INTO secret (name, salt, iv, ciphertext, key_version, updated_at) VALUES (?, ?, ?, ?, ?, ?) " +
				"ON CONFLICT(name) DO UPDATE SET salt = excluded.salt, iv = excluded.iv, ciphertext = excluded.ciphertext, updated_at = excluded.updated_at",
			"githubToken",
			sealed.salt,
			sealed.iv,
			sealed.ciphertext,
			1,
			Date.now(),
		);
		return true;
	}

	async clearToken() {
		this.ctx.storage.sql.exec("DELETE FROM secret WHERE name = ?", "githubToken");
		return true;
	}

	/** 明文 Token，仅供 Worker 内部注入；解不开（ADMIN_TOKEN 换过）= null */
	async readToken() {
		const row = await this.tokenRow();
		if (!row) return null;
		try {
			return await open_(this.env.ADMIN_TOKEN, row);
		} catch {
			return null;
		}
	}

	async adminView() {
		const config = await this.snapshot();
		const row = await this.tokenRow();
		const token = row ? await this.readToken() : null;
		return {
			...config,
			githubToken: maskSecret(token),
			tokenSet: Boolean(row),
			tokenUpdatedAt: row?.updated_at ?? null,
			keyVersion: row?.key_version ?? 0,
		};
	}

	async rotate(oldToken, newToken) {
		const row = await this.tokenRow();
		if (!row) return 0;
		const plaintext = await open_(oldToken, row);
		const sealed = await seal(newToken, plaintext);
		this.ctx.storage.sql.exec(
			"UPDATE secret SET salt = ?, iv = ?, ciphertext = ?, key_version = key_version + 1, updated_at = ? WHERE name = ?",
			sealed.salt,
			sealed.iv,
			sealed.ciphertext,
			Date.now(),
			"githubToken",
		);
		return row.key_version + 1;
	}
}
