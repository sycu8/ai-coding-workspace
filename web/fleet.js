export function fleetDialog(dialog, popup, info = {}) {
  dialog(
    'Cloudflare · Workers and Pages',
    `<label>Cloudflare API token<input type="password" autocomplete="off" id="cloudKey"></label><label>Account ID (optional)<input id="fleetAccount" placeholder="Detect from token" autocomplete="off" maxlength="32"></label><label hidden id="accountChoices">Choose an account<select id="accountPick"></select></label>
 <label><input type="checkbox" id="rememberCloud"> Encrypt and save for future reads</label>
 <p id="savedCloud"></p><button id="forgetCloud" hidden>Remove saved token</button><p>Other accounts are read-only. List apps with Workers Scripts and Pages read permissions. Rollback requires write access.</p><button class="primary" id="inventory">Load list</button>
 <p id="cloudStatus" role="status"></p><input id="cloudSearch" type="search" placeholder="Find apps…" hidden><div id="cloudList"></div>`,
  )
  const $ = (s) => popup.querySelector(s),
    key = $('#cloudKey'),
    account = $('#fleetAccount'),
    remember = $('#rememberCloud'),
    forget = $('#forgetCloud'),
    pick = $('#accountPick'),
    choices = $('#accountChoices'),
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
  function savedState() {
    forget.hidden = !info.cloudSaved
    $('#savedCloud').textContent = info.cloudSaved
      ? 'Saved token available. Leave token blank to reuse it. Saving again replaces it.'
      : 'Saving is optional. Rollback requires a freshly entered token.'
  }
  savedState()
  account.oninput = () => {
    clear()
    choices.hidden = true
  }
  key.oninput = () => {
    clear()
    choices.hidden = true
    account.value = ''
  }
  pick.onchange = () => {
    account.value = pick.value
    clear()
    if (pick.value) btn.click()
  }
  forget.onclick = () =>
    run(forget, { op: 'forget' }, () => {
      clear()
      info.cloudSaved = false
      key.value = account.value = ''
      remember.checked = false
      choices.hidden = true
      savedState()
      status.textContent = 'Saved token removed.'
    })
  async function run(button, body, render) {
    if (btn.disabled) return
    const token = key.value.trim().replace(/^Bearer\s+/i, '')
    if (!token && body.op !== 'forget' && (!info.cloudSaved || body.op === 'rollback')) {
      status.textContent = 'Enter a token first.'
      return
    }
    if (body.op === 'list') clear()
    key.disabled =
      account.disabled =
      forget.disabled =
      remember.disabled =
      pick.disabled =
      btn.disabled =
      button.disabled =
        true
    status.textContent = 'Connecting to Cloudflare…'
    try {
      const r = await fetch('/api/fleet', {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Orange': '1',
          ...(token && body.op !== 'forget' ? { 'X-Deploy-Token': token } : {}),
        },
        body: JSON.stringify({
          ...body,
          account: account.value.trim(),
          useSaved: !token && !!info.cloudSaved,
          save: remember.checked && !!token,
        }),
      })
      const data = await r.json()
      if (!r.ok) throw Error(data.error || 'Could not load apps.')
      if (!box.isConnected || !popup.open) return
      status.textContent = ''
      render(data)
    } catch (e) {
      status.textContent = e.message + (body.op === 'rollback' ? ' Check history before retrying.' : '')
    } finally {
      key.disabled =
        account.disabled =
        forget.disabled =
        remember.disabled =
        pick.disabled =
        btn.disabled =
        button.disabled =
          false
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
      if (!key.value.trim()) {
        element(box, 'p', 'Enter a fresh token and reload the list to roll back.')
        return
      }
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
      if (r.accounts) {
        pick.replaceChildren(new Option('Select an account', ''))
        for (const a of r.accounts) pick.add(new Option(a.name + ' · ' + a.id.slice(-6), a.id))
        choices.hidden = false
        status.textContent = r.notice || 'Select the account to load.'
        return
      }
      if (r.account) account.value = r.account
      if (r.saved) {
        info.cloudSaved = true
        key.value = ''
        remember.checked = false
        savedState()
      }
      readOnly = !!r.readOnly
      items = r.items
      status.textContent =
        (r.notice ? r.notice + ' ' : '') +
        (items.length || !r.errors.length ? items.length + ' apps' : 'Could not load apps') +
        (r.errors.length ? ' · ' + r.errors.join(' · ') : '')
      draw()
    })
}
