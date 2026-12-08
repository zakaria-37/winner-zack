# Winner-Zack

Application mobile (PWA) de veille des produits **winners** mondiaux de bagagerie multifonction, pour fabriquer des concepts génériques en Algérie.

- Veille automatique SANS IA : API officielle AliExpress + algorithmes (Claude en option)
- Liens directs, photos, vidéos YouTube/TikTok intégrées
- Score « winner » calculé localement : ventes, plateforme, tendance, faisabilité, vos préférences
- Bouton **Suivre** : l'app apprend vos niches et y cherche davantage à la veille suivante ; **Masquer** = signal négatif
- Base PostgreSQL : historique des ventes de chaque produit
- S'installe sur iPhone sans App Store (Safari → Partager → Sur l'écran d'accueil)

## Variables d'environnement

| Clé | Rôle |
| --- | --- |
| `DATABASE_URL` | PostgreSQL (fourni par Render ou Supabase) |
| `AE_APP_KEY` / `AE_APP_SECRET` | **Moteur principal** : clés de l'API AliExpress Affiliate (openservice.aliexpress.com) |
| `AE_TRACKING_ID` | Tracking ID AliExpress Portals (facultatif) |
| `MIN_VOLUME` | Ventes récentes minimum pour garder un produit (défaut 50) |
| `MIN_FEATURES` | Fonctions détectées minimum (défaut 1) |
| `AE_QUERIES_PER_RUN` | Requêtes AliExpress par niche et par veille (défaut 3) |
| `AE_PAGES_PER_QUERY` | Pages de 50 produits par requête (défaut 2 ; les pages 3-4 sont lues un tour sur deux) |
| `AE_REFRESH_PER_RUN` | Produits déjà connus relus à chaque veille pour suivre leurs ventes (défaut 40) |
| `RETAIL_DA_PER_USD` / `WHOLESALE_DA_PER_USD` | Estimation des prix en dinars à partir du prix AliExpress (défaut 260 / 160) |
| `ANTHROPIC_API_KEY` | Clé Claude : active la recherche profonde **une fois par jour** |
| `CLAUDE_DAILY` | `1` (défaut) = recherche profonde Claude quotidienne ; `0` = jamais |
| `CLAUDE_DAILY_SCHEDULE` | Heure de la recherche du jour (défaut `0 7 * * *` = 7 h, heure d'Alger) |
| `CLAUDE_DAILY_MODEL` | Modèle (défaut `claude-opus-5-5`) |
| `CLAUDE_DAILY_SEARCHES` / `CLAUDE_DAILY_PRODUCTS` | Recherches web max (défaut 20) / produits visés (défaut 30) |
| `USE_CLAUDE=1` | Déconseillé (coûteux) : Claude à CHAQUE veille en plus des algorithmes |
| `MAX_PER_QUERY` | Produits gardés par requête AliExpress (défaut 20) |
| `APP_PASSWORD` | Mot de passe de l'app (recommandé) |
| `CRON_KEY` | Clé pour déclencher la veille depuis l'extérieur : `/api/cron?key=…` |
| `ANTHROPIC_MODEL` | Modèle (défaut `claude-sonnet-5-5`) |
| `NICHES_PER_RUN` | Niches fouillées par veille (défaut 4) |
| `MAX_SEARCHES_PER_NICHE` | Recherches web max par niche (défaut 8) |
| `CRON_SCHEDULE` | Fréquence de la veille (ex. `*/5 * * * *` = toutes les 5 min ; défaut chaque jour à 6h) |
| `DISCOVERY_EVERY` | Une veille « découverte » de nouvelles niches toutes les N veilles (défaut 6, 0 = jamais) |
| `KEEP_AWAKE` | `1` = empêche Render d'endormir le serveur gratuit |

## Moteur sans IA (par défaut)

À chaque veille, l'app interroge l'API AliExpress (`aliexpress.affiliate.product.query`, tri par ventes récentes) avec 3 requêtes × 2 pages pour une niche (jusqu'à 300 produits lus ; mots-clés appris de vos ★ ou fournis au départ), relit les produits déjà connus (`aliexpress.affiliate.productdetail.get`) pour suivre leurs ventes, puis :
- garde les sacs (catégorie ou mots du titre) avec assez de ventes récentes ;
- détecte les fonctions dans le titre (compartiment chaussures, poche humide, USB, antivol, isotherme, 3-en-1…), la matière et la difficulté de fabrication ;
- estime les prix en dinars ; calcule la tendance sur ~24 h (ventes d'aujourd'hui contre celles d'il y a au moins 20 h ; historique : un point par heure) ;
- toutes les `DISCOVERY_EVERY` veilles, cherche large (produits chauds `aliexpress.affiliate.hotproduct.query` + recherche) et crée des niches « tendance : … » à partir des expressions qui reviennent dans les produits qui se vendent le plus.

## Recherche profonde Claude (une fois par jour)

Chaque jour à 7 h (heure d'Alger), une seule recherche Claude (`claude-opus-5-5`, effort `high`, jusqu'à 20 recherches web) couvre toutes les niches et tous les marchés et ajoute jusqu'à 30 produits, nouvelles niches comprises. Elle n'est jamais relancée moins de 20 h après la précédente (rattrapage automatique si le serveur dormait). Bouton « Lancer la recherche du jour » dans l'onglet Recherche.

### Méthode

Chaque veille fouille un marché différent, à tour de rôle : États-Unis, Chine / fournisseurs, TikTok et réseaux, Europe, Moyen-Orient et Afrique du Nord, Asie. Méthode en 4 étapes : classements des meilleures ventes, preuves de ventes chiffrées, viralité vidéo, prix fournisseur. Les veilles « découverte » cherchent des concepts qui montent hors des niches connues et créent les nouvelles niches automatiquement.

## Lancer en local

```bash
npm install
npm run dev   # base en mémoire, http://localhost:3000
```

## Règle

Fabriquer uniquement des designs génériques inspirés de la fonction : jamais le nom, le logo ou un motif déposé d'une marque.
