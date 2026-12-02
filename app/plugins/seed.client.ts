import { cleanBankDuplicates, ensureCategories, renormalizeLabels } from '~/utils/ledger'

/** Crée les catégories système (et, au premier lancement, les catégories par défaut), met à jour les noms simplifiés, retire les doublons bancaires. */
export default defineNuxtPlugin(async () => {
  try {
    await ensureCategories(getDb())
    // Une fois par version : noms simplifiés recalculés (ex. libellés de la synchronisation LCL).
    await renormalizeLabels(getDb())
    // Une fois : doublons bancaires (version avec et sans identifiant) enregistrés avant leur détection.
    await cleanBankDuplicates(getDb())
  } catch (error) {
    // IndexedDB indisponible : les pages affichent leur propre message d'erreur.
    console.error('Initialisation des catégories impossible', error)
  }
})
