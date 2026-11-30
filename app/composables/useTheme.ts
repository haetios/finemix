import { chartNeutrals, logoSvg, themeById, THEMES, type ChartNeutrals, type Theme, type ThemeId } from '~/utils/themes'

/** Thème choisi sur cet appareil (cf. `utils/themes.ts`), appliqué à chaud. */
const STORAGE_KEY = 'finemix-theme'

function readTheme(): ThemeId {
  try {
    return themeById(localStorage.getItem(STORAGE_KEY)).id
  } catch {
    return themeById(undefined).id
  }
}

const current = ref<ThemeId>(import.meta.client ? readTheme() : themeById(undefined).id)

export function useTheme() {
  const appConfig = useAppConfig()
  const theme = computed<Theme>(() => themeById(current.value))

  /** Applique le thème : couleurs Nuxt UI, favicon et couleur de la barre du navigateur. */
  function apply() {
    const t = theme.value
    appConfig.ui.colors.primary = t.primary
    appConfig.ui.colors.neutral = t.neutral
    if (!import.meta.client) return
    const href = `data:image/svg+xml,${encodeURIComponent(logoSvg(t))}`
    document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]').forEach(link => (link.href = href))
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', t.logo.to)
  }

  function select(id: ThemeId) {
    current.value = themeById(id).id
    try {
      localStorage.setItem(STORAGE_KEY, current.value)
    } catch {
      // Stockage indisponible : le thème vaut pour la session.
    }
    apply()
  }

  const colorMode = useColorMode()
  /** Couleurs des graphiques : accent du thème et gris de sa palette, selon le mode clair / sombre. */
  const chart = computed<ChartNeutrals & { accent: string } & Theme['series']>(() => ({
    ...chartNeutrals(theme.value, colorMode.value === 'dark'),
    accent: theme.value.chart,
    ...theme.value.series
  }))

  return { themes: THEMES, theme, chart, select, apply }
}
