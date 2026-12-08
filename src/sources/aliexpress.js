// Source AliExpress : API officielle « AliExpress Affiliate » (Open Platform), sans IA.
// Doc : openservice.aliexpress.com → AE-Affiliate → aliexpress.affiliate.product.query
// Signature (guide « HTTP request sample ») : paramètres triés par nom (ASCII), concaténés nom+valeur,
// HMAC-SHA256 avec l'App Secret, hexadécimal en MAJUSCULES.
const crypto = require('crypto');

const ENDPOINT = process.env.AE_ENDPOINT || 'https://api-sg.aliexpress.com/sync';

function isConfigured() {
  return !!(process.env.AE_APP_KEY && process.env.AE_APP_SECRET);
}

function sign(params, secret) {
  const base = Object.keys(params).sort().map(k => `${k}${params[k]}`).join('');
  return crypto.createHmac('sha256', secret).update(base, 'utf8').digest('hex').toUpperCase();
}

// Appel générique d'une méthode « business » (ex. aliexpress.affiliate.product.query).
async function call(method, businessParams = {}) {
  const appKey = process.env.AE_APP_KEY;
  const secret = process.env.AE_APP_SECRET;
  if (!appKey || !secret) throw new Error('AE_APP_KEY / AE_APP_SECRET manquantes (à ajouter dans Render > Environment)');
  const params = { app_key: appKey, method, sign_method: 'sha256', timestamp: String(Date.now()) };
  for (const [k, v] of Object.entries(businessParams)) {
    if (v !== undefined && v !== null && v !== '') params[k] = String(v);
  }
  params.sign = sign(params, secret);

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  let res;
  try {
    // POST conseillé par la doc (toujours accepté, pas de limite de longueur d'URL).
    res = await fetch(ENDPOINT, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: new URLSearchParams(params).toString(),
    });
  } finally {
    clearTimeout(t);
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`AliExpress ${res.status} : réponse illisible ${text.slice(0, 200)}`); }
  if (data.error_response) {
    const e = data.error_response;
    throw new Error(`AliExpress : ${e.code || ''} ${e.msg || e.sub_msg || JSON.stringify(e).slice(0, 200)}`);
  }
  if (data.code && String(data.code) !== '0' && !data.resp_result) {
    throw new Error(`AliExpress : code ${data.code} ${data.message || data.msg || ''}`.trim());
  }
  return data;
}

// La réponse peut être « simplifiée » ({resp_result}) ou enveloppée ({<methode>_response: {resp_result}}).
function respResult(data) {
  if (data.resp_result) return data.resp_result;
  const wrapper = Object.keys(data).find(k => k.endsWith('_response'));
  return wrapper ? data[wrapper].resp_result : null;
}

function toList(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x;
  if (Array.isArray(x.product)) return x.product;
  if (x.product) return [x.product];
  return [];
}

// Recherche de produits triés par ventes récentes (LAST_VOLUME_DESC).
async function searchProducts(keywords, { page = 1, pageSize = 50, sort = 'LAST_VOLUME_DESC' } = {}) {
  const data = await call('aliexpress.affiliate.product.query', {
    keywords,
    sort,
    page_no: page,
    page_size: Math.min(50, pageSize),
    target_currency: 'USD',
    target_language: 'EN',
    platform_product_type: 'ALL',
    tracking_id: process.env.AE_TRACKING_ID,
    ship_to_country: process.env.AE_SHIP_TO || undefined,
  });
  const r = respResult(data);
  if (!r) return [];
  if (r.resp_code && String(r.resp_code) !== '200') {
    // 405 et équivalents = aucun résultat pour ces mots-clés
    if (/no ?data|not ?found|empty/i.test(r.resp_msg || '')) return [];
    throw new Error(`AliExpress resp_code ${r.resp_code} ${r.resp_msg || ''}`.trim());
  }
  return toList(r.result && r.result.products).map(normalize);
}

function normalize(p) {
  const price = parseFloat(p.target_sale_price || p.sale_price || p.app_sale_price || '');
  return {
    source: 'aliexpress',
    id: String(p.product_id || ''),
    title: String(p.product_title || '').trim(),
    url: p.product_detail_url || (p.product_id ? `https://www.aliexpress.com/item/${p.product_id}.html` : ''),
    image: p.product_main_image_url || (Array.isArray(p.product_small_image_urls) ? p.product_small_image_urls[0] : null) || null,
    video: p.product_video_url && /\.(mp4|m3u8|webm)(\?|$)/i.test(p.product_video_url) ? p.product_video_url : null,
    priceUsd: Number.isFinite(price) ? price : null,
    volume: parseInt(p.lastest_volume, 10) || 0,
    rating: p.evaluate_rate || null,
    category: [p.first_level_category_name, p.second_level_category_name].filter(Boolean).join(' > '),
  };
}

module.exports = { isConfigured, sign, call, searchProducts, normalize };
