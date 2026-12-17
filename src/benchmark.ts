import { models, price } from './core'
export const prompt =
  'Write a TypeScript function uniqueById<T extends {id: string}>(items: T[]): T[] that preserves the first item for each id in input order. Include exactly three short console.assert tests for empty input, duplicate ids and stable order. Output code only, no Markdown.'
export const runKey = 'compare-20261214-a'
export async function measure(provider: 'astra' | 'grok', gateway: AiGateway, key: string, id: string) {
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
    const r = await gateway.run(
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
              input: prompt,
              store: false,
              stream: true,
              max_output_tokens: 512,
              reasoning: { effort: 'low' },
            }
          : {
              model,
              messages: [{ role: 'user', content: prompt }],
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
      if (!text || text === '[DONE]') return
      const d = JSON.parse(text)
      if (d.error || d.type === 'error' || d.type === 'response.failed') throw Error('stream')
      usage = d.usage ?? d.response?.usage ?? usage
      const m = d.model ?? d.response?.model
      if (typeof m === 'string' && /^(gpt-|grok-)[a-z0-9._-]{1,64}$/i.test(m)) actual = m
      if (d.type === 'response.completed') finish = 'stop'
      if (d.type === 'response.incomplete') finish = 'length'
      if (d.choices?.[0]?.finish_reason) finish = d.choices[0].finish_reason
      const content = d.type === 'response.output_text.delta' ? d.delta : d.choices?.[0]?.delta?.content
      if (content) {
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
    const visible = output == null ? null : Math.max(0, open ? output - hidden : output)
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
      billed: !open && usage?.cost_in_usd_ticks != null,
      complete: finish === 'stop' && first !== null,
    }
  } catch {
    return failure(0, 'gateway_or_stream')
  }
}
