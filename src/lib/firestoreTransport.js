import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit as limitQuery,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  where,
  writeBatch,
} from 'firebase/firestore/lite'

import { getFirebaseFirestore } from './firebaseClient'
import { cloudPaths, compareEntityVersions } from './syncModel'
import { CLOUD_GATEWAY_URL, createCloudGatewayTransport } from './cloudGatewayTransport'

function isObsoleteRevision(revision, entity) {
  if (!entity?.entityVersion || revision === entity.chunkRevision) return false
  const match = /^(\d+)-(\d+)-(.+)$/.exec(revision)
  if (!match) return false
  const [, wallTime, counter, revisionOwner] = match
  const wallTimeMs = Number(wallTime), logicalCounter = Number(counter)
  if (!Number.isSafeInteger(wallTimeMs) || !Number.isSafeInteger(logicalCounter)) return false
  const deviceId = revisionOwner.replace(/_[0-9a-f]{32}$/, '')
  return compareEntityVersions({ wallTimeMs, logicalCounter, deviceId }, entity.entityVersion) <= 0
}

function timestampMillis(value) {
  if (typeof value?.toMillis === 'function') return value.toMillis()
  if (Number.isFinite(Number(value))) return Number(value)
  return 0
}

function normalizeSnapshot(snapshot) {
  const value = snapshot.data()
  return {
    ...value,
    opaqueEntityId: snapshot.id,
    serverUpdatedAt: timestampMillis(value.serverUpdatedAt),
    ...(Number.isInteger(value.serverUpdatedAt?.seconds) ? {
      serverTimestampSeconds: value.serverUpdatedAt.seconds,
      serverTimestampNanoseconds: value.serverUpdatedAt.nanoseconds,
    } : {}),
  }
}

export function createFirestoreTransport({ db = getFirebaseFirestore() } = {}) {
  if (CLOUD_GATEWAY_URL) return createCloudGatewayTransport()
  async function deleteRefs(refs) {
    for (let offset = 0; offset < refs.length; offset += 400) {
      const batch = writeBatch(db)
      for (const ref of refs.slice(offset, offset + 400)) batch.delete(ref)
      await batch.commit()
    }
  }

  async function readPage(path, afterId = null, pageSize = 100) {
    const constraints = [orderBy(documentId())]
    if (afterId) constraints.push(startAfter(afterId))
    constraints.push(limitQuery(pageSize))
    return getDocs(query(collection(db, path), ...constraints))
  }

  async function deleteCollection(path) {
    let deleted = 0
    for (;;) {
      const snapshots = await readPage(path)
      if (snapshots.empty) return deleted
      await deleteRefs(snapshots.docs.map(snapshot => snapshot.ref))
      deleted += snapshots.size
    }
  }

  return {
    async createAccountWithDevice(uid, account, device) {
      await runTransaction(db, async transaction => {
        const accountRef = doc(db, cloudPaths.accountRoot(uid))
        const current = await transaction.get(accountRef)
        if (current.exists()) throw new Error('sync_account_exists')
        transaction.set(accountRef, account)
        transaction.set(doc(db, cloudPaths.device(uid, device.deviceId)), device)
      })
    },

    async getAccountRoot(uid) {
      const snapshot = await getDoc(doc(db, cloudPaths.accountRoot(uid)))
      return snapshot.exists() ? snapshot.data() : null
    },

    async setAccountRoot(uid, value) {
      await setDoc(doc(db, cloudPaths.accountRoot(uid)), value, { merge: true })
    },

    async getDevice(uid, deviceId) {
      const snapshot = await getDoc(doc(db, cloudPaths.device(uid, deviceId)))
      return snapshot.exists() ? snapshot.data() : null
    },

    async setDevice(uid, deviceId, value) {
      await setDoc(doc(db, cloudPaths.device(uid, deviceId)), value, { merge: true })
    },

    async listDevices(uid) {
      const snapshots = await getDocs(collection(db, `users/${uid}/devices`))
      return snapshots.docs.map(snapshot => ({ id: snapshot.id, ...snapshot.data() }))
    },

    async setEntityChunks(uid, opaqueEntityId, revision, chunks) {
      // Chunk documents are large. Stay below the transaction byte limit as
      // well as the maximum number of writes.
      for (let offset = 0; offset < chunks.length; offset += 10) {
        const batch = writeBatch(db)
        for (const chunk of chunks.slice(offset, offset + 10)) {
          const chunkId = `${revision}-${String(chunk.index).padStart(6, '0')}`
          batch.set(doc(db, cloudPaths.entityChunk(uid, opaqueEntityId, chunkId)), {
            ...chunk,
            ownerUid: uid,
            schemaVersion: 1,
            entityType: 'session_chunk',
            revision,
            chunkSize: String(chunk.ciphertext || '').length,
          })
        }
        await batch.commit()
      }
    },

    async getEntityChunks(uid, opaqueEntityId, revision) {
      const snapshots = await getDocs(query(
        collection(db, `users/${uid}/entities/${opaqueEntityId}/chunks`),
        where('revision', '==', revision),
      ))
      return snapshots.docs
        .map(snapshot => snapshot.data())
        .sort((a, b) => Number(a.index) - Number(b.index))
    },

    async deleteStaleEntityChunks(uid, opaqueEntityId, keepRevision = null) {
      const parent = await getDoc(doc(db, cloudPaths.entity(uid, opaqueEntityId)))
      if (!parent.exists()) return 0
      const entity = parent.data()
      const snapshots = await getDocs(collection(db, `users/${uid}/entities/${opaqueEntityId}/chunks`))
      const stale = snapshots.docs
        .filter(snapshot => {
          const revision = snapshot.data().revision
          return revision !== keepRevision && isObsoleteRevision(revision, entity)
        })
        .map(snapshot => snapshot.ref)
      await deleteRefs(stale)
      return stale.length
    },

    async deleteEntityChunksRevision(uid, opaqueEntityId, revision) {
      const parent = await getDoc(doc(db, cloudPaths.entity(uid, opaqueEntityId)))
      // A retry may encounter the same manifest already committed by the
      // previous attempt. Keep it and any newer uploads intact.
      if (!parent.exists() || !isObsoleteRevision(revision, parent.data())) return 0
      const snapshots = await getDocs(query(
        collection(db, `users/${uid}/entities/${opaqueEntityId}/chunks`),
        where('revision', '==', revision),
      ))
      const matching = snapshots.docs.map(snapshot => snapshot.ref)
      await deleteRefs(matching)
      return matching.length
    },

    async pushEntities({ uid, documents }) {
      const applied = []
      for (const item of documents) {
        const entityRef = doc(db, cloudPaths.entity(uid, item.opaqueEntityId))
        const written = await runTransaction(db, async (transaction) => {
          const previous = await transaction.get(entityRef)
          if (previous.exists()) {
            const previousData = previous.data()
            if (compareEntityVersions(item.document.entityVersion, previousData.entityVersion) <= 0) return false
          }
          transaction.set(entityRef, {
            ...item.document,
            opaqueEntityId: item.opaqueEntityId,
            serverUpdatedAt: serverTimestamp(),
          })
          return true
        })
        if (written) applied.push(item.opaqueEntityId)
      }
      return { applied }
    },

    async pullEntities({ uid, cursor, limit = 100 }) {
      const constraints = [orderBy('serverUpdatedAt'), orderBy(documentId())]
      if (cursor?.serverUpdatedAt && cursor?.opaqueEntityId) {
        constraints.push(
          startAfter(Number.isInteger(cursor.serverTimestampSeconds)
            ? new Timestamp(cursor.serverTimestampSeconds, cursor.serverTimestampNanoseconds)
            : Timestamp.fromMillis(cursor.serverUpdatedAt), cursor.opaqueEntityId),
        )
      }
      constraints.push(limitQuery(limit))
      const snapshots = await getDocs(query(
        collection(db, `users/${uid}/entities`),
        ...constraints,
      ))
      return { documents: snapshots.docs.map(normalizeSnapshot) }
    },

    async cleanLegacyCloudData(uid) {
      const counts = { blobs: 0, chunks: 0, revisions: 0, backups: 0 }
      for (;;) {
        const blobSnapshots = await readPage(`users/${uid}/blobs`)
        if (blobSnapshots.empty) break
        for (const blobSnapshot of blobSnapshots.docs) {
          counts.chunks += await deleteCollection(`users/${uid}/blobs/${blobSnapshot.id}/chunks`)
          await deleteDoc(blobSnapshot.ref)
          counts.blobs += 1
        }
      }
      let entityCursor = null
      for (;;) {
        const entitySnapshots = await readPage(`users/${uid}/entities`, entityCursor)
        if (entitySnapshots.empty) break
        for (const entitySnapshot of entitySnapshots.docs) {
          counts.revisions += await deleteCollection(
            `users/${uid}/entities/${entitySnapshot.id}/revisions`,
          )
        }
        entityCursor = entitySnapshots.docs.at(-1).id
      }
      counts.backups = await deleteCollection(`users/${uid}/backups`)
      return counts
    },
  }
}
