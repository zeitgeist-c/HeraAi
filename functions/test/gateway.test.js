import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Timestamp } from 'firebase-admin/firestore'
import { createCloudGateway } from '../gateway.js'
import { USER_LIMITS, PUBLIC_LIMITS, dayWindow, incrementUsage } from '../policy.js'

// Serializable fake transaction tests policy behavior; emulator tests separately
// exercise the actual Firestore SDK and concurrent transaction retries.
function setup() {
  const data = new Map([['cloudConfig/public', { enabled: true }]])
  const doc = path => ({ path, id: path.split('/').at(-1) })
  const snapshot = ref => ({ ref, id: ref.id, exists: data.has(ref.path), data: () => data.get(ref.path) })
  const collection = path => {
    const query = {
      ordered: false,
      size: Infinity,
      after: '',
      orderBy() { query.ordered = true; return query },
      limit(size) { query.size = size; return query },
      startAfter(id) { query.after = id; return query },
      read() {
        const paths = [...data.keys()].filter(key => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
        if (query.ordered) paths.sort()
        const docs = paths.map(doc).filter(ref => ref.id > query.after).slice(0, query.size).map(snapshot)
        return { docs, size: docs.length }
      },
    }
    return query
  }
  let chain = Promise.resolve()
  const db = { doc, collection, runTransaction: fn => {
    const task = chain.then(async () => {
      const writes = []
      const tx = {
        get: async ref => ref.read ? ref.read() : snapshot(ref),
        getAll: async (...refs) => refs.map(snapshot),
        set: (ref, value) => writes.push(() => data.set(ref.path, value)),
        delete: ref => writes.push(() => data.delete(ref.path)),
      }
      const result = await fn(tx)
      writes.forEach(write => write())
      return result
    })
    chain = task.catch(() => {})
    return task
  } }
  const now = Date.UTC(2026, 9, 25, 12)
  const handle = createCloudGateway({ db, Timestamp, now: () => now })
  const call = (uid, action, args = {}, token = {}) => handle({ auth: { uid, token: { email_verified: true, firebase: { sign_in_provider: 'google.com' }, ...token } }, data: { action, args } })
  return { data, call, handle, now }
}
test('all devices share daily user quota; concurrent requests cannot overshoot', async () => {
  const { call, data, now } = setup()
  const key = `cloudDaily/user_${dayWindow(now).day}`
  data.set(key, { syncs: 59 })
  const results = await Promise.allSettled([call('user', 'beginSync'), call('user', 'beginSync')])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(data.get(key).syncs, 60)
})
test('only server-side owner role bypasses user quotas and public pool exhaustion', async () => {
  const { call, data, now } = setup()
  data.set(`cloudPublicDaily/${dayWindow(now).day}`, { reads: PUBLIC_LIMITS.reads })
  await assert.rejects(call('user', 'beginSync', { role: 'owner' }), /quota/)
  data.set('cloudRoles/owner', { role: 'owner' })
  data.set(`cloudDaily/owner_${dayWindow(now).day}`, { syncs: USER_LIMITS.syncs + 50 })
  const result = await call('owner', 'beginSync')
  assert.equal(result.quota.exempt, true)
  assert.equal(data.get(`cloudPublicDaily/${dayWindow(now).day}`).reads, PUBLIC_LIMITS.reads)
})
test('owner continues when public stop switch is off', async () => {
  const { call, data } = setup()
  data.set('cloudConfig/public', { enabled: false })
  data.set('cloudRoles/owner', { role: 'owner' })
  await assert.rejects(call('user', 'status'), /public_cloud_paused/)
  assert.equal((await call('owner', 'status')).quota.exempt, true)
})
test('refuses forged resource paths and cross-account writes', async () => {
  const { call } = setup()
  await assert.rejects(call('user', 'getDevice', { deviceId: '../owner' }), /invalid_request/)
  await assert.rejects(call('user', 'pushEntities', { documents: [{ opaqueEntityId: 'id', document: { ownerUid: 'victim', entityType: 'session', schemaVersion: 1 } }] }), /invalid_request/)
})
test('requires verified Google authentication', async () => {
  const { call, handle } = setup()
  await assert.rejects(handle({ data: { action: 'status' } }), /unauthenticated/)
  await assert.rejects(call('user', 'status', {}, { email_verified: false }), /unauthenticated/)
})
test('resets daily windows using server UTC, not client date', () => {
  assert.equal(dayWindow(Date.UTC(2026, 9, 25, 23, 59)).resetsAt, Date.UTC(2026, 9, 26))
  assert.equal(dayWindow(Date.UTC(2026, 9, 26)).day, '2026-10-26')
  assert.equal(incrementUsage({}, { syncs: 1 }, USER_LIMITS).syncs, 1)
})
test('capacity rejection rolls back data and quota counters', async () => {
  const { call, data } = setup()
  data.set('cloudAccounts/user', { storageBytes: USER_LIMITS.storageBytes, devices: 3 })
  await assert.rejects(call('user', 'setDevice', { deviceId: 'fourth', value: { deviceId: 'fourth', deviceMasterKeyEnvelope: { nonce: 'n', ciphertext: 'c' } } }), /account_capacity_exceeded/)
  assert.equal(data.has('users/user/devices/fourth'), false)
})
test('idempotent entity retry does not overwrite a newer remote version', async () => {
  const { call, data } = setup()
  const document = { ownerUid: 'user', entityType: 'session', schemaVersion: 1, entityVersion: { wallTimeMs: 2, logicalCounter: 0, deviceId: 'device' }, ciphertext: 'encrypted', nonce: 'nonce' }
  const args = { documents: [{ opaqueEntityId: 'entity', document }] }
  assert.deepEqual((await call('user', 'pushEntities', args)).result.applied, ['entity'])
  assert.deepEqual((await call('user', 'pushEntities', args)).result.applied, [])
  assert.equal(data.get('users/user/entities/entity').ciphertext, 'encrypted')
})

test('only removes obsolete chat chunks and preserves current and pending revisions', async () => {
  const { call, data } = setup()
  const path = 'users/user/entities/entity'
  const retryRevision = `20-0-device_${'a'.repeat(32)}`
  data.set(path, { chunkRevision: '20-0-device', entityVersion: { wallTimeMs: 20, logicalCounter: 0, deviceId: 'device' } })
  for (const revision of ['10-0-device', '20-0-device', retryRevision, '30-0-peer']) {
    data.set(`${path}/chunks/${revision}-000000`, { revision, index: 0 })
  }
  for (const revision of ['20-0-device', '30-0-peer']) {
    const retry = await call('user', 'deleteEntityChunksRevision', { opaqueEntityId: 'entity', revision })
    assert.equal(retry.result.deleted, 0)
  }
  const cleanup = await call('user', 'deleteStaleEntityChunks', { opaqueEntityId: 'entity', keepRevision: '20-0-device' })
  assert.equal(cleanup.result.deleted, 2)
  assert.equal(data.has(`${path}/chunks/10-0-device-000000`), false)
  assert.equal(data.has(`${path}/chunks/20-0-device-000000`), true)
  assert.equal(data.has(`${path}/chunks/${retryRevision}-000000`), false)
  assert.equal(data.has(`${path}/chunks/30-0-peer-000000`), true)
})

test('allows a recovery envelope update while preserving existing account metadata', async () => {
  const { call, data } = setup()
  const previous = { schemaVersion: 1, recoveryEnvelope: { ciphertext: 'old' }, createdAt: 123 }
  await call('user', 'setAccountRoot', { value: previous })
  const updated = { recoveryEnvelope: { ciphertext: 'new' }, keyRotationIndex: 1 }
  await call('user', 'setAccountRoot', { value: updated })
  assert.deepEqual(data.get('users/user/account/root'), { ...previous, ...updated })
})

test('a failed first-device quota check leaves neither setup document behind', async () => {
  const { call, data } = setup()
  data.set('cloudAccounts/user', { storageBytes: USER_LIMITS.storageBytes, devices: 0 })
  await assert.rejects(call('user', 'createAccountWithDevice', {
    account: { schemaVersion: 1, recoveryEnvelope: { nonce: 'n', ciphertext: 'code' } },
    device: { deviceId: 'first', deviceMasterKeyEnvelope: { nonce: 'n', ciphertext: 'key' } },
  }), /account_capacity_exceeded/)
  assert.equal(data.has('users/user/account/root'), false)
  assert.equal(data.has('users/user/devices/first'), false)
})
