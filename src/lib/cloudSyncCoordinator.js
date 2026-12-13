import { getCurrentAuthUser, waitForCurrentAuthUser } from './authService'
import { createFirestoreTransport } from './firestoreTransport'
import { CLOUD_GATEWAY_URL } from './cloudGatewayTransport'
import { getAttachment } from './attachmentStore'
import { normalizeSessionAttachmentMetadata } from './attachmentSyncPolicy'
import { buildBackupPayload, decryptBackup, encryptBackup } from './backupRestore'
import {
  VAULT_STORES,
  idbDelete,
  idbGet,
  idbPut,
} from './idb'
import {
  PROVIDERS,
  createKeyVault,
  loadOrCreateDeviceKey,
  openVaultDatabase,
} from './keyVault'
import { createStorageAdapter, migrateLegacyKeys } from './v194Migration'
import { getKeysByClass, SYNC_CLASS, isSyncedKey } from './syncContract'
import { createSyncEngine, QUEUE_OP } from './syncEngine'
import {
  buildAccountRootDocument,
  buildDeviceDocument,
  CLOUD_SCHEMA_VERSION,
  createEntityVersion,
  MAX_DEVICE_LABEL_LENGTH,
} from './syncModel'
import {
  deriveSubkeys,
  generateMasterSecretBytes,
  generateRecoveryCode,
  importMasterSecret,
  openMasterSecretFromRecovery,
  sealMasterSecretForRecovery,
  unwrapMasterSecretFromDevice,
  wrapMasterSecretForDevice,
} from './syncCrypto'
import {
  AUTO_SYNC_INTERVAL_KEY,
  AUTO_SYNC_USAGE_KEY,
  isSlowMode,
  normalizeAutoSyncMinutes,
  quotaUsageRatio,
} from './autoSyncScheduler'

const DEVICE_ID_KEY = 'syncDeviceId'
const SYNC_ENABLED_KEY = 'syncEnabled'
const SYNC_PAUSED_KEY = 'syncPaused'
const LAST_SYNC_KEY = 'syncLastSuccessAt'
const LAST_ERROR_KEY = 'syncLastError'
/**
 * Diagnostic record: the real message of the error that was reduced to a generic
 * code. Not shown in the UI, read only during support - `sync_failed` alone did not
 * show the root cause.
 */
const LAST_ERROR_DETAIL_KEY = 'syncLastErrorDetail'
const BLOCKED_UNTIL_KEY = 'syncBlockedUntil'
const LEGACY_CLEANUP_KEY = 'legacyCloudCleanupCompletedAt'
const LAST_BACKUP_PREPARED_KEY = 'lastEncryptedBackupPreparedAt'
const ATTACHMENT_POLICY_MIGRATION_KEY = 'attachmentCloudPolicyV2MigratedAt'
const KEY_CHANGE_MARKER = 'syncVaultUpdatedAt'
const KEY_TOMBSTONES = 'syncKeyTombstones'
const AUTO_SYNC_INTERVAL_MS = 15 * 60 * 1000
/** Panel setting: automatic sync interval (minutes; 0 = off). Device specific. */
const AUTO_SYNC_SETTING_KEY = AUTO_SYNC_INTERVAL_KEY
/** Sync lock: there are never two runs at once. A stale lock is taken over. */
const SYNC_LEASE_KEY = 'syncLease'

let runtimePromise = null
let cachedSubkeys = null
let listenerInstalled = false
/** A single sync run at a time (in-memory lock). */
let activeRun = null
let activeRunUid = null
let pendingStorageChanges = Promise.resolve()
let lastVersionTime = 0
let versionCounter = 0
const remoteWrites = new Map()

function storageGet(keys) {
  return new Promise((resolve, reject) => {
    try {
      chrome.storage.local.get(keys, result => {
        const error = chrome.runtime?.lastError
        if (error) reject(new Error(error.message))
        else resolve(result || {})
      })
    } catch (error) {
      reject(error)
    }
  })
}

function storageSet(value) {
  return new Promise((resolve, reject) => {
    try {
      chrome.storage.local.set(value, () => {
        const error = chrome.runtime?.lastError
        if (error) reject(new Error(error.message))
        else resolve()
      })
    } catch (error) {
      reject(error)
    }
  })
}

function storageRemove(keys) {
  return new Promise((resolve, reject) => {
    try {
      chrome.storage.local.remove(keys, () => {
        const error = chrome.runtime?.lastError
        if (error) reject(new Error(error.message))
        else resolve()
      })
    } catch (error) {
      reject(error)
    }
  })
}

function accountStorageKey(uid, key) {
  return `syncAccount:${uid}:${key}`
}

async function getAccountStatus(uid, keys) {
  if (!uid) return {}
  const stored = await storageGet(keys.map(key => accountStorageKey(uid, key)))
  return Object.fromEntries(keys.map(key => [key, stored[accountStorageKey(uid, key)]]))
}

function setAccountStatus(uid, changes) {
  if (!uid) return Promise.resolve()
  return storageSet(Object.fromEntries(Object.entries(changes).map(([key, value]) => [accountStorageKey(uid, key), value])))
}

function randomId() {
  return globalThis.crypto?.randomUUID?.()
    || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function mapCloudSyncError(error) {
  const raw = String(error?.code || error?.message || '').toLowerCase()
  if (['daily_quota_exceeded', 'public_quota_exceeded', 'public_cloud_paused', 'cloud_migration_required', 'account_capacity_exceeded', 'legacy_cleanup_admin_required'].includes(raw)) return raw
  if (raw.includes('resource-exhausted') || raw.includes('quota')) return 'quota_exceeded'
  if (raw.includes('permission-denied')) return 'rules_denied'
  if (raw.includes('failed-precondition')) {
    return /index/i.test(String(error?.message || '')) ? 'sync_index_required' : 'sync_precondition_failed'
  }
  if (['sync_recovery_required', 'sync_device_not_linked', 'sync_not_enabled'].includes(raw)) return raw
  if (raw.includes('device_disabled')) return 'sync_device_disabled'
  if (raw.includes('unauthenticated') || raw.includes('signed_out')) return 'sync_signed_out'
  if (raw.includes('unavailable') || raw.includes('network') || raw.includes('offline')) return 'offline'
  if (raw.includes('version_unsupported')) return 'sync_version_unsupported'
  if (raw.includes('chunk_incomplete')) return 'sync_chunk_incomplete'
  if (raw.includes('payload_invalid')) return 'sync_payload_invalid'
  return 'sync_failed'
}

export function nextPacificQuotaReset(now = Date.now()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23',
  })
  const partsAt = value => Object.fromEntries(
    formatter.formatToParts(new Date(value)).map(part => [part.type, part.value]),
  )
  const current = partsAt(now)
  const step = 60 * 1000
  const firstCandidate = Math.floor(now / step) * step + step
  for (let candidate = firstCandidate; candidate <= now + 48 * 60 * 60 * 1000; candidate += step) {
    const parts = partsAt(candidate)
    if (`${parts.year}-${parts.month}-${parts.day}` !== `${current.year}-${current.month}-${current.day}`
      && parts.hour === '01' && parts.minute === '00') return candidate
  }
  return now + 26 * 60 * 60 * 1000
}

export function cloudSyncWakeReason(status, now = Date.now()) {
  if (status?.[SYNC_ENABLED_KEY] !== true) return 'disabled'
  if (status?.[SYNC_PAUSED_KEY] === true) return 'paused'
  if (Number(status?.[BLOCKED_UNTIL_KEY]) > now) return 'quota_blocked'
  if (now - Number(status?.[LAST_SYNC_KEY] || 0) < AUTO_SYNC_INTERVAL_MS) return 'recently_synced'
  return null
}

/**
 * Because the quota resets at Pacific midnight the counter is kept by that day as
 * well; when the day changes the previous day's counter resets by itself.
 */
export function pacificDayKey(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now))
}

/** Today's quota counter (a value left from a different day counts as zero). */
export function currentUsage(storedUsage, now = Date.now()) {
  const dayKey = pacificDayKey(now)
  const value = storedUsage?.dayKey === dayKey ? storedUsage : null
  return {
    dayKey,
    reads: Math.max(0, Number(value?.reads) || 0),
    writes: Math.max(0, Number(value?.writes) || 0),
  }
}

/**
 * Per-run operation counter (estimated). The panel shows this value and makes the
 * slow mode decision. Estimate: 1 read (device status) + 1 write ("last seen") per
 * run; 1 operation read + 2 writes (record + chunk) per sent record; 2 reads
 * (meta + chunk) per pulled record.
 */
async function recordSyncUsage(result) {
  const stored = await storageGet([AUTO_SYNC_USAGE_KEY])
  const usage = currentUsage(stored[AUTO_SYNC_USAGE_KEY])
  const pushed = Math.max(0, Number(result?.pushed) || 0)
  const applied = Math.max(0, Number(result?.applied) || 0)
  await storageSet({
    [AUTO_SYNC_USAGE_KEY]: {
      dayKey: usage.dayKey,
      reads: usage.reads + 1 + pushed + applied * 2,
      writes: usage.writes + 1 + pushed * 2,
    },
  })
}

/** Panel setting + today's quota usage. */
export async function getAutoSyncSettings() {
  const stored = await storageGet([AUTO_SYNC_SETTING_KEY, AUTO_SYNC_USAGE_KEY, 'cloudQuota'])
  const user = getCurrentAuthUser()
  const usage = currentUsage(stored[AUTO_SYNC_USAGE_KEY])
  const quota = user?.uid === stored.cloudQuota?.uid ? stored.cloudQuota : null
  const ratio = quota ? {
    reads: quota.exempt ? 0 : (quota.usage?.reads || 0) / quota.limits.reads,
    writes: quota.exempt ? 0 : (quota.usage?.writes || 0) / quota.limits.writes,
  } : quotaUsageRatio(usage)
  return {
    intervalMinutes: normalizeAutoSyncMinutes(stored[AUTO_SYNC_SETTING_KEY]),
    usage,
    ratio,
    slowMode: quota ? Math.max(ratio.reads, ratio.writes) >= 0.5 : isSlowMode(usage),
    cloudQuota: quota,
  }
}

/** Saves the automatic sync interval (device specific; not synced). */
export async function setAutoSyncInterval(minutes) {
  const value = normalizeAutoSyncMinutes(minutes)
  await storageSet({ [AUTO_SYNC_SETTING_KEY]: value })
  return { intervalMinutes: value }
}

async function getOrCreateDeviceId() {
  const stored = await storageGet([DEVICE_ID_KEY])
  if (stored[DEVICE_ID_KEY]) return stored[DEVICE_ID_KEY]
  const deviceId = randomId()
  await storageSet({ [DEVICE_ID_KEY]: deviceId })
  return deviceId
}

function deviceLabel() {
  const platform = globalThis.navigator?.userAgentData?.platform
    || globalThis.navigator?.platform
    || 'Chrome'
  return `HeraAi - ${platform}`
}

async function markRemoteWrite(key, value) {
  remoteWrites.set(key, JSON.stringify(value))
  await storageSet({ [key]: value })
}

function consumeRemoteWrite(key, value) {
  const expected = remoteWrites.get(key)
  if (expected === undefined || expected !== JSON.stringify(value)) return false
  remoteWrites.delete(key)
  return true
}

async function createRuntime() {
  const db = await openVaultDatabase()
  const deviceKey = await loadOrCreateDeviceKey(db)
  const vault = createKeyVault({ db, deviceKey })
  const storage = createStorageAdapter()
  if (storage.available) await migrateLegacyKeys({ storage, vault })
  const deviceId = await getOrCreateDeviceId()
  const transport = createFirestoreTransport()

  async function normalizeSessionAttachments(session) {
    return normalizeSessionAttachmentMetadata(session, async id => Boolean(await getAttachment(id)))
  }

  async function readPayload(storageKey, logicalId) {
    if (storageKey === 'sessions') {
      const stored = await storageGet(['sessions'])
      const session = (stored.sessions || []).find(item => String(item.id) === String(logicalId))
      if (!session || session.syncPolicy === 'local_only') return null
      return { storageKey, logicalId, value: await normalizeSessionAttachments(session) }
    }
    if (storageKey.endsWith('ApiKeys')) {
      const provider = storageKey.replace('ApiKeys', '').replace('openRouter', 'openrouter')
      if (!PROVIDERS.includes(provider)) return null
      const metadata = (await vault.listKeys(provider)).find(item => item.id === logicalId)
      if (!metadata) return null
      const key = await vault.getRawKey(provider, logicalId)
      return { storageKey, logicalId, provider, metadata, key }
    }
    const stored = await storageGet([storageKey])
    return { storageKey, logicalId, value: stored[storageKey] }
  }

  async function readLocalVersion(_entityType, opaqueEntityId) {
    const record = await idbGet(db, VAULT_STORES.meta, `syncVersion:${opaqueEntityId}`)
    return record?.entityVersion || null
  }

  async function saveRemoteVersion(change) {
    await idbPut(db, VAULT_STORES.meta, {
      id: `syncVersion:${change.opaqueEntityId}`,
      entityVersion: change.entityVersion,
      savedAt: Date.now(),
    })
  }

  async function applyRemote(change) {
    const { payload, deleted } = change
    const storageKey = payload?.storageKey
    const logicalId = payload?.logicalId
    if (!storageKey || !isSyncedKey(storageKey)) return false

    if (storageKey === 'sessions') {
      const stored = await storageGet(['sessions'])
      const sessions = Array.isArray(stored.sessions) ? [...stored.sessions] : []
      const index = sessions.findIndex(item => String(item.id) === String(logicalId))
      if (deleted) {
        if (index >= 0) sessions.splice(index, 1)
      } else if (payload.value?.syncPolicy !== 'local_only') {
        const hydrated = await normalizeSessionAttachments(payload.value)
        if (index >= 0) sessions[index] = hydrated
        else sessions.push(hydrated)
      }
      await markRemoteWrite('sessions', sessions)
    } else if (storageKey.endsWith('ApiKeys')) {
      const provider = payload.provider
        || storageKey.replace('ApiKeys', '').replace('openRouter', 'openrouter')
      if (!PROVIDERS.includes(provider)) return false
      const existing = (await vault.listKeys(provider)).find(item => item.id === logicalId)
      if (deleted) {
        if (existing) await vault.removeKey(provider, logicalId)
      } else if (!existing && payload.key) {
        const kayit = await vault.ensureKey(provider, payload.key, {
          id: logicalId,
          label: payload.metadata?.label,
          isPrimary: payload.metadata?.isPrimary,
          createdAt: payload.metadata?.createdAt,
          fingerprint: payload.metadata?.fingerprint,
          model: payload.metadata?.model,
        })
        if (!kayit.created) {
          // The same key is registered on this device under another id (added
          // twice on two
          // devices). Pull the cloud copy onto the local id: all devices
          // converge on a single
          // record and this document produces no further conflict.
          await engine.enqueue({
            storageKey,
            logicalId: kayit.id,
            entityType: 'api_key',
            entityVersion: newVersion(deviceId),
          })
        }
        await vault.updateKeyMetadata(provider, kayit.id, payload.metadata || {})
      } else if (existing) {
        await vault.updateKeyMetadata(provider, logicalId, payload.metadata || {})
      }
      await markRemoteWrite(KEY_CHANGE_MARKER, Date.now())
    } else if (!deleted) {
      await markRemoteWrite(storageKey, payload.value)
    }

    await saveRemoteVersion(change)
    return true
  }

  const engine = createSyncEngine({
    db,
    deviceId,
    getUid: () => getCurrentAuthUser()?.uid || null,
    getSubkeys: async uid => {
      const subkeys = getCachedSubkeys(uid)
      if (!subkeys) throw new Error('sync_device_not_linked')
      return subkeys
    },
    readPayload,
    applyRemote,
    readLocalVersion,
    transport,
    isOnline: () => globalThis.navigator?.onLine !== false,
    onState: (state, detail) => {
      storageSet({ syncState: state, syncStateDetail: detail }).catch(() => undefined)
    },
  })

  const migrationState = await storageGet([ATTACHMENT_POLICY_MIGRATION_KEY, 'sessions'])
  if (!migrationState[ATTACHMENT_POLICY_MIGRATION_KEY]) {
    const sessions = Array.isArray(migrationState.sessions) ? migrationState.sessions : []
    const normalized = []
    const changedIds = []
    for (const session of sessions) {
      const next = await normalizeSessionAttachments(session)
      normalized.push(next)
      if (JSON.stringify(next) !== JSON.stringify(session)) changedIds.push(session.id)
    }
    if (changedIds.length > 0) {
      await markRemoteWrite('sessions', normalized)
      for (const sessionId of changedIds) {
        await engine.enqueue({
          storageKey: 'sessions',
          logicalId: sessionId,
          entityType: 'session',
          entityVersion: newVersion(deviceId),
        })
      }
    }
    await storageSet({ [ATTACHMENT_POLICY_MIGRATION_KEY]: Date.now() })
  }

  return { db, deviceKey, vault, deviceId, transport, engine, normalizeSessionAttachments }
}

async function getRuntime() {
  if (!runtimePromise) runtimePromise = createRuntime().catch(error => {
    runtimePromise = null
    throw error
  })
  return runtimePromise
}

function getCachedSubkeys(uid) {
  return cachedSubkeys?.uid === uid ? cachedSubkeys.keys : null
}

async function cacheMasterSecret(uid, masterBytes) {
  const keys = await deriveSubkeys(await importMasterSecret(masterBytes))
  if (getCurrentAuthUser()?.uid !== uid) throw new Error('sync_signed_out')
  cachedSubkeys = { uid, keys }
  return keys
}

/**
 * Reads its own device document once; separates "usable" (ready to sync) from
 * "disabled". A disabled device must not land on the recovery screen but must not
 * sync either - the distinction is therefore reported through separate fields.
 */
async function loadLinkedDeviceState(runtime, user) {
  const device = await runtime.transport.getDevice(user.uid, runtime.deviceId)
  const hasEnvelope = Boolean(device?.deviceMasterKeyEnvelope)
  const revoked = Boolean(device?.revokedAt)
  const disabled = Boolean(device?.disabledAt)
  const usable = hasEnvelope && !revoked && !disabled
  let subkeys = usable ? getCachedSubkeys(user.uid) : null
  if (usable && !subkeys) {
    const masterBytes = await unwrapMasterSecretFromDevice(
      runtime.deviceKey,
      device.deviceMasterKeyEnvelope,
    )
    subkeys = await cacheMasterSecret(user.uid, masterBytes)
  }
  return { linked: usable, hasEnvelope, revoked, disabled, subkeys, lastSyncedAt: Number(device?.lastSyncedAt) || null }
}

function newVersion(deviceId) {
  const wallTimeMs = Math.max(Date.now(), lastVersionTime)
  versionCounter = wallTimeMs === lastVersionTime ? versionCounter + 1 : 0
  lastVersionTime = wallTimeMs
  return createEntityVersion({ wallTimeMs, logicalCounter: versionCounter, deviceId })
}

async function enqueueAllKeys(runtime) {
  const storageNames = {
    gemini: 'geminiApiKeys',
    tavily: 'tavilyApiKeys',
    openrouter: 'openRouterApiKeys',
  }
  for (const provider of PROVIDERS) {
    for (const key of await runtime.vault.listKeys(provider)) {
      await runtime.engine.enqueue({
        storageKey: storageNames[provider],
        logicalId: key.id,
        entityType: 'api_key',
        entityVersion: newVersion(runtime.deviceId),
      })
    }
  }
  const stored = await storageGet([KEY_TOMBSTONES])
  for (const combinedId of Object.keys(stored[KEY_TOMBSTONES] || {})) {
    const separator = combinedId.indexOf(':')
    const provider = combinedId.slice(0, separator)
    const logicalId = combinedId.slice(separator + 1)
    if (!storageNames[provider] || !logicalId) continue
    await runtime.engine.enqueue({
      storageKey: storageNames[provider],
      logicalId,
      entityType: 'api_key',
      op: QUEUE_OP.DELETE,
      entityVersion: newVersion(runtime.deviceId),
    })
  }
}

/**
 * Queues the local chats (except local-only). Called on the first link to the
 * account: chats created before linking would otherwise never reach any device.
 */
async function enqueueLocalSessions(runtime) {
  const stored = await storageGet(['sessions'])
  for (const session of stored.sessions || []) {
    if (!session?.id || session.syncPolicy === 'local_only') continue
    await runtime.engine.enqueue({
      storageKey: 'sessions',
      logicalId: session.id,
      entityType: 'session',
      entityVersion: newVersion(runtime.deviceId),
    })
  }
}

async function enqueueSnapshot(runtime) {
  const settings = getKeysByClass(SYNC_CLASS.SETTING)
  const stored = await storageGet([...settings, 'stats'])
  for (const key of settings) {
    if (stored[key] === undefined) continue
    await runtime.engine.enqueue({
      storageKey: key,
      logicalId: key,
      entityType: 'setting',
      entityVersion: newVersion(runtime.deviceId),
    })
  }
  await enqueueLocalSessions(runtime)
  if (stored.stats !== undefined) {
    await runtime.engine.enqueue({
      storageKey: 'stats',
      logicalId: 'stats',
      entityType: 'stats_day',
      entityVersion: newVersion(runtime.deviceId),
    })
  }
  await enqueueAllKeys(runtime)
}

export async function initializeCloudSync() {
  const user = await waitForCurrentAuthUser()
  if (!user) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  const existingAccount = await runtime.transport.getAccountRoot(user.uid)
  if (existingAccount) throw new Error('sync_account_exists')

  const masterBytes = generateMasterSecretBytes()
  const recoveryCode = generateRecoveryCode()
  const [recoveryEnvelope, deviceEnvelope] = await Promise.all([
    sealMasterSecretForRecovery(masterBytes, recoveryCode),
    wrapMasterSecretForDevice(runtime.deviceKey, masterBytes),
  ])
  const now = Date.now()
  const account = buildAccountRootDocument({
    createdAt: now,
    recoveryEnvelope,
  })
  const device = buildDeviceDocument({
    deviceId: runtime.deviceId,
    label: deviceLabel(),
    platform: globalThis.navigator?.platform || null,
    browser: globalThis.navigator?.userAgent || null,
    createdAt: now,
    lastSeenAt: now,
    deviceMasterKeyEnvelope: deviceEnvelope,
  })
  await runtime.transport.createAccountWithDevice(user.uid, account, device)
  await cacheMasterSecret(user.uid, masterBytes)
  await storageSet({ [SYNC_ENABLED_KEY]: true, [SYNC_PAUSED_KEY]: false })
  await enqueueSnapshot(runtime)
  // Setup has succeeded and the recovery code must reach the user even if
  // the first sync fails. Sync already persists its own error and queue.
  await runCloudSync().catch(() => undefined)
  return { recoveryCode }
}

export async function linkCloudSyncDevice(recoveryCode) {
  const user = await waitForCurrentAuthUser()
  if (!user) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  const account = await runtime.transport.getAccountRoot(user.uid)
  if (!account?.recoveryEnvelope) throw new Error('sync_account_missing')
  const masterBytes = await openMasterSecretFromRecovery(account.recoveryEnvelope, recoveryCode)
  const deviceEnvelope = await wrapMasterSecretForDevice(runtime.deviceKey, masterBytes)
  const now = Date.now()
  // A name given by another device is kept; re-linking does not reset the name.
  const existingDevice = await runtime.transport.getDevice(user.uid, runtime.deviceId)
  await runtime.transport.setDevice(user.uid, runtime.deviceId, buildDeviceDocument({
    deviceId: runtime.deviceId,
    label: existingDevice?.label || deviceLabel(),
    platform: globalThis.navigator?.platform || null,
    browser: globalThis.navigator?.userAgent || null,
    createdAt: now,
    lastSeenAt: now,
    deviceMasterKeyEnvelope: deviceEnvelope,
  }))
  await cacheMasterSecret(user.uid, masterBytes)
  await storageSet({ [SYNC_ENABLED_KEY]: true, [SYNC_PAUSED_KEY]: false })
  // Chats created on this device before linking are carried into the account;
  // otherwise
  // the history stays on this device only and never appears on the other
  // devices.
  // Settings are deliberately not sent: a new device's defaults must not
  // overwrite the account's.
  await enqueueLocalSessions(runtime)
  await runCloudSync()
  return { linked: true }
}

export async function regenerateCloudRecoveryCode() {
  const user = await waitForCurrentAuthUser()
  if (!user) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  const account = await runtime.transport.getAccountRoot(user.uid)
  if (!account) throw new Error('sync_account_missing')
  const device = await runtime.transport.getDevice(user.uid, runtime.deviceId)
  if (!device?.deviceMasterKeyEnvelope || device.revokedAt) {
    throw new Error('sync_recovery_required')
  }
  if (device.disabledAt) throw new Error('sync_device_disabled')

  const masterBytes = await unwrapMasterSecretFromDevice(
    runtime.deviceKey,
    device.deviceMasterKeyEnvelope,
  )
  const recoveryCode = generateRecoveryCode()
  const recoveryEnvelope = await sealMasterSecretForRecovery(masterBytes, recoveryCode)
  await runtime.transport.setAccountRoot(user.uid, {
    schemaVersion: account.schemaVersion,
    recoveryEnvelope,
    keyRotationIndex: (Number(account.keyRotationIndex) || 0) + 1,
  })
  await cacheMasterSecret(user.uid, masterBytes)
  return { recoveryCode }
}

export async function getCloudSyncStatus() {
  const user = await waitForCurrentAuthUser()
  const stored = await storageGet([
    SYNC_ENABLED_KEY,
    SYNC_PAUSED_KEY,
    DEVICE_ID_KEY,
  ])
  if (!user || getCurrentAuthUser()?.uid !== user.uid) return { signedIn: false, ...stored, state: 'signed_out' }
  const accountStatus = await getAccountStatus(user.uid, [
    LAST_SYNC_KEY,
    LAST_ERROR_KEY,
    LAST_ERROR_DETAIL_KEY,
    BLOCKED_UNTIL_KEY,
    LEGACY_CLEANUP_KEY,
    LAST_BACKUP_PREPARED_KEY,
  ])
  const runtime = await getRuntime()
  const localStatus = {
    signedIn: true,
    user,
    enabled: stored[SYNC_ENABLED_KEY] === true,
    paused: stored[SYNC_PAUSED_KEY] === true,
    lastSyncAt: accountStatus[LAST_SYNC_KEY] || null,
    lastError: accountStatus[LAST_ERROR_KEY] || null,
    lastErrorCode: accountStatus[LAST_ERROR_KEY] || null,
    lastErrorDetail: accountStatus[LAST_ERROR_DETAIL_KEY] || null,
    blockedUntil: accountStatus[BLOCKED_UNTIL_KEY] || null,
    legacyCleanupCompletedAt: accountStatus[LEGACY_CLEANUP_KEY] || null,
    lastBackupPreparedAt: accountStatus[LAST_BACKUP_PREPARED_KEY] || null,
    deviceId: runtime.deviceId,
    pending: await runtime.engine.pendingCount(),
    pendingScope: 'device',
    online: globalThis.navigator?.onLine !== false,
  }
  if (getCurrentAuthUser()?.uid !== user.uid) return { signedIn: false, state: 'signed_out' }
  if (Number(localStatus.blockedUntil) > Date.now()) {
    const errorCode = localStatus.lastErrorCode || 'quota_exceeded'
    return {
      ...localStatus,
      accountExists: null,
      linked: Boolean(getCachedSubkeys(user.uid)),
      cloudUnavailable: true,
      lastError: errorCode,
      lastErrorCode: errorCode,
      state: 'quota_blocked',
    }
  }
  try {
    const account = await runtime.transport.getAccountRoot(user.uid)
    const deviceState = account ? await loadLinkedDeviceState(runtime, user) : null
    if (getCurrentAuthUser()?.uid !== user.uid) return { signedIn: false, state: 'signed_out' }
    const linked = Boolean(deviceState?.hasEnvelope && !deviceState.revoked)
    return {
      ...localStatus,
      lastSyncAt: Math.max(localStatus.lastSyncAt || 0, deviceState?.lastSyncedAt || 0) || null,
      accountExists: Boolean(account),
      linked,
      deviceDisabled: Boolean(deviceState?.disabled),
      cloudUnavailable: false,
      state: deviceState?.linked
        ? activeRunUid === user.uid ? 'syncing' : localStatus.lastErrorCode ? 'error' : 'idle'
        : deviceState?.disabled
          ? 'device_disabled'
          : account ? 'recovery_required' : 'setup_required',
    }
  } catch (error) {
    if (getCurrentAuthUser()?.uid !== user.uid) return { signedIn: false, state: 'signed_out' }
    const errorCode = mapCloudSyncError(error)
    const blockedUntil = errorCode === 'quota_exceeded'
      ? nextPacificQuotaReset()
      : localStatus.blockedUntil
    await setAccountStatus(user.uid, {
      [LAST_ERROR_KEY]: errorCode,
      [LAST_ERROR_DETAIL_KEY]: {
        code: errorCode,
        serviceCode: /^[a-z/-]+$/i.test(String(error?.code || '')) ? String(error.code) : null,
        message: String(error?.message || error || '').slice(0, 300),
        at: Date.now(),
      },
      ...(blockedUntil ? { [BLOCKED_UNTIL_KEY]: blockedUntil } : {}),
    })
    return {
      ...localStatus,
      accountExists: null,
      linked: Boolean(getCachedSubkeys(user.uid)),
      cloudUnavailable: true,
      lastError: errorCode,
      lastErrorCode: errorCode,
      blockedUntil,
      state: errorCode,
    }
  }
}

async function performCloudSyncRun() {
  let uid = null
  let previousBlock = null
  try {
    const user = await waitForCurrentAuthUser()
    if (!user) throw new Error('sync_signed_out')
    uid = user.uid
    activeRunUid = uid
    const runtime = await getRuntime()
    const stored = await storageGet([SYNC_ENABLED_KEY, SYNC_PAUSED_KEY])
    if (stored[SYNC_ENABLED_KEY] !== true) throw new Error('sync_not_enabled')
    if (stored[SYNC_PAUSED_KEY] === true) return { skipped: 'paused' }
    const accountStatus = await getAccountStatus(uid, [BLOCKED_UNTIL_KEY, LAST_ERROR_KEY])
    previousBlock = accountStatus[BLOCKED_UNTIL_KEY]
    if (Number(previousBlock) > Date.now()) throw new Error(accountStatus[LAST_ERROR_KEY] || 'quota_exceeded')
    if (runtime.transport.beginSync) await runtime.transport.beginSync(user.uid)
    const deviceState = await loadLinkedDeviceState(runtime, user)
    if (deviceState.disabled) return { skipped: 'device_disabled' }
    if (!deviceState.linked) throw new Error('sync_recovery_required')
    const result = await runtime.engine.drain()
    // A skipped round (lease/lock/session) does not count as successful:
    // otherwise the
    // panel would show "synced just now" and pending key deletion markers
    // would be lost.
    if (result?.skipped) return result
    const now = Date.now()
    await runtime.transport.setDevice(user.uid, runtime.deviceId, {
      lastSeenAt: now,
      lastSyncedAt: now,
    })
    await setAccountStatus(uid, { [LAST_SYNC_KEY]: now, [LAST_ERROR_KEY]: null, [BLOCKED_UNTIL_KEY]: null, [LAST_ERROR_DETAIL_KEY]: null })
    await storageSet({ [KEY_TOMBSTONES]: {} })
    if (!CLOUD_GATEWAY_URL) await recordSyncUsage(result)
    return result
  } catch (error) {
    const errorCode = mapCloudSyncError(error)
    const update = {
      [LAST_ERROR_KEY]: errorCode,
      // The real message behind generic codes such as `sync_failed` is stored;
      // otherwise
      // the root cause was not visible anywhere.
      [LAST_ERROR_DETAIL_KEY]: {
        code: errorCode,
        message: String(error?.message || error || '').slice(0, 300),
        at: Date.now(),
      },
    }
    if (errorCode === 'quota_exceeded' && !(Number(previousBlock) > Date.now())) update[BLOCKED_UNTIL_KEY] = nextPacificQuotaReset()
    if (['daily_quota_exceeded', 'public_quota_exceeded'].includes(errorCode) && error.resetsAt) update[BLOCKED_UNTIL_KEY] = error.resetsAt
    console.error('Cloud sync failed:', errorCode, error)
    await setAccountStatus(uid, update)
    throw new Error(errorCode)
  }
}

/**
 * Runs the sync. There are never two runs at once:
 * concurrent calls await the same Promise. A storage marker left by a previous
 * service worker is not a live lock; the new worker takes over safely.
 */
export function runCloudSync() {
  if (activeRun) return activeRun
  // Only the background service worker imports this coordinator. A marker
  // from a previous worker lifetime cannot represent another live runner.
  activeRun = (async () => {
    try {
      await pendingStorageChanges
      await storageSet({ [SYNC_LEASE_KEY]: Date.now() })
      return await performCloudSyncRun()
    } finally {
      try {
        await storageSet({ [SYNC_LEASE_KEY]: 0 })
      } finally {
        activeRunUid = null
        activeRun = null
      }
    }
  })()
  return activeRun
}

export async function setCloudSyncPaused(paused) {
  await storageSet({ [SYNC_PAUSED_KEY]: paused === true })
  return { paused: paused === true }
}

export async function listCloudSyncDevices() {
  const user = await waitForCurrentAuthUser()
  if (!user) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  const devices = await runtime.transport.listDevices(user.uid)
  // A device whose access was removed is not listed in the UI: the
  // document stays only
  // as the record that prevents that device from reconnecting by itself.
  return devices.filter(device => !device.revokedAt)
}

export async function revokeCloudSyncDevice(deviceId) {
  const user = await waitForCurrentAuthUser()
  if (!user) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  await runtime.transport.setDevice(user.uid, deviceId, { revokedAt: Date.now() })
  if (deviceId === runtime.deviceId) {
    cachedSubkeys = null
    await storageSet({ [SYNC_ENABLED_KEY]: false })
  }
  return { revoked: true }
}

/**
 * Disables/enables the device at account level. A disabled device reads its own
 * document and skips the sync; the record and key envelope are not deleted and it can be
 * re-enabled.
 */
export async function setCloudSyncDeviceEnabled(deviceId, enabled) {
  const user = await waitForCurrentAuthUser()
  if (!user) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  await runtime.transport.setDevice(user.uid, deviceId, {
    disabledAt: enabled === true ? null : Date.now(),
  })
  return { deviceId, enabled: enabled === true }
}

/** Writes the device name; an empty name is rejected, the length is trimmed. */
export async function renameCloudSyncDevice(deviceId, label) {
  const user = await waitForCurrentAuthUser()
  if (!user) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  const nextLabel = String(label ?? '').trim().slice(0, MAX_DEVICE_LABEL_LENGTH)
  if (!nextLabel) throw new Error('device_label_empty')
  await runtime.transport.setDevice(user.uid, deviceId, { label: nextLabel })
  return { deviceId, label: nextLabel }
}

export async function disconnectCloudSync() {
  const user = await waitForCurrentAuthUser()
  const runtime = await getRuntime()
  if (user) {
    await runtime.transport.setDevice(user.uid, runtime.deviceId, { revokedAt: Date.now() })
  }
  cachedSubkeys = null
  await storageSet({ [SYNC_ENABLED_KEY]: false, [SYNC_PAUSED_KEY]: false })
  return { disconnected: true }
}

export async function cleanLegacyCloudData() {
  const user = await waitForCurrentAuthUser()
  if (!user) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  const deviceState = await loadLinkedDeviceState(runtime, user)
  if (deviceState.disabled) throw new Error('sync_device_disabled')
  if (!deviceState.linked) throw new Error('sync_recovery_required')
  try {
    const counts = await runtime.transport.cleanLegacyCloudData(user.uid)
    const completedAt = Date.now()
    await setAccountStatus(user.uid, { [LEGACY_CLEANUP_KEY]: completedAt })
    return { counts, completedAt }
  } catch (error) {
    throw new Error(mapCloudSyncError(error))
  }
}

export async function exportEncryptedBackup() {
  const user = await waitForCurrentAuthUser()
  if (!user) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  const deviceState = await loadLinkedDeviceState(runtime, user)
  if (deviceState.disabled) throw new Error('sync_device_disabled')
  if (!deviceState.linked) throw new Error('sync_recovery_required')
  const settings = getKeysByClass(SYNC_CLASS.SETTING)
  const stored = await storageGet([...settings, 'sessions', 'stats'])
  const apiKeys = {}
  for (const provider of PROVIDERS) {
    apiKeys[provider] = []
    for (const metadata of await runtime.vault.listKeys(provider)) {
      const key = await runtime.vault.getRawKey(provider, metadata.id)
      if (!key) continue
      apiKeys[provider].push({
        ...metadata,
        key,
      })
    }
  }
  const settingsPayload = Object.fromEntries(
    settings.filter(key => stored[key] !== undefined).map(key => [key, stored[key]]),
  )
  const payload = buildBackupPayload({
    sessions: await Promise.all((stored.sessions || []).map(runtime.normalizeSessionAttachments)),
    apiKeys,
    settings: settingsPayload,
    stats: stored.stats || null,
    sourceDeviceId: runtime.deviceId,
  })
  const backup = await encryptBackup({ backupKey: deviceState.subkeys.backupKey, payload })
  if (getCurrentAuthUser()?.uid !== user.uid) throw new Error('sync_signed_out')
  await setAccountStatus(user.uid, { [LAST_BACKUP_PREPARED_KEY]: Date.now() })
  return backup
}

function isRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

async function readBackupForRestore(envelope, expectedUid) {
  const user = await waitForCurrentAuthUser()
  if (!user || (expectedUid && expectedUid !== user.uid)) throw new Error('sync_signed_out')
  const runtime = await getRuntime()
  const deviceState = await loadLinkedDeviceState(runtime, user)
  if (deviceState.disabled) throw new Error('sync_device_disabled')
  if (!deviceState.linked) throw new Error('sync_recovery_required')
  let payload
  try {
    payload = await decryptBackup({ backupKey: deviceState.subkeys.backupKey, envelope })
  } catch {
    throw new Error('backup_invalid')
  }
  const data = payload?.data
  if (!isRecord(data) || Number(payload.schemaVersion) > CLOUD_SCHEMA_VERSION) throw new Error('backup_invalid')
  if (data.sessions !== undefined && !Array.isArray(data.sessions)) throw new Error('backup_invalid')
  const sessionIds = new Set()
  for (const session of data.sessions || []) {
    const id = session?.id
    if (!isRecord(session) || (!id && id !== 0) || !['string', 'number'].includes(typeof id) || sessionIds.has(String(id))) {
      throw new Error('backup_invalid')
    }
    if (session.messages != null && (!Array.isArray(session.messages) || session.messages.some(message => !isRecord(message)
      || (message.attachments != null && !Array.isArray(message.attachments))))) throw new Error('backup_invalid')
    sessionIds.add(String(id))
  }
  if (data.settings != null && !isRecord(data.settings)) throw new Error('backup_invalid')
  if (data.apiKeys != null && !isRecord(data.apiKeys)) throw new Error('backup_invalid')
  const apiKeys = Object.fromEntries(PROVIDERS.filter(provider => data.apiKeys?.[provider] != null)
    .map(provider => [provider, data.apiKeys[provider]]))
  if (Object.values(apiKeys).some(pool => !Array.isArray(pool) || pool.some(key => !isRecord(key) || typeof key.key !== 'string'
    || (key.id != null && typeof key.id !== 'string')))) {
    throw new Error('backup_invalid')
  }
  const allowedSettings = new Set(getKeysByClass(SYNC_CLASS.SETTING))
  const settings = Object.fromEntries(Object.entries(data.settings || {}).filter(([key]) => allowedSettings.has(key)))
  if (getCurrentAuthUser()?.uid !== user.uid) throw new Error('sync_signed_out')
  return {
    runtime,
    uid: user.uid,
    data: { ...data, settings, apiKeys },
    summary: {
      accountUid: user.uid,
      createdAt: Number(payload.createdAt) || null,
      counts: { sessions: data.sessions?.length || 0, apiKeyPools: Object.keys(apiKeys).length, settings: Object.keys(settings).length },
      replacesSessions: Array.isArray(data.sessions),
    },
  }
}

export async function previewEncryptedBackup(envelope) {
  const { summary } = await readBackupForRestore(envelope)
  return summary
}

export async function importEncryptedBackup(envelope, expectedUid) {
  const { runtime, uid, data, summary } = await readBackupForRestore(envelope, expectedUid)
  const changes = { ...data.settings }
  if (summary.replacesSessions) {
    changes.sessions = await Promise.all(data.sessions.map(runtime.normalizeSessionAttachments))
  }
  if (data.stats) changes.stats = data.stats
  if (getCurrentAuthUser()?.uid !== uid) throw new Error('sync_signed_out')
  const addedKeys = []
  try {
    const keyPools = new Map(await Promise.all(PROVIDERS.map(async provider => [provider, await runtime.vault.listKeys(provider)])))
    const occupiedIds = new Set([...keyPools.values()].flat().map(key => key.id))
    for (const provider of PROVIDERS) {
      const existing = new Set(keyPools.get(provider).map(item => item.id))
      for (const key of data.apiKeys?.[provider] || []) {
        if (!key.key.trim() || existing.has(key.id)) continue
        try {
          const id = await runtime.vault.addKey(provider, key.key, {
            id: occupiedIds.has(key.id) ? null : key.id,
            label: key.label,
            isPrimary: key.isPrimary,
            createdAt: key.createdAt,
            fingerprint: key.fingerprint,
            model: key.model,
          })
          addedKeys.push(id)
          existing.add(id)
          occupiedIds.add(id)
          await runtime.vault.updateKeyMetadata(provider, id, key)
        } catch (error) {
          if (error?.message !== 'key_duplicate_error') throw error
        }
      }
    }
    if (getCurrentAuthUser()?.uid !== uid) throw new Error('sync_signed_out')
    await storageSet({ ...changes, [KEY_CHANGE_MARKER]: Date.now() })
  } catch (error) {
    await Promise.allSettled(addedKeys.map(id => idbDelete(runtime.db, VAULT_STORES.keys, id)))
    throw error
  }
  // The restore is already saved locally. Sync reports its own error and
  // can retry the queued changes without importing the backup again.
  let sync
  try {
    if (getCurrentAuthUser()?.uid !== uid) throw new Error('sync_signed_out')
    await enqueueSnapshot(runtime)
    if (getCurrentAuthUser()?.uid !== uid) throw new Error('sync_signed_out')
    const result = await runCloudSync()
    const reason = result?.skipped || ((await runtime.engine.pendingCount()) > 0 ? 'sync_busy' : null)
    sync = reason ? { state: 'pending', reason } : { state: 'completed', reason: null }
  } catch (error) {
    sync = { state: 'pending', reason: mapCloudSyncError(error) }
  }
  return { counts: summary.counts, localRestored: true, sync }
}

async function enqueueStorageChange(changes) {
  const status = await storageGet([SYNC_ENABLED_KEY])
  if (status[SYNC_ENABLED_KEY] !== true) return
  const runtime = await getRuntime()

  for (const [key, change] of Object.entries(changes)) {
    if (consumeRemoteWrite(key, change.newValue)) continue
    if (key === KEY_CHANGE_MARKER) {
      await enqueueAllKeys(runtime)
      continue
    }
    if (!isSyncedKey(key) || key.endsWith('ApiKeys')) continue
    if (key === 'sessions') {
      const before = new Map((change.oldValue || []).map(item => [String(item.id), item]))
      const after = new Map((change.newValue || []).map(item => [String(item.id), item]))
      for (const [id, session] of after) {
        if (session?.syncPolicy === 'local_only') {
          // The cloud copy of a chat switched to "this device only" must be
          // deleted; otherwise
          // a new device linking with the recovery code would bring it back.
          const onceki = before.get(id)
          if (onceki && onceki.syncPolicy !== 'local_only') {
            await runtime.engine.enqueue({
              storageKey: 'sessions',
              logicalId: id,
              entityType: 'session',
              op: QUEUE_OP.DELETE,
              entityVersion: newVersion(runtime.deviceId),
            })
          }
          continue
        }
        if (JSON.stringify(before.get(id)) === JSON.stringify(session)) continue
        await runtime.engine.enqueue({
          storageKey: 'sessions',
          logicalId: id,
          entityType: 'session',
          entityVersion: newVersion(runtime.deviceId),
        })
      }
      for (const [id, session] of before) {
        if (after.has(id) || session?.syncPolicy === 'local_only') continue
        await runtime.engine.enqueue({
          storageKey: 'sessions',
          logicalId: id,
          entityType: 'session',
          op: QUEUE_OP.DELETE,
          entityVersion: newVersion(runtime.deviceId),
        })
      }
    } else {
      await runtime.engine.enqueue({
        storageKey: key,
        logicalId: key,
        entityType: key === 'stats' ? 'stats_day' : 'setting',
        op: change.newValue === undefined ? QUEUE_OP.DELETE : QUEUE_OP.PUT,
        entityVersion: newVersion(runtime.deviceId),
      })
    }
  }
}

export function installCloudSyncListeners() {
  if (listenerInstalled || !globalThis.chrome?.storage?.onChanged) return
  listenerInstalled = true
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return
    const uid = getCurrentAuthUser()?.uid
    pendingStorageChanges = pendingStorageChanges.then(() => enqueueStorageChange(changes)).catch(error => {
      setAccountStatus(uid, { [LAST_ERROR_KEY]: mapCloudSyncError(error) }).catch(() => undefined)
    })
  })
}

export async function wakeCloudSync() {
  const stored = await storageGet([
    SYNC_ENABLED_KEY,
    SYNC_PAUSED_KEY,
  ])
  const uid = (await waitForCurrentAuthUser())?.uid
  const accountStatus = await getAccountStatus(uid, [LAST_SYNC_KEY, BLOCKED_UNTIL_KEY])
  const skipReason = cloudSyncWakeReason({ ...stored, ...accountStatus })
  if (skipReason) return { skipped: skipReason }
  try {
    return await runCloudSync()
  } catch (error) {
    return { skipped: mapCloudSyncError(error) }
  }
}

export async function clearCloudSyncSession() {
  cachedSubkeys = null
  const uid = getCurrentAuthUser()?.uid
  if (uid) await storageRemove([LAST_ERROR_KEY, LAST_ERROR_DETAIL_KEY].map(key => accountStorageKey(uid, key)))
}
