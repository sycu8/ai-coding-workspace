import { models, price } from './core'
export const prompt =
  'Write a TypeScript function uniqueById<T extends {id: string}>(items: T[]): T[] that preserves the first item for each id in input order. Include exactly three short console.assert tests for empty input, duplicate ids and stable order. Output code only, no Markdown.'
export const runKey = 'compare-20261214-a'
export type Provider = 'astra' | 'grok' | 'gemma' | 'glm'
export async function measure(
  provider: Provider,
  gateway: AiGateway,
  key: string,
  id: string,
  question = prompt,
  ai?: Ai,
  expected?: string,
) {
  const local = provider === 'glm' || provider === 'gemma'
  let sample = ''
  const open = provider === 'astra',
    model = models[provider]
  const start = Date.now()
  let first: number | null = null,
    last: number | null = null,
    usage: any,
    finish = '',
    actual: string | undefined
  const failure = (status: number, error: string) => ({
    model,
    status,
    error,
    elapsed: Date.now() - start,
  })
  try {
    const r = local
      ? new Response(
          await (ai as any).run(
            model,
            {
              messages: [{ role: 'user', content: question }],
              stream: true,
              stream_options: { include_usage: true },
              max_completion_tokens: 512,
              chat_template_kwargs: { enable_thinking: false },
            },
            { gateway: { id, skipCache: true, collectLog: false } },
          ),
        )
      : await gateway.run(
          {
            provider: open ? 'openai' : 'grok',
            endpoint: open ? 'responses' : 'v1/chat/completions',
            headers: {
              Authorization: 'Bearer ' + key,
              'Content-Type': 'application/json',
              'cf-aig-skip-cache': true,
              'cf-aig-collect-log': false,
              'cf-aig-max-attempts': 1,
            },
            query: open
              ? {
                  model,
                  input: question,
                  store: false,
                  stream: true,
                  max_output_tokens: 512,
                  reasoning: { effort: 'low' },
                }
              : {
                  model,
                  messages: [{ role: 'user', content: question }],
                  stream: true,
                  stream_options: { include_usage: true },
                  max_tokens: 512,
                },
          },
          { gateway: { id, skipCache: true, collectLog: false } },
        )
    if (!r.ok || !r.body) {
      const data: any = await r.json().catch(() => null)
      const code = data?.error?.code ?? data?.errors?.[0]?.code
      return failure(
        r.status,
        [
          'insufficient_quota',
          'invalid_api_key',
          'model_not_found',
          'rate_limit_exceeded',
          'unsupported_parameter',
          'invalid_request_error',
          'permission_denied',
        ].includes(code)
          ? code
          : typeof code === 'number'
            ? String(code)
            : 'http',
      )
    }
    let rest = ''
    function parse(line: string) {
      if (!line.startsWith('data:')) return
      const text = line.slice(5).trim()
      if (text === '[DONE]' && local && !finish) finish = 'stop'
      if (!text || text === '[DONE]') return
      const d = JSON.parse(text)
      if (d.error || d.type === 'error' || d.type === 'response.failed') throw Error('stream')
      usage = d.usage ?? d.response?.usage ?? usage
      const m = d.model ?? d.response?.model
      if (typeof m === 'string' && /^(gpt-|grok-)[a-z0-9._-]{1,64}$/i.test(m)) actual = m
      if (d.type === 'response.completed') finish = 'stop'
      if (d.type === 'response.incomplete') finish = 'length'
      if (d.choices?.[0]?.finish_reason) finish = d.choices[0].finish_reason
      const content =
        typeof d.response === 'string'
          ? d.response
          : d.type === 'response.output_text.delta'
            ? d.delta
            : d.choices?.[0]?.delta?.content
      if (content) {
        if (sample.length < 120) sample += content
        last = Date.now() - start
        first ??= last
      }
    }
    for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      for (const line of lines) parse(line)
    }
    parse(rest)
    const elapsed = Date.now() - start
    const input = usage?.input_tokens ?? usage?.prompt_tokens ?? null
    const output = usage?.output_tokens ?? usage?.completion_tokens ?? null
    const hidden =
      usage?.output_tokens_details?.reasoning_tokens ??
      usage?.completion_tokens_details?.reasoning_tokens ??
      0
    const visible = output == null ? null : Math.max(0, open || local ? output - hidden : output)
    const span = Number(last) - Number(first)
    return {
      model,
      actual,
      status: r.status,
      first,
      elapsed,
      input,
      output,
      hidden,
      visible,
      speed:
        span > 0 && visible !== null && visible > 1
          ? Math.round(((1000 * (visible - 1)) / span) * 10) / 10
          : null,
      cost: price(provider, usage),
      correct: expected ? sample.trim() === expected : undefined,
      billed: !local && !open && usage?.cost_in_usd_ticks != null,
      complete: finish === 'stop' && first !== null,
    }
  } catch {
    return failure(0, 'gateway_or_stream')
  }
}

export const suiteKey = 'bench19'
export const cases = [
  { question: prompt, expected: undefined },
  {
    question:
      'JavaScript: const a = [3,1,3,2,1]; const b = [...new Set(a)].map(n=>n*2); What is b.join(",")? Return only the exact result, no quotes or markup.',
    expected: '6,2,4',
  },
  {
    question:
      'Python: print(sum(x*x for x in range(1, 8) if x%2)) . Return only the printed integer, no explanation or markup.',
    expected: '84',
  },
]
const providers: Provider[] = ['astra', 'grok', 'gemma', 'glm']
export async function runSuite(
  db: D1Database,
  call: (m: Provider, q: string, expected?: string) => Promise<any>,
) {
  const started = Date.now()
  const claim = await db
    .prepare("UPDATE settings SET value=? WHERE key=? AND value='armed'")
    .bind(JSON.stringify({ started }), suiteKey)
    .run()
  if (!claim.meta.changes) return
  // Reserve $0.15 even for a failed or unmetered sample. Never retry an interrupted suite.
  const rows: any[] = []
  let reserved = 0
  for (const [index, c] of cases.entries()) {
    if (c.question.length > 400 || reserved + 0.15 * providers.length > 2) break
    const batch = await Promise.all(
      providers.map(async (m) => {
        try {
          return { ...(await call(m, c.question, c.expected)), provider: m, case: index + 1 }
        } catch {
          return { model: models[m], provider: m, case: index + 1, status: 0, error: 'key_or_binding' }
        }
      }),
    )
    for (const r of batch) reserved += Math.max(0.15, Number(r.cost) || 0)
    rows.push(...batch)
    await db
      .prepare('UPDATE settings SET value=? WHERE key=?')
      .bind(
        JSON.stringify({ started, rows, reserved, finished: rows.length === 12 || reserved + 0.6 > 2 }),
        suiteKey,
      )
      .run()
  }
}
export function coldStart(rows: any[], keys: string[], fallback: string) {
  const times = keys.map((key) => {
    const samples = rows.filter(
      (r) =>
        r.provider === key &&
        r.complete &&
        r.correct !== false &&
        r.elapsed > 0 &&
        r.first != null &&
        Number.isFinite(r.cost),
    )
    if (new Set(samples.map((x) => x.case)).size !== cases.length || samples.length !== cases.length)
      return
    return {
      key,
      ms: samples.reduce((s, v) => s + v.elapsed + v.first, 0),
      usd: samples.reduce((s, v) => s + v.cost, 0),
    }
  })
  if (times.some((t) => !t)) return fallback
  const valid = times.filter((t) => !!t)
  const maxMs = Math.max(1, ...valid.map((t) => t.ms)),
    maxUSD = Math.max(1e-9, ...valid.map((t) => t.usd))
  const score = (t: (typeof valid)[number]) => t.ms / maxMs + t.usd / maxUSD
  return valid.sort((a, b) => score(a) - score(b))[0]?.key || fallback
}
