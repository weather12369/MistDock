import { net } from 'electron'
import {
  MAX_WEB_IMAGE_BYTES,
  WEB_FETCH_TIMEOUT_MS,
  formatFileSize,
  mimeIsImage
} from '@shared/library'
import type { ImageFetchResult } from './importer'

async function readBodyWithLimit(
  response: Response,
  limit: number
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: string }> {
  const tooLarge = { ok: false as const, reason: `图片超过 ${formatFileSize(limit)} 上限` }
  const body = response.body
  if (!body) {
    const buffer = new Uint8Array(await response.arrayBuffer())
    if (buffer.byteLength > limit) return tooLarge
    return { ok: true, bytes: buffer }
  }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > limit) {
        await reader.cancel().catch(() => undefined)
        return tooLarge
      }
      chunks.push(value)
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // already released / cancelled
    }
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, bytes: merged }
}

function describeFetchError(error: unknown): string {
  const message = String((error as Error | null)?.message ?? error ?? '')
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|ERR_NAME/i.test(message)) return '无法解析图片地址'
  if (/ERR_CONNECTION|ECONNREFUSED|ERR_TIMED_OUT|ETIMEDOUT|ERR_INTERNET/i.test(message)) {
    return '网络连接失败'
  }
  if (/ERR_CERT|SSL|TLS/i.test(message)) return '网站证书错误'
  return '网络请求失败'
}

/**
 * Downloads a remote image using Chromium's network stack (system proxy,
 * cookies not sent). Only http(s) URLs are accepted; size and time are bounded.
 */
export async function fetchImageWithNet(url: string): Promise<ImageFetchResult> {
  if (!/^https?:\/\//i.test(url)) return { ok: false, reason: '仅支持 http/https 图片地址' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), WEB_FETCH_TIMEOUT_MS)
  try {
    const response = await net.fetch(url, {
      method: 'GET',
      redirect: 'follow',
      credentials: 'omit',
      signal: controller.signal,
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.6'
      }
    })
    if (!response.ok) return { ok: false, reason: `服务器返回 ${response.status}` }
    const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    const allowedGeneric = contentType === '' || contentType === 'application/octet-stream' || contentType === 'binary/octet-stream'
    if (!mimeIsImage(contentType) && !allowedGeneric) {
      return { ok: false, reason: '链接内容不是图片' }
    }
    const contentLength = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(contentLength) && contentLength > MAX_WEB_IMAGE_BYTES) {
      return { ok: false, reason: `图片超过 ${formatFileSize(MAX_WEB_IMAGE_BYTES)} 上限` }
    }
    const body = await readBodyWithLimit(response, MAX_WEB_IMAGE_BYTES)
    if (!body.ok) return body
    if (body.bytes.byteLength === 0) return { ok: false, reason: '下载内容为空' }
    return { ok: true, contentType, bytes: body.bytes, finalUrl: response.url || url }
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, reason: '下载超时' }
    return { ok: false, reason: describeFetchError(error) }
  } finally {
    clearTimeout(timer)
  }
}
