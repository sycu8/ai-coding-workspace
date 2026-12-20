export class Stages {
  private listeners = new Set<(stage?: string) => void>()
  send(stage?: string) {
    for (const fn of this.listeners) fn(stage)
  }
  open(history?: { label: string; at: number }[], stage?: string) {
    let dispose = () => {}
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        const encoder = new TextEncoder()
        let active = true
        const push = (stage?: string) => {
          if (!active) return
          c.enqueue(
            encoder.encode('data: ' + JSON.stringify(stage ? { stage } : { end: true }) + '\n\n'),
          )
          if (!stage) {
            dispose()
            c.close()
          }
        }
        const timer = setTimeout(() => push(), 45000)
        dispose = () => {
          active = false
          clearTimeout(timer)
          this.listeners.delete(push)
        }
        this.listeners.add(push)
        c.enqueue(encoder.encode(': connected\n\n'))
        if (history?.length) c.enqueue(encoder.encode('data: ' + JSON.stringify({ history }) + '\n\n'))
        else if (stage) push(stage)
      },
      cancel: () => dispose(),
    })
    return new Response(body, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store, no-transform',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }
}
