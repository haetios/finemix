import { describe, expect, it } from 'vitest'
import { toIsoDate } from '~/utils/dates'
import { formatBytes, formatCents } from '~/utils/format'
import { normalizeSpaces } from '../helpers'

describe('toIsoDate', () => {
  it('utilise la date locale, sans décalage UTC', () => {
    expect(toIsoDate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05')
    expect(toIsoDate(new Date(2026, 11, 31, 0, 5))).toBe('2026-12-31')
  })
})

describe('formatCents', () => {
  it('formate en euros à la française', () => {
    expect(normalizeSpaces(formatCents(-2890))).toBe('-28,90 €')
    expect(normalizeSpaces(formatCents(123456))).toBe('1 234,56 €')
    expect(normalizeSpaces(formatCents(0))).toBe('0,00 €')
  })
})

describe('formatBytes', () => {
  it('choisit l\'unité adaptée', () => {
    expect(formatBytes(512)).toBe('512 octets')
    expect(normalizeSpaces(formatBytes(1536))).toBe('1,5 Ko')
    expect(normalizeSpaces(formatBytes(5 * 1024 ** 3))).toBe('5 Go')
    expect(normalizeSpaces(formatBytes(150 * 1024 ** 2))).toBe('150 Mo')
  })

  it('ne renvoie jamais de taille négative', () => {
    expect(formatBytes(-10)).toBe('0 octets')
  })
})
