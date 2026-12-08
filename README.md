# Winner-Zack

Application mobile (PWA) de veille des produits **winners** mondiaux de bagagerie multifonction, pour fabriquer des concepts génériques en Algérie.

- Recherche profonde quotidienne (Amazon, AliExpress, Alibaba, Walmart, Temu, Shein, TikTok) via Claude + recherche web
- Liens directs, photos, vidéos YouTube/TikTok intégrées
- Score « winner » calculé localement : ventes, plateforme, tendance, faisabilité, vos préférences
- Bouton **Suivre** : l'app apprend vos niches et y cherche davantage à la veille suivante ; **Masquer** = signal négatif
- Base PostgreSQL : historique des ventes de chaque produit
- S'installe sur iPhone sans App Store (Safari → Partager → Sur l'écran d'accueil)

## Variables d'environnement

| Clé | Rôle |
| --- | --- |
| `DATABASE_URL` | PostgreSQL (fourni par Render ou Supabase) |
| `ANTHROPIC_API_KEY` | Clé API Claude pour la recherche profonde |
| `APP_PASSWORD` | Mot de passe de l'app (recommandé) |
| `CRON_KEY` | Clé pour déclencher la veille depuis l'extérieur : `/api/cron?key=…` |
| `ANTHROPIC_MODEL` | Modèle (défaut `claude-sonnet-5-5`) |
| `NICHES_PER_RUN` | Niches fouillées par veille (défaut 4) |
| `MAX_SEARCHES_PER_NICHE` | Recherches web max par niche (défaut 8) |
| `CRON_SCHEDULE` | Fréquence de la veille (ex. `*/5 * * * *` = toutes les 5 min ; défaut chaque jour à 6h) |
| `DISCOVERY_EVERY` | Une veille « découverte » de nouvelles niches toutes les N veilles (défaut 6, 0 = jamais) |
| `KEEP_AWAKE` | `1` = empêche Render d'endormir le serveur gratuit |

## Recherche profonde

Chaque veille fouille un marché différent, à tour de rôle : États-Unis, Chine / fournisseurs, TikTok et réseaux, Europe, Moyen-Orient et Afrique du Nord, Asie. Méthode en 4 étapes : classements des meilleures ventes, preuves de ventes chiffrées, viralité vidéo, prix fournisseur. Les veilles « découverte » cherchent des concepts qui montent hors des niches connues et créent les nouvelles niches automatiquement.

## Lancer en local

```bash
npm install
npm run dev   # base en mémoire, http://localhost:3000
```

## Règle

Fabriquer uniquement des designs génériques inspirés de la fonction : jamais le nom, le logo ou un motif déposé d'une marque.
