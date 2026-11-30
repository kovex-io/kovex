const root = document.getElementById('app')

async function api(path, options = {}) {
  const csrf = await (await fetch('/api/csrf')).json()
  return fetch(path, { ...options, headers: { 'x-csrf-token': csrf.token, ...options.headers } })
}

async function render() {
  const me = await fetch('/api/me')
  root.innerHTML = me.ok
    ? '<p>Signed in. <button id="out">Log out</button></p>'
    : '<form id="in"><input name="name" placeholder="Your name" required><button>Log in</button></form>'
  document.getElementById('out')?.addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }); render() })
  document.getElementById('in')?.addEventListener('submit', async (event) => {
    event.preventDefault()
    await api('/api/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(new FormData(event.target)) })
    render()
  })
}

render()
