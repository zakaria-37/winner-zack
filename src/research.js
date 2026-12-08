// Moteur de recherche profonde : Claude + recherche web, puis algorithmes locaux.
const { q } = require('./db');
const S = require('./scoring');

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
const SEARCH_TOOL = process.env.WEB_SEARCH_TOOL || 'web_search_20260318';
const MAX_SEARCHES = parseInt(process.env.MAX_SEARCHES_PER_NICHE || '8', 10);
const NICHES_PER_RUN = parseInt(process.env.NICHES_PER_RUN || '4', 10);

let running = false;
const isRunning = () => running;

async function ensureDefaultNiches() {
  for (const n of DEFAULT_NICHES) {
    await q('INSERT INTO niches(name) VALUES($1) ON CONFLICT (name) DO NOTHING', [n]);
  }
}

// Choisit les niches à fouiller : les suivies d'abord (selon le poids appris), puis rotation.
async function pickNiches(force) {
  if (force) return [force];
  const rows = await q('SELECT * FROM niches ORDER BY followed DESC, weight DESC');
  const followed = rows.filter(r => r.followed).slice(0, Math.ceil(NICHES_PER_RUN / 2));
  const rest = rows
    .filter(r => !followed.includes(r))
    .sort((a, b) => new Date(a.last_searched || 0) - new Date(b.last_searched || 0));
  return [...followed, ...rest].slice(0, NICHES_PER_RUN).map(r => r.name);
}

function buildPrompt(niche, keywords, knownUrls) {
  return `Tu fais une veille pour un fabricant algérien de bagagerie qui copie le CONCEPT (jamais la marque) des produits gagnants mondiaux.

Niche à fouiller : « ${niche} »${keywords ? `\nMots-clés appris (produits suivis par l'utilisateur) : ${keywords}` : ''}

Cherche en profondeur (plusieurs recherches séparées) sur Amazon (pages produit et best-sellers), AliExpress, Alibaba, Walmart, Temu, Shein, TikTok Shop et articles « viral TikTok ». Trouve jusqu'à 6 produits multifonction avec une PREUVE DE VENTES chiffrée (« X+ bought in past month », « Best Seller », « 10,000+ sold », vues TikTok, etc.). Priorise ceux qui montent.

Déjà connus (ne pas répéter sauf si la preuve de ventes a changé) :
${knownUrls.slice(0, 40).join('\n') || '(aucun)'}

RÈGLES STRICTES :
- L'URL produit DOIT venir de tes résultats de recherche, jamais inventée. Préfère une fiche directe (amazon /dp/, aliexpress /item/, alibaba /product-detail/, walmart /ip/…).
- image_url : IMPORTANT, l'app n'a pas d'autre moyen d'obtenir la photo. Donne l'URL directe d'une image du produit (.jpg/.png/.webp) vue dans les résultats (m.media-amazon.com/images/I/…, ae-pic-a1.aliexpress-media.com, i5.walmartimages.com, s.alicdn.com…). Null seulement si aucune n'apparaît.
- video_url : une vidéo YouTube ou TikTok qui montre CE concept (unboxing, démo) trouvée dans les résultats, ou null.
- Prix conseillés en dinars algériens (estimation de positionnement).

Réponds UNIQUEMENT avec un bloc <json>[...]</json> : un tableau d'objets
{"name","url","platform","sales_proof","price","functions","material","difficulty":"facile|moyen|difficile","price_da":nombre,"wholesale_da":nombre,"image_url","video_url","keywords":"3-6 mots-clés anglais"}`;
}

async function callClaude(prompt) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY manquante (à ajouter dans Render > Environment)");
  let messages = [{ role: 'user', content: prompt }];
  let text = '';
  for (let i = 0; i < 5; i++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 8000,
        messages,
        tools: [{ type: SEARCH_TOOL, name: 'web_search', max_uses: MAX_SEARCHES }],
      }),
    });
    if (!res.ok) throw new Error(`API Claude ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    text += data.content.filter(b => b.type === 'text').map(b => b.text).join('');
    // La recherche longue peut être mise en pause : on relance pour la suite.
    if (data.stop_reason === 'pause_turn') {
      messages = [...messages, { role: 'assistant', content: data.content }];
      continue;
    }
    break;
  }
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
    const trend = S.trendOf(existing.sales_count, sales);
    const p = { ...existing, sales_count: sales || existing.sales_count, sales_proof: raw.sales_proof || existing.sales_proof, trend, seen_count: existing.seen_count + 1, image_url: image, video_url: video, link_kind: kind, platform };
    const score = S.computeScore(p, w);
    await q(`UPDATE products SET sales_proof=$2, sales_count=$3, prev_sales=$4, trend=$5, seen_count=seen_count+1,
      image_url=$6, video_url=$7, price=COALESCE($8, price), score=$9, last_seen=NOW() WHERE id=$1`,
      [existing.id, p.sales_proof, p.sales_count, existing.sales_count, trend, image, video, raw.price || null, score]);
    await q('INSERT INTO snapshots(product_id, sales_count, score) VALUES($1,$2,$3)', [existing.id, p.sales_count, score]);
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

async function runResearch({ trigger = 'manuel', niche = null } = {}) {
  if (running) return { status: 'déjà en cours' };
  running = true;
  const run = (await q('INSERT INTO runs(trigger) VALUES($1) RETURNING id', [trigger]))[0];
  let found = 0, added = 0;
  const errors = [];
  try {
    if (niche) await q('INSERT INTO niches(name, followed, weight) VALUES($1, TRUE, 2) ON CONFLICT (name) DO UPDATE SET followed=TRUE', [niche]);
    const niches = await pickNiches(niche);
    await q('UPDATE runs SET niches=$2 WHERE id=$1', [run.id, niches.join(' | ')]);
    const known = (await q('SELECT url FROM products ORDER BY last_seen DESC LIMIT 60')).map(r => r.url);
    for (const n of niches) {
      try {
        const kw = (await q('SELECT keywords FROM niches WHERE name=$1', [n]))[0]?.keywords || '';
        const text = await callClaude(buildPrompt(n, kw, known));
        const items = extractJson(text);
        found += items.length;
        for (const it of items) if ((await upsertProduct(it, n)).added) added++;
        await q('UPDATE niches SET last_searched=NOW() WHERE name=$1', [n]);
      } catch (e) {
        errors.push(`${n}: ${e.message}`);
      }
    }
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

module.exports = { runResearch, isRunning, ensureDefaultNiches, rescoreAll, upsertProduct, fillMissingImages, fetchOgImage, DEFAULT_NICHES };
