import { controlSelectors, discoveryWidth, inventory } from './scenarios.ts'
import { type FlowStep } from './flow.ts'
import { clean, type Files } from './core.ts'
import { secretPattern } from './projects.ts'

export const widths = [320, 390, 820, 1440]
const view = /\.(?:html?|css|s[ac]ss|less|[jt]sx|vue|svelte)$/i
const code = /\.[cm]?[jt]s$/i
export function uiPath(files: Files, path: string, content: string) {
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
export type Finding = {
  links?: string[]
  page?: string
  width: number
  issues: string[]
  count: number
  configured: boolean
}
const codes = [
  'empty page',
  'horizontal overflow',
  'clipped control',
  'overlapping controls',
  'script error',
  'flow failed',
  'search input rejected',
  'toggle did not change',
]
const policy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'; object-src 'none'"

// Resolve local dependencies on the Worker, never from a user-supplied URL.
export async function documentFor(
  files: Files,
  changes: Files,
  build: Build,
  selected?: { path: string; seen: Set<string> },
) {
  clean(files)
  const pages = Object.keys(files).filter((p) => /\.html?$/i.test(p))
  const changed = pages.filter((p) => Object.hasOwn(changes, p))
  const entry =
    selected?.path ??
    (changed.length === 1
      ? changed[0]
      : pages.includes('index.html')
        ? 'index.html'
        : pages.length === 1
          ? pages[0]
          : '')
  if (!entry || !pages.includes(entry) || (!selected && changed.length > 1))
    throw Error('Open an HTML entry and its dependencies.')
  const seen = selected?.seen ?? new Set<string>()
  seen.add(entry)
  if (secretPattern.test(JSON.stringify(files))) throw Error('Remove secrets from preview files.')
  if (entry === 'index.html' && /<script\b[^>]*\btype\s*=\s*["']?module/i.test(files[entry])) {
    const built = await build(files)
    if (!built?.trim() || built.length > 1000000 || secretPattern.test(built))
      throw Error('Check the local build.')
    for (const path of Object.keys(changes)) if (!/\.html?$/i.test(path)) seen.add(path)
    return built
  }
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
  if (!selected && Object.keys(changes).some((p) => uiPath(files, p, changes[p]) && !seen.has(p)))
    throw Error('The entry does not load every changed UI file.')
  return html
}

// The outer page owns the result. The sample runs in a separate opaque origin.
// Do not export arbitrary page text, URLs, HTML or console output to the model.
export function fixture(html: string, width: number, flow: FlowStep[] = [], discover = false) {
  const key = crypto.randomUUID()
  const probe = `<script>(function(){
    const key=${JSON.stringify(key)}, send=parent.postMessage.bind(parent);
    const flags=new Set();
    addEventListener('error',()=>flags.add(4));
    addEventListener('unhandledrejection',()=>flags.add(4));
    document.currentScript.remove();
    addEventListener('load',()=>setTimeout(async()=>{
      function inspect(){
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
      }
      inspect();
      const steps=${JSON.stringify(flow)};
      const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      const visible=el=>!!(el && el.getClientRects().length && el.getBoundingClientRect().width && el.getBoundingClientRect().height &&
        el.checkVisibility({opacityProperty:true,visibilityProperty:true}));
      const writable=el=>el instanceof HTMLInputElement && ['text','search','email'].includes(el.type) &&
        !el.readOnly && !el.autocomplete.match(/password|cc-|one-time|username/i);
      const enabled=el=>visible(el) && !el.closest('a, [inert], [aria-disabled=true]') && !el.matches(':disabled');
      function reachable(el){
        if(!enabled(el))return false;
        el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
        const r=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }
      async function fill(el){
        if(!writable(el)||!reachable(el))return false;
        const value=el.type==='email'?'preview@example.invalid':'Orange';
        el.focus();
        const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
        set.call(el,value);
        el.dispatchEvent(new InputEvent('input',{bubbles:true,data:value,inputType:'insertText'}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
        el.blur();
        await wait(100);
        return el.isConnected && el.value===value;
      }
      async function click(el){
        if(!reachable(el)||!(el.matches('summary,input[type=checkbox],input[type=radio]') ||
          (el instanceof HTMLButtonElement && (el.type==='button'||!el.form))))return false;
        el.focus();
        el.click();
        await wait(100);
        return true;
      }
      // Use ordinal references within a control family. No page content crosses the frame.
      const selectors=${JSON.stringify(controlSelectors)};
      const controls=selectors.map(selector=>Array.from(document.querySelectorAll(selector)).slice(0,100));
      const panel=el=>document.getElementById(el.getAttribute('aria-controls'));
      const safe=el=>enabled(el) && !el.form && !el.closest('form') &&
        !el.matches('[formaction],[popovertarget],[commandfor]');
      function eligible(el,kind){
        if(!safe(el))return false;
        if(kind===0)return !el.checked&&!el.indeterminate;
        if(kind===1)return !el.parentElement.open;
        if(kind===4)return writable(el)&&!el.value&&(el.maxLength<0||el.maxLength>=6);
        return el.getAttribute(kind===2?'aria-expanded':'aria-selected')==='false' &&
          !!panel(el) && !visible(panel(el));
      }
      if(${discover}){
        const inventory=controls.map((list,kind)=>list.findIndex(el=>eligible(el,kind)));
        send({key,width:innerWidth,flags:[],count:0,inventory},'*');
        return;
      }
      function expected(el,kind,action){
        if(action==='filled')return el.value==='Orange';
        if(action==='selected')return el.getAttribute('aria-selected')==='true'&&visible(panel(el));
        if(action==='expanded'||action==='collapsed'){
          const open=action==='expanded';
          return kind===1 ? el.parentElement.open===open :
            el.getAttribute('aria-expanded')===String(open)&&!!panel(el)&&visible(panel(el))===open;
        }
        return false;
      }
      async function run({action,id,target}){
        if(target){
          const el=controls[target.kind][target.index];
          if(!el||!safe(el)||!el.matches(selectors[target.kind]))return false;
          if(action==='click')return click(el);
          if(action==='fill')return fill(el);
          for(let i=0;i<8;i++){
            if(!safe(el))return false;
            if(action==='checked'?el.checked:action==='unchecked'?!el.checked:expected(el,target.kind,action))return true;
            await wait(45);
          }
          return false;
        }
        for(let i=0;i<8;i++){
          const matches=document.querySelectorAll('[id="'+id+'"]');
          if(matches.length>1)return false;
          const el=matches[0];
          if(action==='hidden' && el && !visible(el))return true;
          if(visible(el)){
            if(action==='visible')return true;
            if(action==='fill' && enabled(el))return fill(el);
            if(action==='click' && enabled(el))return click(el);
            if((action==='checked'||action==='unchecked') && el.matches('input[type=checkbox],input[type=radio]') &&
              el.checked===(action==='checked'))return true;
          }
          await wait(45);
        }
        return false;
      }
      let count=0;
      const fallback=!!steps[0]?.target && innerWidth!==${discoveryWidth} &&
        steps.some(({target:t})=>!eligible(controls[t.kind][t.index],t.kind));
      if(steps.length && !fallback){
        for(const step of steps){
          if(!(await run(step))){flags.add(5);break}
          count++;
          inspect();
        }
      }else{
        // Without a saved flow, exercise only empty search fields and reversible native toggles.
        const search=Array.from(document.querySelectorAll('input[type=search]')).find(el=>
          !el.form && !el.value && writable(el) && el.maxLength!==0 && (el.maxLength<0||el.maxLength>=6) && reachable(el));
        if(search){
          if(!await fill(search))flags.add(6);
          count++;
          inspect();
        }
        const toggle=Array.from(document.querySelectorAll('details>summary:first-of-type,input[type=checkbox]'))
          .find(el=>!el.form && !el.indeterminate && reachable(el));
        if(toggle){
          const state=()=>toggle.matches('summary')?toggle.parentElement?.open:toggle.checked;
          const before=state();
          if(!await click(toggle)||!toggle.isConnected||state()===before)flags.add(7);
          count++;
          inspect();
        }
      }
      send({key,width:innerWidth,flags:[...flags],count,fallback},'*')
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
    if(!Number.isInteger(e.data.count)||e.data.count<0||e.data.count>${flow.length || 2}||
        e.data.flags.length>${codes.length}||e.data.flags.some(i=>!Number.isInteger(i)||i<0||i>=${codes.length}))return;
    const list=e.data.inventory;
    if(${discover}&&(!Array.isArray(list)||list.length!==${controlSelectors.length}||list.some(i=>!Number.isInteger(i)||i< -1||i>=100)))return;
    const result=document.createElement('output');
    result.id='report'; result.textContent=JSON.stringify(${discover}?list:{flags:e.data.flags,count:e.data.count,...(e.data.fallback?{fallback:true}:{})}); document.body.append(result);
  });
  frame.srcdoc=${JSON.stringify(child).replaceAll('<', '\\u003c')};
  </script>`
}
export function options(
  html: string,
  width: number,
  flow: FlowStep[] = [],
  discover = false,
): BrowserRunScrapeOptions {
  return {
    html: fixture(html, width, flow, discover),
    viewport: { width, height: width < 800 ? 844 : 900 },
    rejectRequestPattern: ['.*'],
    waitForSelector: { selector: '#report', timeout: 6000 },
    elements: [{ selector: '#report' }],
    actionTimeout: 12000,
  }
}

async function readBrowser(browser: Browser, request: BrowserRunScrapeOptions) {
  const response = await browser.quickAction('scrape', request)
  if (!response.ok) throw Error('Preview service unavailable.')
  const report = await response.json<BrowserRunScrapeSuccessResponse>()
  const raw = report.result?.[0]?.results
  if (!report.success || raw?.length !== 1) throw Error('Missing browser measurement.')
  return JSON.parse(raw[0].text)
}
export async function discoverControls(browser: Browser, html: string) {
  return inventory(await readBrowser(browser, options(html, discoveryWidth, [], true)))
}

export async function measureUI(
  browser: Browser,
  html: string,
  flow: FlowStep[] = [],
): Promise<Finding[]> {
  const results: Finding[] = []
  for (const width of widths) {
    const { flags, count, fallback } = await readBrowser(browser, options(html, width, flow))
    if (fallback !== undefined && (fallback !== true || width === discoveryWidth || !flow[0]?.target))
      throw Error('Unexpected browser fallback.')
    const configured = !!flow.length && !fallback
    if (
      !Array.isArray(flags) ||
      !Number.isInteger(count) ||
      count < 0 ||
      flags.length > codes.length ||
      new Set(flags).size !== flags.length ||
      (configured
        ? count > flow.length ||
          flags.includes(5) !== (count !== flow.length) ||
          flags.includes(6) ||
          flags.includes(7)
        : count > 2 || flags.includes(5)) ||
      flags.some((i) => !Number.isInteger(i) || !codes[i])
    )
      throw Error('Invalid browser measurement.')
    results.push({
      width,
      count,
      configured,
      issues: flags.map((i) =>
        i === 5 ? 'flow step ' + (count + 1) + ' failed · ' + flow[count].action : codes[i],
      ),
    })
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
  const exercised = new Set<string>()
  const check = async (snapshot: Files, delta: Files) => {
    await step('Browser Preview · ' + widths.join(' / ') + ' px')
    const results = await render(snapshot, delta)
    if (!results.length || results.length % widths.length) throw Error('Incomplete preview.')
    const coverage = new Set<string>(),
      pages = new Set<string>()
    const failures: string[] = []
    for (let i = 0; i < results.length; i += widths.length) {
      const group = results.slice(i, i + widths.length)
      const path = group[0].page ?? ''
      if (pages.has(path) || group.some((r, j) => r.width !== widths[j] || (r.page ?? '') !== path))
        throw Error('Incomplete preview.')
      pages.add(path)
      if (group[0].links?.length) failures.push(path + ' · ' + group[0].links.join(', '))
      const label = path ? path + ' · ' : ''
      for (const r of group) {
        if (r.configured) coverage.add(path + '@' + r.width)
        if (r.issues.length) failures.push(label + r.width + ' px · ' + r.issues.join(', '))
      }
      const basic = group.filter((r) => !r.configured)
      if (basic.length && basic.length !== group.length)
        await step(
          label + 'Responsive layout · basic checks at ' + basic.map((r) => r.width).join(' / ') + ' px',
        )
      if (group.some((r) => r.configured))
        await step(
          label +
            'Browser flow · steps passed by width · ' +
            group.map((r) => (r.configured ? r.count : '–')).join(' / '),
        )
      else
        await step(
          label +
            (group.some((r) => r.count)
              ? 'Automatic interactions by width · ' + group.map((r) => r.count).join(' / ')
              : 'Layout only · no eligible controls'),
        )
    }
    if ([...exercised].some((k) => !coverage.has(k))) throw Error('Repair removed an exercised control.')
    for (const k of coverage) exercised.add(k)
    edit.preview = results
    const problems = failures.join(' | ')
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
      await step('Repairing UI once')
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
          edit.summary += '\n\nRepaired the UI and verified all four viewport widths.'
          return true
        }
      }
    }
    edit.summary += '\n\nBrowser Preview failed. Draft withheld. ' + issues
  } catch {
    edit.summary +=
      '\n\nBrowser Preview incomplete. Check the HTML entries, linked files, revision and Browser Run binding. Draft withheld.'
    await step('Browser Preview incomplete')
  }
  edit.approved = false
  return false
}
