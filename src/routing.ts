export function chain(primary: string, keys: string[]) {
  return [...new Set([primary, 'grok', 'astra', 'gemma'])].filter(
    (m) => m === 'gemma' || keys.includes(m),
  )
}
export function quota(err: any) {
  return (
    [402, 429].includes(Number(err?.status)) ||
    /insufficient_quota|rate_limit_exceeded|quota exceeded|resource exhausted|insufficient credits|\b429\b/i.test(
      String(err?.message || err),
    )
  )
}
export async function retry<T>(
  order: string[],
  call: (m: string) => Promise<T>,
  onLimit?: () => Promise<void>,
) {
  for (const m of order) {
    try {
      return await call(m)
    } catch (err) {
      if (!quota(err)) throw err
      await onLimit?.()
    }
  }
  throw Error('Quota exhausted for all available models.')
}
// Hold only the SSE preamble. Once text starts, never replay a request.
export async function preflight(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader(),
    decoder = new TextDecoder()
  const queue: Uint8Array[] = []
  let rest = '',
    size = 0
  outer: while (size < 32768) {
    const { value, done } = await reader.read()
    if (done) break
    queue.push(value)
    size += value.length
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n')
    rest = lines.pop()!
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const msg = line.slice(5).trim()
      if (!msg || msg === '[DONE]') break outer
      const d = JSON.parse(msg)
      if (d.error || d.type === 'error' || d.type === 'response.failed') {
        await reader.cancel().catch(() => {})
        const error = d.error || d.response?.error || d
        throw Error(quota(JSON.stringify(error)) ? 'insufficient_quota' : 'provider')
      }
      if (
        d.choices?.[0]?.delta?.content ||
        typeof d.response === 'string' ||
        d.type === 'response.output_text.delta'
      )
        break outer
    }
  }
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      if (queue.length) {
        c.enqueue(queue.shift()!)
        return
      }
      const { done, value } = await reader.read()
      if (done) c.close()
      else c.enqueue(value)
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
}
