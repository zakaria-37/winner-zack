// Algorithmes de veille SANS IA : requêtes, filtres, analyse du titre, découverte de niches.

// Requêtes de recherche (anglais : la langue qui marche le mieux sur les places de marché) pour les niches de départ.
const NICHE_QUERIES = {
  'sac à dos convertible (tote / sac à dos / bandoulière)': ['convertible backpack tote', '3 in 1 backpack shoulder bag', 'convertible backpack purse'],
  'cabas 3-en-1 travail avec compartiment repas et PC': ['lunch tote bag laptop compartment', 'work tote bag insulated lunch', '3 in 1 tote bag laptop'],
  'sac à langer maman avec table à langer': ['diaper bag backpack changing station', 'mommy bag changing pad', 'diaper bag multifunction'],
  'sac de voyage week-end avec compartiment chaussures': ['weekender bag shoe compartment', 'travel duffel bag wet pocket', 'overnight bag toiletry bag'],
  'sac bandoulière / sling bag': ['sling bag crossbody', 'chest bag anti theft', 'crossbody sling bag usb'],
  'organiseurs de voyage (cubes de compression, trousses suspendues)': ['compression packing cubes', 'hanging toiletry bag', 'travel organizer bag set'],
  'sac de sport avec compartiment chaussures et poche humide': ['gym bag shoe compartment wet pocket', 'sports duffel backpack', 'gym backpack wet dry'],
  'sac ordinateur multi-poches antivol': ['anti theft laptop backpack usb', 'laptop backpack multifunction', 'business backpack usb charging'],
  'sac à dos bagage cabine (personal item) viral TikTok': ['travel backpack personal item', 'carry on backpack expandable', 'flight approved travel backpack'],
  'sac isotherme / lunch bag multifonction': ['insulated lunch bag', 'lunch backpack cooler', 'cooler bag multifunction'],
};

// Recherches larges pour la DÉCOUVERTE de nouvelles niches.
const DISCOVERY_QUERIES = [
  'multifunction bag', 'travel bag', 'backpack', 'crossbody bag', 'tote bag', 'organizer bag',
  'storage bag', 'waist bag', 'handbag women', 'men bag', 'kids backpack', 'cosmetic bag',
  'phone bag', 'camera bag', 'bike bag', 'pet carrier bag', 'beach bag', 'tool bag',
];

// Fonctions détectées dans le titre. hard = augmente la difficulté de fabrication.
const FEATURES = [
  { re: /multi-?function(al)?|multi-?purpose/i, fr: 'multifonction' },
  { re: /\b[2-6]\s*-?\s*in\s*-?\s*1\b|\b[2-6]in1\b/i, fr: 'plusieurs-en-1' },
  { re: /convertible|transformable|detachable strap/i, fr: 'convertible' },
  { re: /shoe (compartment|pocket|bag)|shoes compartment/i, fr: 'compartiment chaussures' },
  { re: /wet( and |&|\s*\/\s*| )?dry|wet pocket|waterproof pocket/i, fr: 'poche humide' },
  { re: /\busb\b|charging port/i, fr: 'port USB', hard: true },
  { re: /anti-?theft|hidden (pocket|zip)|rfid/i, fr: 'antivol' },
  { re: /laptop|computer|notebook/i, fr: 'pochette PC' },
  { re: /insulated|thermal|cooler|isotherm/i, fr: 'isotherme', hard: true },
  { re: /changing (pad|station|mat)/i, fr: 'matelas à langer', hard: true },
  { re: /expandable|extendable/i, fr: 'extensible', hard: true },
  { re: /compression/i, fr: 'compression' },
  { re: /trolley sleeve|luggage strap|luggage sleeve/i, fr: 'sangle trolley' },
  { re: /bottle holder|water bottle/i, fr: 'porte-gourde' },
  { re: /large capacity|big capacity/i, fr: 'grande capacité' },
  { re: /multi-?pocket|multiple pockets|many pockets/i, fr: 'multi-poches' },
  { re: /hanging|hook/i, fr: 'suspendu' },
  { re: /foldable|folding|packable/i, fr: 'pliable' },
  { re: /waterproof|water-?resistant/i, fr: 'imperméable' },
  { re: /toiletry|cosmetic|makeup/i, fr: 'trousse' },
  { re: /lunch/i, fr: 'compartiment repas' },
];

const MATERIALS = [
  [/oxford/i, 'Oxford'], [/nylon/i, 'Nylon'], [/polyester/i, 'Polyester'], [/canvas/i, 'Toile'],
  [/\bpu\b|pu leather|faux leather|vegan leather/i, 'Simili cuir (PU)'], [/genuine leather|cow ?hide|\bleather\b/i, 'Cuir'],
  [/neoprene/i, 'Néoprène'], [/mesh/i, 'Filet'], [/denim|jean/i, 'Jean'], [/felt/i, 'Feutre'],
];

const BAG_WORDS = /\b(bag|bags|backpack|rucksack|knapsack|tote|pouch|organi[sz]er|duffel|duffle|suitcase|luggage|wallet|purse|sling|crossbody|handbag|satchel|cube|cubes|holdall|messenger|fanny|waist pack|carrier)\b/i;

function isBagProduct(item) {
  return /luggage|bag/i.test(item.category || '') || BAG_WORDS.test(item.title || '');
}

function analyzeTitle(title = '') {
  const feats = FEATURES.filter(f => f.re.test(title));
  const functions = [...new Set(feats.map(f => f.fr))];
  const material = (MATERIALS.find(([re]) => re.test(title)) || [null, ''])[1];
  const hard = feats.filter(f => f.hard).length;
  const difficulty = hard >= 2 || functions.length >= 6 ? 'difficile' : hard === 1 || functions.length >= 3 ? 'moyen' : 'facile';
  return { functions, material, difficulty, multiScore: functions.length };
}

const STOP = new Set(('a an and or the for with of to in on by from at as new hot 2024 2025 2026 2027 women men woman man ' +
  'ladies girls boys kids unisex female male fashion style styles casual cute large small big mini pcs pc set 1pc ' +
  'portable outdoor travel bag bags color colors black white pink blue red green brown grey gray khaki ' +
  'model models product products item items quality high best top sale selling hot newest brand original free shipping').split(' '));

function words(title) {
  return title.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
}

// Mots-clés appris d'un produit : une petite expression de recherche (ce que l'utilisateur « suit »).
function keywordsOf(title) {
  const ws = words(title);
  const noun = (title.match(BAG_WORDS) || [''])[0].toLowerCase();
  const parts = [...new Set(ws.slice(0, 4))];
  if (noun && !parts.includes(noun)) parts.push(noun);
  return parts.join(' ').trim();
}

const round100 = n => Math.round(n / 100) * 100;
const RETAIL_DA_PER_USD = parseFloat(process.env.RETAIL_DA_PER_USD || '260');
const WHOLESALE_DA_PER_USD = parseFloat(process.env.WHOLESALE_DA_PER_USD || '160');

// Transforme un produit d'une source en fiche pour la base (même format qu'avant).
function toRawProduct(item) {
  const a = analyzeTitle(item.title);
  const proof = [`${item.volume.toLocaleString('en-US')}+ vendus récemment (AliExpress)`, item.rating ? `${item.rating} d'avis positifs` : null]
    .filter(Boolean).join(' · ');
  return {
    name: item.title.slice(0, 160),
    url: item.url,
    platform: item.source,
    sales_proof: proof,
    price: item.priceUsd != null ? `${item.priceUsd.toFixed(2)} $` : null,
    functions: a.functions.join(', '),
    material: a.material,
    difficulty: a.difficulty,
    price_da: item.priceUsd ? Math.max(500, round100(item.priceUsd * RETAIL_DA_PER_USD)) : null,
    wholesale_da: item.priceUsd ? Math.max(300, round100(item.priceUsd * WHOLESALE_DA_PER_USD)) : null,
    image_url: item.image,
    video_url: item.video,
    keywords: keywordsOf(item.title),
    _multi: a.multiScore,
  };
}

// Requêtes à lancer pour une niche : mots-clés appris d'abord, puis la liste de départ, puis le nom.
function queriesForNiche(niche) {
  const learned = (niche.keywords || '').split(',').map(s => s.trim()).filter(Boolean);
  const base = NICHE_QUERIES[niche.name] || [];
  const out = [...learned.slice(-3).reverse(), ...base];
  if (!out.length) out.push(niche.name);
  return [...new Set(out)];
}

// Découverte : expressions (2-3 mots) qui reviennent dans les produits qui se vendent le plus,
// et qui ne sont couvertes par aucune niche connue. Deux expressions qui désignent surtout
// les mêmes produits (ex. « pet carrier » et « carrier backpack ») ne comptent qu'une fois.
function discoverPhrases(items, knownText, { minProducts = 3, max = 3, maxOverlap = 0.5 } = {}) {
  const known = knownText.toLowerCase();
  const stats = new Map();
  items.forEach((it, idx) => {
    const ws = words(it.title);
    for (let n = 2; n <= 3; n++) {
      for (let i = 0; i + n <= ws.length; i++) {
        const g = ws.slice(i, i + n).join(' ');
        const s = stats.get(g) || { ids: new Set(), weight: 0 };
        if (s.ids.has(idx)) continue;
        s.ids.add(idx);
        s.weight += Math.log10(it.volume + 10);
        stats.set(g, s);
      }
    }
  });
  const candidates = [...stats.entries()]
    .filter(([g, s]) => s.ids.size >= minProducts && !known.includes(g) && !g.split(' ').every(w => known.includes(w)))
    .sort((a, b) => b[1].weight - a[1].weight || a[0].split(' ').length - b[0].split(' ').length);
  const picked = [];
  for (const [g, s] of candidates) {
    const overlaps = picked.some(p => {
      let common = 0;
      for (const id of s.ids) if (p.ids.has(id)) common++;
      return common / Math.min(s.ids.size, p.ids.size) > maxOverlap;
    });
    if (!overlaps) picked.push({ g, ids: s.ids });
    if (picked.length >= max) break;
  }
  return picked.map(p => p.g);
}

module.exports = { NICHE_QUERIES, DISCOVERY_QUERIES, analyzeTitle, isBagProduct, toRawProduct, queriesForNiche, discoverPhrases, keywordsOf };
