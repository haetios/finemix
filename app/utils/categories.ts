import type { Category, CategoryKind, SystemCategory } from '~/types/finance'

/** Palette des catégories (hex, lisible en clair comme en sombre). */
export const CATEGORY_COLORS = [
  '#22c55e', '#10b981', '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1',
  '#8b5cf6', '#d946ef', '#ec4899', '#f43f5e', '#f97316', '#f59e0b',
  '#eab308', '#84cc16', '#64748b', '#94a3b8'
] as const

/** Icônes proposées pour les catégories (Lucide). */
export const CATEGORY_ICONS = [
  'i-lucide-briefcase', 'i-lucide-hand-coins', 'i-lucide-heart-handshake', 'i-lucide-gift', 'i-lucide-receipt',
  'i-lucide-house', 'i-lucide-zap', 'i-lucide-shield', 'i-lucide-shopping-cart', 'i-lucide-utensils',
  'i-lucide-coffee', 'i-lucide-car', 'i-lucide-fuel', 'i-lucide-milestone', 'i-lucide-wrench',
  'i-lucide-train-front', 'i-lucide-repeat', 'i-lucide-tv', 'i-lucide-smartphone', 'i-lucide-cpu',
  'i-lucide-popcorn', 'i-lucide-ticket', 'i-lucide-gamepad-2', 'i-lucide-plane', 'i-lucide-heart-pulse',
  'i-lucide-pill', 'i-lucide-landmark', 'i-lucide-banknote', 'i-lucide-shirt', 'i-lucide-shopping-bag',
  'i-lucide-graduation-cap', 'i-lucide-baby', 'i-lucide-dog', 'i-lucide-dumbbell', 'i-lucide-book-open',
  'i-lucide-send', 'i-lucide-ellipsis'
] as const

interface CategoryTemplate {
  name: string
  kind: CategoryKind
  icon: string
  color: string
  system?: SystemCategory
  children?: Omit<CategoryTemplate, 'kind' | 'children' | 'system'>[]
}

/** Catégories système : toujours présentes, non supprimables. */
export const SYSTEM_CATEGORIES: Record<SystemCategory, Omit<CategoryTemplate, 'system' | 'children'>> = {
  unknown_expense: { name: 'Dépenses inconnues', kind: 'expense', icon: 'i-lucide-circle-help', color: '#94a3b8' },
  unknown_income: { name: 'Entrées inconnues', kind: 'income', icon: 'i-lucide-circle-help', color: '#94a3b8' },
  savings: { name: 'Épargne', kind: 'savings', icon: 'i-lucide-piggy-bank', color: '#10b981' },
  savings_withdrawal: { name: 'Retrait d\'épargne', kind: 'income', icon: 'i-lucide-piggy-bank', color: '#14b8a6' },
  internal_transfer: { name: 'Virement interne', kind: 'transfer', icon: 'i-lucide-arrow-left-right', color: '#64748b' },
  interest: { name: 'Intérêts', kind: 'income', icon: 'i-lucide-percent', color: '#22c55e' },
  pending: { name: 'En attente', kind: 'expense', icon: 'i-lucide-hourglass', color: '#a8a29e' },
  reconciliation: { name: 'Écart de rapprochement', kind: 'expense', icon: 'i-lucide-scale', color: '#78716c' },
  investment: { name: 'Opérations de bourse', kind: 'transfer', icon: 'i-lucide-chart-candlestick', color: '#6366f1' }
}

/** Catégories proposées au premier lancement (entièrement modifiables). */
export const DEFAULT_CATEGORIES: CategoryTemplate[] = [
  { name: 'Salaire', kind: 'income', icon: 'i-lucide-briefcase', color: '#22c55e' },
  { name: 'Aides & allocations', kind: 'income', icon: 'i-lucide-hand-coins', color: '#84cc16' },
  { name: 'Aide familiale', kind: 'income', icon: 'i-lucide-heart-handshake', color: '#eab308' },
  { name: 'Remboursements', kind: 'income', icon: 'i-lucide-receipt', color: '#06b6d4' },
  {
    name: 'Logement', kind: 'expense', icon: 'i-lucide-house', color: '#3b82f6',
    children: [
      { name: 'Loyer', icon: 'i-lucide-house', color: '#3b82f6' },
      { name: 'Énergie', icon: 'i-lucide-zap', color: '#3b82f6' },
      { name: 'Assurance habitation', icon: 'i-lucide-shield', color: '#3b82f6' }
    ]
  },
  {
    name: 'Alimentation', kind: 'expense', icon: 'i-lucide-shopping-cart', color: '#f97316',
    children: [
      { name: 'Courses', icon: 'i-lucide-shopping-cart', color: '#f97316' },
      { name: 'Restauration rapide', icon: 'i-lucide-utensils', color: '#f97316' },
      { name: 'Cafés', icon: 'i-lucide-coffee', color: '#f97316' }
    ]
  },
  {
    name: 'Transport', kind: 'expense', icon: 'i-lucide-car', color: '#8b5cf6',
    children: [
      { name: 'Carburant', icon: 'i-lucide-fuel', color: '#8b5cf6' },
      { name: 'Péage', icon: 'i-lucide-milestone', color: '#8b5cf6' },
      { name: 'Assurance auto', icon: 'i-lucide-shield', color: '#8b5cf6' },
      { name: 'Entretien', icon: 'i-lucide-wrench', color: '#8b5cf6' }
    ]
  },
  {
    name: 'Abonnements', kind: 'expense', icon: 'i-lucide-repeat', color: '#ec4899',
    children: [
      { name: 'Streaming', icon: 'i-lucide-tv', color: '#ec4899' },
      { name: 'Téléphone & internet', icon: 'i-lucide-smartphone', color: '#ec4899' },
      { name: 'Logiciels', icon: 'i-lucide-cpu', color: '#ec4899' }
    ]
  },
  {
    name: 'Loisirs', kind: 'expense', icon: 'i-lucide-popcorn', color: '#d946ef',
    children: [
      { name: 'Cinéma', icon: 'i-lucide-popcorn', color: '#d946ef' },
      { name: 'Sorties & événements', icon: 'i-lucide-ticket', color: '#d946ef' }
    ]
  },
  { name: 'Santé', kind: 'expense', icon: 'i-lucide-heart-pulse', color: '#f43f5e' },
  { name: 'Shopping', kind: 'expense', icon: 'i-lucide-shopping-bag', color: '#06b6d4' },
  { name: 'Impôts & taxes', kind: 'expense', icon: 'i-lucide-landmark', color: '#64748b' },
  { name: 'Frais bancaires', kind: 'expense', icon: 'i-lucide-banknote', color: '#64748b' },
  { name: 'Virements sortants', kind: 'expense', icon: 'i-lucide-send', color: '#6366f1' }
]

/** Instancie les catégories par défaut (sans les catégories système). */
export function buildDefaultCategories(newId: () => string = () => crypto.randomUUID()): Category[] {
  const result: Category[] = []
  for (const template of DEFAULT_CATEGORIES) {
    const id = newId()
    result.push({ id, name: template.name, kind: template.kind, icon: template.icon, color: template.color })
    for (const child of template.children ?? []) {
      result.push({ id: newId(), parentId: id, kind: template.kind, ...child })
    }
  }
  return result
}

/** Instancie une catégorie système. */
export function buildSystemCategory(system: SystemCategory, id: string = crypto.randomUUID()): Category {
  return { id, system, ...SYSTEM_CATEGORIES[system] }
}

/** Index des catégories système par clé. */
export function systemCategoryIds(categories: Category[]): Partial<Record<SystemCategory, string>> {
  const ids: Partial<Record<SystemCategory, string>> = {}
  for (const category of categories) {
    if (category.system) ids[category.system] = category.id
  }
  return ids
}

/** Libellé complet : « Alimentation / Courses ». */
export function categoryLabel(category: Category | undefined, byId: Map<string, Category>): string {
  if (!category) return 'Sans catégorie'
  const parent = category.parentId ? byId.get(category.parentId) : undefined
  return parent ? `${parent.name} / ${category.name}` : category.name
}

/**
 * Catégories proposées pour classer une opération : catégories utilisateur
 * (racines et sous-catégories), Épargne et Retrait d'épargne avec leurs
 * sous-catégories, plus les catégories « inconnues ».
 */
export function assignableCategories(categories: Category[]): Category[] {
  const excluded = new Set<SystemCategory>(['investment', 'pending', 'reconciliation'])
  return categories.filter(c => !c.system || !excluded.has(c.system))
}
