export function graph(paths, files) {
  const known = new Set(paths),
    edges = [],
    externals = new Set(),
    folders = new Map()
  for (const p of paths) {
    const dir = p.includes('/') ? p.split('/')[0] : '/'
    folders.set(dir, (folders.get(dir) || 0) + 1)
  }
  for (const [file, text] of Object.entries(files)) {
    if (!/\.(?:[cm]?[jt]sx?|vue|py|css)$/.test(file)) continue
    const imports = [
      ...text.matchAll(
        /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*|@import\s*)['"]([^'"]+)['"]/g,
      ),
    ].map((r) => r[1])
    if (file.endsWith('.py'))
      for (const m of text.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm))
        imports.push(m[1].replaceAll('.', '/'))
    for (const target of new Set(imports)) {
      const parts = target.startsWith('.') ? file.split('/').slice(0, -1) : []
      for (const name of target.split('/')) {
        if (name === '..') parts.pop()
        else if (name && name !== '.') parts.push(name)
      }
      const path = parts.join('/')
      const dest = ['', '.js', '.mjs', '.ts', '.jsx', '.tsx', '/index.ts', '/index.js', '.py']
        .map((x) => path + x)
        .find((x) => known.has(x))
      if (dest) edges.push([file, dest])
      else externals.add(target)
    }
  }
  return { edges, externals: [...externals], folders: [...folders] }
}
const fmt = (t) => (t ? new Date(t).toLocaleString('vi-VN') : '—')
const usd = (v) => (v == null ? '—' : '$' + Number(v).toFixed(5))
export function center(ctx, initial = 'home') {
  const { dialog, popup, api, state: s, escape: esc, apply, openFile, tools, toast } = ctx
  const sections = {
    home: ['Tổng quan', ''],
    map: ['Bản đồ mã', 'Tệp và quan hệ phụ thuộc'],
    prs: ['Pull requests', 'Diff, preview và CI'],
    test: ['Kiểm thử', 'Tạo unit test và sửa lỗi'],
    queue: ['Hàng đợi', 'Lập lịch review và theo dõi commit'],
    inbox: ['Thông báo', 'Sức khỏe, push và Telegram'],
    cost: ['Chi phí', 'Dự báo, chấm điểm model'],
    cloud: ['Cloudspace', 'Hạ tầng và thanh toán'],
    docs: ['Tài liệu', 'PDF, Excel, Figma và giọng nói'],
    memory: ['Cache và MCP', 'Dùng lại kết quả và kết nối'],
  }
  const need = () => {
    if (!s.project) throw Error('Chọn repo trong Projects trước.')
  }
  const git = (method, options = {}) =>
    api('github', { repo: s.repo, projectId: s.project, method, ...options })
  const add = (parent, tag, text = '', cls = '') => {
    const el = document.createElement(tag)
    el.className = cls
    el.textContent = text
    parent.append(el)
    return el
  }
  const button = (parent, label, action, cls = '') => {
    const btn = add(parent, 'button', label, cls)
    btn.onclick = async () => {
      if (btn.disabled) return
      btn.disabled = true
      const msg = popup.querySelector('#hubError')
      if (msg) msg.textContent = ''
      try {
        await action(btn)
      } catch (e) {
        if (msg?.isConnected) {
          msg.textContent = e.message
          msg.scrollIntoView({ block: 'nearest' })
        } else toast(e.message)
      } finally {
        btn.disabled = false
      }
    }
    return btn
  }
  function field(box, label, type = 'text', value = '') {
    const p = add(box, 'label', label),
      el = add(p, type === 'textarea' ? 'textarea' : 'input')
    if (type !== 'textarea') el.type = type
    if (type === 'checkbox') el.checked = !!value
    else el.value = value
    el.autocomplete = 'off'
    return el
  }
  const panel = (box, title, desc = '') => {
    const el = add(box, 'article', '', 'hubCard')
    add(el, 'b', title)
    if (desc) add(el, 'p', desc)
    return el
  }
  async function external(path, key, header, body = {}) {
    const token = key.value.trim()
    key.value = ''
    if (!token) throw Error('Thiếu token.')
    const r = await fetch('/api/' + path, {
      method: 'POST',
      headers: { 'X-Orange': '1', 'Content-Type': 'application/json', [header]: token },
      redirect: 'error',
      body: JSON.stringify(body),
    })
    const d = await r.json()
    if (!r.ok) throw Error(d.error || 'Không kết nối được.')
    return d
  }
  async function show(id) {
    dialog(
      id === 'home' ? 'Trung tâm điều hành' : sections[id][0],
      '<div id="hub"><div id="crumb"></div><div id="hubBody"></div><p id="hubError" role="alert"></p></div>',
    )
    const box = popup.querySelector('#hubBody'),
      crumb = popup.querySelector('#crumb')
    if (id !== 'home') button(crumb, '← Trung tâm', () => show('home'))
    add(crumb, 'small', s.repo || s.name)
    popup.scrollTop = 0
    if (id === 'home') {
      const grid = add(box, 'div', '', 'hubGrid')
      for (const [key, [title, hint]] of Object.entries(sections).slice(1)) {
        const btn = button(grid, title, () => show(key))
        const glyph = {
          map: 'GitBranch',
          prs: 'GitPullRequest',
          test: 'Check',
          queue: 'History',
          inbox: 'MessageSquare',
          cost: 'ChartNoAxesColumn',
          cloud: 'AppWindow',
          docs: 'FileText',
          memory: 'ScanSearch',
        }
        btn.insertAdjacentHTML('afterbegin', ctx.icon(glyph[key]))
        btn.dataset.section = key
        add(btn, 'small', hint)
      }
      const row = add(box, 'div', '', 'hubActions')
      button(row, 'Projects', tools.projects)
      button(row, 'Studio', tools.media)
      button(row, 'Deploy', tools.toolsPanel)
      return
    }
    if (id === 'map') {
      const render = () => {
        box.replaceChildren()
        const g = graph(s.paths, s.files)
        const f = panel(
          box,
          s.paths.length + ' tệp · ' + Object.keys(s.files).length + ' đã mở',
          g.folders.map((x) => x.join(' × ')).join('   ·   '),
        )
        add(f, 'p', 'Chỉ phân tích import tĩnh từ nội dung đã tải. Alias và import động có thể thiếu.')
        if (s.repo)
          button(f, 'Đọc thêm 8 tệp', async () => {
            const paths = s.paths
              .filter((x) => /\.(ts|js|tsx|jsx|py|mjs)$/.test(x) && !Object.hasOwn(s.files, x))
              .slice(0, 8)
            for (const path of paths) {
              const r = await git('file', { sha: s.sha, path })
              ctx.load(path, r.text)
            }
            render()
          })
        const graphBox = panel(
          box,
          'Phụ thuộc nội bộ',
          g.edges.length ? '' : 'Chưa thấy liên kết giữa các tệp đã mở.',
        )
        for (const [a, b] of g.edges.slice(0, 80)) {
          const row = add(graphBox, 'div', '', 'edge')
          for (const item of [a, b])
            button(row, item, () => {
              popup.close()
              return openFile(item)
            })
        }
        const meta = panel(
          box,
          'Thư viện và import chưa phân giải',
          g.externals.slice(0, 70).join(' · ') || '—',
        )
        button(meta, 'Soạn yêu cầu đánh giá', () =>
          apply(
            'Phân tích phạm vi ảnh hưởng, vòng phụ thuộc và test cần chạy cho các liên kết này.\n' +
              JSON.stringify(g.edges).slice(0, 3500),
          ),
        )
      }
      render()
    }
    if (id === 'prs') {
      need()
      const prs = await git('prs')
      if (!prs.length) add(box, 'p', 'Không có pull request đang mở.')
      for (const pr of prs) {
        const item = panel(
          box,
          '#' + pr.number + ' · ' + pr.title,
          (pr.draft ? 'Draft · ' : '') + pr.sha.slice(0, 8),
        )
        const ref = { number: pr.number, sha: pr.sha }
        button(item, 'Xem thay đổi', async () => {
          const data = await git('prInfo', ref)
          box.replaceChildren()
          button(box, '← Danh sách PR', () => show('prs'))
          const intro = panel(
            box,
            data.title,
            data.files.length +
              '/' +
              data.changed +
              ' tệp · ' +
              pr.sha.slice(0, 8) +
              ' · Diff tối đa 5.000 ký tự mỗi tệp',
          )
          const link = add(intro, 'a', 'Xem PR và log đầy đủ trên GitHub')
          link.href = 'https://github.com/' + s.repo + '/pull/' + pr.number + '/checks'
          link.target = '_blank'
          link.rel = 'noopener noreferrer'
          if (!data.checks.length) add(box, 'p', 'Chưa có CI hoặc thiếu quyền đọc Checks.')
          for (const c of data.checks) {
            const check = panel(box, c.name + ' · ' + c.state, c.summary)
            button(check, 'Log chú thích', async () => {
              const result = await git('annotations', { ...ref, check: c.id })
              add(check, 'pre', result.map((x) => x.join(' · ')).join('\n') || 'Không có chú thích.')
            })
          }
          for (const f of data.files) {
            const d = add(box, 'details')
            add(d, 'summary', f.name + ' · ' + f.changes)
            add(d, 'pre', f.patch || 'Xem diff đầy đủ trên GitHub.')
          }
          if (data.same)
            button(box, 'Build preview tại commit PR', async () => {
              const tree = await git('previewTree', ref)
              const paths = tree.paths
              if (!paths.includes('index.html')) throw Error('Preview cần index.html tại gốc.')
              const files = {}
              for (const path of paths.slice(0, 18)) {
                files[path] = (await git('file', { path, sha: pr.sha })).text
              }
              const r = await api('build', { files, tool: 'vite' })
              if (!r.html) throw Error(r.stdout || 'Không build được.')
              const frame = add(box, 'iframe')
              frame.setAttribute('sandbox', 'allow-scripts')
              frame.title = 'Preview #' + pr.number
              frame.srcdoc = r.html
              frame.scrollIntoView({ block: 'nearest' })
            })
          const phrase = 'APPROVE ' + pr.number + ' ' + pr.sha.slice(0, 8)
          const approve = panel(
            box,
            'Gửi review lên GitHub',
            'Chỉ duyệt, không merge. GitHub không cho tự duyệt PR của chính mình.',
          )
          const inp = field(approve, 'Nhập ' + phrase)
          const submit = button(approve, 'Gửi phê duyệt', async () => {
            await git('approve', { ...ref, confirm: inp.value })
            approve.replaceChildren()
            add(approve, 'b', 'Đã gửi phê duyệt.')
          })
          submit.disabled = true
          inp.oninput = () =>
            (submit.disabled =
              inp.value !== phrase ||
              data.draft ||
              !data.checks.length ||
              data.checks.some((c) => !['success', 'neutral', 'skipped'].includes(c.state)))
        })
      }
    }
    if (id === 'test') {
      need()
      const f = panel(
        box,
        'Auto + Agent',
        'Khi lệnh test thất bại, Agent có thể sửa một lần và chạy lại. Có thể tăng chi phí API.',
      )
      const repair = field(f, 'Tự sửa tối đa một lần', 'checkbox', s.repair)
      const cmd = field(f, 'Lệnh test trong sandbox', 'text', s.test || '')
      button(f, 'Lưu cấu hình cho tab', () => {
        s.repair = repair.checked
        s.test = cmd.value.trim().slice(0, 500)
        ctx.save()
        toast('Đã lưu')
      })
      const t = panel(
        box,
        'Unit test · ' + (s.focus || 'Chưa mở tệp'),
        'Chọn tệp JS, MJS hoặc CJS. Kiểm tra mã trước khi chạy.',
      )
      button(t, 'Tạo test bằng AI', async () => {
        const r = await api('unit', { repo: s.repo, project: s.project, focus: s.focus, files: s.files })
        const code = field(t, 'orange.test.mjs', 'textarea', r.code)
        button(t, 'Chạy thử trong sandbox', async () => {
          if (Object.hasOwn(s.files, 'orange.test.mjs')) throw Error('Tên tệp đã tồn tại.')
          const out = await api('terminal', {
            files: { ...s.files, 'orange.test.mjs': code.value },
            cmd: 'node --test orange.test.mjs',
          })
          add(t, 'pre', 'Exit ' + out.exit + '\n' + out.stdout)
        })
        button(t, 'Thêm vào workspace', () => {
          if (s.paths.includes('orange.test.mjs')) throw Error('Tên tệp đã tồn tại.')
          ctx.load('orange.test.mjs', code.value, true)
          popup.close()
          return openFile('orange.test.mjs')
        })
      })
    }
    if (id === 'queue') {
      need()
      const row = panel(
        box,
        'Review tự động · ' + s.name,
        'Đọc tối đa 6 tệp từ nhánh mặc định mới nhất. Lịch được xử lý mỗi 15 phút, có thể phát sinh phí. Không tự sửa hoặc phát hành.',
      )
      const paths = Object.keys(s.files).slice(0, 6)
      add(row, 'p', paths.join(' · ') || 'Mở tệp trước khi tạo lịch.')
      const task = field(
        row,
        'Prompt',
        'textarea',
        'Review các thay đổi, tìm nguy cơ hồi quy và đề xuất test. Nêu rõ tệp và giới hạn dữ liệu.',
      )
      const due = field(
        row,
        'Thời gian theo thiết bị',
        'datetime-local',
        new Date(Date.now() + 300000 - new Date().getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16),
      )
      const period = add(row, 'select')
      for (const [n, v] of [
        ['Một lần', 0],
        ['Hằng ngày', 86400000],
        ['Hằng tuần', 604800000],
      ])
        add(period, 'option', n).value = v
      const watch = field(row, 'Chỉ chạy lại khi SHA đổi', 'checkbox', true)
      button(
        row,
        'Tạo lịch',
        async () => {
          await api('plan', {
            project: s.project,
            due: new Date(due.value).getTime(),
            period: +period.value,
            watch: watch.checked,
            task: task.value,
            paths,
          })
          await show('queue')
        },
        'primary',
      )
      const data = await api('center')
      for (const x of data.plans.filter((p) => p.project === s.project)) {
        const el = panel(box, x.title, fmt(x.due) + ' · ' + x.state + ' · ' + (x.last || ''))
        if (x.job)
          button(el, 'Kết quả', async () => {
            const r = await api('job', { id: x.job })
            add(el, 'pre', r.result?.summary || r.result?.error || r.state)
          })
        button(el, 'Gỡ lịch', async () => {
          if (confirm('Gỡ lịch này? Tác vụ đã bắt đầu vẫn tiếp tục.')) {
            await api('plan', { project: s.project, remove: x.id })
            await show('queue')
          }
        })
      }
    }
    if (id === 'inbox') {
      const c = await api('center')
      const pref = panel(
        box,
        'Thông báo trên thiết bị',
        'Cài app vào màn hình chính nếu thiết bị yêu cầu. Push chỉ gửi tín hiệu chung, mỗi dịch vụ push lưu một thiết bị gần nhất.',
      )
      async function register(clear) {
        if (!navigator.serviceWorker || !window.PushManager)
          throw Error('Trình duyệt chưa hỗ trợ Web Push.')
        if (!clear && (await Notification.requestPermission()) !== 'granted')
          throw Error('Chưa cấp quyền thông báo.')
        await navigator.serviceWorker.register('/sw.js')
        const reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, reject) => setTimeout(() => reject(Error('Không khởi tạo được push.')), 7000)),
        ])
        let sub = await reg.pushManager.getSubscription()
        if (!sub && !clear) {
          const { pub } = await api('push', {})
          const data = Uint8Array.from(atob(pub.replaceAll('-', '+').replaceAll('_', '/')), (ch) =>
            ch.charCodeAt(0),
          )
          sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: data })
        }
        if (sub) {
          await api('push', { endpoint: sub.endpoint, clear })
          if (clear) await sub.unsubscribe()
        }
        add(pref, 'p', clear ? 'Đã tắt trên thiết bị này.' : 'Đã đăng ký push.')
      }
      button(pref, 'Bật push', () => register(false))
      button(pref, 'Tắt push', () => register(true))
      const tel = panel(
        box,
        'Telegram · ' + (c.telegram ? 'Đang bật' : 'Đang tắt'),
        'Nếu bật, bot gửi trạng thái, tên repo hoặc hostname tới chat đã chọn. Không gửi mã nguồn. Token lưu mã hóa.',
      )
      if (c.telegram)
        button(tel, 'Tắt Telegram', async () => {
          await api('telegram', { clear: true })
          await show('inbox')
        })
      else {
        const t = field(tel, 'Bot token', 'password'),
          ch = field(tel, 'Chat ID'),
          phrase = field(tel, 'Nhập BẬT TELEGRAM')
        button(tel, 'Cho phép gửi thông báo', async () => {
          const token = t.value.trim()
          t.value = ''
          await api('telegram', { token, chat: ch.value.trim(), confirm: phrase.value })
          await show('inbox')
        })
      }
      const health = panel(
        box,
        'Kiểm tra HTTP mỗi 15 phút',
        'Tối đa 30 app public được phát hành từ workspace này.',
      )
      if (!c.checks.length) add(health, 'p', 'Chưa có kết quả.')
      for (const item of c.checks)
        add(
          health,
          'p',
          item.host +
            ' · ' +
            (item.status || 'Timeout') +
            ' · ' +
            item.ms +
            ' ms · ' +
            fmt(item.updated),
        )
      const inbox = panel(box, 'Sự kiện gần đây', c.alerts.length ? '' : 'Chưa có sự kiện.')
      for (const item of c.alerts)
        add(inbox, 'p', fmt(item.created) + ' · ' + item.kind + ' · ' + item.note)
    }
    if (id === 'cost') {
      const d = await api('finance')
      const a = panel(
        box,
        'Chi phí AI tháng này · giờ Việt Nam',
        d.stats.priced +
          '/' +
          d.stats.n +
          ' lượt có giá. Dự báo tuyến tính theo ngày, chưa tính hạ tầng.',
      )
      add(a, 'strong', usd(d.stats.spent) + '  →  ' + usd(d.forecast))
      button(a, 'Ngân sách từng repo', tools.board)
      for (const m of d.models)
        panel(
          box,
          m.model + ' · ' + usd(m.spent),
          m.n + ' lượt · ' + m.ms + ' ms · ' + (m.quality ? m.quality + '/5' : 'Chưa có đánh giá'),
        )
      add(
        box,
        'p',
        'Tác vụ nền 24 giờ · Chi phí ước tính, có thể thiếu bước chưa trả usage. Chấm điểm model thực hiện.',
      )
      for (const item of d.tasks) {
        const row = panel(
          box,
          item.repo + ' · ' + item.state,
          fmt(item.created) + ' · ' + (item.model || '—') + ' · ' + usd(item.cost),
        )
        if (item.state === 'done')
          for (let i = 1; i <= 5; i++)
            button(
              row,
              i + '★',
              async () => {
                await api('rate', { id: item.id, rating: i })
                await show('cost')
              },
              i === item.rating ? 'primary' : '',
            )
      }
    }
    if (id === 'cloud') {
      const a = panel(
        box,
        'Cloudspace',
        'Token chỉ đọc được dùng cho lượt này. Mỗi dịch vụ hiển thị tối đa 100 mục, tùy quyền và phân trang API.',
      )
      button(a, 'Workers và Pages', tools.fleet)
      const key = field(a, 'Cloudflare API token', 'password'),
        out = add(box, 'div')
      button(
        a,
        'Tải tài nguyên và chi phí',
        async () => {
          const data = await external('cloud', key, 'X-Deploy-Token')
          out.replaceChildren()
          for (const group of data) {
            const card = panel(
              out,
              group.name + (group.total != null ? ' · ' + group.total : ''),
              group.error || '',
            )
            if (group.items?.length) add(card, 'pre', group.items.join('\n'))
          }
        },
        'primary',
      )
    }
    if (id === 'docs') {
      const audio = panel(
        box,
        'Nhập bằng giọng nói',
        'Trình duyệt có thể gửi âm thanh đến dịch vụ nhận dạng. Kiểm tra nội dung trước khi gửi.',
      )
      const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
      const doc = panel(
        box,
        'Đọc tài liệu',
        'Gửi PDF, DOCX, XLSX hoặc CSV tối đa 8 MB cho Worker để trích văn bản. Chỉ đưa phần đã chọn vào prompt.',
      )
      const file = field(doc, 'Chọn tệp', 'file')
      file.accept = '.pdf,.docx,.xlsx,.csv'
      const design = panel(
        box,
        'Figma',
        'Lấy cấu trúc, kích thước, màu và font. Tối đa 100 node, sâu 3 cấp.',
      )
      const url = field(design, 'Link file hoặc frame'),
        key = field(design, 'Figma token', 'password')
      const text = field(box, 'Nội dung có thể sửa', 'textarea')
      const set = (textValue) => {
        text.value = textValue
        text.focus()
      }
      if (Speech)
        button(audio, 'Bắt đầu đọc', () => {
          const rec = new Speech()
          rec.lang = 'vi-VN'
          rec.onresult = (e) => {
            if (text.isConnected && popup.open) set(text.value + ' ' + e.results[0][0].transcript)
          }
          rec.onerror = () => add(audio, 'p', 'Không nhận được giọng nói.')
          rec.start()
          popup.addEventListener('close', () => rec.abort(), { once: true })
        })
      else add(audio, 'p', 'Trình duyệt chưa hỗ trợ. Dùng nút đọc chính tả trên bàn phím.')
      button(doc, 'Trích văn bản', async () => {
        const f = file.files[0]
        if (!f || f.size > 8000000) throw Error('Chọn tệp tối đa 8 MB.')
        const r = await fetch('/api/document', {
          method: 'POST',
          headers: { 'X-Orange': '1', 'X-Document': f.name.split('.').pop().toLowerCase() },
          redirect: 'error',
          body: f,
        })
        const d = await r.json()
        if (!r.ok) throw Error(d.error)
        set(d.text)
        if (d.truncated) add(doc, 'p', 'Đã giới hạn 16.000 ký tự.')
      })
      button(design, 'Đọc thiết kế', async () =>
        set((await external('figma', key, 'X-Figma-Token', { url: url.value })).text),
      )
      button(
        box,
        'Thêm vào prompt',
        () => apply(text.value.slice(text.selectionStart, text.selectionEnd) || text.value),
        'primary',
      )
    }
    if (id === 'memory') {
      const cache = panel(
        box,
        'Cache theo project',
        'Trong Hỏi + Auto, khi bật, câu hỏi đầu tiên của chat mới được lưu 1 giờ theo repo, commit, tệp, tiêu điểm và ghi chú. Chỉ dùng lại tự động khi khớp chính xác. Tìm câu tương tự dùng embedding, có thể phát sinh phí.',
      )
      const opt = field(cache, 'Bật cache cho tab', 'checkbox', s.cache)
      opt.onchange = () => {
        s.cache = opt.checked
        ctx.save()
      }
      const task = field(cache, 'Câu hỏi', 'textarea', document.querySelector('#task').value)
      button(cache, 'Tìm câu trả lời tương tự', async () => {
        need()
        const rows = await api('similar', {
          task: task.value.trim(),
          files: ctx.context(s.files, s.focus, task.value.trim()),
          focus: s.focus,
          project: s.project,
          repo: s.repo,
          sha: s.sha,
        })
        if (!rows.length) add(cache, 'p', 'Không có kết quả cùng ngữ cảnh.')
        for (const r of rows) {
          const x = panel(cache, r.task, 'Độ tương đồng ' + Math.round(r.score * 100) + '%')
          add(x, 'pre', r.answer)
          button(x, 'Dùng làm tham khảo', () => apply(r.answer))
        }
      })
      const m = panel(
        box,
        'MCP · Chỉ đọc',
        'Kết nối qua Cloudflare Access với định danh chủ workspace. Hỗ trợ POST JSON-RPC, initialize, tools/list và tools/call. Không có quyền ghi.',
      )
      add(m, 'pre', location.origin + '/mcp\nprojects · project_summary')
    }
  }
  return show(initial)
}
