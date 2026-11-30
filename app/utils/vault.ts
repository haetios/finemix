/**
 * Coffre local chiffré par une phrase secrète (cf. docs/plan.md §2.1, §5).
 *
 * - clé AES-GCM 256 bits dérivée de la phrase par PBKDF2-SHA256 ;
 * - la clé n'est jamais stockée : elle reste en mémoire (non exportable) le
 *   temps de la session, après déverrouillage ;
 * - un « témoin » chiffré permet de vérifier la phrase sans rien déchiffrer d'autre.
 *
 * Phrase oubliée = contenu du coffre irrécupérable (il suffit alors de le
 * réinitialiser et de ressaisir les identifiants Enable Banking).
 */

export const VAULT_ITERATIONS = 600_000
const VERIFIER = 'finemix-vault-v1'

export interface EncryptedBlob {
  iv: string
  data: string
}

export interface VaultHeader {
  version: 1
  salt: string
  iterations: number
  verifier: EncryptedBlob
}

export class VaultError extends Error {
  override name = 'VaultError'
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

/**
 * @param context données associées (AES-GCM « additional data ») : authentifiées
 *   mais non chiffrées ; le déchiffrement échoue si elles diffèrent (ex. un
 *   enregistrement chiffré déplacé sous un autre identifiant).
 */
export async function encryptJson(key: CryptoKey, value: unknown, context?: string): Promise<EncryptedBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, ...(context ? { additionalData: encoder.encode(context) } : {}) }, key, encoder.encode(JSON.stringify(value)))
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) }
}

export async function decryptJson<T>(key: CryptoKey, blob: EncryptedBlob, context?: string): Promise<T> {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(blob.iv), ...(context ? { additionalData: encoder.encode(context) } : {}) }, key, fromBase64(blob.data))
    return JSON.parse(decoder.decode(plain)) as T
  } catch {
    throw new VaultError('Déchiffrement impossible : phrase secrète incorrecte ou données altérées.')
  }
}

/** Règles minimales de robustesse de la phrase secrète. */
export function passphraseIssue(passphrase: string): string | undefined {
  if (passphrase.length < 10) return 'Au moins 10 caractères.'
  if (new Set(passphrase).size < 5) return 'Trop peu de caractères différents.'
  return undefined
}

/** Crée un coffre : renvoie son en-tête (à stocker) et la clé déverrouillée. */
export async function createVault(passphrase: string, iterations = VAULT_ITERATIONS): Promise<{ header: VaultHeader, key: CryptoKey }> {
  const issue = passphraseIssue(passphrase)
  if (issue) throw new VaultError(`Phrase secrète trop faible : ${issue}`)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await deriveKey(passphrase, salt, iterations)
  const verifier = await encryptJson(key, VERIFIER)
  return { header: { version: 1, salt: toBase64(salt), iterations, verifier }, key }
}

/** La clé (ex. mémorisée sur l'appareil) ouvre-t-elle bien ce coffre ? */
export async function keyMatchesVault(header: VaultHeader, key: CryptoKey): Promise<boolean> {
  try {
    return (await decryptJson(key, header.verifier)) === VERIFIER
  } catch {
    return false
  }
}

/** Déverrouille un coffre existant. Lève une `VaultError` si la phrase est incorrecte. */
export async function unlockVault(header: VaultHeader, passphrase: string): Promise<CryptoKey> {
  const key = await deriveKey(passphrase, fromBase64(header.salt), header.iterations)
  let check: unknown
  try {
    check = await decryptJson(key, header.verifier)
  } catch {
    throw new VaultError('Phrase secrète incorrecte.')
  }
  if (check !== VERIFIER) throw new VaultError('Phrase secrète incorrecte.')
  return key
}
