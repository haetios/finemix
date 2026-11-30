import { ensureCategories, renormalizeLabels } from '~/utils/ledger'

/** Crée les catégories système (et, au premier lancement, les catégories par défaut), met à jour les noms simplifiés. */
export default defineNuxtPlugin(async () => {
  try {
    await ensureCategories(getDb())
    // Une fois par version : noms simplifiés recalculés (ex. libellés de la synchronisation LCL).
    await renormalizeLabels(getDb())
  } catch (error) {
    // IndexedDB indisponible : les pages affichent leur propre message d'erreur.
    console.error('Initialisation des catégories impossible', error)
  }
})
