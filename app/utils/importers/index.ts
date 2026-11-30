import { parseLcl } from './lcl'
import { isTradeRepublicExport, parseTradeRepublic } from './tradeRepublic'
import type { ParsedStatement } from './types'
import { ImportFormatError } from './types'

export * from './types'
export { decodeBytes } from './decode'
export { parseLcl } from './lcl'
export { parseTradeRepublic } from './tradeRepublic'

/** Reconnaît le format de l'export (LCL ou Trade Republic) et le lit. */
export function parseStatement(text: string): ParsedStatement {
  if (text.trim() === '') throw new ImportFormatError('Le fichier est vide.')
  if (isTradeRepublicExport(text)) return parseTradeRepublic(text)
  if (/^\d{2}\/\d{2}\/\d{4};/m.test(text)) return parseLcl(text)
  throw new ImportFormatError('Format non reconnu : seuls les exports CSV LCL et Trade Republic sont pris en charge.')
}
