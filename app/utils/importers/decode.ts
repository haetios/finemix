/**
 * Décode le contenu brut d'un fichier : UTF-8 si valide, sinon Windows-1252
 * (encodage habituel des exports bancaires français). Retire le BOM éventuel.
 */
export function decodeBytes(bytes: ArrayBuffer | Uint8Array): string {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes)
  }
  return text.replace(/^\uFEFF/, '')
}
