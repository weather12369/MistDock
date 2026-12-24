import { net, protocol } from 'electron'
import { promises as fs } from 'node:fs'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { LIBRARY_SCHEME, classifyKind, mimeForExt, mimeIsImage } from '@shared/library'
import { resolveLibraryRelPath, type LibraryLayout } from './layout'
import type { StoredItem } from './repository'

/**
 * Must run before the app is ready. `corsEnabled` lets the renderer <img>
 * load the scheme from the Vite dev origin and from file:// in production;
 * the handler below therefore gates every request on initiatorOrigin and
 * only ever serves files looked up by opaque item id.
 */
export function registerLibrarySchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: LIBRARY_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true
      }
    }
  ])
}

export interface LibraryProtocolDeps {
  layout: () => LibraryLayout | null
  getItem: (id: string) => StoredItem | null
  /** Origins allowed to read the protocol: the dev server origin and/or file://. */
  allowedOrigins: () => string[]
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function plain(status: number, text: string): Response {
  return new Response(text, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
  })
}

/**
 * `mistdock://item/<id>` streams the item's own file for the in-app image
 * lightbox. Only image-kind items are served; everything else is 415 so the
 * protocol can never be used to read arbitrary documents into the renderer.
 */
async function serveItemPreview(deps: LibraryProtocolDeps, url: URL): Promise<Response> {
  const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
  if (!UUID_PATTERN.test(id)) return plain(404, 'Not Found')
  const item = deps.getItem(id)
  if (!item) return plain(404, 'Not Found')
  if (classifyKind(item.ext) !== 'image') return plain(415, 'Unsupported Media Type')
  const layout = deps.layout()
  if (!layout) return plain(404, 'Not Found')
  let abs: string | null = null
  if (item.relPath) abs = resolveLibraryRelPath(layout, item.relPath)
  else if (item.storage === 'reference' && item.originalPath) abs = item.originalPath
  if (!abs || !existsSync(abs)) return plain(404, 'Not Found')

  let upstream: Response
  try {
    upstream = await net.fetch(pathToFileURL(abs).toString())
  } catch {
    return plain(404, 'Not Found')
  }
  if (!upstream.ok) return plain(404, 'Not Found')
  const headers = new Headers()
  headers.set('Content-Type', mimeIsImage(item.mime) ? item.mime : mimeForExt(item.ext))
  // The renderer appends ?v=<updatedAt>, so a rename gets a fresh URL; still
  // avoid immutable caching because a referenced original may change on disk.
  headers.set('Cache-Control', 'no-cache')
  headers.set('X-Content-Type-Options', 'nosniff')
  return new Response(upstream.body, { status: 200, headers })
}

export function registerLibraryProtocol(deps: LibraryProtocolDeps): void {
  protocol.handle(LIBRARY_SCHEME, async (request) => {
    try {
      const initiator = (request as Request & { initiatorOrigin?: string }).initiatorOrigin
      const allowed = deps.allowedOrigins()
      if (!initiator || !allowed.includes(initiator)) return plain(403, 'Forbidden')

      const url = new URL(request.url)
      if (url.host === 'item') return await serveItemPreview(deps, url)
      if (url.host !== 'thumb') return plain(404, 'Not Found')
      const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
      if (!UUID_PATTERN.test(id)) return plain(404, 'Not Found')

      const item = deps.getItem(id)
      if (!item || item.thumbState !== 'ready' || !item.thumbRelPath) return plain(404, 'Not Found')
      const layout = deps.layout()
      if (!layout) return plain(404, 'Not Found')
      const abs = resolveLibraryRelPath(layout, item.thumbRelPath)
      if (!abs) return plain(404, 'Not Found')

      let data: Buffer
      try {
        data = await fs.readFile(abs)
      } catch {
        return plain(404, 'Not Found')
      }
      const mime = item.thumbRelPath.endsWith('.png') ? 'image/png' : 'image/jpeg'
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(data.byteLength),
          'Cache-Control': 'private, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff'
        }
      })
    } catch {
      return plain(500, 'Internal Error')
    }
  })
}
