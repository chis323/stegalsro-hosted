// Browser-side API layer: gives the page a small database + sign-in, backed by server.js
(() => {
  const J = async (u, o = {}) => {
    const r = await fetch(u, { credentials: 'same-origin', ...o, headers: { 'Content-Type': 'application/json', ...(o.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'Request failed'), { code: r.status });
    return j;
  };
  let ME = null;
  const ready = J('/api/me').then(r => { ME = r.user; window.STEG_USER = ME; }).catch(() => {});
  const snap = (id, d) => ({ id, exists: d !== undefined, data: () => d });
  const mk = rows => { const docs = rows.map(x => snap(x.id, x.data)); return { docs, size: docs.length, empty: !docs.length }; };
  const ticks = new Set(), bump = () => ticks.forEach(t => t());
  const poll = (fn, next, err) => {
    let last, dead = false;
    const tick = async () => { if (dead) return; try { const r = await fn(), s = JSON.stringify(r); if (s !== last) { last = s; next(r); } } catch (e) { err && err({ code: 'unavailable', message: e.message }); } };
    ticks.add(tick); tick(); const t = setInterval(tick, 4000);
    return () => { dead = true; clearInterval(t); ticks.delete(tick); };
  };
  const doc = p => {
    const i = p.lastIndexOf('/'), id = p.slice(i + 1), q = '/api/d?path=' + encodeURIComponent(p);
    const read = async () => { const r = await J(q); return r.exists ? r.data : undefined; };
    const write = method => async d => { await J(q, { method, body: JSON.stringify(d) }); bump(); };
    return { id, path: p, get: async () => snap(id, await read()), set: write('PUT'), update: write('PATCH'),
      delete: async () => { await J(q, { method: 'DELETE' }); bump(); },
      onSnapshot: (n, e) => poll(async () => (await read()) ?? null, r => n(snap(id, r === null ? undefined : r)), e) };
  };
  const col = p => {
    const q = '/api/c?path=' + encodeURIComponent(p);
    return { id: p.split('/').pop(), path: p, doc: i => doc(p + '/' + i), get: async () => mk(await J(q)), onSnapshot: (n, e) => poll(() => J(q), r => n(mk(r)), e) };
  };
  window.claude = { use: async name => {
    await ready;
    if (name === 'db') return { collection: col, doc };
    if (name === 'user') return ME ? { isOwner: async () => !!ME.admin, canEdit: async () => !!ME.admin, id: async () => ME.id } : null;
    if (name === 'assets') return ME && ME.admin ? { upload: async f => {
      const r = await fetch('/api/upload', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': f.type }, body: f });
      const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; } } : null;
    return null;
  } };

  // ---- sign in / register dialog ----
  const $ = id => document.getElementById(id), lk = 'background:none;border:0;text-decoration:underline;padding:0;color:inherit';
  window.openAuth = (mode = 'login') => {
    const reg = mode === 'register', m = $('modal');
    m.innerHTML = `<div class="form" role="dialog" aria-modal="true" aria-labelledby="auth-title"><button type="button" class="auth-close" data-auth="close" aria-label="Închide"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button><h2 id="auth-title" style="font-size:22px;padding-right:34px">${reg ? 'Creează-ți un cont' : 'Autentificare'}</h2>
      ${reg ? '<div class="row2 auth-name-row"><label>Nume<input id="u-family" autocomplete="family-name" required></label><label>Prenume<input id="u-given" autocomplete="given-name" required></label></div>' : ''}
      <label>Adresă de e-mail<input id="u-email" type="email" autocomplete="email"></label>
      <label>Parolă${reg ? ' (minimum 8 caractere)' : ''}<div class="password-field"><input id="u-pass" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}"><button type="button" class="eye-toggle" data-eye-toggle aria-label="Arată parola"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"></path><path d="M10.6 5.2A10.7 10.7 0 0 1 12 5c6.3 0 10 7 10 7a14 14 0 0 1-3.1 3.8M6.2 6.3C3.5 8.1 2 12 2 12s3.7 7 10 7a10.7 10.7 0 0 0 3.6-.6"></path><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path></svg></button></div></label>
      <small id="u-err" style="color:#b3261e"></small>
      <button class="btn" data-auth="${reg ? 'register' : 'login'}">${reg ? 'Înregistrează-te' : 'Autentificare'}</button>
      <small>${reg ? 'Ai deja un cont?' : 'Ești nou aici?'} <button type="button" style="${lk}" data-auth="${reg ? 'show-login' : 'show-register'}">${reg ? 'Autentificare' : 'Creează un cont'}</button></small></div>`;
    m.classList.add('open');
    m.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') m.querySelector('.btn').click(); }));
  };
  document.addEventListener('click', async e => {
    const eye = e.target.closest('[data-eye-toggle]'); if (eye) { const i = eye.parentElement.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; const open = i.type === 'text'; eye.classList.toggle('is-open', open); eye.setAttribute('aria-label', open ? 'Ascunde parola' : 'Arată parola'); eye.innerHTML = open ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"></path><path d="M10.6 5.2A10.7 10.7 0 0 1 12 5c6.3 0 10 7 10 7a14 14 0 0 1-3.1 3.8M6.2 6.3C3.5 8.1 2 12 2 12s3.7 7 10 7a10.7 10.7 0 0 0 3.6-.6"></path><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path></svg>'; return; }
    const b = e.target.closest('[data-auth]'); if (!b) return; const a = b.dataset.auth;
    if (a === 'open' || a === 'show-login') openAuth('login');
    else if (a === 'show-register') openAuth('register');
    else if (a === 'close') $('modal').classList.remove('open');
    else if (a === 'logout') { await J('/api/logout', { method: 'POST', body: '{}' }); location.reload(); }
    else { const v = i => ($(i) || {}).value || '', first = v('u-family').trim(), last = v('u-given').trim();
      if (a === 'register' && (!first || !last)) { $('u-err').textContent = 'Completează numele și prenumele.'; return; }
      try { await J('/api/' + a, { method: 'POST', body: JSON.stringify({ familyName:first,givenName:last,name: a === 'register' ? `${first} ${last}` : '', email: v('u-email'), password: v('u-pass') }) }); location.reload(); }
      catch (x) { $('u-err').textContent = ({'Invalid email or password':'E-mail sau parolă incorectă.','That email is already registered.':'Această adresă de e-mail este deja înregistrată.','Password must be at least 8 characters.':'Parola trebuie să aibă cel puțin 8 caractere.','Enter a valid email.':'Introdu o adresă de e-mail validă.','Please enter your name.':'Introdu numele tău.','Too many attempts. Try again in a minute.':'Prea multe încercări. Încearcă din nou peste un minut.'})[x.message] || 'Autentificarea nu a reușit. Verifică datele și încearcă din nou.'; } }
  });
})();
