export function fleetDialog(dialog, popup) {
  dialog(
    'Cloudflare · Workers and Pages',
    `<label>Cloudflare API token<input type="password" autocomplete="off" id="cloudKey"></label><label>Account ID (optional)<input id="fleetAccount" placeholder="Workspace account by default" autocomplete="off" maxlength="32"></label><p>Other accounts are read-only. List apps with Workers Scripts and Pages read permissions. Rollback requires write access.</p><button class="primary" id="inventory">Load list</button>
 <p id="cloudStatus" role="status"></p><input id="cloudSearch" type="search" placeholder="Find apps…" hidden><div id="cloudList"></div>`,
  )
  const $ = (s) => popup.querySelector(s),
    key = $('#cloudKey'),
    account = $('#fleetAccount'),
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
  let items = [],
    readOnly = false
  function clear() {
    items = []
    box.replaceChildren()
    status.textContent = ''
    search.hidden = true
    search.value = ''
  }
  account.oninput = key.oninput = clear
  async function run(button, body, render) {
    if (!key.value.trim()) {
      status.textContent = 'Enter a token first.'
      return
    }
    if (body.op === 'list') clear()
    key.disabled = account.disabled = button.disabled = true
    status.textContent = 'Connecting to Cloudflare…'
    try {
      const r = await fetch('/api/fleet', {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Orange': '1',
          'X-Deploy-Token': key.value.trim().replace(/^Bearer\s+/i, ''),
        },
        body: JSON.stringify({ ...body, account: account.value.trim() }),
      })
      const data = await r.json()
      if (!r.ok) throw Error(data.error || 'Could not load apps.')
      if (!box.isConnected || !popup.open) return
      status.textContent = ''
      render(data)
    } catch (e) {
      status.textContent = e.message + (body.op === 'rollback' ? ' Check history before retrying.' : '')
    } finally {
      key.disabled = account.disabled = button.disabled = false
    }
  }
  function history(item, button) {
    const { kind, name } = item
    run(button, { op: 'history', kind, name }, (d) => {
      box.replaceChildren()
      search.hidden = true
      element(box, 'button', '← List').onclick = draw
      element(box, 'h3', name)
      element(box, 'p', 'Serving · ' + d.active)
      if (!d.versions.length) element(box, 'p', 'No previous stable release.')
      if (['orange-code', 'orange-code-stage'].includes(name) && kind === 'worker') {
        element(box, 'p', 'Orange Code can only display its own versions.')
        return
      }
      const chooser = element(box, 'div', ''),
        detail = element(box, 'div', '')
      for (const ver of d.versions) {
        const choose = element(
          chooser,
          'button',
          ver.id.slice(0, 8) + ' · ' + new Date(ver.at).toLocaleString('en-US'),
        )
        choose.onclick = () => {
          detail.replaceChildren()
          const phrase = 'ROLLBACK ' + name + ' ' + ver.id.slice(0, 8)
          element(
            detail,
            'p',
            'Route all production traffic to ' +
              ver.id +
              '. Data is unchanged. Check schema and binding compatibility first.',
          )
          const input = element(element(detail, 'label', 'Enter ' + phrase), 'input', '')
          input.autocomplete = 'off'
          const submit = element(detail, 'button', 'Confirm production rollback')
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
                    ? 'Verified version ' + r.active
                    : 'Request sent. Reload history to confirm.',
                )
                element(box, 'button', 'List').onclick = draw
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
          (item.updated ? ' · ' + new Date(item.updated).toLocaleString('en-US') : ''),
      )
      if (readOnly) continue
      const button = element(card, 'button', 'Deployment history')
      button.onclick = () => history(item, button)
    }
  }
  search.oninput = draw
  btn.onclick = () =>
    run(btn, { op: 'list' }, (r) => {
      readOnly = !!r.readOnly
      items = r.items
      status.textContent =
        (items.length || !r.errors.length ? items.length + ' apps' : 'Could not load apps') +
        (r.errors.length ? ' · ' + r.errors.join(' · ') : '')
      draw()
    })
}
