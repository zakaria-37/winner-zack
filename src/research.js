// Moteur de veille : AliExpress + algorithmes locaux (sans IA) ; Claude en option (USE_CLAUDE=1).
const { q } = require('./db');
const S = require('./scoring');
const A = require('./algo');
const AE = require('./sources/aliexpress');
const AnthropicSDK = require('@anthropic-ai/sdk');
const Anthropic = AnthropicSDK.default || AnthropicSDK;

const DEFAULT_NICHES = [
  'sac à dos convertible (tote / sac à dos / bandoulière)',
  'cabas 3-en-1 travail avec compartiment repas et PC',
  'sac à langer maman avec table à langer',
  'sac de voyage week-end avec compartiment chaussures',
  'sac bandoulière / sling bag',
  'organiseurs de voyage (cubes de compression, trousses suspendues)',
  'sac de sport avec compartiment chaussures et poche humide',
  'sac ordinateur multi-poches antivol',
  'sac à dos bagage cabine (personal item) viral TikTok',
  'sac isotherme / lunch bag multifonction',
];

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const SEARCH_TOOL = process.env.WEB_SEARCH_TOOL || 'web_search_20260209';
const MAX_SEARCHES = parseInt(process.env.MAX_SEARCHES_PER_NICHE || '8', 10);
const NICHES_PER_RUN = parseInt(process.env.NICHES_PER_RUN || '4', 10);

let running = false;
const isRunning = () => running;

async function ensureDefaultNiches() {
  for (const n of DEFAULT_NICHES) {
    await q('INSERT INTO niches(name) VALUES($1) ON CONFLICT (name) DO NOTHING', [n]);
  }
}

// Marchés du monde fouillés à tour de rôle (un par veille).
const MARKETS = [
  { name: 'États-Unis', sources: 'Amazon.com (Best Sellers, Movers & Shakers, « X+ bought in past month »), Walmart, Target, TikTok Shop US' },
  { name: 'Chine / fournisseurs', sources: 'AliExpress (Best Sellers, Choice, « X sold »), Alibaba (Top ranking, « hot selling »), 1688, Temu' },
  { name: 'TikTok et réseaux sociaux', sources: 'TikTok Creative Center (Top Products), #TikTokMadeMeBuyIt, Instagram Reels, YouTube Shorts, Pinterest Trends' },
  { name: 'Europe', sources: 'Amazon.fr / .de / .co.uk / .es / .it (Meilleures ventes), Cdiscount, Zalando, Shein EU' },
  { name: 'Moyen-Orient et Afrique du Nord', sources: 'Amazon.ae / .sa / .eg, Noon, Jumia, Ouedkniss, Shein Arabia, Namshi' },
  { name: 'Asie', sources: 'Shopee, Lazada, Rakuten, Amazon.co.jp, Coupang, Taobao' },
];

// Toutes les N veilles, une veille « découverte » cherche de NOUVELLES niches qui montent dans le monde.
const DISCOVERY_EVERY = parseInt(process.env.DISCOVERY_EVERY || '6', 10);

async function runCount() {
  return (await q('SELECT COUNT(*)::int AS c FROM runs'))[0].c;
}

// Choisit les niches à fouiller : en alternance une niche suivie (selon le poids appris)
// et la niche la moins récemment fouillée, pour que toutes y passent.
async function pickNiches(force, runIndex = 0) {
  if (force) return [force];
  const rows = await q('SELECT * FROM niches');
  const byAge = (a, b) => new Date(a.last_searched || 0) - new Date(b.last_searched || 0);
  const followed = rows.filter(r => r.followed).sort(byAge);
  const out = [];
  if (followed.length && runIndex % 2 === 0) out.push(followed[0]);
  for (const r of [...rows].sort(byAge)) {
    if (out.length >= NICHES_PER_RUN) break;
    if (!out.includes(r)) out.push(r);
  }
  return out.map(r => r.name);
}

const DEEP_METHOD = `MÉTHODE DE RECHERCHE PROFONDE (fais des recherches séparées pour chaque étape) :
1. Classements : trouve les listes de meilleures ventes et de produits qui montent (Best Sellers, Movers & Shakers, Top ranking, Top products) sur les sources du marché.
2. Preuves : pour chaque candidat, va chercher la fiche produit et relève une preuve de ventes CHIFFRÉE (« X+ bought in past month », rang Best Seller, « 10,000+ sold », nombre d'avis, vues TikTok).
3. Viralité : cherche des vidéos TikTok / YouTube / Reels du même concept (vues, « viral », « TikTok made me buy it »).
4. Fabrication : cherche le même concept sur AliExpress / Alibaba pour estimer le prix fournisseur et la difficulté de fabrication.
Garde seulement les produits MULTIFONCTION avec une vraie preuve de ventes. Priorise ceux qui montent en ce moment.`;

const RULES = `RÈGLES STRICTES :
- L'URL produit DOIT venir de tes résultats de recherche, jamais inventée. Préfère une fiche directe (amazon /dp/, aliexpress /item/, alibaba /product-detail/, walmart /ip/…).
- image_url : IMPORTANT, l'app n'a pas d'autre moyen d'obtenir la photo. Donne l'URL directe d'une image du produit (.jpg/.png/.webp) vue dans les résultats (m.media-amazon.com/images/I/…, ae-pic-a1.aliexpress-media.com, i5.walmartimages.com, s.alicdn.com…). Null seulement si aucune n'apparaît.
- video_url : une vidéo YouTube ou TikTok qui montre CE concept (unboxing, démo) trouvée dans les résultats, ou null.
- Prix conseillés en dinars algériens (estimation de positionnement).`;

const FORMAT = '{"name","url","platform","sales_proof","price","functions","material","difficulty":"facile|moyen|difficile","price_da":nombre,"wholesale_da":nombre,"image_url","video_url","keywords":"3-6 mots-clés anglais"';

function knownList(knownUrls) {
  return knownUrls.slice(0, 40).join('\n') || '(aucun)';
}

function buildPrompt(niche, keywords, knownUrls, market) {
  return `Tu fais une veille mondiale pour un fabricant algérien de bagagerie qui copie le CONCEPT (jamais la marque) des produits gagnants (« winners »).

Niche à fouiller : « ${niche} »${keywords ? `\nMots-clés appris (produits suivis par l'utilisateur) : ${keywords}` : ''}
Marché prioritaire de cette veille : ${market.name} — sources : ${market.sources}.
(Tu peux compléter avec d'autres marchés si un produit y explose.)

${DEEP_METHOD}

Trouve jusqu'à 8 produits.

Déjà connus (ne pas répéter sauf si la preuve de ventes a changé) :
${knownList(knownUrls)}

${RULES}

Réponds UNIQUEMENT avec un bloc <json>[...]</json> : un tableau d'objets
${FORMAT}}`;
}

// Veille « découverte » : trouver des concepts de bagagerie qui explosent et qui ne sont dans AUCUNE niche connue.
function buildDiscoveryPrompt(niches, knownUrls, market) {
  return `Tu fais une veille mondiale pour un fabricant algérien de bagagerie (sacs, sacs à dos, valises, trousses, organiseurs, accessoires de transport) qui copie le CONCEPT (jamais la marque) des produits gagnants.

MISSION : DÉCOUVRIR de nouveaux produits winners de bagagerie MULTIFONCTION qui montent en ce moment dans le monde et qui n'entrent dans AUCUNE de ces niches déjà suivies :
${niches.map(n => `- ${n}`).join('\n')}

Marché prioritaire : ${market.name} — sources : ${market.sources}. Regarde aussi les tendances mondiales (TikTok viral, Amazon Movers & Shakers, AliExpress hot products, Google Trends).

${DEEP_METHOD}

Trouve jusqu'à 8 produits. Pour chacun, donne aussi "niche" : un nom de niche court en français (ex. « sac banane running avec gourde »).

Déjà connus (ne pas répéter) :
${knownList(knownUrls)}

${RULES}

Réponds UNIQUEMENT avec un bloc <json>[...]</json> : un tableau d'objets
${FORMAT},"niche"}`;
}

// Appel à Claude via le SDK officiel, en streaming (une recherche profonde peut durer plusieurs minutes).
// La recherche web côté serveur peut mettre le tour en pause (pause_turn) : on renvoie la réponse
// telle quelle et le serveur reprend où il en était (même recherche, pas un nouvel appel « logique »).
let claudeClient = null;
function claude() {
  if (!claudeClient) claudeClient = new Anthropic(); // lit ANTHROPIC_API_KEY
  return claudeClient;
}

async function callClaude(prompt, { model = MODEL, maxSearches = MAX_SEARCHES, effort, maxTokens = 64000 } = {}) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY manquante (à ajouter dans Render > Environment)');
  const messages = [{ role: 'user', content: prompt }];
  let text = '';
  const usage = { input: 0, output: 0, searches: 0 };
  for (let i = 0; i < 6; i++) {
    const stream = claude().beta.messages.stream({
      model,
      max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // si le modèle refuse, l'API relance sur un modèle de repli
      ...(effort ? { output_config: { effort } } : {}),
      tools: [{ type: SEARCH_TOOL, name: 'web_search', max_uses: maxSearches }],
      messages,
    });
    const msg = await stream.finalMessage();
    usage.input += msg.usage?.input_tokens || 0;
    usage.output += msg.usage?.output_tokens || 0;
    usage.searches += msg.usage?.server_tool_use?.web_search_requests || 0;
    if (msg.stop_reason === 'refusal') throw new Error(`Claude a refusé (${msg.stop_details?.category || 'sans catégorie'})`);
    text += msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
    if (msg.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: msg.content });
      continue;
    }
    break;
  }
  console.log(`[claude] ${model} : ${usage.input} jetons lus, ${usage.output} écrits, ${usage.searches} recherches web`);
  return text;
}

function extractJson(text) {
  const m = text.match(/<json>([\s\S]*?)<\/json>/) || text.match(/(\[[\s\S]*\])/);
  if (!m) return [];
  try {
    const arr = JSON.parse(m[1]);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

const BROWSER_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};

async function fetchWithTimeout(url, opts = {}, ms = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, redirect: 'follow' });
  } finally {
    clearTimeout(t);
  }
}

// Cherche l'image principale dans le HTML d'une page produit.
function extractImage(html) {
  const patterns = [
    /<meta[^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image)["'][^>]+content=["']([^"']+)/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image)["']/i,
    /data-old-hires=["'](https:[^"']+)["']/,                // Amazon
    /"hiRes":"(https:[^"]+)"/,                               // Amazon
    /data-a-dynamic-image=["']\{&quot;(https:[^&]+)&quot;/,   // Amazon
    /id=["']landingImage["'][^>]+src=["'](https:[^"']+)["']/,
    /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)/i,
    /"image"\s*:\s*\[?\s*"(https:[^"]+\.(?:jpe?g|png|webp)[^"]*)"/i, // JSON-LD
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && /^https?:/.test(m[1])) return m[1].replace(/&amp;/g, '&');
  }
  return null;
}

// Secours pour les sites qui bloquent les serveurs (Newegg, AliExpress…).
async function fetchImageViaMicrolink(url) {
  try {
    const res = await fetchWithTimeout(`https://api.microlink.io/?url=${encodeURIComponent(url)}`, {}, 15000);
    if (!res.ok) return null;
    const j = await res.json();
    const img = j?.data?.image?.url;
    return img && /^https?:/.test(img) ? img : null;
  } catch {
    return null;
  }
}

// Récupère une photo depuis la page produit quand c'est possible.
async function fetchOgImage(url) {
  try {
    const res = await fetchWithTimeout(url, { headers: BROWSER_HEADERS });
    if (res.ok) {
      const html = (await res.text()).slice(0, 2000000);
      const img = extractImage(html);
      if (img) return img;
    }
  } catch {
    // on tente le secours
  }
  return fetchImageViaMicrolink(url);
}

async function nicheWeight(name) {
  const r = await q('SELECT weight FROM niches WHERE name=$1', [name]);
  return r[0]?.weight || 1;
}

// Insère ou met à jour un produit, calcule tendance et score.
async function upsertProduct(raw, niche, { fetchImage = true } = {}) {
  if (!raw || !raw.url || !raw.name) return { added: false };
  const url = S.normalizeUrl(raw.url);
  if (!/^https?:\/\//.test(url)) return { added: false };
  const sales = S.parseSales(raw.sales_proof);
  const platform = S.platformOf(url, raw.platform);
  const kind = S.linkKind(url);
  const existing = (await q('SELECT * FROM products WHERE url=$1', [url]))[0];
  let image = raw.image_url && /^https?:/.test(raw.image_url) ? raw.image_url : existing?.image_url || null;
  if (!image && fetchImage) image = await fetchOgImage(url);
  const video = raw.video_url && /^https?:/.test(raw.video_url) ? raw.video_url : existing?.video_url || null;
  const w = await nicheWeight(niche);

  if (existing) {
    const now = sales || existing.sales_count;
    // Tendance sur ~24 h : comparer à l'observation d'au moins 20 h, sinon à la toute première
    // (si elle a plus d'une heure). Avec une veille toutes les 5 min, comparer à la dernière
    // observation donnerait toujours ~0 et effacerait la vraie tendance.
    const dayAgo = new Date(Date.now() - 20 * 3600e3);
    const hourAgo = new Date(Date.now() - 3600e3);
    const ref = (await q('SELECT sales_count, at FROM snapshots WHERE product_id=$1 AND at <= $2 ORDER BY at DESC LIMIT 1', [existing.id, dayAgo]))[0]
      || (await q('SELECT sales_count, at FROM snapshots WHERE product_id=$1 AND at <= $2 ORDER BY at ASC LIMIT 1', [existing.id, hourAgo]))[0];
    const trend = ref ? S.trendOf(ref.sales_count, now) : existing.trend || 0;
    const p = { ...existing, sales_count: now, sales_proof: raw.sales_proof || existing.sales_proof, trend, seen_count: existing.seen_count + 1, image_url: image, video_url: video, link_kind: kind, platform };
    const score = S.computeScore(p, w);
    await q(`UPDATE products SET sales_proof=$2, sales_count=$3, prev_sales=$4, trend=$5, seen_count=seen_count+1,
      image_url=$6, video_url=$7, price=COALESCE($8, price), score=$9, last_seen=NOW() WHERE id=$1`,
      [existing.id, p.sales_proof, p.sales_count, ref ? ref.sales_count : existing.prev_sales, trend, image, video, raw.price || null, score]);
    // Historique : au plus un point par heure et par produit
    const last = (await q('SELECT sales_count, at FROM snapshots WHERE product_id=$1 ORDER BY at DESC LIMIT 1', [existing.id]))[0];
    if (!last || new Date(last.at) <= hourAgo) {
      await q('INSERT INTO snapshots(product_id, sales_count, score) VALUES($1,$2,$3)', [existing.id, p.sales_count, score]);
    }
    return { added: false };
  }
  const p = {
    url, name: String(raw.name).slice(0, 300), platform, niche, image_url: image, video_url: video,
    sales_proof: raw.sales_proof || '', sales_count: sales, price: raw.price || null,
    functions: raw.functions || '', material: raw.material || '', difficulty: raw.difficulty || 'moyen',
    price_da: parseInt(raw.price_da, 10) || null, wholesale_da: parseInt(raw.wholesale_da, 10) || null,
    keywords: raw.keywords || '', link_kind: kind, trend: 0, seen_count: 1,
  };
  p.score = S.computeScore(p, w);
  const ins = await q(`INSERT INTO products(url,name,platform,niche,image_url,video_url,sales_proof,sales_count,price,functions,material,difficulty,price_da,wholesale_da,keywords,link_kind,score)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [p.url, p.name, p.platform, p.niche, p.image_url, p.video_url, p.sales_proof, p.sales_count, p.price, p.functions, p.material, p.difficulty, p.price_da, p.wholesale_da, p.keywords, p.link_kind, p.score]);
  await q('INSERT INTO snapshots(product_id, sales_count, score) VALUES($1,$2,$3)', [ins[0].id, p.sales_count, p.score]);
  return { added: true };
}

// ---------- Moteur SANS IA (AliExpress + algorithmes) ----------
const MIN_VOLUME = parseInt(process.env.MIN_VOLUME || '50', 10);       // ventes récentes minimum
const MIN_FEATURES = parseInt(process.env.MIN_FEATURES || '1', 10);     // fonctions détectées minimum
const MAX_PER_QUERY = parseInt(process.env.MAX_PER_QUERY || '20', 10);  // produits gardés par requête
const AE_QUERIES = parseInt(process.env.AE_QUERIES_PER_RUN || '3', 10); // requêtes par niche et par veille
const AE_PAGES = parseInt(process.env.AE_PAGES_PER_QUERY || '2', 10);   // pages (50 produits) par requête
const AE_REFRESH = parseInt(process.env.AE_REFRESH_PER_RUN || '40', 10); // produits connus relus par veille

const useClaude = () => !!process.env.ANTHROPIC_API_KEY && process.env.USE_CLAUDE === '1';
const useAlgo = () => AE.isConfigured();
const canResearch = () => useAlgo() || useClaude();
const engineLabel = () => [useAlgo() && 'AliExpress + algorithmes', useClaude() && 'Claude'].filter(Boolean).join(' + ') || 'aucun';

// Garde les sacs multifonction qui se vendent, sans doublon, triés par ventes récentes.
function pickWinners(items, limit) {
  const seen = new Set();
  return items
    .filter(it => it.url && it.title && it.volume >= MIN_VOLUME && A.isBagProduct(it))
    .filter(it => (seen.has(it.id || it.url) ? false : seen.add(it.id || it.url)))
    .map(it => ({ it, raw: A.toRawProduct(it) }))
    .filter(x => x.raw._multi >= MIN_FEATURES)
    .sort((a, b) => b.it.volume - a.it.volume)
    .slice(0, limit);
}

// Une niche : plusieurs requêtes × plusieurs pages ; les pages profondes alternent d'un tour à l'autre.
async function algoNiche(name, runIndex) {
  const row = (await q('SELECT * FROM niches WHERE name=$1', [name]))[0] || { name, keywords: '' };
  const queries = A.queriesForNiche(row);
  const step = Math.floor(runIndex / 2);
  const chosen = [];
  for (let i = 0; i < Math.min(AE_QUERIES, queries.length); i++) chosen.push(queries[(step + i) % queries.length]);
  const pageStart = 1 + (Math.floor(step / queries.length) % 2) * AE_PAGES; // pages 1-2 puis 3-4…
  const items = [];
  const errors = [];
  for (const query of chosen) {
    for (let page = pageStart; page < pageStart + AE_PAGES; page++) {
      try {
        const got = await AE.searchProducts(query, { page });
        items.push(...got);
        if (got.length < 50) break; // plus de pages
      } catch (e) { errors.push(`« ${query} » p.${page}: ${e.message}`); }
    }
  }
  const picked = pickWinners(items, MAX_PER_QUERY * chosen.length);
  let added = 0;
  for (const { raw } of picked) if ((await upsertProduct(raw, name, { fetchImage: false })).added) added++;
  if (!items.length && errors.length) throw new Error(errors.join(' ; '));
  return { found: picked.length, added, scanned: items.length, errors,
    label: `${chosen.map(c => `« ${c} »`).join(', ')} p.${pageStart}-${pageStart + AE_PAGES - 1} (${items.length} lus)` };
}

// Relit les produits AliExpress déjà connus (les moins récemment vus d'abord, les suivis en priorité)
// pour suivre leurs ventes même s'ils ne ressortent pas dans les recherches.
async function refreshKnown() {
  if (AE_REFRESH <= 0) return { refreshed: 0 };
  const rows = await q(`SELECT id, url, niche FROM products WHERE platform='aliexpress' AND hidden=FALSE AND last_seen < $2
    ORDER BY followed DESC, last_seen ASC LIMIT $1`, [AE_REFRESH, new Date(Date.now() - 30 * 60e3)]);
  const byId = new Map();
  for (const r of rows) { const id = AE.idFromUrl(r.url); if (id) byId.set(id, r); }
  const ids = [...byId.keys()];
  let refreshed = 0;
  for (let i = 0; i < ids.length; i += 20) {
    const details = await AE.productDetails(ids.slice(i, i + 20));
    for (const it of details) {
      const row = byId.get(it.id) || byId.get(AE.idFromUrl(it.url));
      if (!row || !it.url || !it.title) continue;
      await upsertProduct(A.toRawProduct(it), row.niche, { fetchImage: false });
      refreshed++;
    }
  }
  return { refreshed };
}

async function algoDiscovery(runIndex) {
  const cycle = DISCOVERY_EVERY > 0 ? Math.floor(runIndex / DISCOVERY_EVERY) : runIndex;
  const query = A.DISCOVERY_QUERIES[cycle % A.DISCOVERY_QUERIES.length];
  const all = [];
  for (const fn of [AE.hotProducts, AE.searchProducts]) {
    for (let page = 1; page <= AE_PAGES; page++) {
      try { all.push(...await fn(query, { page })); } catch (e) { /* une source peut échouer, on garde l'autre */ }
    }
  }
  const seen = new Set();
  const items = all.filter(it => it.url && it.title && it.volume >= MIN_VOLUME && A.isBagProduct(it))
    .filter(it => (seen.has(it.id || it.url) ? false : seen.add(it.id || it.url)));
  const niches = await q('SELECT name, keywords FROM niches');
  const knownText = [...niches.map(n => `${n.name} ${n.keywords || ''}`), ...Object.values(A.NICHE_QUERIES).flat()].join(' | ');
  const phrases = A.discoverPhrases(items, knownText);
  let found = 0, added = 0;
  for (const phrase of phrases) {
    const name = `tendance : ${phrase}`;
    await q('INSERT INTO niches(name, keywords) VALUES($1, $2) ON CONFLICT (name) DO NOTHING', [name, phrase]);
    const words = phrase.split(' ');
    const matches = items.filter(it => words.every(w => it.title.toLowerCase().includes(w)))
      .sort((a, b) => b.volume - a.volume).slice(0, MAX_PER_QUERY);
    for (const it of matches) {
      found++;
      if ((await upsertProduct(A.toRawProduct(it), name, { fetchImage: false })).added) added++;
    }
  }
  return { found, added, label: `« ${query} » (${items.length} lus, produits chauds inclus) → ${phrases.length ? phrases.join(', ') : 'aucune nouvelle niche'}` };
}

async function runResearch({ trigger = 'manuel', niche = null } = {}) {
  if (running) return { status: 'déjà en cours' };
  running = true;
  const runIndex = await runCount();
  const run = (await q('INSERT INTO runs(trigger) VALUES($1) RETURNING id', [trigger]))[0];
  let found = 0, added = 0;
  const errors = [];
  const labels = [];
  try {
    if (!canResearch()) throw new Error('Aucun moteur : ajoutez AE_APP_KEY et AE_APP_SECRET (AliExpress) dans Render > Environment');
    // Décalage d'un cran à chaque tour complet : la découverte et les niches suivies passent par tous les marchés.
    const market = MARKETS[(runIndex + Math.floor(runIndex / MARKETS.length)) % MARKETS.length];
    const known = (await q('SELECT url FROM products ORDER BY last_seen DESC LIMIT 60')).map(r => r.url);
    const discovery = !niche && DISCOVERY_EVERY > 0 && runIndex % DISCOVERY_EVERY === DISCOVERY_EVERY - 1;

    if (discovery) {
      // Veille découverte : nouvelles niches qui montent dans le monde.
      if (useAlgo()) {
        try {
          const r = await algoDiscovery(runIndex);
          found += r.found; added += r.added; labels.push(`🔎 découverte AliExpress ${r.label}`);
        } catch (e) { errors.push(`découverte AliExpress: ${e.message}`); }
      }
      if (useClaude()) {
        labels.push(`🔎 découverte Claude · ${market.name}`);
        try {
          const all = (await q('SELECT name FROM niches')).map(r => r.name);
          const items = extractJson(await callClaude(buildDiscoveryPrompt(all, known, market)));
          found += items.length;
          for (const it of items) {
            const n = String(it.niche || 'nouvelles tendances').slice(0, 120);
            await q('INSERT INTO niches(name) VALUES($1) ON CONFLICT (name) DO NOTHING', [n]);
            if ((await upsertProduct(it, n)).added) added++;
          }
        } catch (e) { errors.push(`découverte Claude: ${e.message}`); }
      }
    } else {
      if (niche) await q('INSERT INTO niches(name, followed, weight) VALUES($1, TRUE, 2) ON CONFLICT (name) DO UPDATE SET followed=TRUE', [niche]);
      const niches = await pickNiches(niche, runIndex);
      for (const n of niches) {
        if (useAlgo()) {
          try {
            const r = await algoNiche(n, runIndex);
            found += r.found; added += r.added; labels.push(`${n} · AliExpress ${r.label}`);
            if (r.errors.length) errors.push(...r.errors.map(x => `${n}: ${x}`));
          } catch (e) { errors.push(`${n} (AliExpress): ${e.message}`); }
        }
        if (useClaude()) {
          labels.push(`${n} · Claude ${market.name}`);
          try {
            const kw = (await q('SELECT keywords FROM niches WHERE name=$1', [n]))[0]?.keywords || '';
            const items = extractJson(await callClaude(buildPrompt(n, kw, known, market)));
            found += items.length;
            for (const it of items) if ((await upsertProduct(it, n)).added) added++;
          } catch (e) { errors.push(`${n} (Claude): ${e.message}`); }
        }
        await q('UPDATE niches SET last_searched=NOW() WHERE name=$1', [n]);
      }
    }
    if (useAlgo()) {
      try {
        const r = await refreshKnown();
        if (r.refreshed) labels.push(`↻ ${r.refreshed} produits relus`);
      } catch (e) { errors.push(`relecture AliExpress: ${e.message}`); }
    }
    await q('UPDATE runs SET niches=$2 WHERE id=$1', [run.id, labels.join(' | ')]);
    await rescoreAll();
    await q(`UPDATE runs SET status=$2, finished_at=NOW(), found=$3, added=$4, message=$5 WHERE id=$1`,
      [run.id, errors.length && !found ? 'erreur' : 'ok', found, added, errors.join('\n') || null]);
    return { status: 'ok', found, added, errors };
  } catch (e) {
    await q(`UPDATE runs SET status='erreur', finished_at=NOW(), message=$2 WHERE id=$1`, [run.id, e.message]);
    return { status: 'erreur', message: e.message };
  } finally {
    running = false;
  }
}

// ---------- Recherche profonde Claude : UNE fois par jour ----------
const DAILY_MODEL = process.env.CLAUDE_DAILY_MODEL || 'claude-opus-5-5';
const DAILY_SEARCHES = parseInt(process.env.CLAUDE_DAILY_SEARCHES || '20', 10);
const DAILY_PRODUCTS = parseInt(process.env.CLAUDE_DAILY_PRODUCTS || '30', 10);
const DAILY_TRIGGER = 'claude quotidien';
let dailyRunning = false;
const dailyEnabled = () => !!process.env.ANTHROPIC_API_KEY && process.env.CLAUDE_DAILY !== '0';

function buildDailyPrompt(niches, knownUrls) {
  const followed = niches.filter(n => n.followed).map(n => n.name);
  return `Tu fais LA grande veille du jour pour un fabricant algérien de bagagerie qui copie le CONCEPT (jamais la marque) des produits gagnants (« winners ») du monde entier.

Niches de l'utilisateur (les ★ sont prioritaires) :
${niches.map(n => `- ${n.followed ? '★ ' : ''}${n.name}${n.keywords ? ` (mots-clés appris : ${n.keywords})` : ''}`).join('\n')}

Couvre TOUS les marchés, en commençant par ceux où un produit explose :
${MARKETS.map(m => `- ${m.name} : ${m.sources}`).join('\n')}

${DEEP_METHOD}

Objectif : jusqu'à ${DAILY_PRODUCTS} produits multifonction, répartis sur ${followed.length ? 'les niches ★ d\'abord, puis ' : ''}les autres niches, PLUS quelques concepts qui montent et n'entrent dans aucune niche (donne-leur un nom de niche court en français).

Déjà connus (ne pas répéter sauf si la preuve de ventes a changé) :
${knownList(knownUrls)}

${RULES}
- "niche" : reprends EXACTEMENT le nom d'une niche ci-dessus (sans l'étoile), ou un nouveau nom court en français.

Réponds UNIQUEMENT avec un bloc <json>[...]</json> : un tableau d'objets
${FORMAT},"niche"}`;
}

async function lastDailyRun() {
  return (await q(`SELECT started_at, status FROM runs WHERE trigger LIKE $1 AND status <> 'erreur' ORDER BY id DESC LIMIT 1`, [`${DAILY_TRIGGER}%`]))[0] || null;
}

// Lance la recherche profonde du jour, sauf si elle a déjà été faite il y a moins de 20 h.
async function runDailyClaude({ trigger = DAILY_TRIGGER } = {}) {
  if (!dailyEnabled()) return { status: 'désactivée' };
  if (dailyRunning) return { status: 'déjà en cours' };
  const last = await lastDailyRun();
  if (last && Date.now() - new Date(last.started_at) < 20 * 3600e3) return { status: 'déjà faite aujourd’hui' };
  dailyRunning = true;
  const run = (await q('INSERT INTO runs(trigger, niches) VALUES($1, $2) RETURNING id', [trigger, `🧠 recherche profonde Claude (${DAILY_MODEL}) · tous marchés`]))[0];
  let found = 0, added = 0;
  try {
    const niches = await q('SELECT name, followed, weight, keywords FROM niches ORDER BY followed DESC, weight DESC, name');
    const known = (await q('SELECT url FROM products ORDER BY last_seen DESC LIMIT 80')).map(r => r.url);
    const text = await callClaude(buildDailyPrompt(niches, known), { model: DAILY_MODEL, maxSearches: DAILY_SEARCHES, effort: 'high' });
    const items = extractJson(text);
    const byLower = new Map(niches.map(n => [n.name.toLowerCase(), n.name]));
    for (const it of items) {
      const raw = String(it.niche || '').replace(/^★\s*/, '').trim().slice(0, 120);
      const name = byLower.get(raw.toLowerCase()) || raw || 'veille Claude';
      if (!byLower.has(name.toLowerCase())) {
        await q('INSERT INTO niches(name) VALUES($1) ON CONFLICT (name) DO NOTHING', [name]);
        byLower.set(name.toLowerCase(), name);
      }
      found++;
      if ((await upsertProduct(it, name)).added) added++;
    }
    await rescoreAll();
    await q(`UPDATE runs SET status='ok', finished_at=NOW(), found=$2, added=$3 WHERE id=$1`, [run.id, found, added]);
    return { status: 'ok', found, added };
  } catch (e) {
    await q(`UPDATE runs SET status='erreur', finished_at=NOW(), found=$2, added=$3, message=$4 WHERE id=$1`, [run.id, found, added, e.message]);
    return { status: 'erreur', message: e.message };
  } finally {
    dailyRunning = false;
  }
}

// Recalcule tous les scores après un changement d'apprentissage.
async function rescoreAll() {
  const weights = Object.fromEntries((await q('SELECT name, weight FROM niches')).map(r => [r.name, r.weight]));
  const rows = await q('SELECT * FROM products');
  for (const p of rows) {
    const s = S.computeScore(p, weights[p.niche] || 1);
    if (s !== p.score) await q('UPDATE products SET score=$2 WHERE id=$1', [p.id, s]);
  }
}

// Complète les photos manquantes (meilleur effort).
async function fillMissingImages(limit = 10) {
  const rows = await q('SELECT id, url FROM products WHERE image_url IS NULL AND hidden=FALSE LIMIT $1', [limit]);
  for (const r of rows) {
    const img = await fetchOgImage(r.url);
    if (img) await q('UPDATE products SET image_url=$2 WHERE id=$1', [r.id, img]);
  }
}

module.exports = { runResearch, runDailyClaude, lastDailyRun, dailyEnabled, DAILY_MODEL, isRunning, isDailyRunning: () => dailyRunning, canResearch, engineLabel, ensureDefaultNiches, rescoreAll, upsertProduct, fillMissingImages, fetchOgImage, DEFAULT_NICHES };
