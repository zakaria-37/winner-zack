// Winner-Zack — serveur principal
const express = require('express');
const compression = require('compression');
const path = require('path');
const cron = require('node-cron');
const { q, migrate } = require('./src/db');
const R = require('./src/research');
const seed = require('./src/seed');

const app = express();
app.use(compression());
app.use(express.json({ limit: '1mb' }));

const APP_PASSWORD = process.env.APP_PASSWORD || '';
const CRON_KEY = process.env.CRON_KEY || '';

// Protection simple par mot de passe (en-tête x-app-key)
function auth(req, res, next) {
  if (!APP_PASSWORD) return next();
  if (req.get('x-app-key') === APP_PASSWORD) return next();
  return res.status(401).json({ error: 'Mot de passe requis' });
}

app.get('/healthz', (_req, res) => res.send('ok'));

// Fréquence de la veille automatique, en clair pour l'app.
function scheduleLabel(expr = process.env.CRON_SCHEDULE || '0 6 * * *') {
  const f = expr.trim().split(/\s+/);
  if (f.length === 5 && f.slice(2).every(x => x === '*')) {
    const [min, hour] = f;
    let m;
    if ((m = min.match(/^\*\/(\d+)$/)) && hour === '*') return `toutes les ${m[1]} minutes`;
    if (min === '*' && hour === '*') return 'chaque minute';
    if (/^\d+$/.test(min) && (m = hour.match(/^\*\/(\d+)$/))) return `toutes les ${m[1]} heures`;
    if (/^\d+$/.test(min) && hour === '*') return 'toutes les heures';
    if (/^\d+$/.test(min) && /^\d+$/.test(hour)) return `chaque jour à ${hour} h${min === '0' ? '' : String(min).padStart(2, '0')} (heure d’Alger)`;
  }
  return `selon « ${expr} »`;
}

const DAILY_SCHEDULE = process.env.CLAUDE_DAILY_SCHEDULE || '0 7 * * *';

app.get('/api/me', auth, async (_req, res) => {
  const last = R.dailyEnabled() ? await R.lastDailyRun() : null;
  res.json({
    ok: true,
    research: R.canResearch(),
    engine: R.engineLabel(),
    schedule: scheduleLabel(),
    discoveryEvery: parseInt(process.env.DISCOVERY_EVERY || '6', 10),
    daily: {
      enabled: R.dailyEnabled(),
      model: R.DAILY_MODEL,
      schedule: scheduleLabel(DAILY_SCHEDULE),
      running: R.isDailyRunning(),
      last: last ? last.started_at : null,
    },
  });
});

// Liste des produits : tri, filtre niche, suivis, recherche texte
app.get('/api/products', auth, async (req, res) => {
  const { niche, followed, sort = 'score', search, limit = 60, offset = 0 } = req.query;
  const where = ['hidden = FALSE'];
  const params = [];
  if (niche) { params.push(niche); where.push(`niche = $${params.length}`); }
  if (followed === '1') where.push('followed = TRUE');
  if (search) { params.push(`%${search.toLowerCase()}%`); where.push(`(LOWER(name) LIKE $${params.length} OR LOWER(keywords) LIKE $${params.length} OR LOWER(functions) LIKE $${params.length})`); }
  const order = { score: 'score DESC', new: 'first_seen DESC', trend: 'trend DESC, score DESC', sales: 'sales_count DESC' }[sort] || 'score DESC';
  params.push(Math.min(200, +limit || 60), +offset || 0);
  const rows = await q(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY ${order}, id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  res.json(rows);
});

app.get('/api/products/:id', auth, async (req, res) => {
  const p = (await q('SELECT * FROM products WHERE id=$1', [+req.params.id]))[0];
  if (!p) return res.status(404).json({ error: 'introuvable' });
  const history = await q('SELECT sales_count, score, at FROM snapshots WHERE product_id=$1 ORDER BY at', [p.id]);
  const similar = await q('SELECT id, name, image_url, score FROM products WHERE niche=$1 AND id<>$2 AND hidden=FALSE ORDER BY score DESC LIMIT 6', [p.niche, p.id]);
  res.json({ ...p, history, similar });
});

// Apprentissage : suivre un produit renforce sa niche et ses mots-clés
app.post('/api/products/:id/follow', auth, async (req, res) => {
  const p = (await q('SELECT * FROM products WHERE id=$1', [+req.params.id]))[0];
  if (!p) return res.status(404).json({ error: 'introuvable' });
  const follow = !p.followed;
  await q('UPDATE products SET followed=$2 WHERE id=$1', [p.id, follow]);
  const n = (await q('SELECT * FROM niches WHERE name=$1', [p.niche]))[0];
  if (n) {
    const kws = new Set((n.keywords || '').split(',').map(s => s.trim()).filter(Boolean));
    if (follow) (p.keywords || '').split(/[,]/).map(s => s.trim()).filter(Boolean).forEach(k => kws.add(k));
    const weight = Math.max(0.5, Math.min(8, n.weight + (follow ? 1 : -1)));
    const stillFollowed = follow || (await q('SELECT COUNT(*)::int AS c FROM products WHERE niche=$1 AND followed=TRUE', [p.niche]))[0].c > 0;
    await q('UPDATE niches SET weight=$2, followed=$3, keywords=$4 WHERE name=$1', [p.niche, weight, stillFollowed, [...kws].slice(-15).join(', ')]);
  } else if (p.niche) {
    await q('INSERT INTO niches(name, weight, followed, keywords) VALUES($1, 2, TRUE, $2)', [p.niche, p.keywords || '']);
  }
  await R.rescoreAll();
  res.json({ followed: follow });
});

// Masquer = signal négatif pour l'apprentissage
app.post('/api/products/:id/hide', auth, async (req, res) => {
  const p = (await q('SELECT * FROM products WHERE id=$1', [+req.params.id]))[0];
  if (!p) return res.status(404).json({ error: 'introuvable' });
  await q('UPDATE products SET hidden=TRUE, followed=FALSE WHERE id=$1', [p.id]);
  const n = (await q('SELECT weight FROM niches WHERE name=$1', [p.niche]))[0];
  if (n) await q('UPDATE niches SET weight=$2 WHERE name=$1', [p.niche, Math.max(0.5, n.weight - 0.25)]);
  res.json({ hidden: true });
});

app.get('/api/niches', auth, async (_req, res) => {
  const niches = await q('SELECT * FROM niches ORDER BY followed DESC, weight DESC, name');
  const counts = await q('SELECT niche, COUNT(*)::int AS c FROM products WHERE hidden=FALSE GROUP BY niche');
  const map = Object.fromEntries(counts.map(r => [r.niche, r.c]));
  res.json(niches.map(n => ({ ...n, count: map[n.name] || 0 })));
});

app.post('/api/niches/follow', auth, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'nom requis' });
  const existing = (await q('SELECT * FROM niches WHERE name=$1', [name]))[0];
  const follow = existing ? !existing.followed : true;
  if (existing) await q('UPDATE niches SET followed=$2, weight=$3 WHERE name=$1', [name, follow, Math.max(1, Math.min(8, existing.weight + (follow ? 1 : -1)))]);
  else await q('INSERT INTO niches(name, followed, weight) VALUES($1, TRUE, 2)', [name]);
  await R.rescoreAll();
  res.json({ followed: follow });
});

// Lancer une recherche profonde (toutes niches ou une niche précise)
app.post('/api/research', auth, async (req, res) => {
  if (R.isRunning()) return res.json({ status: 'déjà en cours' });
  const niche = req.body?.niche ? String(req.body.niche).slice(0, 120) : null;
  R.runResearch({ trigger: niche ? `niche: ${niche}` : 'manuel', niche }).catch(console.error);
  res.json({ status: 'lancée' });
});

// Recherche profonde Claude du jour (une seule fois par jour : refusée si déjà faite il y a moins de 20 h)
app.post('/api/research/daily', auth, async (_req, res) => {
  if (!R.dailyEnabled()) return res.json({ status: 'désactivée (ajoutez ANTHROPIC_API_KEY)' });
  if (R.isDailyRunning()) return res.json({ status: 'déjà en cours' });
  const last = await R.lastDailyRun();
  if (last && Date.now() - new Date(last.started_at) < 20 * 3600e3) return res.json({ status: 'déjà faite aujourd’hui' });
  R.runDailyClaude({ trigger: 'claude quotidien (manuel)' }).catch(console.error);
  res.json({ status: 'lancée' });
});

app.get('/api/runs', auth, async (_req, res) => {
  res.json({ running: R.isRunning(), dailyRunning: R.isDailyRunning(), runs: await q('SELECT * FROM runs ORDER BY id DESC LIMIT 15') });
});

app.get('/api/stats', auth, async (_req, res) => {
  const [s] = await q(`SELECT COUNT(*)::int AS total,
    SUM(CASE WHEN followed THEN 1 ELSE 0 END)::int AS followed,
    SUM(CASE WHEN first_seen > NOW() - INTERVAL '1 day' THEN 1 ELSE 0 END)::int AS today
    FROM products WHERE hidden=FALSE`);
  res.json(s);
});

// Déclencheur externe (ex. cron-job.org) — réveille le serveur gratuit et lance la veille
app.get('/api/cron', async (req, res) => {
  if (!CRON_KEY || req.query.key !== CRON_KEY) return res.status(401).send('clé invalide');
  R.runResearch({ trigger: 'cron externe' }).catch(console.error);
  res.send('veille lancée');
});

// Le code de l'app (HTML, JS, CSS, manifest, service worker) est toujours revérifié auprès du serveur
// (no-cache + ETag : réponse 304 légère si rien n'a changé) pour que les mises à jour arrivent tout de suite.
// Seules les icônes restent en cache 1 h.
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  setHeaders: (res, p) => { if (/\.(html|js|css|webmanifest)$/.test(p)) res.setHeader('Cache-Control', 'no-cache'); },
}));
app.get(/^\/(?!api).*/, (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ error: err.message }); });

async function start() {
  await migrate();
  await R.ensureDefaultNiches();
  const [{ c }] = await q('SELECT COUNT(*)::int AS c FROM products');
  if (c === 0) {
    for (const p of seed) await R.upsertProduct(p, p.niche, { fetchImage: false });
    console.log(`[seed] ${seed.length} produits de départ`);
  }
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Winner-Zack sur http://localhost:${port}`));

  // Veille automatique (CRON_SCHEDULE, ex. « */5 * * * * » = toutes les 5 min ; défaut : chaque jour à 6h, heure d'Alger)
  cron.schedule(process.env.CRON_SCHEDULE || '0 6 * * *', async () => {
    if (!R.canResearch() || R.isRunning()) return;
    await R.runResearch({ trigger: 'automatique' }).catch(console.error);
    R.fillMissingImages().catch(() => {});
  }, { timezone: 'Africa/Algiers' });

  // Recherche profonde Claude : une fois par jour (CLAUDE_DAILY_SCHEDULE, défaut 7 h heure d'Alger)
  cron.schedule(DAILY_SCHEDULE, () => R.runDailyClaude().catch(console.error), { timezone: 'Africa/Algiers' });

  // Garder le serveur gratuit éveillé (KEEP_AWAKE=1) : Render l'endort après 15 min sans visite.
  if (process.env.KEEP_AWAKE === '1' && process.env.RENDER_EXTERNAL_URL) {
    setInterval(() => fetch(`${process.env.RENDER_EXTERNAL_URL}/healthz`).catch(() => {}), 4 * 60e3);
  }
  // Au réveil : si la dernière veille date de plus de 20 h, on relance
  setTimeout(async () => {
    try {
      R.fillMissingImages().catch(() => {});
      // Rattrapage : si la recherche Claude du jour n'a pas eu lieu (serveur endormi, redémarrage…)
      R.runDailyClaude({ trigger: 'claude quotidien (rattrapage)' }).catch(console.error);
      if (!R.canResearch()) return;
      const last = (await q(`SELECT started_at FROM runs WHERE status='ok' ORDER BY id DESC LIMIT 1`))[0];
      if (!last || Date.now() - new Date(last.started_at) > 20 * 3600e3) R.runResearch({ trigger: 'au réveil' });
    } catch (e) { console.error(e); }
  }, 5000);
}

start().catch(e => { console.error(e); process.exit(1); });
