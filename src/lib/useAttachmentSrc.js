import { useEffect, useState } from 'react'

import { getAttachment } from './attachmentStore'

function resolveInlineSrc(attachment) {
  if (!attachment) return null
  if (attachment.data) return `data:${attachment.mimeType || 'image/png'};base64,${attachment.data}`
  return null
}

/**
 * Resolves the attachment's image source: inline data instantly, an id only means it
 * is read from IndexedDB and an object URL is produced.
 */
export function useAttachmentSrc(attachment) {
  const [state, setState] = useState(null)
  const inlineSrc = resolveInlineSrc(attachment)
  const attachmentId = inlineSrc ? null : attachment?.id
  useEffect(() => {
    if (!attachmentId) return undefined
    let cancelled = false
    let url = null
    void getAttachment(attachmentId)
      .then((record) => {
        if (cancelled) return
        if (!record?.blob) {
          setState({ attachmentId, url: null, missing: true })
          return
        }
        url = URL.createObjectURL(record.blob)
        setState({ attachmentId, url, missing: false })
      })
      .catch(() => {
        if (!cancelled) setState({ attachmentId, url: null, missing: true })
      })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [attachmentId])
  const current = attachmentId && state?.attachmentId === attachmentId ? state : null
  return { src: inlineSrc || current?.url || null, missing: current?.missing === true }
}
