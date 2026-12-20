import { chooseFiles } from '../src/projects.ts'
import { clean, valid } from '../src/core.ts'
export function graph(paths, files) {
  const known = new Set(paths),
    edges = [],
    externals = new Set(),
    folders = new Map()
  for (const p of paths) {
    const dir = p.includes('/') ? p.split('/')[0] : '/'
    folders.set(dir, (folders.get(dir) || 0) + 1)
  }
  for (const [file, text] of Object.entries(files)) {
    if (!/\.(?:[cm]?[jt]sx?|vue|py|css)$/.test(file)) continue
    const imports = [
      ...text.matchAll(
        /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*|@import\s*)['"]([^'"]+)['"]/g,
      ),
    ].map((r) => r[1])
    if (file.endsWith('.py'))
      for (const m of text.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm))
        imports.push(m[1].replaceAll('.', '/'))
    for (const target of new Set(imports)) {
      const parts = target.startsWith('.') ? file.split('/').slice(0, -1) : []
      for (const name of target.split('/')) {
        if (name === '..') parts.pop()
        else if (name && name !== '.') parts.push(name)
      }
      const path = parts.join('/')
      const bases = path.startsWith('@/')
        ? [path.slice(2), 'src/' + path.slice(2), 'app/' + path.slice(2)]
        : [path]
      const dest = bases
        .flatMap((base) =>
          ['', '.js', '.mjs', '.ts', '.jsx', '.tsx', '/index.ts', '/index.tsx', '/index.js', '.py'].map(
            (x) => base + x,
          ),
        )
        .find((x) => known.has(x))
      if (dest) edges.push([file, dest])
      else externals.add(target)
    }
  }
  return { edges, externals: [...externals], folders: [...folders] }
}

// Limit automatic reads to known files in the selected project revision.
export async function retrieve(s, task, hints, changed, read, preview = false) {
  const known = s.paths.filter(valid)
  const files = { ...s.files },
    missing = []
  const ranked = chooseFiles(known, task, [], hints, !Object.keys(files).length)
  const primary = [...new Set([...ranked, ...changed, s.focus])].filter(Boolean).slice(0, 7)
  if (!primary.length && !Object.keys(files).length)
    primary.push(...known.filter((p) => /\.(tsx?|jsx?|py|vue|html|css|md)$/i.test(p)).slice(0, 3))
  async function load(paths) {
    const needed = paths.filter((p) => !Object.hasOwn(files, p) && known.includes(p))
    const results = await Promise.allSettled(needed.map((p) => read(p, s.repo, s.sha)))
    for (const [i, r] of results.entries()) {
      const path = needed[i]
      try {
        if (r.status !== 'fulfilled') throw r.reason
        clean({ ...files, [path]: r.value })
        files[path] = r.value
      } catch (error) {
        missing.push(path + ' · ' + error.message)
      }
    }
  }
  await load(primary)
  if (
    preview &&
    primary.some(
      (p) => /\.(?:html?|[jt]sx|css|vue|svelte)$/i.test(p) || /^(?:web|frontend|ui)\//.test(p),
    )
  ) {
    const entries = known.filter((p) => /\.html?$/i.test(p))
    const entry =
      primary.find((p) => entries.includes(p)) ||
      (entries.includes('index.html') ? 'index.html' : entries.length === 1 ? entries[0] : null)
    if (entry) {
      await load([entry])
      const assets = []
      for (const [, ref] of (files[entry] || '').matchAll(
        /<(?:link|script)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"']+)["']/gi,
      )) {
        try {
          const url = new URL(ref, new URL(entry, 'https://preview.invalid/'))
          const path = decodeURIComponent(url.pathname.slice(1))
          if (
            url.origin === 'https://preview.invalid' &&
            /\.(?:css|[cm]?[jt]sx?)$/i.test(path) &&
            known.includes(path)
          )
            assets.push(path)
        } catch {}
      }
      await load([...new Set(assets)].slice(0, 6))
    }
  }
  const roots = primary.filter((p) => Object.hasOwn(files, p))
  const { edges } = graph(known, Object.fromEntries(roots.map((p) => [p, files[p]])))
  const imports = [...new Set(edges.map(([, p]) => p))]
    .filter((p) => !roots.includes(p))
    .slice(0, Math.min(4, 10 - roots.length))
  await load(imports)
  const sourcePaths = [...roots, ...imports.filter((p) => Object.hasOwn(files, p))]
  return { files, sourcePaths, missing, blocked: ranked.length > 0 && !Object.hasOwn(files, ranked[0]) }
}
