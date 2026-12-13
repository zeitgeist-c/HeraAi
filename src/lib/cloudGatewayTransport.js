import { getFirebaseAuth } from './firebaseClient'

export const CLOUD_GATEWAY_URL = import.meta.env.VITE_CLOUD_GATEWAY_URL || ''
const ERROR_CODES = new Set(['unauthenticated', 'daily_quota_exceeded', 'public_quota_exceeded', 'public_cloud_paused', 'cloud_migration_required', 'account_capacity_exceeded', 'legacy_cleanup_admin_required', 'request_too_large', 'invalid_request', 'sync_account_exists'])

export function createCloudGatewayTransport({ endpoint = CLOUD_GATEWAY_URL, auth = getFirebaseAuth(), fetcher = fetch } = {}) {
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))) throw new Error('cloud_gateway_invalid')
  async function call(uid, action, args = {}) {
    const user = auth.currentUser
    if (!user || (uid && user.uid !== uid)) throw new Error('sync_signed_out')
    const token = await user.getIdToken()
    if (auth.currentUser?.uid !== user.uid) throw new Error('sync_signed_out')
    const response = await fetcher(url.href, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ data: { action, args } }), credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(35_000),
    })
    const body = await response.json()
    if (auth.currentUser?.uid !== user.uid) throw new Error('sync_signed_out')
    if (!response.ok || body.error) {
      const code = ERROR_CODES.has(body.error?.message) ? body.error.message : 'cloud_gateway_failed'
      const error = new Error(code)
      error.code = code
      error.resetsAt = Number(body.error?.details?.resetsAt) || null
      throw error
    }
    const envelope = body.result
    if (!envelope || !Object.hasOwn(envelope, 'result') || !envelope.quota) throw new Error('cloud_gateway_invalid_response')
    await chrome.storage.local.set({ cloudQuota: { ...envelope.quota, uid: user.uid } })
    return envelope.result
  }
  async function pagedDelete(uid, action, args) {
    let afterId = null, total = 0
    for (let page = 0; page < 1000; page += 1) {
      const response = await call(uid, action, { ...args, afterId })
      total += response.deleted
      if (!response.afterId) return total
      afterId = response.afterId
    }
    throw new Error('cloud_gateway_page_limit')
  }
  return {
    beginSync: uid => call(uid, 'beginSync'),
    getQuota: uid => call(uid, 'status'),
    createAccountWithDevice: (uid, account, device) => call(uid, 'createAccountWithDevice', { account, device }),
    getAccountRoot: uid => call(uid, 'getAccountRoot'),
    setAccountRoot: (uid, value) => call(uid, 'setAccountRoot', { value }),
    getDevice: (uid, deviceId) => call(uid, 'getDevice', { deviceId }),
    setDevice: (uid, deviceId, value) => call(uid, 'setDevice', { deviceId, value }),
    listDevices: uid => call(uid, 'listDevices'),
    async pushEntities({ uid, documents }) {
      const applied = []
      // Small calls bound both HTTP payloads and transaction work.
      for (const document of documents) {
        const result = await call(uid, 'pushEntities', { documents: [document] })
        applied.push(...result.applied)
      }
      return { applied }
    },
    pullEntities: ({ uid, cursor }) => call(uid, 'pullEntities', { cursor }),
    async setEntityChunks(uid, opaqueEntityId, revision, chunks) {
      for (const chunk of chunks) await call(uid, 'setEntityChunks', { opaqueEntityId, revision, chunks: [chunk] })
    },
    async getEntityChunks(uid, opaqueEntityId, revision) {
      let afterId = null
      const chunks = []
      for (let page = 0; page < 10001; page += 1) {
        const result = await call(uid, 'getEntityChunks', { opaqueEntityId, revision, afterId })
        chunks.push(...result.chunks)
        if (!result.afterId) return chunks.sort((a, b) => a.index - b.index)
        afterId = result.afterId
      }
      throw new Error('cloud_gateway_page_limit')
    },
    deleteStaleEntityChunks: (uid, opaqueEntityId, keepRevision) => pagedDelete(uid, 'deleteStaleEntityChunks', { opaqueEntityId, keepRevision }),
    deleteEntityChunksRevision: (uid, opaqueEntityId, revision) => pagedDelete(uid, 'deleteEntityChunksRevision', { opaqueEntityId, revision }),
    cleanLegacyCloudData: uid => call(uid, 'cleanLegacyCloudData'),
  }
}
