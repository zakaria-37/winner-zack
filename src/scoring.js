// Algorithmes locaux : lecture des preuves de ventes, score "winner", tendance.

// Convertit "4K+ bought in past month", "10,000+ sold", "1.2M views", "#1 Best Seller" en nombre.
function parseSales(text) {
  if (!text) return 0;
  // "9 000+" / "9 000" -> "9000"
  const t = String(text).toLowerCase().replace(/\s/g, ' ').replace(/(\d)[ \u00a0\u202f](\d{3})\b/g, '$1$2');
  let best = 0;
  const re = /(\d+(?:[.,]\d+)*)\s*([km])?\s*\+?/g;
  let m;
  while ((m = re.exec(t))) {
    let raw = m[1];
    // "10,000" -> 10000 ; "1.5" -> 1.5
    if (/^\d{1,3}(,\d{3})+$/.test(raw)) raw = raw.replace(/,/g, '');
    else raw = raw.replace(',', '.');
    let n = parseFloat(raw);
    if (isNaN(n)) continue;
    if (m[2] === 'k') n *= 1000;
    if (m[2] === 'm') n *= 1000000;
    // Les vues TikTok valent moins qu'une vente : on les pondère.
    const after = t.slice(m.index, m.index + 40);
    if (/view|vue/.test(after)) n = Math.min(5000, n / 1000);
    // Les avis ne sont pas des ventes : signal faible
    if (/avis|review|rating/.test(after)) n = Math.min(3000, n / 3);
    // Le volume de recherche indique une demande, pas des ventes
    if (/recherche|search/.test(after)) n = Math.min(500, n / 100);
    // Ignore les années et les classements isolés type "#1"
    if (n >= 1900 && n <= 2100 && !m[2] && !/\+/.test(m[0])) continue;
    if (t[m.index - 1] === '#') continue;
    best = Math.max(best, Math.round(n));
  }
  // "past week" -> on ramène au mois
  if (/(bought|sold|vendu).{0,15}(past week|semaine)/.test(t) && !/past month|mois/.test(t)) best *= 4;
  return best;
}

const PLATFORM_WEIGHT = {
  amazon: 1.0, walmart: 0.9, temu: 0.85, shein: 0.85, tiktok: 0.9,
  aliexpress: 0.8, alibaba: 0.6, '1688': 0.6, newegg: 0.8, target: 0.85, autre: 0.7,
};

function platformOf(url = '', declared = '') {
  const u = (url + ' ' + declared).toLowerCase();
  for (const k of ['amazon', 'aliexpress', 'alibaba', '1688', 'walmart', 'temu', 'shein', 'tiktok', 'newegg', 'target']) {
    if (u.includes(k)) return k;
  }
  return 'autre';
}

// Lien direct vers une fiche produit ou simple page de recherche ?
function linkKind(url = '') {
  const u = url.toLowerCase();
  if (/amazon\.[a-z.]+\/(.*\/)?(dp|gp\/product)\//.test(u)) return 'fiche';
  if (/aliexpress\.[a-z.]+\/item\//.test(u)) return 'fiche';
  if (/alibaba\.com\/product-(detail|introduction)\//.test(u)) return 'fiche';
  if (/walmart\.com\/ip\//.test(u)) return 'fiche';
  if (/temu\.com\/.*-g-\d+/.test(u) || /shein\.com\/.*-p-\d+/.test(u)) return 'fiche';
  if (/tiktok\.com\/.*\/(video|pdp|product)/.test(u)) return 'fiche';
  if (/\/s\?|\/w\/wholesale|search|\/s\//.test(u)) return 'recherche';
  return 'revendeur';
}

// Score winner sur ~100. nicheWeight vient de l'apprentissage (boutons Suivre / Masquer).
function computeScore(p, nicheWeight = 1) {
  const sales = p.sales_count || 0;
  let s = Math.log10(sales + 1) * 18; // 1K -> 54, 10K -> 72
  s *= PLATFORM_WEIGHT[p.platform] ?? 0.7;
  const proof = (p.sales_proof || '').toLowerCase();
  if (/#\s?1|best ?seller|meilleure vente/.test(proof)) s += 10;
  if (/viral|tiktok/.test(proof)) s += 4;
  // Tendance : croissance depuis la dernière observation
  if (p.trend > 0) s += Math.min(20, p.trend * 20);
  if (p.trend < 0) s += Math.max(-10, p.trend * 10);
  if ((p.seen_count || 1) === 1) s += 4; // nouveauté
  // Apprentissage : affinité avec les niches suivies
  s += 10 * Math.log2(Math.max(0.25, nicheWeight));
  // Faisabilité en Algérie
  const d = (p.difficulty || '').toLowerCase();
  if (d.startsWith('facile')) s += 5;
  else if (d.startsWith('difficile')) s -= 5;
  // Qualité de la fiche
  if (p.image_url) s += 3;
  if (p.video_url) s += 4;
  if (p.link_kind === 'fiche') s += 4;
  if (p.link_kind === 'recherche') s -= 6;
  return Math.round(Math.max(0, Math.min(100, s)) * 10) / 10;
}

function trendOf(prev, now) {
  if (!prev || !now) return 0;
  return Math.max(-1, Math.min(1, (now - prev) / prev));
}

function normalizeUrl(url = '') {
  try {
    const u = new URL(url.trim());
    // Amazon : on garde /dp/ASIN seulement
    const asin = u.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    if (/amazon\./.test(u.hostname) && asin) return `https://${u.hostname.replace(/^(us|smile)\./, 'www.')}/dp/${asin[1].toUpperCase()}`;
    const ali = u.pathname.match(/\/item\/(\d+)\.html/);
    if (/aliexpress/.test(u.hostname) && ali) return `https://www.aliexpress.com/item/${ali[1]}.html`;
    if (/walmart\.com/.test(u.hostname)) {
      const id = u.pathname.match(/\/ip\/(?:.*\/)?(\d+)/);
      if (id) return `https://www.walmart.com/ip/${id[1]}`;
    }
    u.hash = '';
    ['ref', 'tag', 'spm', 'gatewayAdapt', '_randl_currency', 'utm_source', 'utm_medium', 'utm_campaign'].forEach(k => u.searchParams.delete(k));
    return u.toString();
  } catch {
    return url.trim();
  }
}

module.exports = { parseSales, platformOf, linkKind, computeScore, trendOf, normalizeUrl };
