'use client';

/**
 * End-to-End Encryption (E2EE) engine for LIVE CHAT (SMS + File Chunks + Metadata).
 * Uses Web Crypto API:
 * - ECDH P-256 identity keypairs per user (stored locally in IndexedDB)
 * - AES-256-GCM symmetric keys per conversation (wrapped per member via ECDH + SHA-256 HKDF-like derivation)
 * - Encrypts message text, reply previews, file names/types/thumbnails, and raw file chunks
 *   BEFORE any data leaves the browser for Firestore.
 */

export const E2E_PREFIX = 'e2e:v1:';
const E2E_CHUNK_MAGIC = [0x45, 0x32, 0x45, 0x31] as const; // "E2E1"
const IDB_NAME = 'ecl_chat_e2ee_v1';
const IDB_STORE = 'keys';

export interface E2EIdentityKeyRecord {
  uid: string;
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  publicKeyJwk: string;
}

const identityMemoryCache = new Map<string, E2EIdentityKeyRecord>();
const chatKeyMemoryCache = new Map<string, CryptoKey>();

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Encriptação ponta-a-ponta indisponível neste navegador.');
  }
  return subtle;
}

export function e2eBytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, i + step);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function e2eBase64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function openKeyDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openKeyDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        resolve((req.result as T | undefined) ?? null);
        db.close();
      };
      req.onerror = () => {
        resolve(null);
        db.close();
      };
    } catch {
      resolve(null);
      db.close();
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openKeyDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.put(value, key);
      req.onsuccess = () => {
        resolve();
        db.close();
      };
      req.onerror = () => {
        resolve();
        db.close();
      };
    } catch {
      resolve();
      db.close();
    }
  });
}

export async function ensureUserE2EIdentity(
  uid: string
): Promise<E2EIdentityKeyRecord> {
  const cached = identityMemoryCache.get(uid);
  if (cached) return cached;

  const stored = await idbGet<{
    publicKey: CryptoKey;
    privateKey: CryptoKey;
    publicKeyJwk: string;
  }>(`identity_${uid}`);

  if (stored?.publicKey && stored?.privateKey && stored?.publicKeyJwk) {
    const rec: E2EIdentityKeyRecord = {
      uid,
      publicKey: stored.publicKey,
      privateKey: stored.privateKey,
      publicKeyJwk: stored.publicKeyJwk,
    };
    identityMemoryCache.set(uid, rec);
    return rec;
  }

  const subtle = getSubtle();
  const keyPair = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const pubJwk = await subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = JSON.stringify(pubJwk);

  const rec: E2EIdentityKeyRecord = {
    uid,
    publicKey: keyPair.publicKey,
    privateKey: keyPair.privateKey,
    publicKeyJwk,
  };
  identityMemoryCache.set(uid, rec);
  await idbSet(`identity_${uid}`, {
    publicKey: keyPair.publicKey,
    privateKey: keyPair.privateKey,
    publicKeyJwk,
  });
  return rec;
}

export async function generateChatSymmetricKey(): Promise<CryptoKey> {
  const subtle = getSubtle();
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

export async function getCachedChatKey(
  myUid: string,
  chatId: string
): Promise<CryptoKey | null> {
  const memKey = `${myUid}:${chatId}`;
  const inMem = chatKeyMemoryCache.get(memKey);
  if (inMem) return inMem;

  const stored = await idbGet<CryptoKey>(`chat_${myUid}_${chatId}`);
  if (stored) {
    chatKeyMemoryCache.set(memKey, stored);
    return stored;
  }
  return null;
}

export async function setCachedChatKey(
  myUid: string,
  chatId: string,
  key: CryptoKey
): Promise<void> {
  chatKeyMemoryCache.set(`${myUid}:${chatId}`, key);
  await idbSet(`chat_${myUid}_${chatId}`, key);
}

async function deriveSharedAesWrapKey(params: {
  myPrivateKey: CryptoKey;
  peerPublicKeyJwk: string;
  chatId: string;
}): Promise<CryptoKey> {
  const subtle = getSubtle();
  const parsedJwk = JSON.parse(params.peerPublicKeyJwk) as JsonWebKey;
  const peerPublicKey = await subtle.importKey(
    'jwk',
    parsedJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedBits = await subtle.deriveBits(
    { name: 'ECDH', public: peerPublicKey },
    params.myPrivateKey,
    256
  );

  // Bind derived wrapping key to chatId using SHA-256 context domain separation
  const contextBytes = new TextEncoder().encode(`ecl-e2ee-wrap-v1:${params.chatId}:`);
  const combined = new Uint8Array(contextBytes.length + sharedBits.byteLength);
  combined.set(contextBytes, 0);
  combined.set(new Uint8Array(sharedBits), contextBytes.length);
  const digest = await subtle.digest('SHA-256', toArrayBuffer(combined));

  return subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function wrapChatKeyForMember(params: {
  chatKey: CryptoKey;
  senderIdentity: E2EIdentityKeyRecord;
  recipientPublicKeyJwk: string;
  chatId: string;
}): Promise<{ iv: string; wrappedKeyB64: string; senderPubJwk: string }> {
  const subtle = getSubtle();
  const rawChatKey = await subtle.exportKey('raw', params.chatKey);
  const wrapKey = await deriveSharedAesWrapKey({
    myPrivateKey: params.senderIdentity.privateKey,
    peerPublicKeyJwk: params.recipientPublicKeyJwk,
    chatId: params.chatId,
  });
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    wrapKey,
    rawChatKey
  );
  return {
    iv: e2eBytesToBase64(iv),
    wrappedKeyB64: e2eBytesToBase64(new Uint8Array(encrypted)),
    senderPubJwk: params.senderIdentity.publicKeyJwk,
  };
}

export async function unwrapChatKeyForMember(params: {
  recipientIdentity: E2EIdentityKeyRecord;
  senderPubJwk: string;
  iv: string;
  wrappedKeyB64: string;
  chatId: string;
}): Promise<CryptoKey> {
  const subtle = getSubtle();
  const wrapKey = await deriveSharedAesWrapKey({
    myPrivateKey: params.recipientIdentity.privateKey,
    peerPublicKeyJwk: params.senderPubJwk,
    chatId: params.chatId,
  });
  const ivBytes = e2eBase64ToBytes(params.iv);
  const cipherBytes = e2eBase64ToBytes(params.wrappedKeyB64);
  const rawChatKey = await subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(ivBytes) },
    wrapKey,
    toArrayBuffer(cipherBytes)
  );
  return subtle.importKey('raw', rawChatKey, { name: 'AES-GCM' }, true, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptTextE2E(
  chatKey: CryptoKey,
  plaintext: string
): Promise<string> {
  if (!plaintext) return '';
  const subtle = getSubtle();
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plainBytes = new TextEncoder().encode(plaintext);
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    chatKey,
    toArrayBuffer(plainBytes)
  );
  return `${E2E_PREFIX}${e2eBytesToBase64(iv)}:${e2eBytesToBase64(
    new Uint8Array(cipherBuf)
  )}`;
}

export async function decryptTextE2E(
  chatKey: CryptoKey | null | undefined,
  cipherOrPlain: string
): Promise<string> {
  if (!cipherOrPlain || typeof cipherOrPlain !== 'string') return '';
  if (!cipherOrPlain.startsWith(E2E_PREFIX)) {
    return cipherOrPlain;
  }
  if (!chatKey) {
    return '🔒 Mensagem encriptada (a sincronizar chave segura...)';
  }
  const rest = cipherOrPlain.slice(E2E_PREFIX.length);
  const colonIdx = rest.indexOf(':');
  if (colonIdx <= 0) {
    return '🔒 Mensagem encriptada';
  }
  const ivB64 = rest.slice(0, colonIdx);
  const ctB64 = rest.slice(colonIdx + 1);
  try {
    const subtle = getSubtle();
    const ivBytes = e2eBase64ToBytes(ivB64);
    const ctBytes = e2eBase64ToBytes(ctB64);
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(ivBytes) },
      chatKey,
      toArrayBuffer(ctBytes)
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return '🔒 Mensagem encriptada neste dispositivo';
  }
}

export async function encryptBytesE2E(
  chatKey: CryptoKey,
  rawBytes: Uint8Array
): Promise<Uint8Array> {
  const subtle = getSubtle();
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    chatKey,
    toArrayBuffer(rawBytes)
  );
  const cipherBytes = new Uint8Array(cipherBuf);
  const out = new Uint8Array(4 + 12 + cipherBytes.length);
  out.set(E2E_CHUNK_MAGIC, 0);
  out.set(iv, 4);
  out.set(cipherBytes, 16);
  return out;
}

export function isEncryptedBytesChunk(bytes: Uint8Array): boolean {
  return (
    bytes.length > 16 &&
    bytes[0] === E2E_CHUNK_MAGIC[0] &&
    bytes[1] === E2E_CHUNK_MAGIC[1] &&
    bytes[2] === E2E_CHUNK_MAGIC[2] &&
    bytes[3] === E2E_CHUNK_MAGIC[3]
  );
}

export async function decryptBytesE2E(
  chatKey: CryptoKey | null | undefined,
  chunkBytes: Uint8Array
): Promise<Uint8Array> {
  if (!isEncryptedBytesChunk(chunkBytes)) {
    return chunkBytes;
  }
  if (!chatKey) {
    throw new Error(
      'Chave segura E2EE ainda não sincronizada neste dispositivo para abrir este ficheiro.'
    );
  }
  const subtle = getSubtle();
  const iv = chunkBytes.subarray(4, 16);
  const cipher = chunkBytes.subarray(16);
  const plainBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    chatKey,
    toArrayBuffer(cipher)
  );
  return new Uint8Array(plainBuf);
}
