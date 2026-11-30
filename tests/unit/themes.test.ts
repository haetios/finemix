import { describe, expect, it } from 'vitest'
import { CHART_NEUTRALS, chartNeutrals, DEFAULT_THEME, logoSvg, themeById, THEMES } from '~/utils/themes'

describe('thèmes', () => {
  it('a des identifiants uniques et un thème par défaut', () => {
    expect(new Set(THEMES.map(t => t.id)).size).toBe(THEMES.length)
    expect(themeById(DEFAULT_THEME).id).toBe('ambre')
  })

  it('retombe sur le thème par défaut pour une valeur inconnue', () => {
    expect(themeById('inconnu').id).toBe(DEFAULT_THEME)
    expect(themeById(null).id).toBe(DEFAULT_THEME)
  })

  it('a des gris de graphiques pour chaque thème, distincts en clair et en sombre', () => {
    for (const theme of THEMES) {
      expect(CHART_NEUTRALS[theme.neutral]).toBeDefined()
      expect(chartNeutrals(theme, true)).not.toEqual(chartNeutrals(theme, false))
      // Les séries secondaires ne reprennent pas l'accent.
      expect([theme.series.cash, theme.series.securities]).not.toContain(theme.chart)
    }
  })

  it('produit un logo SVG autonome aux couleurs du thème', () => {
    const svg = logoSvg(themeById('ocean'))
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
    expect(svg).toContain('#38bdf8')
    expect(svg.match(/fill="#fff"/g)).toHaveLength(5)
  })
})
