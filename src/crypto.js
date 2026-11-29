// HKDF-SHA256 派生 + AES-GCM；密钥分量只来自 env.ADMIN_TOKEN（AGENTS.md §6）
const INFO = "raw-gate/config-encryption/v1";
const encoder = new TextEncoder();

export function toBase64(bytes) {
	let binary = "";
	for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
	return btoa(binary);
}

export function fromBase64(text) {
	const binary = atob(text);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
	return out;
}

async function deriveKey(adminToken, salt) {
	const baseKey = await crypto.subtle.importKey("raw", encoder.encode(adminToken), "HKDF", false, ["deriveKey"]);
	return crypto.subtle.deriveKey(
		{ name: "HKDF", hash: "SHA-256", salt, info: encoder.encode(INFO) },
		baseKey,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
}

/** @returns {Promise<{salt: string, iv: string, ciphertext: string}>} */
export async function seal(adminToken, plaintext) {
	const salt = crypto.getRandomValues(new Uint8Array(32));
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const key = await deriveKey(adminToken, salt);
	const ciphertext = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv },
		key,
		encoder.encode(plaintext),
	);
	return { salt: toBase64(salt), iv: toBase64(iv), ciphertext: toBase64(ciphertext) };
}

export async function open_(adminToken, { salt, iv, ciphertext }) {
	const key = await deriveKey(adminToken, fromBase64(salt));
	const plaintext = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: fromBase64(iv) },
		key,
		fromBase64(ciphertext),
	);
	return new TextDecoder().decode(plaintext);
}

/** 常量时间比较，避免按前缀泄露 */
export function timingSafeEqual(a, b) {
	const left = encoder.encode(a ?? "");
	const right = encoder.encode(b ?? "");
	if (left.length !== right.length) return false;
	let diff = 0;
	for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
	return diff === 0;
}

export function maskSecret(value) {
	if (!value) return null;
	if (value.length <= 8) return "•".repeat(value.length);
	return value.slice(0, 4) + "•".repeat(8) + value.slice(-4);
}
