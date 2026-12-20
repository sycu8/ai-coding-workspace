// Only read requests are retried. Never resubmit a run, a cancellation or a PR.
export function retryable(error) {
  if (error?.login) return false
  return (
    error instanceof TypeError ||
    error?.name === 'TimeoutError' ||
    [408, 429].includes(error?.status) ||
    (error?.status >= 500 && error.status < 600)
  )
}

export function backoff(failures) {
  return Math.min(30000, 1000 * 2 ** Math.min(failures - 1, 5))
}

function wait(ms, signal) {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      window.removeEventListener('online', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish, { once: true })
    window.addEventListener('online', finish, { once: true })
    if (signal.aborted) finish()
  })
}

export async function readCheckpoint(read, signal, onRetry, pause = wait) {
  for (let failures = 0; !signal.aborted;) {
    try {
      return await read()
    } catch (err) {
      if (signal.aborted) return
      if (!retryable(err)) throw err
      const delay = backoff(++failures)
      onRetry(delay)
      await pause(delay, signal)
    }
  }
}

// Persist one opaque ID per project. Source, prompts and credentials stay out of localStorage.
export function marker(project, next, expected) {
  if (!project) return
  try {
    const key = 'orange-checkpoint-' + project
    const current = localStorage.getItem(key)
    if (next === undefined) return current
    if (expected && expected !== current) return
    if (next) localStorage.setItem(key, next)
    else localStorage.removeItem(key)
  } catch {
    // The server task list remains available with browser storage disabled.
  }
}

export function recoverable(tasks, id) {
  return tasks?.find((t) => t.id === id) || tasks?.find((t) => ['queued', 'running'].includes(t.state))
}
