/**
 * Thèmes prédéfinis (Paramètres › Apparence), indépendants du mode clair /
 * sombre. Chaque thème fixe la couleur d'accent et les gris de Nuxt UI
 * (palettes Tailwind) et les teintes du logo et des graphiques ; jamais les
 * formes (arrondis, tailles), identiques pour tous les thèmes.
 * Le choix est propre à l'appareil (`localStorage`), jamais synchronisé.
 */

export type ThemeId = 'emeraude' | 'ocean' | 'amethyste' | 'ambre' | 'graphite'

export interface Theme {
  id: ThemeId
  label: string
  /** Palette Tailwind de la couleur d'accent (`appConfig.ui.colors.primary`). */
  primary: string
  /** Palette Tailwind des gris (`appConfig.ui.colors.neutral`). */
  neutral: string
  /** Dégradé du logo (haut gauche → bas droite). */
  logo: { from: string, to: string }
  /** Couleur d'accent des graphiques (ex. courbe du patrimoine net). */
  chart: string
  /** Séries secondaires, choisies pour ne pas se confondre avec l'accent. */
  series: { cash: string, securities: string }
}

export const THEMES: readonly Theme[] = [
  { id: 'emeraude', label: 'Émeraude', primary: 'green', neutral: 'slate', logo: { from: '#10d07a', to: '#00894a' }, chart: '#00C16A', series: { cash: '#0ea5e9', securities: '#6366f1' } },
  { id: 'ocean', label: 'Océan', primary: 'sky', neutral: 'slate', logo: { from: '#38bdf8', to: '#0369a1' }, chart: '#0ea5e9', series: { cash: '#14b8a6', securities: '#6366f1' } },
  { id: 'amethyste', label: 'Améthyste', primary: 'violet', neutral: 'zinc', logo: { from: '#a78bfa', to: '#5b21b6' }, chart: '#8b5cf6', series: { cash: '#0ea5e9', securities: '#f59e0b' } },
  { id: 'ambre', label: 'Ambre', primary: 'amber', neutral: 'stone', logo: { from: '#fbbf24', to: '#c2410c' }, chart: '#f59e0b', series: { cash: '#0ea5e9', securities: '#6366f1' } },
  { id: 'graphite', label: 'Graphite', primary: 'zinc', neutral: 'zinc', logo: { from: '#71717a', to: '#27272a' }, chart: '#71717a', series: { cash: '#0ea5e9', securities: '#6366f1' } }
]

export const DEFAULT_THEME: ThemeId = 'ambre'

/** Gris des graphiques (texte, grille, séries neutres) par palette de gris, en clair et en sombre. */
export const CHART_NEUTRALS: Record<string, { light: ChartNeutrals, dark: ChartNeutrals }> = {
  slate: { light: { text: '#64748b', grid: '#e2e8f0', muted: '#94a3b8', strong: '#334155', title: '#0f172a' }, dark: { text: '#94a3b8', grid: '#1e293b', muted: '#94a3b8', strong: '#e2e8f0', title: '#f1f5f9' } },
  zinc: { light: { text: '#71717a', grid: '#e4e4e7', muted: '#a1a1aa', strong: '#3f3f46', title: '#18181b' }, dark: { text: '#a1a1aa', grid: '#27272a', muted: '#a1a1aa', strong: '#e4e4e7', title: '#f4f4f5' } },
  stone: { light: { text: '#78716c', grid: '#e7e5e4', muted: '#a8a29e', strong: '#44403c', title: '#1c1917' }, dark: { text: '#a8a29e', grid: '#292524', muted: '#a8a29e', strong: '#e7e5e4', title: '#f5f5f4' } }
}

export interface ChartNeutrals {
  /** Libellés des axes et légendes. */
  text: string
  /** Lignes de grille. */
  grid: string
  /** Série neutre (ex. versements). */
  muted: string
  /** Texte appuyé (ex. libellés du Sankey). */
  strong: string
  /** Texte le plus contrasté (ex. noms des nœuds du Sankey). */
  title: string
}

export function chartNeutrals(theme: Theme, dark: boolean): ChartNeutrals {
  const palette = CHART_NEUTRALS[theme.neutral] ?? CHART_NEUTRALS.slate!
  return dark ? palette.dark : palette.light
}

export function themeById(id: string | null | undefined): Theme {
  return THEMES.find(t => t.id === id) ?? THEMES.find(t => t.id === DEFAULT_THEME)!
}

/**
 * Barres du logo (viewBox 48) : un « F » de 5 barres horizontales, de haut en
 * bas : bras du haut (long), montant, bras du milieu, montant, montant ;
 * de la plus opaque (haut) à la plus transparente (bas).
 */
export const LOGO_BARS = [
  { y: 10, width: 19.5, opacity: 1 },
  { y: 15.95, width: 7, opacity: 0.82 },
  { y: 21.9, width: 14.5, opacity: 0.66 },
  { y: 27.85, width: 7, opacity: 0.5 },
  { y: 33.8, width: 7, opacity: 0.36 }
] as const
/** Barres de 4,25 (écart 1,7) centrées : marge haute et basse de 10 sur 48. */
export const LOGO_BAR = { x: 14.75, height: 4.25 } as const

/** Logo en SVG autonome (favicon, icônes) aux couleurs d'un thème. */
export function logoSvg(theme: Theme): string {
  const bars = LOGO_BARS.map(b =>
    `<rect x="${LOGO_BAR.x}" y="${b.y}" width="${b.width}" height="${LOGO_BAR.height}" rx="${LOGO_BAR.height / 2}" fill="#fff" fill-opacity="${b.opacity}"/>`
  ).join('')
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">'
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.logo.from}"/><stop offset="1" stop-color="${theme.logo.to}"/></linearGradient></defs>`
    + '<rect width="48" height="48" rx="12" fill="url(#g)"/>'
    + '<rect x="1" y="1" width="46" height="46" rx="11" fill="none" stroke="#fff" stroke-opacity=".18"/>'
    + bars
    + '</svg>'
}
