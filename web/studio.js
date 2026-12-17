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
      reject(Error('Không đọc được định dạng này. Thử MP4 hoặc WebM tương thích trình duyệt.'))
    }
    const timer = setTimeout(fail, 12000)
    el.addEventListener(event, ok)
    el.addEventListener('error', fail)
  })
}
async function sheet(file, count) {
  const clip = file.type.startsWith('video/')
  if (!clip && !/^image\/(jpeg|png|webp|avif|heic|gif)$/.test(file.type))
    throw Error('Chọn ảnh hoặc video.')
  if (file.size > (clip ? 250 : 20) * 1024 ** 2)
    throw Error('Giới hạn 250 MB cho video và 20 MB cho ảnh.')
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
        throw Error('Video tối đa 10 phút.')
    } else {
      v.src = url
      await v.decode()
    }
    const w = clip ? v.videoWidth : v.naturalWidth,
      h = clip ? v.videoHeight : v.naturalHeight
    if (!w || !h) throw Error('Không đọc được kích thước ảnh.')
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
    throw Error('Không giải mã được âm thanh. Hãy bỏ chọn lời thoại.')
  })
  const n = Math.min(buffer.length, 1920000),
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
export function studio({ dialog, api, popup, state, apply, file }) {
  dialog(
    'Phân tích ảnh và video',
    `<div class="studio"><label class="drop">Chọn ảnh, Reel hoặc video<input id="sourceFile" type="file" accept="image/*,video/*"></label>
 <div class="row"><select id="goal" aria-label="Mục tiêu"><option value="ui">Thiết kế UI</option><option value="flow">Luồng tương tác</option><option value="summary">Tóm tắt nội dung</option></select><select id="frames" aria-label="Số khung hình"><option value="8">8 khung</option><option value="4">4 khung</option><option value="12">12 khung</option></select></div>
 <p id="fileStatus">Kéo thả tệp hoặc dán ảnh. Video tối đa 10 phút, 250 MB. Dùng tệp Reel đã tải về.</p><img id="sheet" hidden alt="Khung hình sẽ gửi cho AI">
 <label id="speech" hidden><input type="checkbox" id="audio"> Phân tích lời thoại · video tối đa 120 giây và 50 MB</label>
 <textarea id="goalText" maxlength="1200" rows="2" placeholder="Ví dụ · Tách từng màn hình và mô tả thao tác trên mobile"></textarea>
 <p>Chỉ gửi ảnh xem trước và âm thanh nếu đã chọn tới Workers AI khi bấm Phân tích. Có thể phát sinh phí. Không lưu tệp gốc lên máy chủ.</p>
 <button class="primary" id="inspect" disabled>Phân tích</button><p role="status" id="err"></p><pre id="report"></pre><button hidden id="useResult">Đưa vào prompt Agent</button><button hidden id="saveReport">Tải phân tích</button></div>`,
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
    speech = $('#speech')
  let media,
    version = 0,
    source
  async function prepare(f) {
    if (!f || inspect.dataset.running) return
    const seq = ++version
    source = f
    media = null
    inspect.disabled = true
    img.hidden = use.hidden = save.hidden = speech.hidden = true
    audio.checked = false
    result.textContent = err.textContent = ''
    status.textContent = 'Đang xử lý trên thiết bị…'
    try {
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
        (data.clip ? data.duration.toFixed(1) + ' giây · ' + data.n + ' khung mẫu' : 'Ảnh') +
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
    inspect.dataset.running = '1'
    inspect.disabled = input.disabled = frames.disabled = true
    use.hidden = save.hidden = true
    result.textContent = ''
    err.textContent = 'Đang phân tích…'
    try {
      const payload = { project: state.project, image: media.image, task: task.value, kind: goal.value }
      if (audio.checked) payload.audio = await wav(source)
      if (!inspect.isConnected || !popup.open) return
      const r = await api('media', payload)
      result.textContent = r.answer + (r.transcript ? '\n\nLời thoại\n' + r.transcript : '')
      err.textContent = 'Kiểm tra kết quả trước khi giao cho Agent.'
      use.hidden = save.hidden = false
      if (result.isConnected) result.scrollIntoView({ block: 'nearest' })
    } catch (e) {
      err.textContent = e.message
    } finally {
      delete inspect.dataset.running
      inspect.disabled = input.disabled = frames.disabled = false
    }
  }
  use.onclick = () => apply(result.textContent)
  save.onclick = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([result.textContent], { type: 'text/plain;charset=utf-8' }))
    a.download = 'orange-analysis.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 3000)
  }
  if (file) prepare(file)
}
