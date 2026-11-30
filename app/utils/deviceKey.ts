import Dexie, { type EntityTable } from 'dexie'

/**
 * Mémorisation facultative de la clé du coffre **sur cet appareil**, pour
 * déverrouiller (et synchroniser) automatiquement à l'ouverture.
 *
 * La clé est un `CryptoKey` non exportable, rangé dans une base IndexedDB
 * distincte : il n'apparaît ni dans les sauvegardes JSON ni dans la future
 * synchronisation entre appareils. Contrepartie assumée (option désactivée
 * par défaut) : quiconque utilise ce navigateur peut synchroniser vos comptes.
 */

interface DeviceKeyRow {
  id: 'vault'
  key: CryptoKey
}

class DeviceDB extends Dexie {
  keys!: EntityTable<DeviceKeyRow, 'id'>

  constructor(name: string) {
    super(name)
    this.version(1).stores({ keys: 'id' })
  }
}

let instance: DeviceDB | undefined
const deviceDb = (name = 'finemix-device') => (instance ??= new DeviceDB(name))

export async function saveDeviceKey(key: CryptoKey): Promise<void> {
  await deviceDb().keys.put({ id: 'vault', key })
}

export async function loadDeviceKey(): Promise<CryptoKey | undefined> {
  return (await deviceDb().keys.get('vault'))?.key
}

export async function clearDeviceKey(): Promise<void> {
  await deviceDb().keys.delete('vault')
}
