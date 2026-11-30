import { unlockVault } from '~/utils/vault'

/**
 * Mode discret (cf. docs/plan.md, phase 7b) : montants, quantités, libellés et
 * identifiants masqués dans le texte (cf. `utils/format.ts`) ; pourcentages,
 * catégories, comptes et formes des graphiques restent visibles.
 *
 * Activation : à l'ouverture et après un délai d'inactivité (réglage de
 * l'appareil), ou à la main. Réaffichage : phrase secrète, ou un simple clic
 * si l'option est choisie (ou s'il n'existe pas encore de phrase secrète).
 */

/** Délai d'inactivité en minutes ; 0 = jamais automatique (bouton seulement). */
export type DiscreetDelay = 0 | 1 | 5 | 15 | 60
export const DISCREET_DELAYS: DiscreetDelay[] = [0, 1, 5, 15, 60]

interface DiscreetSettings {
  delay: DiscreetDelay
  oneClick: boolean
}

const STORAGE_KEY = 'finemix-discreet'
/** Mode discret actif au moment du rechargement (sinon un simple rechargement le quitterait). */
const ACTIVE_KEY = 'finemix-discreet-active'

export function wasDiscreetActive(): boolean {
  try {
    return localStorage.getItem(ACTIVE_KEY) === '1'
  } catch {
    return false
  }
}
const DEFAULT_SETTINGS: DiscreetSettings = { delay: 0, oneClick: false }

function readSettings(): DiscreetSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) as Partial<DiscreetSettings> } : DEFAULT_SETTINGS
    return {
      delay: DISCREET_DELAYS.includes(parsed.delay) ? parsed.delay : 0,
      oneClick: parsed.oneClick === true
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

const settings = ref<DiscreetSettings>(import.meta.client ? readSettings() : { ...DEFAULT_SETTINGS })
const masked = ref(false)
/** Incrémenté à chaque bascule : clé de l'interface, remontée pour réafficher les valeurs. */
const revision = ref(0)
const revealOpen = ref(false)

function setState(value: boolean) {
  if (masked.value === value) return
  masked.value = value
  setMasked(value)
  revision.value++
  if (!import.meta.client) return
  // Pas de sélection de texte en mode discret : le surlignage ferait réapparaître les « X » sous le flou.
  document.documentElement.classList.toggle('finemix-discreet', value)
  try {
    if (value) localStorage.setItem(ACTIVE_KEY, '1')
    else localStorage.removeItem(ACTIVE_KEY)
  } catch {
    // Stockage indisponible : le mode discret ne survivra pas au rechargement.
  }
}

export function useDiscreet() {
  const bank = useBankSync()
  const toast = useToast()

  function mask() {
    setState(true)
  }

  /** Réaffichage : immédiat (option « simple clic » ou pas de phrase secrète), sinon fenêtre de saisie. */
  async function requestReveal() {
    if (!masked.value) return
    // Lecture directe du coffre (l'état réactif peut ne pas être encore chargé).
    if (settings.value.oneClick || !(await bank.loadVaultHeader())) {
      setState(false)
      return
    }
    revealOpen.value = true
  }

  /** Vérifie la phrase secrète (sans toucher au coffre bancaire) puis réaffiche. */
  async function revealWithPassphrase(passphrase: string): Promise<boolean> {
    const header = await bank.loadVaultHeader()
    if (!header) {
      setState(false)
      return true
    }
    try {
      await unlockVault(header, passphrase)
    } catch {
      return false
    }
    revealOpen.value = false
    setState(false)
    return true
  }

  function toggle() {
    if (masked.value) void requestReveal()
    else mask()
  }

  /** À appeler avant une action qui afficherait des données masquées : `true` = bloquée. */
  function blocked(): boolean {
    if (!masked.value) return false
    toast.add({ title: 'Mode discret', description: 'Réaffichez les montants pour faire cela.', color: 'neutral', icon: 'i-lucide-eye-off' })
    return true
  }

  function save(changes: Partial<DiscreetSettings>) {
    settings.value = { ...settings.value, ...changes }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings.value))
    } catch {
      // Stockage indisponible : réglage valable pour la session.
    }
  }

  return {
    masked: readonly(masked), revision: readonly(revision), settings: readonly(settings), revealOpen,
    mask, requestReveal, revealWithPassphrase, toggle, blocked, save
  }
}
