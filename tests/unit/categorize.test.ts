import { describe, expect, it } from 'vitest'
import type { Rule, Transaction } from '~/types/finance'
import { compareRules, isValidRegex, ruleMatches } from '~/utils/categorize'
import { findTransferPairs, type PairableTransaction } from '~/utils/pairing'

const rule = (overrides: Partial<Rule>): Rule => ({
  id: 'r',
  match: { type: 'merchantKey', value: 'KFC NANTES' },
  direction: 'any',
  categoryId: 'c',
  priority: 0,
  createdAt: '2026-11-01T00:00:00.000Z',
  ...overrides
})

const tx = (overrides: Partial<Transaction>): Transaction => ({
  id: 't',
  accountId: 'lcl',
  hash: 'h',
  date: '2026-11-02',
  bookingDate: '2026-11-02',
  amount: -2890,
  kind: 'card',
  rawLabel: 'CB  KFC NANTES       01/11/26',
  merchantKey: 'KFC NANTES',
  categoryId: '',
  categorySource: 'default',
  ...overrides
})

describe('findTransferPairs', () => {
  const t = (id: string, accountId: string, date: string, amount: number, kind: PairableTransaction['kind'] = 'transfer') =>
    ({ id, accountId, date, amount, kind })

  it('reproduit les 4 paires LCL ↔ Trade Republic de novembre', () => {
    const pairs = findTransferPairs([
      t('lcl-0211', 'lcl', '2026-11-02', -20000),
      t('lcl-0511', 'lcl', '2026-11-05', -20000), // virement permanent, arrivé le 06/11
      t('lcl-0611', 'lcl', '2026-11-06', 20000),
      t('lcl-1611', 'lcl', '2026-11-16', 659),
      t('tr-0211', 'tr', '2026-11-02', 20000),
      t('tr-0611-in', 'tr', '2026-11-06', 20000),
      t('tr-0611-out', 'tr', '2026-11-06', -20000),
      t('tr-1611', 'tr', '2026-11-16', -659)
    ])
    expect(pairs).toEqual(expect.arrayContaining([
      { outId: 'lcl-0211', inId: 'tr-0211' },
      { outId: 'tr-0611-out', inId: 'lcl-0611' },
      { outId: 'tr-1611', inId: 'lcl-1611' },
      { outId: 'lcl-0511', inId: 'tr-0611-in' }
    ]))
    expect(pairs).toHaveLength(4)
  })

  it('ignore les paiements CB, le même compte et les écarts de plus de 3 jours', () => {
    expect(findTransferPairs([t('a', 'lcl', '2026-11-02', -1000, 'card'), t('b', 'tr', '2026-11-02', 1000)])).toEqual([])
    expect(findTransferPairs([t('a', 'tr', '2026-11-02', -1000), t('b', 'tr', '2026-11-02', 1000)])).toEqual([])
    expect(findTransferPairs([t('a', 'lcl', '2026-11-01', -1000), t('b', 'tr', '2026-11-05', 1000)])).toEqual([])
  })

  it('à écart égal, préfère deux comptes du même établissement', () => {
    const withInstitution = (tx: PairableTransaction, institutionId: string) => ({ ...tx, institutionId })
    // Le même jour : LCL → TR espèces (200 €) et TR espèces → PEA (200 €, « Versement PEA »).
    // Identifiants choisis pour que l'ordre alphabétique favorise la mauvaise paire (LCL → PEA).
    const pairs = findTransferPairs([
      withInstitution(t('a-lcl-out', 'lcl', '2026-11-16', -20000), 'LCL'),
      withInstitution(t('z-tr-in', 'tr', '2026-11-16', 20000), 'TR'),
      withInstitution(t('z-tr-out', 'tr', '2026-11-16', -20000), 'TR'),
      withInstitution(t('b-pea-in', 'pea', '2026-11-16', 20000), 'TR')
    ])
    expect(pairs).toEqual(expect.arrayContaining([
      { outId: 'z-tr-out', inId: 'b-pea-in' },
      { outId: 'a-lcl-out', inId: 'z-tr-in' }
    ]))
  })

  it('n\'utilise chaque opération qu\'une fois', () => {
    const pairs = findTransferPairs([
      t('out1', 'lcl', '2026-11-02', -500),
      t('out2', 'lcl', '2026-11-02', -500),
      t('in1', 'tr', '2026-11-02', 500)
    ])
    expect(pairs).toEqual([{ outId: 'out1', inId: 'in1' }])
  })
})

describe('ruleMatches', () => {
  it('compare la clé commerçant, sans tenir compte du montant', () => {
    expect(ruleMatches(rule({}), tx({ amount: -1190 }))).toBe(true)
    expect(ruleMatches(rule({}), tx({ merchantKey: 'KFC RENNES' }))).toBe(false)
    expect(ruleMatches(rule({ match: { type: 'merchantKey', value: 'kfc nantes' } }), tx({}))).toBe(true)
  })

  it('respecte le sens et le compte', () => {
    expect(ruleMatches(rule({ direction: 'in' }), tx({}))).toBe(false)
    expect(ruleMatches(rule({ direction: 'out' }), tx({}))).toBe(true)
    expect(ruleMatches(rule({ accountId: 'tr' }), tx({}))).toBe(false)
  })

  it('gère « contient » et les expressions régulières', () => {
    expect(ruleMatches(rule({ match: { type: 'contains', value: 'kfc' } }), tx({}))).toBe(true)
    expect(ruleMatches(rule({ match: { type: 'contains', value: '' } }), tx({}))).toBe(false)
    expect(ruleMatches(rule({ match: { type: 'regex', value: '^CB\\s+KFC' } }), tx({}))).toBe(true)
    expect(ruleMatches(rule({ match: { type: 'regex', value: '(' } }), tx({}))).toBe(false)
    expect(isValidRegex('(')).toBe(false)
  })

  it('applique d\'abord la règle la plus spécifique, puis la plus récente', () => {
    const sorted = [
      rule({ id: 'contains', match: { type: 'contains', value: 'KFC' } }),
      rule({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z' }),
      rule({ id: 'new', createdAt: '2026-11-20T00:00:00.000Z' }),
      rule({ id: 'regex', match: { type: 'regex', value: 'KFC' } }),
      rule({ id: 'account', accountId: 'lcl', match: { type: 'contains', value: 'KFC' } })
    ].sort(compareRules)
    expect(sorted.map(r => r.id)).toEqual(['account', 'regex', 'new', 'old', 'contains'])
  })
})
