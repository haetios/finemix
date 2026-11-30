import type { Account, Connection, IsoDate, IsoDateTime } from '~/types/finance'
import { daysLeft, isExpired } from './enablebanking/sync'
import type { LimitUsage } from './limits'

/**
 * Notifications (cf. docs/plan.md, phase 7d) : calculées à partir des données,
 * jamais stockées. Chacune a une clé stable ; l'utilisateur peut la masquer, et
 * elle revient si la situation change (nouvelle clé : mois, niveau, date…).
 * Aucun montant dans les textes (mode discret).
 */

export type NotificationLevel = 'info' | 'warning' | 'error'

export interface AppNotification {
  key: string
  level: NotificationLevel
  title: string
  description: string
  icon: string
  /** Page où agir. */
  to?: string
}

/** Préavis d'expiration d'un consentement bancaire, en jours. */
export const CONSENT_NOTICE_DAYS = 7
/** Âge maximal de la dernière sauvegarde (mode local), en jours. */
export const BACKUP_MAX_AGE_DAYS = 30

export interface NotificationInput {
  today: IsoDate
  now: Date
  limits: LimitUsage[]
  connections: Connection[]
  /** Erreur de la synchronisation entre appareils (mode Synchronisé) et son horodatage. */
  cloudError?: string
  cloudErrorAt?: IsoDateTime
  syncMode: 'local' | 'sync'
  /** Mot de passe de synchronisation encore provisoire : synchronisation suspendue. */
  passwordToChoose?: boolean
  lastBackupAt?: IsoDateTime
  /** Des données existent (sinon, pas de rappel de sauvegarde). */
  hasData: boolean
  accounts: Account[]
}

const DAY = 86_400_000

export function buildNotifications(input: NotificationInput): AppNotification[] {
  const month = input.today.slice(0, 7)
  const out: AppNotification[] = []

  for (const usage of input.limits) {
    if (usage.level === 'ok') continue
    const percent = Math.round(usage.ratio * 100)
    out.push({
      key: `limit:${usage.category.id}:${month}:${usage.level}`,
      level: usage.level === 'over' ? 'error' : 'warning',
      title: usage.level === 'over'
        ? `Plafond ${usage.ratio > 1 ? 'dépassé' : 'atteint'} : ${usage.category.name}`
        : `Plafond bientôt atteint : ${usage.category.name}`,
      description: `${percent} % du plafond mensuel utilisé.`,
      icon: 'i-lucide-gauge',
      to: '/objectifs'
    })
  }

  for (const connection of input.connections) {
    if (isExpired(connection, input.now)) {
      out.push({
        key: `consent:${connection.id}:${connection.validUntil}:expired`,
        level: 'error',
        title: `Consentement expiré : ${connection.aspspName}`,
        description: 'Renouvelez-le pour reprendre la synchronisation bancaire.',
        icon: 'i-lucide-link-2-off',
        to: '/parametres'
      })
      continue
    }
    const days = daysLeft(connection, input.now)
    if (days <= CONSENT_NOTICE_DAYS) {
      out.push({
        key: `consent:${connection.id}:${connection.validUntil}:soon`,
        level: 'warning',
        title: `Consentement bientôt expiré : ${connection.aspspName}`,
        description: days <= 0 ? 'Expire aujourd\'hui.' : `Expire dans ${days} jour${days > 1 ? 's' : ''}.`,
        icon: 'i-lucide-calendar-clock',
        to: '/parametres'
      })
    }
    if (connection.status === 'error' && connection.lastError) {
      out.push({
        key: `bank-error:${connection.id}:${connection.lastErrorAt ?? ''}`,
        level: 'error',
        title: `Synchronisation impossible : ${connection.aspspName}`,
        description: connection.lastError,
        icon: 'i-lucide-triangle-alert',
        to: '/parametres'
      })
    }
  }

  if (input.syncMode === 'sync' && input.cloudError) {
    out.push({
      key: `cloud-error:${input.cloudErrorAt ?? input.cloudError}`,
      level: 'error',
      title: 'Synchronisation entre appareils en échec',
      description: input.cloudError,
      icon: 'i-lucide-cloud-off',
      to: '/parametres'
    })
  }

  if (input.syncMode === 'sync' && input.passwordToChoose) {
    out.push({
      // Une fois masqué, le rappel revient le mois suivant.
      key: `password:${month}`,
      level: 'warning',
      title: 'Choisissez votre mot de passe',
      description: 'Votre mot de passe est provisoire : la synchronisation entre appareils est suspendue tant que vous n\'avez pas choisi le vôtre.',
      icon: 'i-lucide-key-round',
      to: '/parametres'
    })
  }

  if (input.syncMode === 'local' && input.hasData) {
    const age = input.lastBackupAt ? Math.floor((input.now.getTime() - Date.parse(input.lastBackupAt)) / DAY) : undefined
    if (age === undefined || age > BACKUP_MAX_AGE_DAYS) {
      out.push({
        // Une fois masqué, le rappel revient le mois suivant.
        key: `backup:${month}`,
        level: 'warning',
        title: age === undefined ? 'Aucune sauvegarde' : 'Sauvegarde ancienne',
        description: age === undefined
          ? 'Vos données ne sont que sur cet appareil : exportez une sauvegarde.'
          : `Dernière sauvegarde il y a ${age} jours : exportez-en une nouvelle.`,
        icon: 'i-lucide-hard-drive-download',
        to: '/parametres'
      })
    }
  }

  // Janvier : intérêts de l'année écoulée versés sur les livrets (au 31 décembre).
  const livrets = input.accounts.filter(a => !a.includeInBudget && a.balanceMode === 'transfers')
  if (input.today.slice(5, 7) === '01' && livrets.length > 0) {
    out.push({
      key: `interest-reminder:${input.today.slice(0, 4)}`,
      level: 'info',
      title: 'Intérêts de l\'année écoulée',
      description: `Ajustez le solde de ${livrets.map(a => a.name).join(', ')} (Paramètres › Comptes) pour enregistrer les intérêts.`,
      icon: 'i-lucide-percent',
      to: '/parametres'
    })
  }

  const rank: Record<NotificationLevel, number> = { error: 0, warning: 1, info: 2 }
  return out.sort((a, b) => rank[a.level] - rank[b.level])
}
