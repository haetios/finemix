import { afterEach, describe, expect, it } from 'vitest'
import { formatCents, formatQuantity, formatRate, formatUnitPrice, isMasked, MASK, maskText, setMasked, TEXT_MASK } from '~/utils/format'

afterEach(() => setMasked(false))

describe('mode discret (formatage)', () => {
  it('affiche les valeurs en clair par défaut', () => {
    expect(isMasked()).toBe(false)
    expect(formatCents(-2890)).toMatch(/-28,90/)
    expect(maskText('CARTE KFC')).toBe('CARTE KFC')
  })

  it('remplace montants, quantités, cours et textes sensibles dans le texte lui-même', () => {
    setMasked(true)
    for (const text of [formatCents(-2890), formatUnitPrice(716.32), formatQuantity(41), maskText('CARTE KFC')]) {
      expect(text).not.toMatch(/\d/)
      expect(text).toContain('XXXXX')
    }
    // 5 « X » pour une valeur chiffrée, 20 pour un texte.
    expect(MASK).toBe('XXXXX')
    expect(maskText('CARTE KFC')).toBe(TEXT_MASK)
    expect(TEXT_MASK).toHaveLength(20)
    expect(maskText('CARTE KFC')).not.toContain('KFC')
  })

  it('laisse visibles les pourcentages et les montants hypothétiques demandés en clair', () => {
    setMasked(true)
    expect(formatRate(0.045)).toMatch(/4,5/)
    expect(formatCents(6711343, { reveal: true })).toMatch(/67\s113,43/)
  })
})
