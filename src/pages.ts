import { clean, valid, type Files } from './core.ts'
import { secretPattern } from './projects.ts'

const root = 'https://preview.invalid/'
export const pageLimit = 3
export type PageSource = {
  has: (path: string) => Promise<boolean | undefined>
  read: (path: string) => Promise<string | undefined>
}
export type Page = { path: string; issues: string[]; checked: number; skipped: number }
const htmlPath = /\.html?$/i

// Resolve only relative site paths. Absolute links never become fetch requests.
export function localLink(from: string, href: string) {
  const ref = href.trim()
  if (!ref || /^(?:[a-z][\w+.-]*:|\/\/)|\\/i.test(ref)) return
  try {
    const url = new URL(ref, new URL(from, root))
    if (url.origin !== new URL(root).origin) return
    const path = decodeURIComponent(url.pathname.slice(1))
    const anchor = decodeURIComponent(url.hash.slice(1))
    if (anchor.startsWith('/') || anchor.startsWith('!')) return
    const directory = !path || path.endsWith('/')
    const explicit = htmlPath.test(path)
    const candidates = directory
      ? [path + 'index.html']
      : explicit
        ? [path]
        : /\.[^/]+$/.test(path)
          ? []
          : [path + '.html', path + '/index.html']
    if (!candidates.length || !candidates.every(valid)) return
    return { candidates, anchor, explicit }
  } catch {
    return
  }
}

async function inspect(html: string) {
  const ids = new Set<string>(),
    links: string[] = [],
    assets: string[] = []
  let scripted = false
  const rewriter = new HTMLRewriter()
    .on('[id]', {
      element(e) {
        ids.add(e.getAttribute('id')!)
      },
    })
    .on('a[name]', {
      element(e) {
        ids.add(e.getAttribute('name')!)
      },
    })
    .on('a[href]', {
      element(e) {
        links.push(e.getAttribute('href')!)
      },
    })
    .on('script', {
      element(e) {
        scripted = true
        const src = e.getAttribute('src')
        if (src) assets.push(src)
      },
    })
    .on('link[rel~="stylesheet"][href]', {
      element(e) {
        assets.push(e.getAttribute('href')!)
      },
    })
  await rewriter
    .transform(new Response(html, { headers: { 'content-type': 'text/html;charset=utf-8' } }))
    .text()
  return { ids, links, assets, scripted }
}

// Breadth-first traversal of a pinned snapshot. Open files always override GitHub.
export async function pagesFor(
  snapshot: Files,
  changes: Files,
  source?: PageSource,
  prior: string[] = [],
) {
  const files = { ...clean(snapshot) }
  const open = Object.keys(files).filter((p) => htmlPath.test(p))
  const queue = open.filter((p) => Object.hasOwn(changes, p))
  if (!queue.length) {
    const start = open.includes('index.html') ? 'index.html' : open.length === 1 ? open[0] : undefined
    if (!start) throw Error('Open an HTML entry.')
    queue.push(start)
  }
  if (queue.length > pageLimit) throw Error('Too many changed pages.')
  // Reserve at most one slot for a previously failing page still in this revision.
  if (queue.length < pageLimit && !prior.some((p) => queue.includes(p))) {
    for (const path of prior) {
      if (Object.hasOwn(files, path) || (await source?.has(path))) {
        queue.push(path)
        break
      }
    }
  }
  const pages: Page[] = []
  const scans = new Map<string, Awaited<ReturnType<typeof inspect>>>()
  const anchors: { page: Page; to: string; anchor: string; ordinal: number }[] = []
  let reads = 0
  async function load(path: string) {
    if (secretPattern.test(path)) throw Error('Sensitive preview path.')
    if (Object.hasOwn(files, path)) return
    if (!source || !valid(path) || ++reads > 8) throw Error('Open the linked files.')
    const value = await source.read(path)
    if (value === undefined || secretPattern.test(value)) throw Error('Linked file unavailable.')
    clean({ ...files, [path]: value })
    files[path] = value
  }
  for (const path of queue) {
    await load(path)
    const page: Page = { path, issues: [], checked: 0, skipped: 0 }
    pages.push(page)
    const html = files[path]
    // Bundled app entries are built in the existing Vite sandbox.
    const moduleEntry = path === 'index.html' && /<script\b[^>]*\btype\s*=\s*["']?module/i.test(html)
    if (moduleEntry && !/<a\b/i.test(html)) continue
    const scan = await inspect(html)
    scans.set(path, scan)
    if (!moduleEntry)
      for (const ref of scan.assets) {
        const url = new URL(ref, new URL(path, root))
        const asset = decodeURIComponent(url.pathname.slice(1))
        if (url.origin !== new URL(root).origin || !/\.(?:css|[cm]?js)$/i.test(asset))
          throw Error('Unsupported asset.')
        await load(asset)
      }
    page.skipped += Math.max(0, scan.links.length - 100)
    for (const [index, href] of scan.links.slice(0, 100).entries()) {
      const link = localLink(path, href)
      if (!link) {
        page.skipped++
        continue
      }
      let to: string | undefined,
        unknown = false
      for (const candidate of link.candidates) {
        const found = Object.hasOwn(files, candidate) || (await source?.has(candidate))
        if (found) {
          to = candidate
          break
        }
        if (found === undefined) unknown = true
      }
      if (!to) {
        if (unknown || !link.explicit) page.skipped++
        else page.issues.push('missing page at link ' + (index + 1))
        continue
      }
      if (!queue.includes(to) && queue.length < pageLimit) queue.push(to)
      if (link.anchor) anchors.push({ page, to, anchor: link.anchor, ordinal: index + 1 })
      else page.checked++
    }
  }
  for (const { page, to, anchor, ordinal } of anchors) {
    const dest = scans.get(to)
    if (dest?.ids.has(anchor) || anchor.toLowerCase() === 'top') page.checked++
    else if (!dest || dest.scripted) page.skipped++
    else page.issues.push('missing anchor at link ' + ordinal)
  }
  return { pages, files }
}
