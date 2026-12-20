import { clean, type Files } from './core.ts'
import { secretPattern } from './projects.ts'

export const widths = [320, 390, 820, 1440]
const view = /\.(?:html?|css|s[ac]ss|less|[jt]sx|vue|svelte)$/i
const code = /\.[cm]?[jt]s$/i
function uiPath(files: Files, path: string, content: string) {
  if (/(^|\/)(?:tests?|__tests__|spec|fixtures)\/|\.(?:spec|test)\./i.test(path)) return false
  if (view.test(path)) return true
  if (!code.test(path)) return false
  const name = path.split('/').pop()!
  return (
    /(?:^|\/)(?:web|components?|pages?|views?|frontend|ui)\//i.test(path) ||
    /\b(?:document\.|innerHTML|createElement\(|React\.createElement)/.test(content) ||
    Object.entries(files).some(([p, html]) => /\.html?$/i.test(p) && html.includes(name))
  )
}
export function touchesUI(files: Files, changes: Files) {
  return Object.entries(changes).some(([path, content]) => uiPath(files, path, content))
}
type Step = (stage: string) => Promise<void>
type Browser = Pick<BrowserRun, 'quickAction'>
type Build = (files: Files) => Promise<string>
type Finding = { width: number; issues: string[] }
const codes = [
  'empty page',
  'horizontal overflow',
  'clipped control',
  'overlapping controls',
  'script error',
]
const policy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'; object-src 'none'"

// Resolve local dependencies on the Worker, never from a user-supplied URL.
export async function documentFor(files: Files, changes: Files, build: Build) {
  clean(files)
  const pages = Object.keys(files).filter((p) => /\.html?$/i.test(p))
  const changed = pages.filter((p) => Object.hasOwn(changes, p))
  const entry =
    changed.length === 1
      ? changed[0]
      : pages.includes('index.html')
        ? 'index.html'
        : pages.length === 1
          ? pages[0]
          : ''
  if (!entry || changed.length > 1) throw Error('Open a single HTML entry and its dependencies.')
  if (secretPattern.test(JSON.stringify(files))) throw Error('Remove secrets from preview files.')
  if (entry === 'index.html' && /<script\b[^>]*\btype\s*=\s*["']?module/i.test(files[entry])) {
    const built = await build(files)
    if (!built?.trim() || built.length > 1000000 || secretPattern.test(built))
      throw Error('Check the local build.')
    return built
  }
  const seen = new Set([entry])
  const inline = (el: Element, css: boolean) => {
    const ref = el.getAttribute(css ? 'href' : 'src')
    if (!ref) return
    const url = new URL(ref, new URL(entry, 'https://preview.invalid/'))
    const path = decodeURIComponent(url.pathname.slice(1))
    if (
      url.origin !== 'https://preview.invalid' ||
      !Object.hasOwn(files, path) ||
      !(css ? /\.css$/i : /\.[cm]?js$/i).test(path)
    )
      throw Error('Open the referenced stylesheet or script.')
    seen.add(path)
    const tag = css ? 'style' : 'script'
    const content = files[path].replace(
      css ? /<\/style/gi : /<\/script/gi,
      (match) => '<\\/' + match.slice(2),
    )
    const media = css && el.getAttribute('media')
    if (media && !/^[\w\s():.,%-]+$/.test(media)) throw Error('Unsupported media rule.')
    el.replace('<' + tag + (media ? ' media="' + media + '"' : '') + '>' + content + '</' + tag + '>', {
      html: true,
    })
  }
  const res = new HTMLRewriter()
    .on('link[rel~="stylesheet"][href]', { element: (el) => inline(el, true) })
    .on('script[src]', { element: (el) => inline(el, false) })
    .on('meta[http-equiv]', {
      element: (el) => {
        el.remove()
      },
    })
    .on('base', {
      element: (el) => {
        el.remove()
      },
    })
    .transform(new Response(files[entry], { headers: { 'content-type': 'text/html;charset=utf-8' } }))
  const html = await res.text()
  if (html.length > 1000000) throw Error('Preview too large.')
  if (Object.keys(changes).some((p) => uiPath(files, p, changes[p]) && !seen.has(p)))
    throw Error('The entry does not load every changed UI file.')
  return html
}

// The outer page owns the result. The sample runs in a separate opaque origin.
// Do not export arbitrary page text, URLs, HTML or console output to the model.
export function fixture(html: string, width: number) {
  const key = crypto.randomUUID()
  const probe = `<script>(function(){
    const key=${JSON.stringify(key)}, send=parent.postMessage.bind(parent);
    const flags=new Set();
    addEventListener('error',()=>flags.add(4));
    addEventListener('unhandledrejection',()=>flags.add(4));
    document.currentScript.remove();
    addEventListener('load',()=>setTimeout(()=>{
      const doc=document.documentElement, body=document.body;
      if(!body || !(body.innerText.trim() || body.querySelector('svg,canvas,img,input,video')))flags.add(0);
      if(doc.scrollWidth>innerWidth+2)flags.add(1);
      const rects=[];
      for(const el of Array.from(document.querySelectorAll('button,input,select,textarea,a[href],[role=button]')).slice(0,100)){
        const r=el.getBoundingClientRect(),s=getComputedStyle(el);
        if(!r.width||!r.height||s.visibility==='hidden'||s.opacity==='0'||r.bottom<=0||r.top>=innerHeight)continue;
        if(r.left < -2||r.right>innerWidth+2 || (el.matches('button,[role=button]')&&el.scrollWidth>el.clientWidth+2&&s.overflowX==='hidden')) flags.add(2);
        for(const [other,o] of rects){
          if(other.contains(el)||el.contains(other))continue;
          const overlap=Math.max(0,Math.min(r.right,o.right)-Math.max(r.left,o.left))*Math.max(0,Math.min(r.bottom,o.bottom)-Math.max(r.top,o.top));
          if(overlap>0.3*Math.min(o.width*o.height,r.width*r.height)) flags.add(3);
        }
        rects.push([el,r]);
      }
      send({key,width:innerWidth,flags:[...flags]},'*')
    },300),{once:true});
  })()</script>`
  const child =
    '<!doctype html><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '">' +
    probe +
    html.replace(/^\s*<!doctype[^>]*>/i, '')
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}; frame-src 'self'"><style>*{margin:0;border:0}iframe{display:block;width:100vw;height:100vh}</style><iframe sandbox="allow-scripts"></iframe><script>
  const frame=document.querySelector('iframe');
  addEventListener('message', e=>{
    if (e.source!==frame.contentWindow||e.data?.key!==${JSON.stringify(key)}||e.data.width!==${width}||!Array.isArray(e.data.flags)||document.getElementById('report')) return;
    const result=document.createElement('output');
    result.id='report'; result.textContent=JSON.stringify(e.data.flags); document.body.append(result);
  });
  frame.srcdoc=${JSON.stringify(child).replaceAll('<', '\\u003c')};
  </script>`
}
export function options(html: string, width: number): BrowserRunScrapeOptions {
  return {
    html: fixture(html, width),
    viewport: { width, height: width < 800 ? 844 : 900 },
    rejectRequestPattern: ['.*'],
    waitForSelector: { selector: '#report', timeout: 6000 },
    elements: [{ selector: '#report' }],
    actionTimeout: 12000,
  }
}

export async function measureUI(browser: Browser, html: string): Promise<Finding[]> {
  const results: Finding[] = []
  for (const width of widths) {
    const response = await browser.quickAction('scrape', options(html, width))
    if (!response.ok) throw Error('Preview service unavailable.')
    const report = await response.json<BrowserRunScrapeSuccessResponse>()
    const raw = report.result?.[0]?.results
    if (!report.success || raw?.length !== 1) throw Error('Missing browser measurement.')
    const flags = JSON.parse(raw[0].text)
    if (
      !Array.isArray(flags) ||
      flags.length > codes.length ||
      flags.some((i) => !Number.isInteger(i) || !codes[i])
    )
      throw Error('Invalid browser measurement.')
    results.push({ width, issues: flags.map((i) => codes[i]) })
  }
  return results
}

type Repair = (files: Files, report: string) => Promise<any>
export async function previewGate(
  b: any,
  edit: any,
  render: (files: Files, changes: Files) => Promise<Finding[]>,
  step: Step,
  repair?: Repair,
) {
  const changes: Files = Object.fromEntries((b.dirtyPaths || []).map((p: string) => [p, b.files[p]]))
  Object.assign(changes, edit.updated)
  const files = clean({ ...b.files, ...changes })
  if (!touchesUI(files, changes)) return true
  const check = async (snapshot: Files, delta: Files) => {
    await step('Browser Preview · ' + widths.join(' / ') + ' px')
    const results = await render(snapshot, delta)
    if (results.length !== widths.length || results.some((r, i) => r.width !== widths[i]))
      throw Error('Incomplete preview.')
    edit.preview = results
    const problems = results
      .filter((r) => r.issues.length)
      .map((r) => r.width + ' px · ' + r.issues.join(', '))
      .join(' | ')
    await step(problems ? 'Preview failed · ' + problems : 'Browser Preview passed')
    return problems
  }
  try {
    const issues = await check(files, changes)
    if (!issues) return true
    if (
      repair &&
      b.repair !== false &&
      Object.keys(edit.updated).some((p) => uiPath(files, p, edit.updated[p]))
    ) {
      await step('Repairing layout once')
      const fix = await repair(files, issues)
      edit.cost = edit.cost == null || fix.cost == null ? null : edit.cost + fix.cost
      const paths = Object.keys(fix.updated)
      if (
        paths.length &&
        paths.every(
          (p) =>
            Object.hasOwn(edit.updated, p) &&
            uiPath(files, p, edit.updated[p]) &&
            !/(^|\/)(tests?|__tests__|scripts?|spec)\/|\.(spec|test)\.|config/i.test(p),
        ) &&
        fix.edits?.length &&
        !secretPattern.test(JSON.stringify(fix.updated))
      ) {
        const revised = clean({ ...files, ...fix.updated })
        if (!(await check(revised, { ...changes, ...fix.updated }))) {
          Object.assign(edit.updated, fix.updated)
          edit.edits = [...(edit.edits || []), ...fix.edits]
          edit.previewRepaired = true
          edit.summary += '\n\nRepaired layout and verified all four viewport widths.'
          return true
        }
      }
    }
    edit.summary += '\n\nBrowser Preview failed. Draft withheld. ' + issues
  } catch {
    edit.summary +=
      '\n\nBrowser Preview incomplete. Check the HTML entry, local dependencies and Browser Run binding. Draft withheld.'
    await step('Browser Preview incomplete')
  }
  edit.approved = false
  return false
}
