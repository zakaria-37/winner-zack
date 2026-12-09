// Winner-Zack — application mobile (PWA)
const $ = s => document.querySelector(s);
const view = $('#view');
const state = { tab: 'feed', sort: 'score', niche: '', search: '', niches: [], key: localStorage.getItem('wz-key') || '' };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => (n == null ? '—' : Number(n).toLocaleString('fr-FR'));
const toast = msg => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => (t.hidden = true), 2600); };

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', 'x-app-key': state.key, ...(opts.headers || {}) } });
  if (res.status === 401) { showLogin(); throw new Error('auth'); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.json();
}

// ---------- Vidéos : YouTube / TikTok intégrés ----------
function videoEmbed(url) {
  if (!url) return null;
  let m = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/);
  if (m) return { src: `https://www.youtube.com/embed/${m[1]}?playsinline=1&rel=0`, vertical: /shorts/.test(url) };
  m = url.match(/tiktok\.com\/.*\/video\/(\d+)/);
  if (m) return { src: `https://www.tiktok.com/embed/v2/${m[1]}`, vertical: true };
  if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) return { src: url, file: true };
  return null;
}

const PLATFORM_LABEL = { amazon: 'Amazon', aliexpress: 'AliExpress', alibaba: 'Alibaba', walmart: 'Walmart', temu: 'Temu', shein: 'Shein', tiktok: 'TikTok', newegg: 'Newegg', target: 'Target', '1688': '1688', autre: 'Web' };
const LINK_LABEL = { fiche: 'Fiche produit', revendeur: 'Revendeur', recherche: 'Page de recherche' };

// ---------- Carte produit ----------
function card(p) {
  const up = p.trend > 0.05;
  return `<article class="card" data-id="${p.id}">
    <div class="card-media" data-open="${p.id}">
      ${p.image_url ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(p.image_url)}" alt="" onerror="this.remove()">` : ''}
      <div class="placeholder" ${p.image_url ? 'style="z-index:-1"' : ''}>👜</div>
      <span class="score">${Math.round(p.score)}</span>
      <div class="badges">
        ${up ? `<span class="badge up">↑ ${Math.round(p.trend * 100)} %</span>` : ''}
        ${p.video_url ? '<span class="badge video">▶ Vidéo</span>' : ''}
        <span class="badge">${esc(PLATFORM_LABEL[p.platform] || p.platform)}</span>
      </div>
    </div>
    <div class="card-body" data-open="${p.id}">
      <h3>${esc(p.name)}</h3>
      <p class="proof">📈 ${esc(p.sales_proof)}</p>
      <div class="prices">
        ${p.price ? `<span class="price">Vu à <b>${esc(p.price)}</b></span>` : ''}
        ${p.price_da ? `<span class="price">Détail <b>${fmt(p.price_da)} DA</b></span>` : ''}
        ${p.wholesale_da ? `<span class="price">Gros <b>${fmt(p.wholesale_da)} DA</b></span>` : ''}
      </div>
    </div>
    <div class="card-actions">
      <button class="btn follow ${p.followed ? 'on' : ''}" data-follow="${p.id}">${p.followed ? '★ Suivi' : '☆ Suivre'}</button>
      <a class="btn" href="${esc(p.url)}" target="_blank" rel="noopener">🔗 Lien</a>
      <button class="btn" data-open="${p.id}">Détails</button>
    </div>
  </article>`;
}

function installHint() {
  const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (standalone || localStorage.getItem('wz-hint') === 'x') return '';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return `<div class="install"><span>📲</span><span>${ios
    ? 'Installez l’app : dans Safari, touchez <b>Partager</b> ⬆️ puis <b>Sur l’écran d’accueil</b>.'
    : 'Installez l’app depuis le menu du navigateur : <b>Ajouter à l’écran d’accueil</b>.'}</span><button data-hint aria-label="Fermer">✕</button></div>`;
}

// ---------- Onglet Winners / Suivis ----------
async function renderFeed(followedOnly = false) {
  const sorts = [['score', '🏆 Score'], ['trend', '↑ En hausse'], ['new', '✨ Nouveaux'], ['sales', '📈 Ventes']];
  view.innerHTML = `${followedOnly ? '' : installHint()}
    <input class="search" id="q" type="search" placeholder="Chercher : sling, maman, chaussures…" value="${esc(state.search)}">
    <div class="chips">${sorts.map(([k, l]) => `<button class="chip ${state.sort === k ? 'active' : ''}" data-sort="${k}">${l}</button>`).join('')}</div>
    <div class="chips"><button class="chip ${!state.niche ? 'active' : ''}" data-niche="">Toutes les niches</button>
      ${state.niches.filter(n => n.count > 0).map(n => `<button class="chip ${state.niche === n.name ? 'active' : ''}" data-niche="${esc(n.name)}">${n.followed ? '★ ' : ''}${esc(short(n.name))}</button>`).join('')}</div>
    <div class="grid" id="list"><div class="skeleton"></div><div class="skeleton"></div></div>`;
  state.offset = 0;
  state.followedOnly = followedOnly;
  try {
    const rows = await fetchPage();
    $('#list').innerHTML = rows.length ? rows.map(card).join('') : `<div class="empty"><b>${followedOnly ? 'Aucun produit suivi' : 'Aucun produit'}</b>${followedOnly ? 'Touchez « ☆ Suivre » sur un produit : l’app cherchera plus de produits dans sa niche.' : 'Lancez une recherche dans l’onglet Recherche.'}</div>`;
    moreButton(rows.length);
  } catch (e) { if (e.message !== 'auth') $('#list').innerHTML = `<div class="empty"><b>Hors ligne</b>${esc(e.message)}</div>`; }
}
const PAGE = 60;
async function fetchPage() {
  const params = new URLSearchParams({ sort: state.sort, limit: PAGE, offset: state.offset });
  if (state.niche) params.set('niche', state.niche);
  if (state.search) params.set('search', state.search);
  if (state.followedOnly) params.set('followed', '1');
  const rows = await api('/api/products?' + params);
  state.offset += rows.length;
  return rows;
}
function moreButton(lastCount) {
  $('#more')?.remove();
  if (lastCount < PAGE) return;
  $('#list').insertAdjacentHTML('afterend', `<button class="btn block" id="more" style="margin:14px 0">Voir plus de produits (${state.offset} affichés)</button>`);
}
async function loadMore() {
  const btn = $('#more');
  if (btn) { btn.disabled = true; btn.textContent = 'Chargement…'; }
  try {
    const rows = await fetchPage();
    $('#list').insertAdjacentHTML('beforeend', rows.map(card).join(''));
    moreButton(rows.length);
  } catch (e) { toast(e.message); if (btn) btn.disabled = false; }
}
const short = s => (s.length > 34 ? s.slice(0, 32) + '…' : s);

// ---------- Fiche produit ----------
function sparkline(hist) {
  if (!hist || hist.length < 2) return '<p class="muted">L’historique se remplit à chaque nouvelle veille.</p>';
  const vals = hist.map(h => h.sales_count || 0);
  const max = Math.max(...vals, 1), min = Math.min(...vals);
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * 300},${55 - ((v - min) / (max - min || 1)) * 50}`).join(' ');
  return `<svg class="spark" viewBox="0 0 300 60" preserveAspectRatio="none"><polyline fill="none" stroke="#e8ba40" stroke-width="2.5" points="${pts}"/></svg>
    <p class="muted">${hist.length} observations · de ${fmt(vals[0])} à ${fmt(vals[vals.length - 1])} ventes estimées</p>`;
}

async function openProduct(id) {
  const body = $('#sheetBody');
  body.innerHTML = '<div class="detail-pad"><div class="skeleton" style="height:260px"></div></div>';
  $('#sheet').hidden = false;
  document.body.style.overflow = 'hidden';
  const p = await api('/api/products/' + id);
  const v = videoEmbed(p.video_url);
  body.innerHTML = `
    ${p.image_url ? `<div class="detail-media"><img referrerpolicy="no-referrer" src="${esc(p.image_url)}" alt="" onerror="this.parentNode.remove()"></div>` : ''}
    <div class="detail-pad">
      <span class="badge" style="background:var(--gold);color:var(--gold-ink)">Score ${Math.round(p.score)}</span>
      <span class="badge">${esc(PLATFORM_LABEL[p.platform] || p.platform)}</span>
      <span class="badge">${esc(LINK_LABEL[p.link_kind] || '')}</span>
      <h2>${esc(p.name)}</h2>
      <p class="proof">📈 ${esc(p.sales_proof)}</p>

      <div class="actions-row">
        <button class="btn follow ${p.followed ? 'on' : ''}" data-follow="${p.id}">${p.followed ? '★ Suivi' : '☆ Suivre ce produit'}</button>
        <a class="btn primary" href="${esc(p.url)}" target="_blank" rel="noopener">🔗 Ouvrir la fiche</a>
      </div>
      ${p.link_kind === 'recherche' ? '<p class="warn">Ce lien est une page de recherche, pas une fiche produit directe.</p>' : ''}

      ${v ? (v.file
        ? `<div class="video-wrap"><video src="${esc(v.src)}" controls playsinline></video></div>`
        : `<div class="video-wrap ${v.vertical ? 'vertical' : ''}"><iframe src="${esc(v.src)}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>`)
        : p.video_url ? `<a class="btn block" href="${esc(p.video_url)}" target="_blank" rel="noopener">▶ Voir la vidéo</a>` : ''}

      <dl class="kv">
        <dt>Prix constaté</dt><dd>${esc(p.price || '—')}</dd>
        <dt>Détail conseillé</dt><dd><b>${p.price_da ? fmt(p.price_da) + ' DA' : '—'}</b></dd>
        <dt>Gros conseillé</dt><dd><b>${p.wholesale_da ? fmt(p.wholesale_da) + ' DA' : '—'}</b></dd>
        <dt>Fonctions</dt><dd>${esc(p.functions || '—')}</dd>
        <dt>Matière</dt><dd>${esc(p.material || '—')}</dd>
        <dt>Fabrication</dt><dd>${esc(p.difficulty || '—')}</dd>
        <dt>Niche</dt><dd>${esc(p.niche || '—')}</dd>
        <dt>Mots-clés</dt><dd>${esc(p.keywords || '—')}</dd>
        <dt>Vu depuis</dt><dd>${new Date(p.first_seen).toLocaleDateString('fr-FR')} · ${p.seen_count} fois</dd>
      </dl>

      <div class="section-title"><h2>Évolution des ventes</h2></div>
      ${sparkline(p.history)}

      ${p.similar?.length ? `<div class="section-title"><h2>Même niche</h2></div>
        <div class="similar">${p.similar.map(s => `<button data-open="${s.id}">${s.image_url ? `<img referrerpolicy="no-referrer" src="${esc(s.image_url)}" alt="">` : '<div class="ph">👜</div>'}<span>${esc(s.name)}</span></button>`).join('')}</div>` : ''}

      <p class="warn">Fabriquez un design générique inspiré de la fonction : jamais le nom, le logo ou un motif déposé de la marque.</p>
      <div class="actions-row">
        <button class="btn" data-share="${p.id}">↗ Partager</button>
        <button class="btn ghost" data-hide="${p.id}">Masquer</button>
      </div>
    </div>`;
  body.parentNode.scrollTop = 0;
}

function closeSheet() { $('#sheet').hidden = true; document.body.style.overflow = ''; $('#sheetBody').innerHTML = ''; }

// ---------- Onglet Niches ----------
async function renderNiches() {
  state.niches = await api('/api/niches');
  const maxW = Math.max(...state.niches.map(n => n.weight), 1);
  view.innerHTML = `
    <div class="section-title"><h2>Vos niches</h2><span class="muted">L’app apprend de vos ★</span></div>
    <div class="add-row"><input class="search" id="newNiche" placeholder="Nouvelle niche (ex. sac de prière)"><button class="btn primary" id="addNiche">Suivre</button></div>
    ${state.niches.map(n => `<div class="niche">
      <div class="niche-head"><h3>${n.followed ? '★ ' : ''}${esc(n.name)}</h3><span class="muted">${n.count} produits</span></div>
      <div class="bar"><i style="width:${Math.round((n.weight / maxW) * 100)}%"></i></div>
      <p class="muted">Priorité ${n.weight.toFixed(1)}${n.last_searched ? ' · fouillée le ' + new Date(n.last_searched).toLocaleDateString('fr-FR') : ' · jamais fouillée'}${n.keywords ? ' · ' + esc(n.keywords) : ''}</p>
      <div class="niche-actions">
        <button class="btn ${n.followed ? 'follow on' : ''}" data-nfollow="${esc(n.name)}">${n.followed ? '★ Suivie' : '☆ Suivre'}</button>
        <button class="btn" data-nsearch="${esc(n.name)}">⌕ Chercher</button>
        <button class="btn" data-nview="${esc(n.name)}">Voir</button>
      </div></div>`).join('')}`;
}

// ---------- Onglet Recherche ----------
let pollTimer;
async function renderResearch() {
  const [me, { running, dailyRunning, runs }] = await Promise.all([api('/api/me'), api('/api/runs')]);
  const d = me.daily || {};
  const doneToday = d.last && Date.now() - new Date(d.last) < 20 * 3600e3;
  const dailyBox = `<div class="hero" style="margin-top:12px">
      <h2>🧠 Recherche profonde Claude</h2>
      <p>Une seule fois par jour, ${esc(d.schedule || 'chaque jour à 7 h')} : Claude (${esc(d.model || '')}) fouille tous les marchés du monde avec la méthode en 4 étapes (classements, preuves de ventes, vidéos virales, prix fournisseur) et ajoute jusqu’à 30 produits, dont de nouvelles niches.</p>
      ${d.enabled ? '' : '<p class="err">Désactivée : ajoutez ANTHROPIC_API_KEY dans Render → Environment.</p>'}
      <button class="btn block" id="runDaily" ${!d.enabled || dailyRunning || doneToday ? 'disabled' : ''}>${dailyRunning ? 'Recherche profonde en cours…' : doneToday ? '✓ Faite aujourd’hui (' + new Date(d.last).toLocaleTimeString('fr-FR', { timeStyle: 'short' }) + ')' : '🧠 Lancer la recherche du jour'}</button>
    </div>`;
  view.innerHTML = `
    <div class="hero">
      <h2>Veille automatique</h2>
      <p>Moteur : <b>${esc(me.engine || '—')}</b>. L’app interroge l’API officielle AliExpress (produits triés par ventes récentes), garde les sacs multifonction qui se vendent, détecte leurs fonctions, leur matière et leur difficulté, et découvre de nouvelles niches. En alternance avec vos niches suivies. Chaque produit reçoit un score calculé ici (ventes, tendance, vos préférences, faisabilité).</p>
      ${me.research ? '' : '<p class="err">Clés AliExpress absentes sur le serveur : ajoutez AE_APP_KEY et AE_APP_SECRET dans Render → Environment.</p>'}
      <button class="btn primary block" id="runAll" ${running || !me.research ? 'disabled' : ''}>${running ? 'Recherche en cours…' : '🚀 Lancer la veille'}</button>
      <div class="add-row" style="margin-top:10px"><input class="search" id="nicheQ" placeholder="Ou une niche précise : sac à dos enfant…"><button class="btn" id="runNiche" ${running || !me.research ? 'disabled' : ''}>Go</button></div>
      <p class="muted">Veille automatique ${esc(me.schedule || 'chaque jour à 6 h (heure d’Alger)')}${me.discoveryEvery > 0 ? ` · découverte de nouvelles niches toutes les ${me.discoveryEvery} veilles` : ''}${me.research ? '' : ' — en pause tant que les clés manquent'}.</p>
    </div>
    ${dailyBox}
    <div class="section-title"><h2>Historique</h2></div>
    ${runs.length ? runs.map(r => `<div class="run"><div><b>${new Date(r.started_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</b> · ${esc(r.trigger)}<br><span class="muted">${esc(r.niches || '')}</span>${r.message ? `<div class="err">${esc(r.message)}</div>` : ''}</div>
      <div style="text-align:right"><span class="status ${r.status}">${r.status === 'running' ? 'en cours' : r.status}</span><br><span class="muted">${r.found} trouvés · ${r.added} nouveaux</span></div></div>`).join('') : '<p class="muted">Aucune recherche pour l’instant.</p>'}`;
  clearTimeout(pollTimer);
  if ((running || dailyRunning) && state.tab === 'research') pollTimer = setTimeout(renderResearch, 6000);
}

async function launch(niche) {
  await api('/api/research', { method: 'POST', body: JSON.stringify(niche ? { niche } : {}) });
  toast(niche ? `Recherche lancée : ${niche}` : 'Veille lancée — quelques minutes');
  $('#btnRefresh').classList.add('spin');
  watchRun();
  if (state.tab === 'research') renderResearch();
}
async function watchRun() {
  const { running } = await api('/api/runs');
  if (running) return setTimeout(watchRun, 8000);
  $('#btnRefresh').classList.remove('spin');
  toast('Recherche terminée');
  refresh();
}

// ---------- Navigation ----------
async function loadStats() {
  try {
    const s = await api('/api/stats');
    $('#stats').textContent = `${s.total} produits · ${s.followed} suivis · ${s.today} nouveaux aujourd’hui`;
  } catch {}
}
async function refresh() {
  loadStats();
  try {
    if (state.tab !== 'niches') state.niches = await api('/api/niches');
    if (state.tab === 'feed') await renderFeed();
    if (state.tab === 'followed') await renderFeed(true);
    if (state.tab === 'niches') await renderNiches();
    if (state.tab === 'research') await renderResearch();
  } catch (e) { if (e.message !== 'auth') toast(e.message); }
}
function go(tab) {
  state.tab = tab;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  window.scrollTo(0, 0);
  refresh();
}

function showLogin() {
  view.innerHTML = `<div class="login"><div class="logo">Z</div><h1>Winner-Zack</h1><p class="muted">Entrez votre mot de passe</p>
    <input class="search" id="pwd" type="password" autocomplete="current-password"><button class="btn primary block" id="login">Entrer</button></div>`;
  document.querySelector('.tabs').style.display = 'none';
}

// ---------- Événements ----------
let searchT;
document.addEventListener('input', e => {
  if (e.target.id === 'q') { clearTimeout(searchT); searchT = setTimeout(() => { state.search = e.target.value.trim(); renderFeed(state.tab === 'followed').then(() => { const q = $('#q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }); }, 350); }
});

document.addEventListener('click', async e => {
  const t = e.target.closest('button, [data-open]');
  if (!t) return;
  const d = t.dataset;
  try {
    if (d.tab) return go(d.tab);
    if ('close' in d) return closeSheet();
    if (d.follow) {
      const r = await api(`/api/products/${d.follow}/follow`, { method: 'POST' });
      document.querySelectorAll(`[data-follow="${d.follow}"]`).forEach(b => { b.classList.toggle('on', r.followed); b.textContent = r.followed ? '★ Suivi' : (b.closest('.sheet') ? '☆ Suivre ce produit' : '☆ Suivre'); });
      toast(r.followed ? 'Suivi : plus de produits de cette niche à la prochaine veille' : 'Ne plus suivre');
      return loadStats();
    }
    if (d.open) return openProduct(d.open);
    if (d.sort) { state.sort = d.sort; return renderFeed(state.tab === 'followed'); }
    if (d.niche !== undefined && t.classList.contains('chip')) { state.niche = d.niche; return renderFeed(state.tab === 'followed'); }
    if (d.hide) { await api(`/api/products/${d.hide}/hide`, { method: 'POST' }); closeSheet(); toast('Masqué — l’app en tiendra compte'); return refresh(); }
    if (d.share) {
      const p = await api('/api/products/' + d.share);
      const text = `${p.name}\n${p.sales_proof}\n${p.url}`;
      if (navigator.share) await navigator.share({ title: p.name, text, url: p.url }).catch(() => {});
      else { await navigator.clipboard.writeText(text); toast('Copié'); }
      return;
    }
    if (d.nfollow) { await api('/api/niches/follow', { method: 'POST', body: JSON.stringify({ name: d.nfollow }) }); return renderNiches(); }
    if (d.nsearch) return launch(d.nsearch);
    if (d.nview) { state.niche = d.nview; return go('feed'); }
    if ('hint' in d) { localStorage.setItem('wz-hint', 'x'); return t.closest('.install').remove(); }
    if (t.id === 'btnRefresh') return refresh();
    if (t.id === 'runAll') return launch();
    if (t.id === 'more') return loadMore();
    if (t.id === 'runDaily') { const r = await api('/api/research/daily', { method: 'POST' }); toast(r.status === 'lancée' ? 'Recherche profonde lancée — quelques minutes' : r.status); return renderResearch(); }
    if (t.id === 'runNiche') { const v = $('#nicheQ').value.trim(); if (v) return launch(v); return; }
    if (t.id === 'addNiche') { const v = $('#newNiche').value.trim(); if (!v) return; await api('/api/niches/follow', { method: 'POST', body: JSON.stringify({ name: v }) }); toast('Niche suivie'); return renderNiches(); }
    if (t.id === 'login') {
      state.key = $('#pwd').value; localStorage.setItem('wz-key', state.key);
      document.querySelector('.tabs').style.display = ''; return refresh();
    }
  } catch (err) { if (err.message !== 'auth') toast(err.message); }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'pwd') $('#login').click(); if (e.key === 'Escape') closeSheet(); });

// Mises à jour : vérifier le service worker à chaque ouverture / retour sur l'app,
// et recharger une fois quand la nouvelle version prend la main.
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return; // 1re installation : pas besoin de recharger
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(reg => {
    reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}
refresh();
api('/api/runs').then(r => { if (r.running) { $('#btnRefresh').classList.add('spin'); watchRun(); } }).catch(() => {});
