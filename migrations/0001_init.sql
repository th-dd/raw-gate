-- 配置主表：D1 是权威存储（AGENTS.md §3.2）
CREATE TABLE IF NOT EXISTS proxy_config (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at INTEGER NOT NULL
);

-- 加密机密（GitHub Token），salt/iv 与密文同存，key_version 供轮换（§6）
CREATE TABLE IF NOT EXISTS secure_config (
	name TEXT PRIMARY KEY,
	salt TEXT NOT NULL,
	iv TEXT NOT NULL,
	ciphertext TEXT NOT NULL,
	key_version INTEGER NOT NULL DEFAULT 1,
	updated_at INTEGER NOT NULL
);
