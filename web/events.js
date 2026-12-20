// The stream carries timestamped stage labels only. Always load the authoritative result via the job endpoint.
export async function* progress(id, signal) {
  const r = await fetch('/api/job-events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Orange': '1' },
    body: JSON.stringify({ id }),
    redirect: 'error',
    signal,
  })
  if (!r.ok || !r.headers.get('content-type')?.startsWith('text/event-stream'))
    throw Error('Stream unavailable')
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      const frames = (pending + value).split('\n\n')
      pending = frames.pop()
      for (const frame of frames) {
        if (!frame.startsWith('data: ')) continue
        const event = JSON.parse(frame.slice(6))
        if (event.end) return
        if (event.history) yield event.history
        else if (event.stage) yield event.stage
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
