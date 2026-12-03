import { generateKeyPairSync, createVerify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { accountBalance } from '~/utils/balances'
import { budgetCarryOver, computeBudget } from '~/utils/budget'
import type { FinemixDB } from '~/utils/db'
import { EnableBankingClient, EnableBankingError, type EbTransaction } from '~/utils/enablebanking/client'
import { importPrivateKey, signJwt } from '~/utils/enablebanking/jwt'
import { mapTransactions, pickBalance } from '~/utils/enablebanking/mapping'
import {
  beginConnection,
  completeConnection,
  createClient,
  daysLeft,
  isSyncDue,
  linkAccounts,
  loadCredentials,
  renewConnection,
  saveCredentials,
  syncConnection,
  syncStartDate
} from '~/utils/enablebanking/sync'
import { parseStatement } from '~/utils/importers'
import { cleanBankDuplicates, ensureCategories, importStatement } from '~/utils/ledger'
import { createVault, decryptJson, encryptJson, passphraseIssue, unlockVault, VaultError } from '~/utils/vault'
import { allowedQueryKeys, filterQuery, isBearerJwt, isSameOrigin } from '../../server/utils/ebProxy'
import { createTestDb, setupDefaultAccounts } from '../helpers'

const { privateKey: PKCS8, publicKey: PUBLIC } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
})
const { privateKey: PKCS1, publicKey: PUBLIC1 } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
})

function decodeJwt(token: string) {
  const [header, payload, signature] = token.split('.') as [string, string, string]
  const json = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
  return { header: json(header), payload: json(payload), signed: `${header}.${payload}`, signature: Buffer.from(signature, 'base64url') }
}

const verify = (publicKey: string, token: string) => {
  const { signed, signature } = decodeJwt(token)
  return createVerify('RSA-SHA256').update(signed).verify(publicKey, signature)
}

describe('coffre (phrase secrète)', () => {
  it('chiffre, déchiffre et refuse une mauvaise phrase', async () => {
    const { header, key } = await createVault('ma phrase très secrète', 1000)
    const blob = await encryptJson(key, { applicationId: 'app', privateKeyPem: 'pem' })
    expect(JSON.stringify(blob)).not.toContain('pem')

    const again = await unlockVault(header, 'ma phrase très secrète')
    expect(await decryptJson(again, blob)).toEqual({ applicationId: 'app', privateKeyPem: 'pem' })
    await expect(unlockVault(header, 'mauvaise phrase secrète')).rejects.toThrow(VaultError)
  })

  it('exige une phrase suffisamment robuste', async () => {
    expect(passphraseIssue('court')).toBeDefined()
    expect(passphraseIssue('aaaaaaaaaaaa')).toBeDefined()
    expect(passphraseIssue('cheval agrafe correct')).toBeUndefined()
    await expect(createVault('court', 1000)).rejects.toThrow(VaultError)
  })
})

describe('JWT RS256 signé dans le navigateur', () => {
  it('produit un jeton conforme, vérifiable avec la clé publique (PKCS#8)', async () => {
    const now = new Date('2026-11-23T10:00:00Z')
    const token = await signJwt(await importPrivateKey(PKCS8), 'app-123', now)
    const { header, payload } = decodeJwt(token)
    expect(header).toEqual({ typ: 'JWT', alg: 'RS256', kid: 'app-123' })
    expect(payload).toEqual({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: 1795428000, exp: 1795431600 })
    expect(verify(PUBLIC, token)).toBe(true)
  })

  it('accepte une clé PKCS#1 (« BEGIN RSA PRIVATE KEY »)', async () => {
    const token = await signJwt(await importPrivateKey(PKCS1), 'app')
    expect(verify(PUBLIC1, token)).toBe(true)
  })

  it('refuse un fichier qui n\'est pas une clé privée', async () => {
    await expect(importPrivateKey('-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----')).rejects.toThrow(/clé privée/)
  })
})

// --- Fausse API Enable Banking -------------------------------------------------------

const ebTx = (overrides: Partial<EbTransaction>): EbTransaction => ({
  transaction_amount: { amount: '26.40', currency: 'EUR' },
  credit_debit_indicator: 'DBIT',
  status: 'BOOK',
  booking_date: '2026-11-02',
  remittance_information: ['CB KFC NANTES 01/11/26'],
  ...overrides
})

interface FakeApi {
  calls: { method: string, url: string, body?: unknown, auth?: string }[]
  fetch: typeof fetch
}

function fakeApi(routes: Record<string, (url: URL, body: unknown) => { status?: number, json: unknown }>): FakeApi {
  const calls: FakeApi['calls'] = []
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    const method = init?.method ?? 'GET'
    calls.push({ method, url: url.pathname + url.search, body, auth: (init?.headers as Record<string, string>)?.Authorization })
    const route = Object.entries(routes).find(([key]) => new RegExp(`^${key}$`).test(`${method} ${url.pathname}`))
    if (!route) return new Response(JSON.stringify({ message: 'Not found', error: 'NOT_FOUND' }), { status: 404 })
    const { status = 200, json } = route[1](url, body)
    return new Response(JSON.stringify(json), { status })
  }
  return { calls, fetch: fetchImpl as typeof fetch }
}

describe('client Enable Banking', () => {
  it('suit la pagination et signe chaque appel', async () => {
    const api = fakeApi({
      'GET /api/eb/accounts/acc-1/transactions': url => url.searchParams.get('continuation_key')
        ? { json: { transactions: [ebTx({ entry_reference: 'b' })] } }
        : { json: { transactions: [ebTx({ entry_reference: 'a' })], continuation_key: 'page-2' } }
    })
    const client = new EnableBankingClient({ getToken: async () => 'h.p.s', fetch: api.fetch })
    const txs = await client.getTransactions('acc-1', '2026-11-01')
    expect(txs.map(t => t.entry_reference)).toEqual(['a', 'b'])
    expect(api.calls[0]).toMatchObject({ url: '/api/eb/accounts/acc-1/transactions?date_from=2026-11-01', auth: 'Bearer h.p.s' })
    expect(api.calls[1]!.url).toContain('continuation_key=page-2')
  })

  it('traduit les erreurs (limite de la banque, session expirée)', async () => {
    const api = fakeApi({
      'GET /api/eb/accounts/limited/balances': () => ({ status: 429, json: { error: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'ASPSP Rate limit exceeded' } }),
      'GET /api/eb/accounts/old/balances': () => ({ status: 401, json: { error: 'EXPIRED_SESSION', message: 'Session expired' } })
    })
    const client = new EnableBankingClient({ getToken: async () => 'h.p.s', fetch: api.fetch })
    await expect(client.getBalances('limited')).rejects.toThrow(/4 par jour/)
    const error = await client.getBalances('old').catch(e => e as EnableBankingError)
    expect(error).toBeInstanceOf(EnableBankingError)
    expect((error as EnableBankingError).needsReconsent).toBe(true)
  })
})

describe('conversion des opérations', () => {
  it('signe les montants, ne garde que les opérations comptabilisées et normalise les libellés', () => {
    const mapped = mapTransactions([
      ebTx({ entry_reference: 'r1' }),
      ebTx({ entry_reference: 'r2', credit_debit_indicator: 'CRDT', transaction_amount: { amount: '1650.00', currency: 'EUR' }, remittance_information: ['VIREMENT EMPLOYEUR'], debtor: { name: 'EMPLOYEUR SA' } }),
      ebTx({ entry_reference: 'r3', status: 'PDNG' }),
      ebTx({ remittance_information: [], creditor: { name: 'MATMUT' }, bank_transaction_code: { code: 'PMNT', sub_code: 'DDBT' } })
    ])
    expect(mapped).toHaveLength(3)
    expect(mapped[0]).toMatchObject({ externalId: 'eb:r1', amount: -2640, kind: 'card', merchantKey: 'KFC NANTES', date: '2026-11-01', bookingDate: '2026-11-02' })
    expect(mapped[1]).toMatchObject({ amount: 165000, kind: 'transfer', counterparty: 'EMPLOYEUR SA', merchantKey: 'EMPLOYEUR' })
    expect(mapped[2]).toMatchObject({ amount: -2640, kind: 'debit', rawLabel: 'MATMUT', counterparty: 'MATMUT' })
    expect(mapped[2]!.externalId).toBeUndefined()
  })

  it('choisit le solde comptabilisé de préférence', () => {
    expect(pickBalance([
      { balance_type: 'ITAV', balance_amount: { amount: '10.00', currency: 'EUR' } },
      { balance_type: 'CLBD', balance_amount: { amount: '-4.80', currency: 'EUR' }, reference_date: '2026-11-22' }
    ], '2026-11-23')).toEqual({ amount: -480, date: '2026-11-22', includesPending: false })
    expect(pickBalance([], '2026-11-23')).toBeUndefined()
    // Repli sur un solde disponible faute de mieux.
    expect(pickBalance([{ balance_type: 'ITAV', balance_amount: { amount: '10.00', currency: 'EUR' } }], '2026-11-23'))
      .toEqual({ amount: 1000, date: '2026-11-23', includesPending: false })
  })

  it('choisit le solde le plus récent (LCL : CLBD figé, XPCD du jour)', () => {
    const lcl = [
      { name: 'Solde comptable espèce au 01/12/2026', balance_type: 'CLBD', balance_amount: { amount: '1111.53', currency: 'EUR' }, reference_date: '2026-12-01' },
      { name: 'Solde comptable provisoire au 03/12/2026', balance_type: 'XPCD', balance_amount: { amount: '1230.1', currency: 'EUR' }, reference_date: '2026-12-03' }
    ]
    expect(pickBalance(lcl, '2026-12-03')).toEqual({ amount: 123010, date: '2026-12-03', includesPending: true })
    // À date égale, le solde provisoire passe devant le CLBD (pris en début de journée).
    expect(pickBalance([lcl[0]!, { ...lcl[1]!, reference_date: '2026-12-01' }], '2026-12-01')).toMatchObject({ amount: 123010, includesPending: true })
    // CLBD plus récent que le XPCD : CLBD.
    expect(pickBalance([{ ...lcl[0]!, reference_date: '2026-12-04' }, lcl[1]!], '2026-12-04')).toEqual({ amount: 111153, date: '2026-12-04', includesPending: false })
  })
})

// --- Base locale ------------------------------------------------------------------------

let db: FinemixDB
let lclId: string

beforeEach(async () => {
  db = createTestDb()
  await ensureCategories(db)
  await setupDefaultAccounts(db)
  lclId = (await db.accounts.filter(a => a.name === 'LCL — Compte courant').first())!.id
})

describe('dédoublonnage CSV ↔ Enable Banking', () => {
  it('reconnaît une opération déjà importée par CSV malgré un libellé différent', async () => {
    const lcl = parseStatement(readFileSync(new URL('../fixtures/lcl-courant.sample.csv', import.meta.url), 'utf8'))
    await importStatement(db, lcl, { accountId: lclId })

    const synced = mapTransactions([
      // Mêmes opérations que le CSV (libellés bancaires différents)
      ebTx({ entry_reference: 'kfc', remittance_information: ['PAIEMENT CB KFC'], booking_date: '2026-11-02' }),
      // Cafés à 1,30 € débités les 12/11 et 13/11 dans le CSV.
      ebTx({ entry_reference: 'cafe1', transaction_amount: { amount: '1.30', currency: 'EUR' }, booking_date: '2026-11-12', remittance_information: ['SUMUP'] }),
      ebTx({ entry_reference: 'cafe2', transaction_amount: { amount: '1.30', currency: 'EUR' }, booking_date: '2026-11-13', remittance_information: ['SUMUP'] }),
      // Café après la fin du CSV (dernier café CSV le 19/11) : nouveau.
      ebTx({ entry_reference: 'cafe3', transaction_amount: { amount: '1.30', currency: 'EUR' }, booking_date: '2026-11-23', remittance_information: ['SUMUP'] }),
      // Nouvelle opération (après la fin du CSV)
      ebTx({ entry_reference: 'new', transaction_amount: { amount: '12.00', currency: 'EUR' }, booking_date: '2026-11-24', remittance_information: ['CB BOULANGERIE'] })
    ])
    const result = await importStatement(db, { format: 'enable_banking', transactions: synced, issues: [], unknownTypes: [] }, { accountId: lclId })
    expect(result).toEqual({ added: 2, duplicates: 3, skipped: 0 })

    // Réimporter le CSV ensuite n'ajoute rien.
    expect((await importStatement(db, lcl, { accountId: lclId })).added).toBe(0)
  })

  it('tolère un jour d\'écart de comptabilisation, pas davantage', async () => {
    const lcl = parseStatement(readFileSync(new URL('../fixtures/lcl-courant.sample.csv', import.meta.url), 'utf8'))
    await importStatement(db, lcl, { accountId: lclId })
    // Prélèvement MATMUT (54,20 €, débité le 09/11 dans le CSV) vu le 10/11, puis le 12/11.
    const shifted = (date: string, ref: string) => mapTransactions([ebTx({ entry_reference: ref, transaction_amount: { amount: '54.20', currency: 'EUR' }, booking_date: date, remittance_information: ['PRLV MATMUT'] })])
    const statement = (date: string, ref: string) => ({ format: 'enable_banking' as const, transactions: shifted(date, ref), issues: [], unknownTypes: [] })
    expect((await importStatement(db, statement('2026-11-10', 'm1'), { accountId: lclId })).duplicates).toBe(1)
    expect((await importStatement(db, statement('2026-11-12', 'm2'), { accountId: lclId })).added).toBe(1)
  })
})

describe('dédoublonnage des versions d\'une même opération bancaire', () => {
  // LCL renvoie, une fois le mois clos, les opérations déjà synchronisées sous un
  // libellé court (format du relevé) et sans `entry_reference`.
  const bank = (transactions: EbTransaction[]) => ({ format: 'enable_banking' as const, transactions: mapTransactions(transactions), issues: [], unknownTypes: [] })
  const long = (ref: string, amount: string, date: string, label: string) =>
    ebTx({ entry_reference: ref, transaction_amount: { amount, currency: 'EUR' }, booking_date: date, remittance_information: [label] })
  const short = (amount: string, date: string, label: string) =>
    ebTx({ transaction_amount: { amount, currency: 'EUR' }, booking_date: date, remittance_information: [label] })
  const count = () => db.transactions.where('accountId').equals(lclId).count()

  it('ignore la version courte sans identifiant d\'une opération déjà synchronisée', async () => {
    await importStatement(db, bank([
      long('carte', '23.55', '2026-11-27', 'CARTE 0000000 CB STATION TEST 26/11/26 CBLM X'),
      long('vir', '20.00', '2026-11-26', 'VIREMENT INSTANTANE VIR INST M TEST REMBT'),
      long('cotis', '2.00', '2026-11-25', 'COTISATION MENSUELLE CARTE COTISATION MENSUELLE')
    ]), { accountId: lclId })
    const result = await importStatement(db, bank([
      short('23.55', '2026-11-27', 'CB STATION TEST 26/11/26'),
      short('20.00', '2026-11-26', 'VIR INST M TEST'),
      short('2.00', '2026-11-25', 'COTISATION MENSUELLE CARTE 0000')
    ]), { accountId: lclId })
    expect(result).toEqual({ added: 0, duplicates: 3, skipped: 0 })
    expect(await count()).toBe(3)
    expect((await db.transactions.toArray()).every(t => t.externalId)).toBe(true)
    // Les synchronisations suivantes (même version courte) n'ajoutent rien non plus.
    expect((await importStatement(db, bank([short('23.55', '2026-11-27', 'CB STATION TEST 26/11/26')]), { accountId: lclId })).added).toBe(0)
  })

  it('garde deux cafés identiques le même jour, sous les deux versions', async () => {
    const cafe = (ref: string) => long(ref, '1.30', '2026-11-12', 'CARTE 0000000 CB SUMUP CAFE 12/11/26 CBLM X')
    const shortCafe = () => short('1.30', '2026-11-12', 'CB SUMUP CAFE 12/11/26')
    expect((await importStatement(db, bank([cafe('c1'), cafe('c2')]), { accountId: lclId })).added).toBe(2)
    expect((await importStatement(db, bank([shortCafe(), shortCafe()]), { accountId: lclId })).added).toBe(0)
    expect(await count()).toBe(2)
  })

  it('ajoute le second café connu seulement en version courte', async () => {
    await importStatement(db, bank([long('c1', '1.30', '2026-11-12', 'CARTE 0000000 CB SUMUP CAFE 12/11/26 CBLM X')]), { accountId: lclId })
    const result = await importStatement(db, bank([short('1.30', '2026-11-12', 'CB SUMUP CAFE 12/11/26'), short('1.30', '2026-11-12', 'CB SUMUP CAFE 12/11/26')]), { accountId: lclId })
    expect(result).toEqual({ added: 1, duplicates: 1, skipped: 0 })
    expect(await count()).toBe(2)
    // Synchronisation suivante : toujours deux cafés.
    expect((await importStatement(db, bank([short('1.30', '2026-11-12', 'CB SUMUP CAFE 12/11/26'), short('1.30', '2026-11-12', 'CB SUMUP CAFE 12/11/26')]), { accountId: lclId })).added).toBe(0)
    expect(await count()).toBe(2)
  })

  it('ne rapproche pas deux opérations de même montant sans identifiant, ni à plus d\'un jour', async () => {
    await importStatement(db, bank([short('1.30', '2026-11-12', 'CB SUMUP CAFE 12/11/26')]), { accountId: lclId })
    await importStatement(db, bank([short('1.30', '2026-11-12', 'CB SUMUP CAFE BIS 12/11/26')]), { accountId: lclId })
    await importStatement(db, bank([long('c1', '1.30', '2026-11-15', 'CARTE 0000000 CB SUMUP CAFE 15/11/26 CBLM X')]), { accountId: lclId })
    expect(await count()).toBe(3)
  })

  it('retire une version courte arrivée avec la version longue', async () => {
    const result = await importStatement(db, bank([
      long('carte', '23.55', '2026-11-27', 'CARTE 0000000 CB STATION TEST 26/11/26 CBLM X'),
      short('23.55', '2026-11-27', 'CB STATION TEST 26/11/26')
    ]), { accountId: lclId })
    expect(result).toEqual({ added: 1, duplicates: 1, skipped: 0 })
    expect((await db.transactions.toArray()).map(t => t.externalId)).toEqual(['eb:carte'])
  })

  it('nettoie les doublons déjà enregistrés en gardant catégorie manuelle et nom choisi', async () => {
    await importStatement(db, bank([
      long('carte', '23.55', '2026-11-27', 'CARTE 0000000 CB STATION TEST 26/11/26 CBLM X'),
      long('c1', '1.30', '2026-11-12', 'CARTE 0000000 CB SUMUP CAFE 12/11/26 CBLM X')
    ]), { accountId: lclId })
    // Versions courtes enregistrées avant la correction (dont un second café réel).
    const orphans = mapTransactions([
      short('23.55', '2026-11-27', 'CB STATION TEST 26/11/26'),
      short('1.30', '2026-11-12', 'CB SUMUP CAFE 12/11/26'),
      short('1.30', '2026-11-12', 'CB SUMUP CAFE 12/11/26')
    ])
    const category = (await db.categories.toArray()).find(c => !c.system && c.parentId)!
    await db.transactions.bulkAdd(orphans.map(({ accountRef: _ref, ...fields }, i) => ({
      id: `orphan-${i}`, accountId: lclId, categoryId: category.id, ...fields,
      categorySource: i === 0 ? 'manual' as const : 'default' as const,
      ...(i === 0 ? { displayName: 'Station', note: 'Plein' } : {})
    })))
    expect(await count()).toBe(5)

    // Une version courte en trop par version longue : le second café réel reste.
    expect(await cleanBankDuplicates(db)).toBe(2)
    expect(await count()).toBe(3)
    const kept = (await db.transactions.toArray()).find(t => t.externalId === 'eb:carte')!
    expect(kept).toMatchObject({ categoryId: category.id, categorySource: 'manual', displayName: 'Station', note: 'Plein' })

    // Une seule fois : ensuite, l'import écarte lui-même les versions courtes.
    await db.transactions.add({ ...kept, id: 'orphan-again', externalId: undefined, hash: 'eb|autre|1' })
    expect(await cleanBankDuplicates(db)).toBe(0)
    expect(await count()).toBe(4)
  })
})

describe('connexion et synchronisation', () => {
  const credentials = { applicationId: 'app-123', privateKeyPem: PKCS8 }

  function bankApi(overrides: Record<string, (url: URL, body: unknown) => { status?: number, json: unknown }> = {}) {
    return fakeApi({
      'POST /api/eb/auth': (_url, body) => ({ json: { url: `https://bank.example/auth?state=${(body as { state: string }).state}`, authorization_id: 'auth-1' } }),
      'POST /api/eb/sessions': () => ({
        json: {
          session_id: 'sess-1',
          aspsp: { name: 'LCL', country: 'FR' },
          access: { valid_until: '2027-05-22T10:00:00+00:00' },
          accounts: [
            { uid: 'uid-cc', name: 'Compte courant', cash_account_type: 'CACC', account_id: { iban: 'FR7630002000000000000000123' }, identification_hash: 'h-cc' },
            { uid: 'uid-la', name: 'Livret A', cash_account_type: 'SVGS', account_id: { iban: 'FR7630002000000000000000456' }, identification_hash: 'h-la' }
          ]
        }
      }),
      'GET /api/eb/accounts/uid-cc/transactions': () => ({ json: { transactions: [ebTx({ entry_reference: 'kfc' }), ebTx({ entry_reference: 'sal', credit_debit_indicator: 'CRDT', transaction_amount: { amount: '1650.00', currency: 'EUR' }, remittance_information: ['VIREMENT EMPLOYEUR'] })] } }),
      'GET /api/eb/accounts/uid-cc/balances': () => ({ json: { balances: [{ balance_type: 'CLBD', balance_amount: { amount: '1115.31', currency: 'EUR' }, reference_date: '2026-11-23' }] } }),
      'GET /api/eb/accounts/uid-la/transactions': () => ({ json: { transactions: [] } }),
      'GET /api/eb/accounts/uid-la/balances': () => ({ json: { balances: [{ balance_type: 'CLBD', balance_amount: { amount: '1300.00', currency: 'EUR' }, reference_date: '2026-11-23' }] } }),
      ...overrides
    })
  }

  it('conserve les identifiants chiffrés', async () => {
    const { key } = await createVault('cheval agrafe correct', 1000)
    await saveCredentials(db, key, credentials)
    const stored = JSON.stringify(await db.settings.toArray())
    expect(stored).not.toContain('PRIVATE KEY')
    expect(await loadCredentials(db, key)).toEqual(credentials)
  })

  it('connecte LCL, propose les comptes, synchronise opérations et soldes', async () => {
    const api = bankApi()
    const client = await createClient(credentials, api.fetch)
    const now = new Date('2026-11-23T10:00:00Z')

    const url = await beginConnection(db, client, { aspsp: { name: 'LCL', country: 'FR', maximum_consent_validity: 15552000 }, redirectUrl: 'https://finemix.vercel.app/bank/callback' }, now)
    const state = new URL(url).searchParams.get('state')!
    const authBody = api.calls[0]!.body as { access: { valid_until: string }, redirect_url: string, psu_type: string }
    expect(authBody).toMatchObject({ redirect_url: 'https://finemix.vercel.app/bank/callback', psu_type: 'personal' })
    expect(Date.parse(authBody.access.valid_until)).toBeLessThanOrEqual(now.getTime() + 180 * 86_400_000)
    expect(verify(PUBLIC, api.calls[0]!.auth!.slice(7))).toBe(true)

    await expect(completeConnection(db, client, { code: 'c', state: 'falsifié' })).rejects.toThrow(/inconnue ou expirée/)
    const connection = await completeConnection(db, client, { code: 'c', state }, now)
    const livret = (await db.accounts.filter(a => a.name === 'LCL — Livret A').first())!
    expect(connection.accounts).toEqual([
      { uid: 'uid-cc', name: 'Compte courant', ibanEnd: '0123', identificationHash: 'h-cc', accountId: lclId },
      { uid: 'uid-la', name: 'Livret A', ibanEnd: '0456', identificationHash: 'h-la', accountId: livret.id }
    ])
    expect(daysLeft(connection, now)).toBe(180)

    await linkAccounts(db, connection.id, { 'uid-cc': lclId, 'uid-la': livret.id })
    expect((await db.accounts.get(livret.id))?.balanceMode).toBe('statement')

    expect(isSyncDue((await db.connections.get(connection.id))!, now)).toBe(true)
    const result = await syncConnection(db, client, connection.id, now)
    expect(result).toEqual({ added: 2, duplicates: 0, accounts: 2 })

    const accounts = await db.accounts.toArray()
    const balance = (id: string) => accountBalance(accounts.find(a => a.id === id)!, [], [], accounts)
    expect(balance(lclId)).toEqual({ amount: 111531, at: '2026-11-23' })
    expect(balance(livret.id).amount).toBe(130000)

    const synced = (await db.connections.get(connection.id))!
    expect(synced).toMatchObject({ status: 'active', lastSyncAt: now.toISOString() })
    expect(isSyncDue(synced, new Date('2026-11-23T12:00:00Z'))).toBe(false)
    expect(synced.accounts.every(a => a.syncedAt === now.toISOString())).toBe(true)
    expect(syncStartDate(synced.accounts[0]!, now)).toBe('2026-11-13')

    // Seconde synchronisation : aucune opération en double.
    expect((await syncConnection(db, client, connection.id, new Date('2026-11-24T10:00:00Z'))).added).toBe(0)
  })

  it('reconstitue le report du mois à partir du solde provisoire, hors opérations en attente', async () => {
    // Réponse réelle de LCL (montants conservés) : CLBD figé au 01/12, XPCD du jour opérations en attente comprises.
    const tx = (ref: string, amount: string, date: string, label: string, extra: Partial<EbTransaction> = {}) =>
      ebTx({ entry_reference: ref, transaction_amount: { amount: amount.replace('-', ''), currency: 'EUR' }, credit_debit_indicator: amount.startsWith('-') ? 'DBIT' : 'CRDT', booking_date: date, remittance_information: [label], ...extra })
    const api = bankApi({
      'GET /api/eb/accounts/uid-cc/transactions': () => ({ json: { transactions: [
        tx('sal', '1144.21', '2026-12-01', 'VIREMENT EMPLOYEUR'),
        tx('aide', '240.00', '2026-12-01', 'VIR INST AIDE'),
        tx('remb', '24.84', '2026-12-01', 'VIR INST REMB'),
        tx('fuel', '-69.93', '2026-12-02', 'CB STATION 02/12/26'),
        tx('food', '-49.76', '2026-12-02', 'CB MARCHE 02/12/26'),
        tx('wait', '-26.58', '2026-12-03', 'CB BOULANGERIE 03/12/26', { status: 'PDNG', entry_reference: null })
      ] } }),
      'GET /api/eb/accounts/uid-cc/balances': () => ({ json: { balances: [
        { name: 'Solde comptable espèce au 01/12/2026', balance_type: 'CLBD', balance_amount: { amount: '1111.53', currency: 'EUR' }, reference_date: '2026-12-01' },
        { name: 'Solde comptable provisoire au 03/12/2026', balance_type: 'XPCD', balance_amount: { amount: '1230.1', currency: 'EUR' }, reference_date: '2026-12-03' }
      ] } })
    })
    const client = await createClient(credentials, api.fetch)
    const now = new Date('2026-12-03T10:00:00Z')
    const url = await beginConnection(db, client, { aspsp: { name: 'LCL', country: 'FR' }, redirectUrl: 'https://x/bank/callback' }, now)
    const connection = await completeConnection(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! }, now)
    await linkAccounts(db, connection.id, { 'uid-cc': lclId })
    await syncConnection(db, client, connection.id, now)

    // Solde comptabilisé : 1 230,10 + 26,58 en attente.
    expect(await db.accounts.get(lclId)).toMatchObject({ balance: 125668, balanceAt: '2026-12-03' })
    const data = { transactions: await db.transactions.toArray(), accounts: await db.accounts.toArray(), categories: await db.categories.toArray() }
    const carryOver = budgetCarryOver(data, '2026-12-01')
    expect(carryOver).toBe(-3268)
    // Reste sur le compte = solde affiché par la banque.
    expect(computeBudget({ ...data, start: '2026-12-01', end: '2026-12-31', carryOver }).remaining).toBe(123010)
  })

  it('redemande l\'historique initial pour un compte relié après une première synchronisation', async () => {
    const api = bankApi()
    const client = await createClient(credentials, api.fetch)
    const now = new Date('2026-11-23T10:00:00Z')
    const url = await beginConnection(db, client, { aspsp: { name: 'LCL', country: 'FR' }, redirectUrl: 'https://x/bank/callback' }, now)
    const connection = await completeConnection(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! }, now)
    const transactionCalls = () => api.calls.filter(c => c.url.includes('/transactions')).map(c => c.url)

    // Aucun compte relié : rien n'est demandé à la banque.
    await linkAccounts(db, connection.id, {})
    expect(await syncConnection(db, client, connection.id, now)).toEqual({ added: 0, duplicates: 0, accounts: 0 })
    expect(transactionCalls()).toEqual([])

    // Le compte relié ensuite repart de 90 jours, pas de « dernière synchro − 10 jours ».
    await linkAccounts(db, connection.id, { 'uid-cc': lclId })
    await syncConnection(db, client, connection.id, new Date('2026-11-23T11:00:00Z'))
    expect(transactionCalls()).toEqual(['/api/eb/accounts/uid-cc/transactions?date_from=2026-08-25'])

    // Relier le même compte à nouveau conserve sa date ; le changer la remet à zéro.
    await linkAccounts(db, connection.id, { 'uid-cc': lclId })
    expect((await db.connections.get(connection.id))!.accounts[0]!.syncedAt).toBe('2026-11-23T11:00:00.000Z')
    const livret = (await db.accounts.filter(a => a.name === 'LCL — Livret A').first())!
    await linkAccounts(db, connection.id, { 'uid-cc': livret.id })
    expect((await db.connections.get(connection.id))!.accounts[0]!.syncedAt).toBeUndefined()
  })

  it('marque la connexion expirée quand la banque refuse la session', async () => {
    const api = bankApi({ 'GET /api/eb/accounts/uid-cc/transactions': () => ({ status: 401, json: { error: 'EXPIRED_SESSION', message: 'Session expired' } }) })
    const client = await createClient(credentials, api.fetch)
    const url = await beginConnection(db, client, { aspsp: { name: 'LCL', country: 'FR' }, redirectUrl: 'https://x/bank/callback' })
    const connection = await completeConnection(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! })

    await expect(syncConnection(db, client, connection.id)).rejects.toThrow(/expiré/)
    expect((await db.connections.get(connection.id))?.status).toBe('expired')
    expect(isSyncDue((await db.connections.get(connection.id))!)).toBe(false)
  })

  it('reprend la liaison des comptes lors d\'un renouvellement', async () => {
    const api = bankApi()
    const client = await createClient(credentials, api.fetch)
    let url = await beginConnection(db, client, { aspsp: { name: 'LCL', country: 'FR' }, redirectUrl: 'https://x/bank/callback' })
    const first = await completeConnection(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! })
    await linkAccounts(db, first.id, { 'uid-cc': lclId })

    url = await beginConnection(db, client, { aspsp: { name: 'LCL', country: 'FR' }, redirectUrl: 'https://x/bank/callback', connectionId: first.id })
    const renewed = await completeConnection(db, client, { code: 'c2', state: new URL(url).searchParams.get('state')! })
    expect(renewed.id).toBe(first.id)
    expect(renewed.accounts.find(a => a.uid === 'uid-cc')?.accountId).toBe(lclId)
    expect(await db.connections.count()).toBe(1)
  })
})

describe('suivis de relecture (phase 2)', () => {
  const credentials = { applicationId: 'app-123', privateKeyPem: PKCS8 }
  const session = {
    session_id: 'sess-1',
    aspsp: { name: 'LCL', country: 'FR' },
    access: { valid_until: '2027-02-21T10:00:00+00:00' },
    accounts: [{ uid: 'uid-cc', name: 'Compte courant', cash_account_type: 'CACC', identification_hash: 'h-cc' }]
  }

  it('n\'insiste pas automatiquement après une erreur (quota) pendant 6 h', async () => {
    const api = fakeApi({
      'POST /api/eb/auth': (_url, body) => ({ json: { url: `https://bank/?state=${(body as { state: string }).state}`, authorization_id: 'a' } }),
      'POST /api/eb/sessions': () => ({ json: session }),
      'GET /api/eb/accounts/uid-cc/transactions': () => ({ status: 429, json: { error: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'ASPSP Rate limit exceeded' } })
    })
    const client = await createClient(credentials, api.fetch)
    const now = new Date('2026-11-23T10:00:00Z')
    const url = await beginConnection(db, client, { aspsp: { name: 'LCL', country: 'FR' }, redirectUrl: 'https://x/bank/callback' }, now)
    const connection = await completeConnection(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! }, now)
    await linkAccounts(db, connection.id, { 'uid-cc': lclId })

    await expect(syncConnection(db, client, connection.id, now)).rejects.toThrow(/4 par jour/)
    const failed = (await db.connections.get(connection.id))!
    expect(failed).toMatchObject({ status: 'error', lastErrorAt: now.toISOString() })
    expect(failed.lastSyncAt).toBeUndefined()
    expect(isSyncDue(failed, new Date('2026-11-23T12:00:00Z'))).toBe(false)
    expect(isSyncDue(failed, new Date('2026-11-23T16:00:00Z'))).toBe(true)
  })

  it('refuse un retour de banque plus d\'une heure après la demande', async () => {
    const api = fakeApi({
      'POST /api/eb/auth': (_url, body) => ({ json: { url: `https://bank/?state=${(body as { state: string }).state}`, authorization_id: 'a' } }),
      'POST /api/eb/sessions': () => ({ json: session })
    })
    const client = await createClient(credentials, api.fetch)
    const url = await beginConnection(db, client, { aspsp: { name: 'LCL', country: 'FR' }, redirectUrl: 'https://x/bank/callback' }, new Date('2026-11-23T10:00:00Z'))
    await expect(completeConnection(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! }, new Date('2026-11-23T11:30:00Z')))
      .rejects.toThrow(/plus d'une heure/)
    expect(api.calls.some(c => c.url.includes('sessions'))).toBe(false)
  })

  it('renouvelle avec la durée maximale de consentement de la banque', async () => {
    const api = fakeApi({
      'POST /api/eb/auth': (_url, body) => ({ json: { url: `https://bank/?state=${(body as { state: string }).state}`, authorization_id: 'a' } }),
      'POST /api/eb/sessions': () => ({ json: session })
    })
    const client = await createClient(credentials, api.fetch)
    const now = new Date('2026-11-23T10:00:00Z')
    const ninetyDays = 90 * 86_400
    const url = await beginConnection(db, client, { aspsp: { name: 'LCL', country: 'FR', maximum_consent_validity: ninetyDays }, redirectUrl: 'https://x/bank/callback' }, now)
    const connection = await completeConnection(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! }, now)
    expect(connection.maxConsentSeconds).toBe(ninetyDays)

    await renewConnection(db, client, connection.id, 'https://x/bank/callback', now)
    const renewal = api.calls.filter(c => c.url === '/api/eb/auth').at(-1)!.body as { access: { valid_until: string } }
    expect(Date.parse(renewal.access.valid_until)).toBeLessThanOrEqual(now.getTime() + ninetyDays * 1000)
    expect(Date.parse(renewal.access.valid_until)).toBeGreaterThan(now.getTime() + (ninetyDays - 3600) * 1000)
  })

  it('interroge la liste des banques du pays demandé', async () => {
    const api = fakeApi({ 'GET /api/eb/aspsps': () => ({ json: { aspsps: [] } }) })
    await new EnableBankingClient({ getToken: async () => 'h.p.s', fetch: api.fetch }).listAspsps('DE')
    expect(api.calls[0]!.url).toBe('/api/eb/aspsps?country=DE&psu_type=personal&service=AIS')
  })
})

describe('proxy /api/eb (liste blanche)', () => {
  it('n\'autorise que les appels AIS prévus', () => {
    expect(allowedQueryKeys('GET', 'aspsps')).toEqual(['country', 'psu_type', 'service'])
    expect(allowedQueryKeys('GET', 'accounts/0b5f-uid/transactions')).toContain('continuation_key')
    expect(allowedQueryKeys('DELETE', 'sessions/abc-123')).toEqual([])
    expect(allowedQueryKeys('POST', 'payments')).toBeUndefined()
    expect(allowedQueryKeys('GET', 'accounts/../payments/transactions')).toBeUndefined()
    expect(allowedQueryKeys('DELETE', 'aspsps')).toBeUndefined()
  })

  it('filtre les paramètres et vérifie l\'origine et le jeton', () => {
    expect(filterQuery({ country: 'FR', evil: 'x', psu_type: ['a'] }, ['country', 'psu_type']).toString()).toBe('country=FR')
    expect(isSameOrigin({ secFetchSite: 'same-origin', origin: 'https://finemix.vercel.app' }, 'finemix.vercel.app')).toBe(true)
    expect(isSameOrigin({ secFetchSite: 'cross-site' }, 'finemix.vercel.app')).toBe(false)
    expect(isSameOrigin({ origin: 'https://evil.example' }, 'finemix.vercel.app')).toBe(false)
    expect(isBearerJwt('Bearer aaa.bbb.ccc')).toBe(true)
    expect(isBearerJwt('Bearer token')).toBe(false)
    expect(isBearerJwt(undefined)).toBe(false)
  })
})

describe('clé mémorisée sur l\'appareil (option)', () => {
  it('conserve une clé non exportable qui rouvre le coffre, puis l\'oublie', async () => {
    const { clearDeviceKey, loadDeviceKey, saveDeviceKey } = await import('~/utils/deviceKey')
    const { keyMatchesVault } = await import('~/utils/vault')
    const { header, key } = await createVault('cheval agrafe correct', 1000)
    const other = await createVault('autre phrase secrète', 1000)

    await saveDeviceKey(key)
    const stored = await loadDeviceKey()
    expect(stored?.extractable).toBe(false)
    expect(await keyMatchesVault(header, stored!)).toBe(true)
    expect(await keyMatchesVault(other.header, stored!)).toBe(false)

    await clearDeviceKey()
    expect(await loadDeviceKey()).toBeUndefined()
  })
})
