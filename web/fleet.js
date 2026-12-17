export function fleetDialog(dialog, popup) {
  dialog(
    'Cloudspace · Workers và Pages',
    `<label>Cloudflare API token<input type="password" autocomplete="off" id="cloudKey"></label><p>Quyền đọc Workers Scripts và Pages để xem danh sách. Rollback cần quyền Edit của dịch vụ tương ứng. Khóa chỉ dùng trong cửa sổ này.</p><button class="primary" id="inventory">Tải danh sách</button>
 <p id="cloudStatus" role="status"></p><input id="cloudSearch" type="search" placeholder="Tìm ứng dụng…" hidden><div id="cloudList"></div>`,
  )
  const $ = (s) => popup.querySelector(s),
    key = $('#cloudKey'),
    btn = $('#inventory'),
    status = $('#cloudStatus'),
    box = $('#cloudList'),
    search = $('#cloudSearch')
  function element(parent, tag, text) {
    const el = document.createElement(tag)
    el.textContent = text
    parent.append(el)
    return el
  }
  let items = []
  async function run(button, body, render) {
    if (!key.value.trim()) {
      status.textContent = 'Nhập token trước khi tiếp tục.'
      return
    }
    button.disabled = true
    status.textContent = 'Đang kết nối Cloudflare…'
    try {
      const r = await fetch('/api/fleet', {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Orange': '1',
          'X-Deploy-Token': key.value.trim(),
        },
        body: JSON.stringify(body),
      })
      const data = await r.json()
      if (!r.ok) throw Error(data.error || 'Không tải được ứng dụng.')
      if (!box.isConnected || !popup.open) return
      status.textContent = ''
      render(data)
    } catch (e) {
      status.textContent =
        e.message + (body.op === 'rollback' ? ' Kiểm tra lại lịch sử trước khi thử lại.' : '')
    } finally {
      button.disabled = false
    }
  }
  function history(item, button) {
    const { kind, name } = item
    run(button, { op: 'history', kind, name }, (d) => {
      box.replaceChildren()
      search.hidden = true
      element(box, 'button', '← Danh sách').onclick = draw
      element(box, 'h3', name)
      element(box, 'p', 'Đang phục vụ · ' + d.active)
      if (!d.versions.length) element(box, 'p', 'Không có bản ổn định cũ để khôi phục.')
      if (['orange-code', 'orange-code-stage'].includes(name) && kind === 'worker') {
        element(box, 'p', 'Orange Code chỉ cho xem phiên bản của chính mình.')
        return
      }
      const chooser = element(box, 'div', ''),
        detail = element(box, 'div', '')
      for (const ver of d.versions) {
        const choose = element(
          chooser,
          'button',
          ver.id.slice(0, 8) + ' · ' + new Date(ver.at).toLocaleString('vi-VN'),
        )
        choose.onclick = () => {
          detail.replaceChildren()
          const phrase = 'ROLLBACK ' + name + ' ' + ver.id.slice(0, 8)
          element(
            detail,
            'p',
            'Đổi 100% traffic production sang ' +
              ver.id +
              '. Thao tác không khôi phục dữ liệu. Kiểm tra tương thích schema và binding trước khi xác nhận.',
          )
          const input = element(element(detail, 'label', 'Nhập ' + phrase), 'input', '')
          input.autocomplete = 'off'
          const submit = element(detail, 'button', 'Xác nhận rollback production')
          submit.disabled = true
          submit.className = 'danger'
          input.oninput = () => (submit.disabled = input.value !== phrase)
          submit.onclick = () => {
            if (input.value !== phrase) return
            input.value = ''
            detail.replaceChildren()
            run(
              submit,
              { op: 'rollback', kind, name, from: d.active, to: ver.id, confirm: phrase },
              (r) => {
                box.replaceChildren()
                element(
                  box,
                  'p',
                  r.verified
                    ? 'Đã xác minh phiên bản ' + r.active
                    : 'Đã gửi yêu cầu. Hãy tải lại lịch sử để xác nhận.',
                )
                element(box, 'button', 'Danh sách').onclick = draw
              },
            )
          }
          input.focus()
        }
      }
    })
  }
  function draw() {
    box.replaceChildren()
    search.hidden = false
    for (const item of items.filter((x) =>
      (x.kind + ' ' + x.name).toLowerCase().includes(search.value.trim().toLowerCase()),
    )) {
      const card = element(box, 'article', '')
      card.className = 'meter'
      element(card, 'b', item.name)
      element(
        card,
        'p',
        (item.kind === 'worker' ? 'Worker' : 'Pages') +
          (item.updated ? ' · ' + new Date(item.updated).toLocaleString('vi-VN') : ''),
      )
      const button = element(card, 'button', 'Lịch sử triển khai')
      button.onclick = () => history(item, button)
    }
  }
  search.oninput = draw
  btn.onclick = () =>
    run(btn, { op: 'list' }, (r) => {
      items = r.items
      status.textContent =
        items.length + ' ứng dụng' + (r.errors.length ? ' · Không đọc được ' + r.errors.join(', ') : '')
      draw()
    })
}
