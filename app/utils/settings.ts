import type { FinemixDB } from './db'

/** Clés connues de la table `settings`. */
export const SettingKey = {
  /** Horodatage ISO de la dernière sauvegarde JSON exportée. */
  LastBackupAt: 'lastBackupAt',
  /** Les catégories par défaut ont déjà été proposées (ne pas les recréer). */
  DefaultCategoriesSeeded: 'defaultCategoriesSeeded',
  /** En-tête du coffre chiffré (sel, itérations, témoin). */
  Vault: 'vault',
  /** Identifiants Enable Banking chiffrés par le coffre. */
  EbCredentials: 'ebCredentials',
  /** Demande de connexion bancaire en cours (vérification du paramètre `state`). */
  EbPendingAuth: 'ebPendingAuth',
  /** Cotation Yahoo retenue par ISIN (`QuoteSources`, cf. `utils/quotes.ts`). */
  QuoteSources: 'quoteSources',
  /** Cours saisis à la main par ISIN (`ManualPrices`). */
  ManualPrices: 'manualPrices',
  /** Noms choisis par marchand (`merchantKey` → nom affiché), partagés entre appareils. */
  MerchantNames: 'merchantNames',
  /** Version de la simplification des libellés appliquée aux opérations de cet appareil. */
  LabelsVersion: 'labelsVersion',
  /** Version du nettoyage des doublons bancaires appliquée sur cet appareil (`cleanBankDuplicates`). */
  BankDuplicatesVersion: 'bankDuplicatesVersion'
} as const

export type SettingKey = typeof SettingKey[keyof typeof SettingKey]

export async function getSetting<T>(db: FinemixDB, key: SettingKey): Promise<T | undefined> {
  const row = await db.settings.get(key)
  return row?.value as T | undefined
}

export async function setSetting<T>(db: FinemixDB, key: SettingKey, value: T): Promise<void> {
  await db.settings.put({ key, value })
}
