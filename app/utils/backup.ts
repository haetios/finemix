import { DB_SCHEMA, DB_SCHEMA_VERSION, TABLE_NAMES, type FinemixDB, type TableName } from './db'
import { SettingKey } from './settings'

/**
 * Sauvegarde complète de la base locale, au format JSON.
 * Les données ne vivent que dans le navigateur : ce fichier est la seule
 * protection contre un nettoyage du stockage (cf. docs/plan.md §1).
 */
export interface FinemixBackup {
  app: 'finemix'
  schemaVersion: number
  exportedAt: string
  tables: Partial<Record<TableName, Record<string, unknown>[]>>
}

export class BackupError extends Error {
  override name = 'BackupError'
}

/** Champs monétaires (centimes entiers) vérifiés à la restauration. */
const CENT_FIELDS: Partial<Record<TableName, string[]>> = {
  transactions: ['amount'],
  accounts: ['balance', 'initialBalance'],
  categories: ['monthlyLimit'],
  operations: ['amount'],
  goals: ['targetAmount', 'startAmount'],
  netWorthSnapshots: ['total']
}

/** Champs formant la clé primaire de chaque table (ex. `[table+id]` → `table`, `id`). */
function primaryKeyFields(table: TableName): string[] {
  const pk = DB_SCHEMA[table].split(',')[0]!.trim()
  return pk.startsWith('[') ? pk.slice(1, -1).split('+') : [pk]
}

/**
 * Lit toute la base dans une transaction (instantané cohérent).
 * La sauvegarde embarque déjà `lastBackupAt = now`, pour qu'une restauration
 * affiche la bonne date de dernière sauvegarde.
 */
/**
 * Tables sauvegardées : toutes sauf `syncMeta`, état de synchronisation propre à
 * l'appareil. Restaurer cet état ferait croire à l'appareil qu'il est à jour
 * alors que ses données ont changé (divergence silencieuse avec le compte).
 */
export const BACKUP_TABLES = TABLE_NAMES.filter(name => name !== 'syncMeta')

export async function createBackup(db: FinemixDB, now: Date = new Date()): Promise<FinemixBackup> {
  const exportedAt = now.toISOString()
  const tables: FinemixBackup['tables'] = {}

  await db.transaction('r', BACKUP_TABLES.map(name => db.table(name)), async () => {
    for (const name of BACKUP_TABLES) {
      tables[name] = await db.table(name).toArray()
    }
  })

  const settings = (tables.settings ?? []).filter(row => row.key !== SettingKey.LastBackupAt)
  settings.push({ key: SettingKey.LastBackupAt, value: exportedAt })
  tables.settings = settings

  return { app: 'finemix', schemaVersion: DB_SCHEMA_VERSION, exportedAt, tables }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Vérifie la structure d'une sauvegarde. Lève une `BackupError` au message lisible sinon. */
export function validateBackup(data: unknown): FinemixBackup {
  if (!isPlainObject(data) || data.app !== 'finemix') {
    throw new BackupError('Ce fichier n\'est pas une sauvegarde Finemix.')
  }

  const version = data.schemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new BackupError('Version de sauvegarde invalide.')
  }
  if (version > DB_SCHEMA_VERSION) {
    throw new BackupError(
      `Cette sauvegarde provient d'une version plus récente de Finemix (schéma v${version}). Mettez l'application à jour avant de la restaurer.`
    )
  }

  if (typeof data.exportedAt !== 'string' || Number.isNaN(Date.parse(data.exportedAt))) {
    throw new BackupError('Date d\'export invalide.')
  }

  if (!isPlainObject(data.tables)) {
    throw new BackupError('Sauvegarde incomplète : aucune donnée trouvée.')
  }

  for (const [name, rows] of Object.entries(data.tables)) {
    if (!TABLE_NAMES.includes(name as TableName)) {
      throw new BackupError(`Table inconnue dans la sauvegarde : « ${name} ».`)
    }
    if (!Array.isArray(rows)) {
      throw new BackupError(`Données invalides pour la table « ${name} ».`)
    }
    const fields = primaryKeyFields(name as TableName)
    const centFields = CENT_FIELDS[name as TableName] ?? []
    rows.forEach((row, index) => {
      if (!isPlainObject(row) || fields.some(field => row[field] === undefined || row[field] === null)) {
        throw new BackupError(`Enregistrement n°${index + 1} invalide dans la table « ${name} ».`)
      }
      // Montants : toujours des centimes entiers (jamais de flottants).
      for (const field of centFields) {
        const value = row[field]
        if (value !== undefined && !Number.isSafeInteger(value)) {
          throw new BackupError(`Montant invalide (« ${field} ») dans l'enregistrement n°${index + 1} de la table « ${name} ».`)
        }
      }
    })
  }

  return data as unknown as FinemixBackup
}

/** Analyse le contenu texte d'un fichier de sauvegarde. */
export function parseBackup(text: string): FinemixBackup {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new BackupError('Fichier illisible : ce n\'est pas un fichier JSON valide.')
  }
  return validateBackup(data)
}

/** Nombre d'enregistrements par table. */
export function countBackupRows(backup: FinemixBackup): Record<TableName, number> {
  return Object.fromEntries(
    BACKUP_TABLES.map(name => [name, backup.tables[name]?.length ?? 0])
  ) as Record<TableName, number>
}

/**
 * Remplace **toutes** les données locales par celles de la sauvegarde.
 * Tout se fait dans une seule transaction : en cas d'erreur, rien n'est modifié.
 */
export async function restoreBackup(db: FinemixDB, backup: FinemixBackup): Promise<void> {
  // Point d'extension : migrer ici les sauvegardes d'un schéma antérieur
  // lorsque DB_SCHEMA_VERSION augmentera.
  await db.transaction('rw', TABLE_NAMES.map(name => db.table(name)), async () => {
    for (const name of TABLE_NAMES) {
      const table = db.table(name)
      await table.clear()
      // `syncMeta` est vidée et jamais restaurée (même depuis une ancienne sauvegarde).
      const rows = name === 'syncMeta' ? [] : backup.tables[name] ?? []
      if (rows.length > 0) {
        await table.bulkAdd(rows)
      }
    }
  })
}

/** Nom du fichier d'export : `finemix-sauvegarde-2026-11-23.json`. */
export function backupFileName(isoDate: string): string {
  return `finemix-sauvegarde-${isoDate}.json`
}
