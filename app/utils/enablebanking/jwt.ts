import { fromBase64 } from '../vault'

/**
 * Signature des jetons Enable Banking **dans le navigateur** (WebCrypto) :
 * la clé privée ne quitte jamais l'appareil (cf. docs/plan.md §2.3).
 *
 * En-tête : `{ typ: 'JWT', alg: 'RS256', kid: <application_id> }`
 * Charge : `{ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp }` (24 h maximum).
 */

export const JWT_LIFETIME_SECONDS = 3600

export class PrivateKeyError extends Error {
  override name = 'PrivateKeyError'
}

function pemBody(pem: string, label: string): Uint8Array<ArrayBuffer> | undefined {
  const match = new RegExp(`-----BEGIN ${label}-----([\\s\\S]+?)-----END ${label}-----`).exec(pem)
  return match ? fromBase64(match[1]!.replace(/\s+/g, '')) : undefined
}

/** Longueur DER (forme courte ou longue). */
function derLength(length: number): number[] {
  if (length < 0x80) return [length]
  const bytes: number[] = []
  for (let n = length; n > 0; n >>= 8) bytes.unshift(n & 0xFF)
  return [0x80 | bytes.length, ...bytes]
}

function derSequence(...parts: number[][]): number[] {
  const content = parts.flat()
  return [0x30, ...derLength(content.length), ...content]
}

/** Enveloppe une clé RSA PKCS#1 (`BEGIN RSA PRIVATE KEY`) en PKCS#8, seul format importable par WebCrypto. */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array<ArrayBuffer> {
  const version = [0x02, 0x01, 0x00]
  // AlgorithmIdentifier : rsaEncryption (1.2.840.113549.1.1.1) + NULL
  const algorithm = derSequence([0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01, 0x01, 0x05, 0x00])
  const privateKey = [0x04, ...derLength(pkcs1.length), ...pkcs1]
  return new Uint8Array(derSequence(version, algorithm, privateKey))
}

/** Importe une clé privée PEM (PKCS#8 ou PKCS#1) pour signer en RS256. Clé non exportable. */
export async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const pkcs8 = pemBody(pem, 'PRIVATE KEY')
  const pkcs1 = pkcs8 ? undefined : pemBody(pem, 'RSA PRIVATE KEY')
  const der = pkcs8 ?? (pkcs1 ? pkcs1ToPkcs8(pkcs1) : undefined)
  if (!der) throw new PrivateKeyError('Fichier non reconnu : attendu une clé privée PEM (« BEGIN PRIVATE KEY »).')
  try {
    return await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  } catch {
    throw new PrivateKeyError('Clé privée illisible ou non RSA.')
  }
}

function base64Url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Signe un jeton d'accès à l'API Enable Banking. */
export async function signJwt(key: CryptoKey, applicationId: string, now: Date = new Date(), lifetime = JWT_LIFETIME_SECONDS): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000)
  const header = base64Url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: applicationId }))
  const payload = base64Url(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + lifetime }))
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${payload}`))
  return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`
}
