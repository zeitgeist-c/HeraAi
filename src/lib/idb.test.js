import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { acquireLease, idbGetOrPut, openDatabase, readLease, releaseLease } from './idb.js'

describe('IndexedDB transactions', () => {
  let db

  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    db = await openDatabase({ name: 'transactions', stores: ['meta'] })
  })

  afterEach(() => {
    db.close()
    vi.unstubAllGlobals()
  })

  it('keeps a new lease that acquires the lock as the previous owner releases it', async () => {
    await acquireLease(db, 'meta', 'sync', { owner: 'previous', now: 0, ttlMs: 1 })
    const releasing = releaseLease(db, 'meta', 'sync', 'previous')
    const acquiring = acquireLease(db, 'meta', 'sync', { owner: 'next', now: 2 })
    await expect(releasing).resolves.toBe(true)
    await expect(acquiring).resolves.toMatchObject({ acquired: true })
    await expect(releaseLease(db, 'meta', 'sync', 'previous')).resolves.toBe(false)
    await expect(readLease(db, 'meta', 'sync', { now: 3 })).resolves.toMatchObject({ owner: 'next', active: true })
  })

  it('propagates a factory failure and permits retrying', async () => {
    const failure = new Error('Cannot create record')
    await expect(idbGetOrPut(db, 'meta', 'key', () => { throw failure })).rejects.toBe(failure)
    await expect(idbGetOrPut(db, 'meta', 'key', () => ({ id: 'key' }))).resolves.toEqual({ id: 'key' })
  })
})
