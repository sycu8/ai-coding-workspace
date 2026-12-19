function wait(el, event) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      el.removeEventListener(event, ok)
      el.removeEventListener('error', fail)
    }
    const ok = () => {
      cleanup()
      resolve()
    }
    const fail = () => {
      cleanup()
      reject(Error('Unsupported format. Try MP4 or WebM.'))
    }
    const timer = setTimeout(fail, 12000)
    el.addEventListener(event, ok)
    el.addEventListener('error', fail)
  })
}
async function sheet(file, count) {
  const clip = file.type.startsWith('video/')
  if (!clip && !/^image\/(jpeg|png|webp|avif|heic|gif)$/.test(file.type))
    throw Error('Choose an image or video.')
  if (file.size > (clip ? 250 : 20) * 1024 ** 2)
    throw Error('Videos up to 250 MB and images up to 20 MB.')
  const url = URL.createObjectURL(file),
    v = clip ? document.createElement('video') : new Image()
  try {
    if (clip) {
      v.muted = true
      v.playsInline = true
      v.preload = 'auto'
      const ready = wait(v, 'loadeddata')
      v.src = url
      await ready
      if (!Number.isFinite(v.duration) || v.duration > 600 || !v.duration)
        throw Error('Maximum video duration is 10 minutes.')
    } else {
      v.src = url
      await v.decode()
    }
    const w = clip ? v.videoWidth : v.naturalWidth,
      h = clip ? v.videoHeight : v.naturalHeight
    if (!w || !h) throw Error('Cannot read image size.')
    const n = clip ? Math.min(count, Math.max(1, Math.ceil(v.duration * 2))) : 1
    const cols = Math.min(n, Math.ceil(Math.sqrt((n * h) / w))),
      rows = Math.ceil(n / cols)
    const scale = Math.min(1, 1920 / (w * cols), 1830 / (h * rows)),
      cw = Math.max(1, Math.round(w * scale)),
      ch = Math.max(1, Math.round(h * scale)),
      label = clip ? 28 : 0
    const c = document.createElement('canvas')
    c.width = cw * cols
    c.height = (ch + label) * rows
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#111'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.font = '18px sans-serif'
    ctx.fillStyle = '#fff'
    for (let i = 0; i < n; i++) {
      const t = clip
        ? Math.max(0, Math.min(v.duration * 0.98, (i * v.duration) / Math.max(1, n - 1)))
        : 0
      if (clip && Math.abs(v.currentTime - t) > 0.001) {
        const ready = wait(v, 'seeked')
        v.currentTime = t
        await ready
      }
      const x = (i % cols) * cw,
        y = Math.floor(i / cols) * (ch + label)
      ctx.drawImage(v, x, y, cw, ch)
      if (clip) ctx.fillText(t.toFixed(1) + ' s', x + 6, y + ch + 21)
    }
    let image = c.toDataURL('image/jpeg', 0.8)
    if (image.length > 2800000) image = c.toDataURL('image/jpeg', 0.52)
    return { image, clip, n, duration: clip ? v.duration : 0 }
  } finally {
    URL.revokeObjectURL(url)
    v.removeAttribute('src')
    if (clip) v.load()
  }
}
async function wav(file) {
  const audio = new OfflineAudioContext(1, 1, 16000)
  const buffer = await audio.decodeAudioData(await file.arrayBuffer()).catch(() => {
    throw Error('Cannot decode audio. Disable speech processing.')
  })
  if (buffer.length > 1920000) throw Error('Audio exceeds 120 seconds.')
  const n = buffer.length,
    data = new Uint8Array(44 + n * 2),
    view = new DataView(data.buffer)
  const str = (i, s) => data.set(new TextEncoder().encode(s), i)
  str(0, 'RIFF')
  view.setUint32(4, data.length - 8, true)
  str(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  str(36, 'data')
  view.setUint32(40, n * 2, true)
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
  for (let j = 0; j < n; j++)
    view.setInt16(
      44 + 2 * j,
      Math.min(1, Math.max(-1, channels.reduce((a, c) => a + c[j], 0) / channels.length)) * 32767,
      true,
    )
  let s = ''
  for (let i = 0; i < data.length; i += 16384) s += String.fromCharCode(...data.subarray(i, i + 16384))
  return btoa(s)
}
export function studio({ dialog, api, popup, state, apply, file, prompt, ocr }) {
  dialog(
    'AI Studio',
    `<div class="studio"><label class="drop">Choose an image, video or audio file<input id="sourceFile" type="file" accept="image/*,video/*,audio/*"></label>
 <div class="row"><select id="goal" aria-label="Goal"><option value="ocr">Extract text (OCR)</option><option selected value="ui">UI design</option><option value="flow">User flow</option><option value="summary">Summarize</option></select><select id="frames" aria-label="Frame count"><option value="8">8 frames</option><option value="4">4 frames</option><option value="12">12 frames</option></select></div>
 <p id="fileStatus">Drop a file or paste an image. Use local videos up to 10 minutes and 250 MB.</p><img id="sheet" hidden alt="Frames sent to AI">
 <label id="speech" hidden><input type="checkbox" id="audio"> Include speech · Up to 120 seconds and 50 MB</label>
 <textarea id="goalText" maxlength="1200" rows="2" placeholder="Example · Describe each screen and the mobile interactions"></textarea>
 <label id="webOption"><input id="webToggle" type="checkbox"> AI Web Search · OpenAI</label>
 <div id="webFields" hidden><label><input id="studioAuto" type="checkbox"> Auto · Let Clef 2 decide if the query needs live sources</label><label>Public search query<input id="webQuery" type="search" maxlength="300" placeholder="VN-Index latest close and market news"></label>
 <p>Only the public query goes to OpenAI via AI Gateway. Search and token fees apply. Results may be delayed. The image and private prompt stay with Workers AI.</p></div>
 <p>Analyze sends the preview and selected audio to Workers AI. Charges may apply. Source files are not stored on the server.</p>
 <button class="primary" id="inspect" disabled>Analyze</button><p role="status" id="err"></p><pre id="report"></pre><div id="webSources" hidden></div><button hidden id="useResult">Add to agent prompt</button><button hidden id="saveReport">Download report</button></div>`,
  )
  const $ = (s) => popup.querySelector(s),
    input = $('#sourceFile'),
    frames = $('#frames'),
    inspect = $('#inspect'),
    result = $('#report'),
    status = $('#fileStatus'),
    err = $('#err'),
    img = $('#sheet'),
    use = $('#useResult'),
    save = $('#saveReport'),
    audio = $('#audio'),
    goal = $('#goal'),
    task = $('#goalText'),
    speech = $('#speech'),
    webToggle = $('#webToggle'),
    studioAuto = $('#studioAuto'),
    webQuery = $('#webQuery'),
    webFields = $('#webFields'),
    sources = $('#webSources')
  if (ocr) goal.value = 'ocr'
  if (prompt) {
    if (prompt.length <= task.maxLength) task.value = prompt
    else $('#err').textContent = 'Prompt too long. Enter up to 1,200 characters here.'
  }
  let oldGoal = goal.value,
    reference = ''
  webToggle.onchange = () => {
    if (webToggle.checked) {
      oldGoal = goal.value
      goal.value = 'summary'
    } else goal.value = oldGoal
    goal.disabled = webToggle.checked
    webFields.hidden = !webToggle.checked
    if (webToggle.checked) webQuery.focus()
  }
  let media,
    version = 0,
    source
  async function prepare(f) {
    if (!f || inspect.dataset.running) return
    const seq = ++version
    source = f
    media = null
    if (webToggle.checked) {
      webToggle.checked = false
      webToggle.onchange()
    }
    studioAuto.checked = false
    webQuery.value = ''
    sources.hidden = true
    sources.replaceChildren()
    inspect.disabled = true
    img.hidden = use.hidden = save.hidden = speech.hidden = true
    audio.checked = false
    result.textContent = err.textContent = ''
    status.textContent = 'Processing on device…'
    try {
      const voice = f.type.startsWith('audio/')
      $('#webOption').hidden = voice
      goal.disabled = frames.disabled = voice
      if (voice) {
        if (f.size > 50 * 1024 ** 2) throw Error('Maximum audio size is 50 MB.')
        media = { voice: true }
        inspect.disabled = false
        status.textContent = f.name + ' · Whisper transcription · max 120 seconds'
        return
      }
      const data = await sheet(f, Number(frames.value))
      if (seq !== version || !input.isConnected) return
      media = data
      img.src = data.image
      img.hidden = false
      inspect.disabled = false
      speech.hidden = !data.clip
      audio.disabled = data.duration > 120 || f.size > 50 * 1024 ** 2
      status.textContent =
        f.name +
        ' · ' +
        (data.clip ? data.duration.toFixed(1) + ' seconds · ' + data.n + ' frames' : 'Image') +
        ' · ' +
        Math.ceil((data.image.length * 0.75) / 1024) +
        ' KB'
    } catch (e) {
      if (seq === version) status.textContent = e.message
    }
  }
  input.onchange = () => prepare(input.files[0])
  frames.onchange = () => prepare(source)
  const box = $('.studio')
  box.ondragover = (e) => e.preventDefault()
  box.ondrop = (e) => {
    e.preventDefault()
    prepare(e.dataTransfer.files[0])
  }
  box.onpaste = (e) => {
    if (e.clipboardData.files.length) {
      e.preventDefault()
      prepare(e.clipboardData.files[0])
    }
  }
  inspect.onclick = async () => {
    if (!media || inspect.disabled) return
    if (webToggle.checked && !webQuery.value.trim()) {
      err.textContent = 'Enter a public search query.'
      webQuery.focus()
      return
    }
    sources.hidden = true
    sources.replaceChildren()
    reference = ''
    webToggle.disabled = studioAuto.disabled = webQuery.disabled = true
    inspect.dataset.running = '1'
    inspect.disabled = input.disabled = frames.disabled = true
    use.hidden = save.hidden = true
    result.textContent = ''
    err.textContent = 'Analyzing…'
    try {
      const payload = { project: state.project, image: media.image, task: task.value, kind: goal.value }
      if (media.voice) payload.kind = 'speech'
      if (media.voice || audio.checked) payload.audio = await wav(source)
      if (!inspect.isConnected || !popup.open) return
      const form = new FormData()
      form.set(
        'meta',
        JSON.stringify({
          project: payload.project,
          task: payload.task,
          kind: payload.kind,
          autoWeb: webToggle.checked && studioAuto.checked,
          webQuery: webToggle.checked ? webQuery.value.trim() : undefined,
        }),
      )
      function file(name, text, type) {
        const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
        form.set(name, new Blob([bytes], { type }), name === 'image' ? 'preview.jpg' : 'sample.wav')
      }
      if (payload.image) file('image', payload.image.split(',')[1], 'image/jpeg')
      if (payload.audio) file('audio', payload.audio, 'audio/wav')
      const r = await api('media', form)
      result.textContent = r.answer + (r.transcript ? '\n\nTranscript\n' + r.transcript : '')
      if (r.web) {
        sources.hidden = false
        const stamp =
          'Web search · Retrieved ' +
          new Date(r.web.checkedAt).toLocaleString('en-US') +
          ' · Data may be delayed'
        sources.textContent = stamp
        reference = '\n\n' + stamp
        for (const [i, s] of r.web.sources.entries()) {
          const u = new URL(s.url)
          if (u.protocol !== 'https:' || u.username || u.password) continue
          const link = document.createElement('a')
          link.href = u.href
          link.target = '_blank'
          link.rel = 'noopener noreferrer'
          link.textContent = '[' + (i + 1) + '] ' + s.title + ' · ' + u.hostname
          sources.append(document.createElement('br'), link)
          reference += '\n' + link.textContent + ' ' + u.href
        }
        const details = document.createElement('details')
        const label = document.createElement('summary')
        label.textContent = 'Web briefing'
        details.append(label, document.createTextNode(r.web.summary))
        sources.append(details)
      }
      err.textContent = (r.lookup ? r.lookup + ' · ' : '') + 'Review before sending to the agent.'
      use.hidden = save.hidden = false
      if (result.isConnected) result.scrollIntoView({ block: 'nearest' })
    } catch (e) {
      err.textContent = e.message
      if (e.login) {
        const link = document.createElement('a')
        link.href = '/'
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'Open workspace in a new tab'
        err.append(' ', link)
      }
    } finally {
      webToggle.disabled = studioAuto.disabled = webQuery.disabled = false
      delete inspect.dataset.running
      inspect.disabled = input.disabled = false
      frames.disabled = !!media?.voice
    }
  }
  use.onclick = () => apply(result.textContent + reference)
  save.onclick = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([result.textContent + reference], { type: 'text/plain;charset=utf-8' }),
    )
    a.download = 'orange-analysis.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 3000)
  }
  if (file) prepare(file)
}
