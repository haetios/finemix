import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { addMonths, daysBetween, lastDayOfMonth, parseFrDate, resolvePeriod } from '~/utils/dates'
import { normalizeLabel } from '~/utils/labels'
import { parseAmount } from '~/utils/money'
import { decodeBytes, ImportFormatError, parseLcl, parseStatement, parseTradeRepublic } from '~/utils/importers'

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8')
const LCL = fixture('lcl-courant.sample.csv')
const TR = fixture('trade-republic.sample.csv')

describe('parseAmount', () => {
  it.each([
    ['-28,9', ',', -2890],
    ['1234,56', ',', 123456],
    ['150', ',', 15000],
    ['-1,1', ',', -110],
    ['1 234,56', ',', 123456],
    ['86.580000', '.', 8658],
    ['-86.58', '.', -8658],
    ['-0.50', '.', -50],
    ['0.125', '.', 13],
    ['-0.125', '.', -13],
    ['7.2150000000', '.', 722],
    ['0,00', ',', 0],
    ['-0', ',', 0]
  ] as const)('%s (%s) → %i centimes', (text, sep, expected) => {
    expect(parseAmount(text, sep)).toBe(expected)
  })

  it.each(['', 'abc', '1,2,3', '12.5', '--3'])('refuse « %s » avec la virgule décimale', (text) => {
    expect(parseAmount(text, ',')).toBeUndefined()
  })
})

describe('dates', () => {
  it('lit les dates françaises et refuse les dates impossibles', () => {
    expect(parseFrDate('02/11/2026')).toBe('2026-11-02')
    expect(parseFrDate('30/10/26')).toBe('2026-10-30')
    expect(parseFrDate('31/02/2026')).toBeUndefined()
    expect(parseFrDate('2026-11-02')).toBeUndefined()
  })

  it('calcule les mois et les écarts', () => {
    expect(addMonths('2026-11', 2)).toBe('2027-01')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(lastDayOfMonth('2028-02')).toBe('2028-02-29')
    expect(daysBetween('2026-11-05', '2026-11-02')).toBe(3)
    expect(daysBetween('2026-03-28', '2026-04-02')).toBe(5) // passage à l'heure d'été
  })

  it('résout les périodes glissantes en incluant le mois en cours', () => {
    const today = new Date(2026, 10, 23)
    expect(resolvePeriod('current', today)).toMatchObject({ start: '2026-11-01', end: '2026-11-30', months: ['2026-11'] })
    expect(resolvePeriod('3m', today)).toMatchObject({ start: '2026-09-01', end: '2026-11-30', months: ['2026-09', '2026-10', '2026-11'] })
    expect(resolvePeriod('12m', new Date(2026, 0, 10)).start).toBe('2025-02-01')
  })
})

describe('normalizeLabel', () => {
  it.each([
    ['CB  KFC NANTES       01/11/26', 'KFC NANTES', '2026-11-01'],
    ['CB  LECLERC ATLANTIS 02/11/26', 'LECLERC ATLANTIS', '2026-11-02'],
    ['CB  LECLERC STATION  06/11/26', 'LECLERC STATION', '2026-11-06'],
    ['CB  SUMUP*CAFEDUQUAI 02/11/26', 'SUMUP CAFEDUQUAI', '2026-11-02'],
    ['CB  ANTHROPIC* CLAUD 02/11/26', 'ANTHROPIC CLAUD', '2026-11-02'],
    ['CB  MAG0042          09/11/26', 'MAG0042', '2026-11-09'],
    ['PRLV SEPA MATMUT 76030 ROUEN CEDE', 'MATMUT ROUEN CEDE', undefined],
    ['PRLV SEPA Pathe CinePass', 'PATHE CINEPASS', undefined],
    ['CB  PATHE Atlantis   03/11/26', 'PATHE ATLANTIS', '2026-11-03'],
    ['VIREMENT CAF DE DEPARTEMENT', 'CAF DE DEPARTEMENT', undefined],
    ['VIR INST YYYYY YYYYY', 'YYYYY YYYYY', undefined],
    ['VIR.PERMANENT XXXXX XXXXX', 'XXXXX XXXXX', undefined],
    ['VIR SEPA M XXXXX XXXXX', 'M XXXXX XXXXX', undefined],
    ['VIREMENT M XXXXX XXXXX', 'M XXXXX XXXXX', undefined],
    ['ASSURANCE MOYEN DE PAIEMENT', 'ASSURANCE MOYEN DE PAIEMENT', undefined],
    ['Prélèvement Électricité', 'PRELEVEMENT ELECTRICITE', undefined],
    // Synchronisation bancaire LCL (numéro de carte, porteur, préfixes empilés, référence).
    ['CARTE 1234567 CB FEU VERT 23/11/26 CBLM XXXXX XXXXX', 'FEU VERT', '2026-11-23'],
    ['CARTE 1234567 CB SUMUP*CAFEDUQUAI 20/11/26 CBLM XXXXX', 'SUMUP CAFEDUQUAI', '2026-11-20'],
    ['VIREMENT VIR SEPA M XXXXX XXXXX Matelas SCR000000123456', 'M XXXXX XXXXX MATELAS', undefined],
    ['VIREMENT INSTANTANE VIR INST MLLE YYYYY YYYYY', 'MLLE YYYYY YYYYY', undefined]
  ])('%s → %s', (raw, merchantKey, cardDate) => {
    expect(normalizeLabel(raw)).toEqual({ merchantKey, cardDate })
  })

  it('ne réduit jamais un libellé à une clé vide', () => {
    expect(normalizeLabel('CB').merchantKey).toBe('CB')
    expect(normalizeLabel('VIR 123456').merchantKey).toBe('VIR 123456')
  })
})

describe('parseLcl (exemple fictif)', () => {
  const statement = parseLcl(LCL)

  it('ignore l\'en-tête Excel et lit toutes les opérations sans erreur', () => {
    expect(statement.issues).toEqual([])
    expect(statement.transactions).toHaveLength(53)
  })

  it('contrôle la cohérence avec les lignes de solde', () => {
    expect(statement.openingBalance).toEqual({ date: '2026-11-01', amount: 1250 })
    expect(statement.closingBalance).toEqual({ date: '2026-11-22', amount: 51033 })
    expect(statement.balanceCheck?.consistent).toBe(true)
  })

  it('détecte une incohérence de solde', () => {
    const tampered = LCL.replace('22/11/2026;510,33', '22/11/2026;9,99')
    expect(parseLcl(tampered).balanceCheck).toMatchObject({ consistent: false, computedClosing: 51033 })
  })

  it('date les paiements CB à la date d\'achat', () => {
    const burger = statement.transactions.find(t => t.merchantKey === 'BURGER KING')!
    expect(burger).toMatchObject({ date: '2026-10-30', bookingDate: '2026-11-02', amount: -2780, kind: 'card' })
  })

  it('qualifie la nature des opérations', () => {
    const byKey = (key: string) => statement.transactions.find(t => t.merchantKey === key)!
    expect(byKey('MATMUT ROUEN CEDE').kind).toBe('debit')
    expect(byKey('ASSURANCE MOYEN DE PAIEMENT').kind).toBe('fee')
    expect(byKey('CAF DE DEPARTEMENT')).toMatchObject({ kind: 'transfer', amount: 18000 })
    expect(byKey('EMPLOYEUR')).toMatchObject({ kind: 'transfer', amount: 165000 })
  })

  it('produit des empreintes uniques et stables', () => {
    const hashes = statement.transactions.map(t => t.hash)
    expect(new Set(hashes).size).toBe(hashes.length)
    expect(parseLcl(LCL).transactions.map(t => t.hash)).toEqual(hashes)
  })

  it('distingue deux opérations identiques le même jour', () => {
    const line = '12/11/2026;-1,1;Carte;;CB  SUMUP*CAFEDUQUAI 10/11/26;;0;Divers'
    const { transactions } = parseLcl(`${line}\n${line}\n`)
    expect(transactions.map(t => t.hash)).toEqual([
      'lcl|2026-11-12|-110|CB SUMUP*CAFEDUQUAI 10/11/26|1',
      'lcl|2026-11-12|-110|CB SUMUP*CAFEDUQUAI 10/11/26|2'
    ])
  })

  it('importe les chèques (n° en 4e colonne, sans libellé) au lieu de les prendre pour des soldes', () => {
    const raw = [
      '23/11/2024;50;;00000 000000A',
      '20/01/2025;-120;Chèque;1234567;;;;',
      '25/01/2025;-2,5;Carte;;CB  VINCI AUTOROUTE  22/01/25;;0;Divers',
      '22/11/2026;-72,5;;00000 000000A'
    ].join('\n')
    const parsed = parseLcl(raw)
    expect(parsed.transactions).toHaveLength(2)
    expect(parsed.transactions[0]).toMatchObject({ amount: -12000, rawLabel: 'CHEQUE N° 1234567', kind: 'other' })
    expect(parsed.balanceCheck).toMatchObject({ consistent: true, computedClosing: -7250 })
  })

  it('accepte le fichier brut sans en-tête', () => {
    const raw = LCL.split('\n').slice(1).join('\n')
    expect(parseLcl(raw).transactions.map(t => t.hash)).toEqual(statement.transactions.map(t => t.hash))
  })
})

describe('parseTradeRepublic (exemple fictif)', () => {
  const statement = parseTradeRepublic(TR)

  it('lit aussi l\'export brut (« , », guillemets, dates ISO) à l\'identique', () => {
    const iso = (d: string) => d.replace(/^(\d{2})\/(\d{2})\/(\d{4})/, '$3-$2-$1')
    const raw = TR.trim().split(/\r?\n/).map((line, index) => line.split(';')
      .map((cell, column) => `"${index > 0 && column < 2 ? iso(cell) : cell}"`).join(',')).join('\n')
    expect(raw.split('\n')[1]).toMatch(/^"2026-10-16 14:32","2026-10-16","PEA",/)
    const parsed = parseTradeRepublic(raw)
    expect(parsed.issues).toEqual([])
    // Seule la copie brute des colonnes (`raw`) diffère.
    const withoutRaw = (list: typeof statement.transactions) => list.map(({ raw: _raw, ...rest }) => rest)
    expect(withoutRaw(parsed.transactions)).toEqual(withoutRaw(statement.transactions))
  })

  it('lit toutes les lignes avec leur identifiant', () => {
    expect(statement.issues).toEqual([])
    expect(statement.unknownTypes).toEqual([])
    expect(statement.transactions).toHaveLength(13)
    expect(statement.transactions[0]).toMatchObject({ externalId: '763c0508-ebf4-4f27-a70e-30e21ead9a5b', accountRef: 'PEA', amount: 100 })
  })

  it('inclut les frais dans l\'impact espèces et retrouve des soldes nuls', () => {
    const buy = statement.transactions.find(t => t.externalId === 'd5e4212f-318c-4c1d-9819-1b5b4f9ce0a2')!
    expect(buy).toMatchObject({ amount: -8758, kind: 'trade', accountRef: 'PEA' })
    expect(buy.raw).toMatchObject({ symbol: 'IE0002XZSHO1', shares: '12.0000000000' })

    for (const ref of ['DEFAULT', 'PEA']) {
      const total = statement.transactions.filter(t => t.accountRef === ref).reduce((s, t) => s + t.amount, 0)
      expect(total, ref).toBe(0)
    }
  })

  it('reconnaît les virements', () => {
    const transfers = statement.transactions.filter(t => t.kind === 'transfer')
    expect(transfers).toHaveLength(10)
    expect(statement.transactions.find(t => t.externalId === 'eabb0094-d707-4833-9c01-c9e6df10608f'))
      .toMatchObject({ amount: 20000, counterparty: 'M XXXXX XXXXX', merchantKey: 'M XXXXX XXXXX', date: '2026-11-02' })
  })

  it('signale les types inconnus sans perdre la ligne', () => {
    const extra = `${TR.trimEnd()}\n20/11/2026 10:00;20/11/2026;DEFAULT;CASH;INTEREST_PAYMENT;;;;;;0.410000;;-0.12;EUR;;;;Interest;id-interest;;;;\n`
    const parsed = parseTradeRepublic(extra)
    expect(parsed.unknownTypes).toEqual(['INTEREST_PAYMENT'])
    expect(parsed.transactions.at(-1)).toMatchObject({ amount: 29, kind: 'other' })
  })

  it('refuse un export sans les colonnes attendues', () => {
    expect(() => parseTradeRepublic('date;amount\n01/01/2026;1.00')).toThrow(ImportFormatError)
  })
})

describe('parseStatement', () => {
  it('reconnaît automatiquement le format', () => {
    expect(parseStatement(LCL).format).toBe('lcl')
    expect(parseStatement(TR).format).toBe('trade_republic')
  })

  it('refuse un fichier vide ou inconnu', () => {
    expect(() => parseStatement('')).toThrow(/vide/)
    expect(() => parseStatement('nom,prenom\nA,B')).toThrow(/Format non reconnu/)
  })

  it('décode un fichier Windows-1252', () => {
    const bytes = new Uint8Array([0x4F, 0x70, 0xE9, 0x72, 0x61, 0x74, 0x69, 0x6F, 0x6E]) // « Opération »
    expect(decodeBytes(bytes)).toBe('Opération')
    expect(decodeBytes(new TextEncoder().encode('\uFEFFÉté'))).toBe('Été')
  })
})
