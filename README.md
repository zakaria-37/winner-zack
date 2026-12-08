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
| `MIN_VOLUME` | Ventes récentes minimum pour garder un produit (défaut 100) |
| `MIN_FEATURES` | Fonctions détectées minimum (défaut 1) |
| `RETAIL_DA_PER_USD` / `WHOLESALE_DA_PER_USD` | Estimation des prix en dinars à partir du prix AliExpress (défaut 260 / 160) |
| `ANTHROPIC_API_KEY` + `USE_CLAUDE=1` | Facultatif : ajoute la recherche par Claude en plus des algorithmes |
| `APP_PASSWORD` | Mot de passe de l'app (recommandé) |
| `CRON_KEY` | Clé pour déclencher la veille depuis l'extérieur : `/api/cron?key=…` |
| `ANTHROPIC_MODEL` | Modèle (défaut `claude-sonnet-5-5`) |
| `NICHES_PER_RUN` | Niches fouillées par veille (défaut 4) |
| `MAX_SEARCHES_PER_NICHE` | Recherches web max par niche (défaut 8) |
| `CRON_SCHEDULE` | Fréquence de la veille (ex. `*/5 * * * *` = toutes les 5 min ; défaut chaque jour à 6h) |
| `DISCOVERY_EVERY` | Une veille « découverte » de nouvelles niches toutes les N veilles (défaut 6, 0 = jamais) |
| `KEEP_AWAKE` | `1` = empêche Render d'endormir le serveur gratuit |

## Moteur sans IA (par défaut)

À chaque veille, l'app interroge l'API AliExpress (`aliexpress.affiliate.product.query`, tri par ventes récentes) avec les mots-clés de la niche (appris de vos ★ ou fournis au départ), puis :
- garde les sacs (catégorie ou mots du titre) avec assez de ventes récentes ;
- détecte les fonctions dans le titre (compartiment chaussures, poche humide, USB, antivol, isotherme, 3-en-1…), la matière et la difficulté de fabrication ;
- estime les prix en dinars ; suit l'évolution des ventes d'une veille à l'autre (tendance) ;
- toutes les `DISCOVERY_EVERY` veilles, cherche large et crée des niches « tendance : … » à partir des expressions qui reviennent dans les produits qui se vendent le plus.

## Recherche profonde avec Claude (option `USE_CLAUDE=1`)

Chaque veille fouille un marché différent, à tour de rôle : États-Unis, Chine / fournisseurs, TikTok et réseaux, Europe, Moyen-Orient et Afrique du Nord, Asie. Méthode en 4 étapes : classements des meilleures ventes, preuves de ventes chiffrées, viralité vidéo, prix fournisseur. Les veilles « découverte » cherchent des concepts qui montent hors des niches connues et créent les nouvelles niches automatiquement.

## Lancer en local

```bash
npm install
npm run dev   # base en mémoire, http://localhost:3000
```

## Règle

Fabriquer uniquement des designs génériques inspirés de la fonction : jamais le nom, le logo ou un motif déposé d'une marque.
