# 🚆 Destination Mystère — Spécifications & document d'instructions

> **Jeu de devinette d'itinéraire en plusieurs modes.** Le mode **quotidien** génère chaque jour un trajet entre une ville française (avec gare) et une ville européenne, calculé en transports en commun uniquement ; deux modes **à la demande** (5 trajets à difficulté modulable, et France & train) sont générés à la volée (§1.5). Le joueur ne voit que la ville de départ et la durée totale ; il doit localiser la destination sur une carte. Les indices se débloquent essai après essai.

**Noms de code possibles :** *Destination Mystère*, *Terminus*, *Dernier Arrêt*, *Cap Final*.

---

## 1. Règles du jeu

### 1.1 Le défi quotidien

- **Départ** : une ville de France possédant **au minimum une gare de train**.
- **Destination** : une ville d'Europe (hors France), joignable en transports en commun.
- **Itinéraire** : le **plus rapide** combinant uniquement **train, avion et transports publics urbains/interurbains** (métro, tram, bus, RER, TER, TGV, etc.). Aucun trajet en voiture ni à pied de bout en bout (les correspondances à pied courtes sont tolérées).
- Le défi est **identique pour tous les joueurs** le même jour (comme Wordle).

### 1.2 Déroulement d'une partie

| Étape | Ce que le joueur voit |
|---|---|
| **Ouverture** | Ville de départ + **durée totale du trajet** (portes-à-portes) |
| **Essai 1** | Clic sur la carte → rattaché à la **ville > 5 000 habitants la plus proche** |
| **Après chaque clic** | La ville devinée est épinglée sur la carte avec sa **distance à la destination secrète** (« à X km du but ») |
| **Après l'échec 1** | **Indice A** : la liste ordonnée des **modes de transport**, ramenés aux seules catégories **transports urbains / avion / train** (ex. « Transports urbains → Avion → Transports urbains »), **sans les durées**. Un **RER compte comme transport urbain** (« Transports urbains », jamais « Train ») ; chaque **TER compte comme train** |
| **Après l'échec 2** | **Indice B** : les **modes de l'indice A et les durées des segments ensemble** (ex. « Transports urbains — 36 min → Avion — 107 min → Transports urbains — 31 min ») |
| **Après l'échec 3** | **Indice C** : le **nom des lignes / compagnies** (ex. « TER Grand Est, TGV inOui, Air France, Métro ligne 14 ») |
| **Après l'échec 4** | **Indice D** : un **point de correspondance** du trajet — jamais la destination, ni l'avant-dernier arrêt |
| **Après l'échec 5** | **Indice E** : le **pays de la destination secrète** — il ne reste alors plus qu'**un seul essai** (le 6ᵉ ; le total de 6 essais est inchangé) |
| **Essai 6** | Dernier essai : victoire à 250 pts, sinon **score de proximité** (§1.3) |
| **Après l'échec 6** | Révélation de la destination + score de proximité sur la **dernière** réponse (d < 300 km) |

- **Maximum : 6 essais.** Une proposition est juste si la ville rattachée au clic est la ville de destination.
- **Au démarrage d'une partie, seules la ville de départ et la durée totale sont affichées** — pas d'écran de règles (M6) ; les règles s'apprennent via le **tutoriel** lancé depuis l'accueil (`/jouer?tutoriel=1` : partie de démonstration sur le fixture, 1 tour, rejouable). Le bouton « Accueil » n'apparaît qu'à la **fin de la partie** (écran de résultat final), jamais après une manche intermédiaire.
- Après chaque clic, afficher la ville devinée sur la carte (épingle) **et la distance à vol d'oiseau entre la ville devinée et la destination secrète** (« à X km du but »), pour que le joueur puisse s'orienter.

### 1.3 Score

| Essai où la destination est trouvée | Score |
|---|---|
| 1ᵉʳ | 1000 |
| 2ᵉ | 850 |
| 3ᵉ | 700 |
| 4ᵉ | 550 |
| 5ᵉ | 400 |
| 6ᵉ | 250 |
| Échec (6ᵉ clic raté) | **Score de proximité dégressif** : la **dernière** réponse rapporte arrondi de 250 × (1 − d/300) où d = sa distance à la destination — multiplicateur (1 − d/300) inversement proportionnel à la distance, donc toujours ≤ 250 (victoire au 6ᵉ essai : être proche ne rapporte jamais plus que trouver) ; **0 si d dépasse 300 km** |

- **Multiplicateur par itinéraire** (match en 3 itinéraires, difficulté échelonnée) : le score de la manche est multiplié par **×1 pour le 1ᵉʳ itinéraire, ×1,5 pour le 2ᵉ, ×2 pour le 3ᵉ** (le plus difficile rapporte le plus) ; le score final est le total des trois manches multipliées.
- **Difficulté échelonnée** : la **destination** du 1ᵉʳ itinéraire est tirée parmi les **villes majeures (≥ 50 000 hab.)**, celle du 2ᵉ parmi les villes **≥ 20 000 hab.**, celle du 3ᵉ parmi **toutes les villes du corpus** (seuil `minPopulationForSlot`, appliqué à la destination uniquement — le départ peut être n'importe quelle ville du corpus à chaque itinéraire). Le niveau est affiché sur chaque itinéraire et **seules les villes possibles (≥ seuil) sont affichées et cliquables** pendant la manche : filtre serveur dans `/api/cities` (constellation) et dans le snap de `/api/guess` et `/api/snap` (`getSnapperForFloor`, seuil lu depuis la session).
- **Une seule partie quotidienne par jour en production** (modes à la demande : illimité, §1.5) : pas de « rejouer » à l'écran final du mode quotidien (`DELETE /api/session` refusé hors développement) ; l'écran final propose un **partage du résultat** (WhatsApp, X, feuille de partage système) dont le texte ne contient **jamais les itinéraires** (date + carrés 🟥/🟩 + points uniquement, anti-spoiler).
- Classement du jour trié par **score décroissant**, puis par **temps de résolution** (horodatage serveur) croissant pour départager les égalités.
- Statistiques joueur : série de jours consécutifs joués (*streak*), moyenne de score, taux de réussite.

### 1.4 Boucle de jeu

```mermaid
flowchart TD
  A["Ouverture de la partie"] --> B["Affichage : ville de départ + durée totale"]
  B --> C["Clic du joueur sur la carte"]
  C --> D["Rattachement à la ville > 5000 hab la plus proche"]
  D --> E{"Bonne ville ?"}
  E -- "Oui" --> F["Fin : score selon le nombre d'essais"]
  E -- "Non" --> G{"Nombre d'essais < 6 ?"}
  G -- "Oui" --> H["Déblocage de l'indice suivant"]
  H --> C
  G -- "Non" --> I["Révélation de la destination, score de proximité (§1.3)"]
```

---

### 1.5 Modes de jeu

Trois modes, un **moteur commun** : quelle que soit la partie, une manche se joue en **6 essais maximum** avec les indices A→E de §1.2 et le score de §1.3 ; la destination et le tracé de l'itinéraire ne sont révélés qu'en fin de manche. Le tracé est demandé dès la fin de la manche et **jamais affiché sur la manche suivante** : côté client, un compteur de requête (`traceReqRef` dans `GameScreen.tsx`) ignore toute réponse de tracé arrivée en retard (passage à l'itinéraire suivant / reroll entre-temps).

| Mode | `GameMode` | Manches | Génération | Difficulté | Unicité de partie |
|---|---|---|---|---|---|
| **Quotidien** | `DAILY` | 3 itinéraires, multiplicateurs ×1 / ×1,5 / ×2, seuils de destination 50 000 / 20 000 / toutes les villes (§1.3) | cron 05:00, PRNG seedé par la date (`date`, `date#r2`, `date#r3`) — identique pour tous les joueurs | échelonnée par slot | **1 partie / joueur / jour**, classement du jour |
| **À la demande** | `ON_DEMAND` | **3 à 5 itinéraires** (`rounds`, choisi au lancement), multiplicateurs échelonnés de ×1 à ×2 sur les N manches (proposition : linéaires, ex. 5 manches → ×1 / ×1,25 / ×1,5 / ×1,75 / ×2) | **à la volée** à la création du match (`POST /api/match`), seed aléatoire, itinéraires calculés par le même planner, vérifiés (§6) et **stockés en base** (`AdHocMatch`, §4) | **modulable : périmètre + 3 niveaux + nombre de tours choisis au lancement** (ci-dessous) | illimité (rate limiting, §7), pas de classement |

Le mode à la demande se configure sur une page dédiée (`/a-la-demande`, atteinte depuis l'écran d'accueil `/`) avec trois réglages transmis ensuite à `/jouer` en query string (`?scope=…&difficulty=…&rounds=…`) :

- **Périmètre** (`scope`) : `europe` (train + avion, comme le quotidien) ou `france` (**France & train** : départ et arrivée = villes françaises avec gare, **100 % rail**, `forceZone = 'fr'`, `allowAir = false`). Le périmètre filtre aussi les villes affichées/cliquables : `ScopeFilter.destCountry` (ex. `"FR"`) est appliqué côté serveur dans `/api/cities` et le snap (`getSnapperForFloor(floor, country)`) — les villes inéligibles ne sont jamais servies — et la carte démarre centrée sur le pays du périmètre (France) ;
- **Difficulté** (`difficulty`) : 3 niveaux selon la taille des villes autorisées comme destination — mêmes seuils que le quotidien ;
- **Nombre de tours** (`rounds`) : entier entre 3 et 5 ;
- **Distance au but** (`showDistance`, query `distance=0/1`) : quand false, le serveur ne sert **aucun kilométrage** (`PublicGuess.distanceKm = null`, `lastDistanceKm = null`) ; chaque essai ne renvoie qu'une **bande floue** (`PublicGuess.distanceBand`, `lastBand`) — mot + couleur selon la distance : *ultra lointain* (noir, ≥ 2000 km), *très lointain* (rouge sombre, ≥ 1000), *lointain* (rouge clair, ≥ 500), *distance moyenne* (orange, ≥ 200), *proche* (vert, ≥ 100), *très proche* (bleu, < 100). **Périmètre France : seuils divisés par deux** (`distanceBandFor`, `src/lib/format/distance-band.ts`).

| Niveau | `Difficulty` | Destinations autorisées (tous périmètres) |
|---|---|---|
| Facile | `EASY` | villes ≥ 50 000 hab. |
| Normal | `NORMAL` | villes ≥ 20 000 hab. |
| Difficile | `HARD` | toutes les villes du corpus |

Le **tutoriel** est un cas particulier du mode à la demande : `POST /api/match { tutorial: true }` crée un match `scope = "tutorial"`, 1 tour, bâti sur le fixture figé (`data/fixtures/demo-journey.json`) — la partie générique qui explique comment jouer, lancée depuis le panneau tutoriel de l'accueil. Des **panneaux tutoriel** s'y affichent (un à la fois, en bas à gauche, validés par « Compris » et mémorisés en sessionStorage par match) : au démarrage, principe du jeu + où voir départ / durée / essais ; après la 1ʳᵉ tentative, signification de la distance (ou de la bande colorée si distance masquée) ; à chaque indice A→E débloqué, où le trouver et ce qu'il signifie. Logique : `src/lib/tutorial.ts` (`tutorialPanelsFor`, testée) ; rendu : `src/components/game/TutorialPanels.tsx`.

Le niveau s'affiche sur chaque manche et **seules les villes possibles sont affichées et cliquables** pendant la manche (même filtre serveur que le quotidien : `/api/cities`, snap de `/api/guess` et `/api/snap`).

**Règles communes aux modes à la demande** : le match est créé par le serveur (`POST /api/match` avec `scope` + `difficulty` + `rounds`) ; les itinéraires sont générés et vérifiés comme en quotidien puis stockés — la partie est **rejouable** et **déterministe** tant que le match existe. Pas de classement (score purement personnel). Rate limiting : **un seul match à la demande actif par joueur** à la fois, et un nombre limité de créations par jour (ex. 10). L'écran d'accueil (`/`) affiche l'état du match quotidien via `GET /api/home` — **en lecture seule** : aucune session créée, aucun itinéraire généré depuis l'accueil.

---

## 2. Architecture recommandée

**Stack retenue** (un seul dépôt, full-stack TypeScript) :

| Couche | Choix | Justification |
|---|---|---|
| Framework | **Next.js 14+ (App Router, TypeScript)** | Front + API dans un seul projet, SSR, déploiement simple |
| Base de données | **PostgreSQL + Prisma** | Modèle relationnel naturel (défi du jour, parties, classement) ; PostGIS utile pour le rattachement ville |
| Carte | **MapLibre GL JS + tuiles OpenFreeMap** | Gratuit, sans clé API, open source |
| Tâche quotidienne | **Cron** (Vercel Cron, GitHub Actions ou node-cron sur VPS) | Génération du défi 1×/jour |
| Auth | NextAuth (e-mail/magic link ou identifiants) | Nécessaire pour le classement multi-joueurs |
| Tests | Vitest | Logique de score, indices et rattachement testables unitairement |

**Principe directeur : le serveur fait autorité.** Le client ne reçoit **jamais** la destination ni l'itinéraire complet avant la fin de la partie. Toute la logique (rattachement du clic, déblocage des indices, score) s'exécute côté serveur.

---

## 3. Structure de dossiers

```text
destination-mystere/
├── README.md
├── package.json
├── tsconfig.json
├── next.config.mjs
├── .env.example              # DATABASE_URL, SNCF_API_TOKEN, CRON_SECRET, AUTH_SECRET
├── .gitignore
│
├── prisma/
│   ├── schema.prisma          # Modèle de données (§4)
│   └── seed.ts                # Import des villes et aéroports
│
├── data/                      # Données statiques versionnées
│   ├── cities/
│   │   ├── cities.france.json # Villes françaises > 5000 hab, avec flag hasTrainStation
│   │   └── cities.europe.json  # Villes européennes > 5000 hab (destinations possibles)
│   └── airports/
│       └── airports.europe.json  # Aéroports (OpenFlights filtrés)
│
├── scripts/
│   ├── prepare-cities.ts      # Télécharge/filtre GeoNames → data/cities/*.json
│   ├── prepare-airports.ts    # Filtre OpenFlights → data/airports/
│   └── import-db.ts           # Importe les JSON en base
│
├── src/
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── page.tsx                        # Accueil (M6) : panneau quotidien (GET /api/home) + accès partie à la demande
│   │   ├── a-la-demande/
│   │   │   └── page.tsx                    # Config partie à la demande : périmètre, difficulté, tours (3–5)
│   │   ├── jouer/
│   │   │   └── page.tsx                    # Écran de jeu (carte + indices)
│   │   ├── classement/
│   │   │   ├── page.tsx                    # Classement du jour
│   │   │   └── archives/page.tsx           # Défis passés + stats globales
│   │   ├── connexion/page.tsx
│   │   ├── inscription/page.tsx
│   │   └── api/
│   │       ├── challenge/route.ts          # GET  : défi du jour (payload masqué)
│   │       ├── home/route.ts               # GET  : résumé du match du jour pour l'accueil (lecture seule, M6)
│   │       ├── match/route.ts              # POST : crée/reprend un match à la demande ; GET : état du match actif
│   │       ├── match/guess/route.ts        # POST : proposition (lat/lng) sur le match à la demande
│   │       ├── match/next/route.ts         # POST : itinéraire suivant du match à la demande
│   │       ├── guess/route.ts              # POST : proposer un point (lat/lng du clic)
│   │       ├── hint/route.ts               # GET  : indices déjà débloqués (jamais +)
│   │       ├── leaderboard/route.ts
│   │       ├── auth/[...nextauth]/route.ts
│   │       └── cron/generate-daily/route.ts  # POST protégé par CRON_SECRET
│   │
│   ├── components/
│   │   ├── map/
│   │   │   ├── GameMap.tsx                 # Carte MapLibre, gestion du clic
│   │   │   ├── GuessPin.tsx                # Épingles des propositions
│   │   │   └── RouteOverlay.tsx            # Tracé de l'itinéraire (fin de partie)
│   │   ├── game/
│   │   │   ├── ClueBoard.tsx               # Panneau des indices révélés
│   │   │   ├── AttemptHistory.tsx
│   │   │   ├── EndScreen.tsx               # Score + révélation + itinéraire complet
│   │   │   └── StreakBadge.tsx
│   │   ├── leaderboard/
│   │   │   └── LeaderboardTable.tsx
│   │   └── ui/                             # Boutons, modales, toasts
│   │
│   ├── lib/
│   │   ├── db.ts               # Client Prisma singleton
│   │   ├── auth.ts
│   │   ├── geo/
│   │   │   ├── snap.ts         # Clic (lat/lng) → ville > 5000 hab la plus proche
│   │   │   ├── grid-index.ts   # Index geohash pour un snap rapide
│   │   │   └── haversine.ts
│   │   └── format/
│   │       └── duration.ts     # Formatage des durées (7 h 42)
│   │
│   └── server/                 # Logique métier — uniquement côté serveur
│       ├── game-service.ts     # État de partie, essais, déblocage d'indices, score
│       ├── daily-challenge.ts   # Sélection déterministe du duo de villes (seed = date)
│       ├── ad-hoc-match.ts      # Génération à la volée des matchs à la demande (§1.5) + tutoriel
│       ├── scope-filters.ts     # Filtres de villes PAR PÉRIMÈTRE (paramétré, §1.5)
│       ├── scoring.ts
│       ├── hints.ts            # Projette un itinéraire en indices A/B/C/D
│       └── routing/
│           ├── planner.ts      # Compare rail seul vs rail+avion → itinéraire le plus rapide
│           ├── sncf.ts         # Client API SNCF/Navitia (rail)
│           ├── flights.ts      # Estimation des vols (distance orthodromique)
│           └── types.ts        # Segment, Journey, JourneyLeg...
│
└── tests/
    ├── scoring.test.ts
    ├── hints.test.ts
    ├── snap.test.ts
    └── daily-challenge.test.ts
```

**Convention importante :** tout ce qui touche à la vérité du jeu (itinéraire, indices, score) vit dans `src/server/` et n'est **jamais importé par du code client**. Le dossier `components/` n'accède aux données que via les routes API.

---

## 4. Modèle de données

```mermaid
erDiagram
    CITY ||--o{ DAILY_CHALLENGE : "depart"
    CITY ||--o{ DAILY_CHALLENGE : "destination"
    DAILY_CHALLENGE ||--o{ GAME_SESSION : "propose"
    AD_HOC_MATCH ||--o{ GAME_SESSION : "contient"
    USER ||--o{ GAME_SESSION : "joue"
    GAME_SESSION ||--o{ GUESS : "contient"
    USER ||--o{ USER_STATS : "possede"

    CITY {
        string id PK
        string name
        string country
        float lat
        float lng
        int population
        boolean hasTrainStation
    }
    DAILY_CHALLENGE {
        date date PK "une seule ligne par jour"
        string originCityId FK
        string destCityId FK
        json journey "segments complets"
        int totalDurationMin
        datetime generatedAt
    }
    GAME_SESSION {
        string id PK
        string userId FK
        string mode "GameMode : DAILY | ON_DEMAND"
        date challengeDate FK "renseigné si DAILY"
        string adHocMatchId FK "renseigné si mode à la demande"
        string status "ACTIVE | WON | LOST"
        int attemptCount
        int score
        datetime finishedAt
    }
    AD_HOC_MATCH {
        string id PK
        string mode "ON_DEMAND"
        string scope "europe | france (France & train : 100 % rail) | tutorial"
        string difficulty "EASY | NORMAL | HARD"
        int rounds "1 (tutoriel) ou 3..5"
        boolean showDistance "false = aucune distance au but servie (distance=0)"
        string seed "graine aléatoire de la génération"
        json routes "les N itinéraires (journey complets), §1.5"
        datetime createdAt
        datetime expiresAt "nettoyage des matchs abandonnés"
    }
    GUESS {
        string id PK
        string sessionId FK
        int attemptNumber
        float clickLat
        float clickLng
        string snappedCityId "ville rattachee"
        boolean correct
    }
    USER {
        string id PK
        string email
        string pseudo
        string passwordHash
    }
    USER_STATS {
        string userId PK
        int currentStreak
        int bestStreak
        int totalScore
        int gamesPlayed
        int gamesWon
    }
```

- **Unicité** : `DAILY` → une session par (joueur, `challengeDate`) ; modes à la demande → une session par (joueur, `adHocMatchId`), avec **un seul match à la demande actif par joueur** (§1.5).

**Contenu de `journey` (JSON)** — c'est la structure pivot du jeu :

```jsonc
{
  "totalDurationMin": 412,
  "segments": [
    {
      "mode": "rail",                    // rail | air | urban | intercity_bus
      "modeDetail": "TER",               // TER, TGV, Métro, Tram, Bus, Avion...
      "lineOrCarrier": "TER Grand Est",  // indice C
      "durationMin": 38,                 // indice B
      "from": "Reims",
      "to": "Paris-Est",
      "intermediateStops": ["Château-Thierry"] // pour l'indice E
    }
    // ...
  ]
}
```

Chaque indice est une **projection** de cette structure : A = `modeDetail` de chaque segment, ramené aux catégories **transports urbains / avion / train** (RER = transports urbains, TER = train) ; B = modes de A + `durationMin` ; C = + `lineOrCarrier` ; D = **nom des compagnies empruntées** (affinement de `lineOrCarrier`) ; E = une **destination intermédiaire** du trajet, jamais la dernière ni l'avant-dernière étape. Un seul champ, `journey`, alimente toute la mécanique — simple à maintenir et à tester.

**Normalisation des noms de lignes** (à la source, MOTIS/Navitia — `routing/line-names.ts`) : « EST 9050 » → **Eurostar**, « IC 12 » → **Intercités**, métro « 14 »/« M14 » → **« métro 14 »**.

---

## 5. Sources de données externes

### 5.1 Trains et transports publics — API SNCF (Navitia)

- **Endpoint :** `https://api.sncf.com/v1/coverage/sncf/…` — l'API SNCF repose sur Navitia ; documentation sur doc.navitia.io.
- **Accès :** token gratuit, authentification HTTP Basic (username = le token, mot de passe vide). Demande sur digital.sncf.com/startup/api/token.
- **Quotas :** ~150 000 requêtes/mois, ~5 000/jour — largement suffisant car **la génération ne tourne qu'une fois par jour** (et non par joueur).
- **Couverture :** horaires théoriques TGV, TER, Transilien, Intercités, et trains internationaux vendus par la SNCF (Eurostar, TGV Lyria, ICE, etc.).
- **Endpoints utiles :** `/journeys` (itinéraires porte-à-porte avec correspondances), `/places` (autocomplétion), `/vehicle_journeys`.
- **Limite à documenter :** la couverture gratuite est centrée sur la France et les trains qu'elle vend. Pour les tronçons urbains à l'étranger (métro de Berlin, bus de Varsovie), compléter par une **estimation paramétrique** (vitesse moyenne par mode) plutôt que par une API dédiée. C'est acceptable pour un jeu : l'important est la vraisemblance et la cohérence.

### 5.2 Avions — estimation (pas d'API payante)

> ⚠️ **Amadeus Self-Service (tier gratuit) a fermé aux nouveaux comptes le 17 juillet 2026.** Ne pas bâtir le jeu dessus.

Recommandation pour la v1 : **estimer les vols sans API**.

1. Base **OpenFlights** (domaine public) : aéroports du monde avec coordonnées et codes IATA.
2. Vol = aéroport majeur le plus proche de la ville de départ → aéroport majeur le plus proche de la destination (avec liaison probable).
3. **Durée de vol estimée** = distance orthodromique ÷ 800 km/h + 35 min de marge (taxi, embarquement). Ajouter les tronçons train vers/depuis les aéroports via l'API SNCF.
4. Le planificateur (`planner.ts`) compare **rail seul vs rail + avion** et retient le plus rapide.

Piste d'évolution (optionnelle) : sandbox gratuite de **Duffel** pour des durées de vol réelles si le besoin s'en fait sentir.

### 5.3 Villes > 5 000 habitants — GeoNames

- Fichier **`cities5000.zip`** (licence CC-BY 4.0, gratuit) : toutes les villes du monde de plus de 5 000 habitants avec coordonnées et population.
- `scripts/prepare-cities.ts` filtre : bbox Europe, population > 5 000, sépare France (enrichie du flag `hasTrainStation` via la liste des gares voyageurs SNCF / l'API Navitia) et reste de l'Europe.
- Le rattachement du clic se fait **sur ce jeu de données en base** (~20–30 000 villes en Europe), avec un index spatial (geohash ou PostGIS `KNN`) pour que le snap soit en quelques millisecondes.

### 5.4 Fond de carte

- **MapLibre GL JS** + tuiles **OpenFreeMap** : gratuits, sans clé, sans limite dure. Alternative : MapTiler (tier gratuit).

### 5.5 Variables d'environnement

```text
DATABASE_URL=postgresql://...
SNCF_API_TOKEN=...        # token Navitia/SNCF
CRON_SECRET=...           # protège /api/cron/generate-daily
AUTH_SECRET=...           # NextAuth
NEXT_PUBLIC_MAP_TILES_URL=https://tiles.openfreemap.org/styles/liberty
```

---

## 6. Génération quotidienne de l'itinéraire

1. **Cron à 05:00 (Europe/Paris)** : `POST /api/cron/generate-daily` (protégé par `CRON_SECRET`).
2. **Sélection déterministe** : PRNG avec **la date comme graine** (`date`, `date#r2`, `date#r3` pour les 3 itinéraires) → le même duo de villes pour tous, reproductible en cas de régénération. Contraintes de sélection : distance min/max, ville de départ avec `hasTrainStation = true` (n'importe quelle ville du corpus), destination dans un pays desservi. **Difficulté échelonnée par slot, sur la destination uniquement** : seuil de population de la destination = ≥ 50 000 hab. (itinéraire 1), ≥ 20 000 hab. (itinéraire 2), toutes les villes du corpus (itinéraire 3).
3. **Calcul** : `planner.ts` interroge l'API SNCF (rail) + le module vols (estimation), assemble 2 à 3 itinéraires candidats, retient le plus rapide, le normalise en `journey` (§4).
4. **Stockage** dans `DailyChallenge` (une ligne par date, upsert).
5. **Repli (fallback)** : si les APIs échouent, réutiliser un itinéraire de la réserve (`data/` ou table `FallbackRoute`) plutôt que de laisser le jour sans défi. Générer systématiquement le défi de **J+1** en avance.
6. **Budget API** : quelques requêtes par jour maximum, très en dessous du quota SNCF.
7. **Mode à la demande (§1.5)** : pas de cron — la génération a lieu **à la création du match** (`POST /api/match` avec `scope` + `difficulty` + `rounds`) : seed aléatoire (`crypto`), sélection des paires selon le périmètre et le niveau (mêmes contraintes que ci-dessus, plus les filtres : `scope = 'france'` = départ et destination en France avec gare, `forceZone = 'fr'`, `allowAir = false`), calcul et **vérification identiques** au quotidien (chaînage, legs rejoués à leur horaire, optimalité), puis stockage des `rounds` itinéraires dans `AdHocMatch.routes`. Le match est ensuite servi depuis la base, sans régénération par joueur. Repli sur le fixture si la génération échoue.

---

## 7. Sécurité et anti-triche (multi-joueurs)

Le client ne doit **jamais** pouvoir deviner la destination par inspection du code ou du réseau.

- **Payload du défi** (`GET /api/challenge`) : ville de départ (nom, coordonnées), durée totale, indices déjà débloqués. **Jamais** `journey`, **jamais** les coordonnées de la destination.
- **Proposition** (`POST /api/guess`) : le client n'envoie que `lat`/`lng` du clic. C'est le **serveur** qui rattache à la ville la plus proche, vérifie, incrémente les essais, débloque l'indice suivant et renvoie le nouvel état.
- Les indices sont servis **par le serveur uniquement selon le nombre d'essais enregistré** — pas de déblocage côté client.
- Une seule `GameSession` par joueur et par jour (contrainte d'unicité).
- **Limitation de débit** sur `/api/guess` (ex. 1 req/s) et vérification d'authentification.
- La révélation complète (`journey`) n'est renvoyée qu'à la fin de partie (victoire ou 6 échecs), ou après la fin de la journée pour les curieux qui n'ont pas joué (page archives).
- Le tracé de l'itinéraire sur la carte n'apparaît qu'à l'écran de fin.
- **Modes à la demande** : les `journey` du match sont stockés dans `AdHocMatch` et servis manche par manche exactement comme le quotidien — **jamais de `journey` avant la fin de la manche**. Rate limiting sur `POST /api/match` (un seul match actif par joueur, ex. max 10 créations/jour), en plus de la limite sur `/api/guess`.

---

## 8. Jalons de développement (à passer au modèle, jalon par jalon)

> Donner **un jalon à la fois** au modèle, avec les critères d'acceptation. Ne pas demander tout le projet d'un bloc : chaque jalon reste vérifiable, et le contexte reste dans la fenêtre du modèle.

**M0 — Socle.** ✅ Réalisé. Projet Next.js + Prisma + Postgres créé, `.env.example`, lint et tests configurés.
✔ Critères : `npm run dev` démarre une page blanche ; `npm test` passe.

**M1 — Données.** ✅ Réalisé. Scripts `prepare-cities` / `prepare-airports` + import en base ; index spatial ; `snap.ts` renvoie la ville la plus proche. Jeux de données générés : 2 076 villes françaises (1 450 avec gare à moins de 3 km), 17 572 destinations européennes, 1 031 aéroports.
✔ Critères (validés sur données réelles) : le snap est **exact** — identique à la force brute sur 300 clics aléatoires ; médiane ≈ 0,03 ms, p95 ≈ 0,4 ms ; tests unitaires du snap, du geohash (ancres Wikipédia) et du haversine. *Ajustement* : « un clic à 20 km de Reims renvoie Reims » n'est pas réaliste — les communes de 5 000–10 000 habitants (Bétheny, Tinqueux, Cormontreuil, Épernay) entourent les grandes villes ; le test retenu vérifie Reims sur la ville même et à 2 km dans les azimuts dégagés, cf. §11.5.

**M2 — Génération du défi.** `daily-challenge.ts` (PRNG seedé), clients `sncf.ts` / `flights.ts`, `planner.ts`, route cron, fallback, modèle `DailyChallenge`.
✔ Critères : le cron crée un défi pour la date du jour avec `journey` complet et durée totale cohérente ; relancer deux fois donne le même duo de villes ; un échec API bascule sur le fallback.

**M3 — Jeu solo.** Écran de jeu avec carte MapLibre, clic → snap → vérification serveur, déblocage des indices A→E, distance au but après chaque clic, score et score de proximité, écran de fin avec tracé de l'itinéraire.
✔ Critères : impossible de trouver la destination dans la réponse réseau avant la fin ; la séquence d'indices respecte §1.2 ; tests de `hints.ts` et `scoring.ts`.

**M4 — Multi-joueurs.** Auth, `GameSession` unique/joueur/jour, classement du jour, archives, streaks.
✔ Critères : deux comptes sur le même défi obtiennent le même itinéraire ; le classement trie par score puis temps de résolution.

**M5 — Finition.** Partage du résultat (texte type « 🟩⬜ Trouvé en 3 essais ! » sans révéler la destination), archives publiques des anciens défis, statistiques joueur, page « Comment jouer ».
✔ Critères : le partage ne fuite aucune information sur les défis non joués.

**M6 — Écran principal et configuration à la demande.** ✅ Réalisé. Page d'accueil `/` (page par défaut) : panneau **quotidien** mis en avant — « jouer » tant que la partie n'est pas jouée, **score affiché une fois terminée** (via `GET /api/home`, lecture seule : aucune session créée ni itinéraire généré depuis l'accueil) — panneau **à la demande** menant à `/a-la-demande` (périmètre `europe` / `france`, difficulté `EASY` / `NORMAL` / `HARD`, tours 3–5, transmis à `/jouer` en query string `?scope=…&difficulty=…&rounds=…`) et panneau **tutoriel** (`/jouer?tutoriel=1`). Bouton « Accueil » sur les écrans de fin de partie ; écran d'intro des règles retiré (départ + durée seuls au démarrage).
✔ Critères : `GET /api/home` ne contient ni destination ni journey (§7) et ne crée rien en base ; `/` et `/a-la-demande` rendent ; tests unitaires (`home`, `on-demand`) ; build OK.

**M6b — Génération des parties à la demande.** ✅ Réalisé. `POST /api/match` (`scope` + `difficulty` + `rounds`, ou `{tutorial:true}`), modèles `AdHocMatch` + `GameSession.mode`, N = 3 à 5 manches avec multiplicateurs échelonnés de ×1 à ×2 (`routeScoreMultiplier(i, N)`), filtre serveur des villes cliquables selon le niveau ; le **périmètre filtre via `SCOPE_FILTERS`** (paramétré : prédicats + tirage avion + bornes) — `france` = 100 % rail entre villes françaises avec gare. Un seul match actif par joueur (même config = reprendre, `fresh=true` = nouveau), rate limit 10 créations/jour. Tutoriel = match 1 tour sur le fixture. `GET /api/match`, `POST /api/match/guess`, `POST /api/match/next`, `/api/route-geometry?match=adhoc`.
✔ Critères : un match de N itinéraires vérifiés est généré à la volée et rejouable ; aucun `journey` n'est renvoyé avant la fin de la manche ; le mode quotidien reste limité à 1 partie/joueur/jour ; tests unitaires (`scope-filters`, `adhoc-state`, `scoring` N manches, `public-state` à N manches).

---

## 9. Prompt maître à passer au modèle

> À copier-coller en début de conversation avec le modèle de code, en joignant le présent document.

```text
Tu es un développeur full-stack senior. Tu construis « Destination Mystère », un jeu web
quotidien multi-joueurs. Je te fournis un document de spécification complet : lis-le
intégralement avant d'écrire la moindre ligne de code, et respecte-le à la lettre.

CONTEXTE DU JEU
Chaque jour, le système génère l'itinéraire le plus rapide (transports en commun, train,
avion uniquement) entre une ville française possédant une gare et une ville européenne.
Le joueur voit la ville de départ et la durée totale, puis clique sur une carte pour
devine la destination ; son clic est rattaché à la ville de plus de 5 000 habitants la
plus proche. La distance à la destination s'affiche après chaque clic. Après chaque
erreur, un indice se débloque : (A) modes de transport (transports urbains / avion /
train), (B) modes et durées des segments ensemble, (C) lignes/compagnies, (D) point de
correspondance intermédiaire, (E) pays de la destination (après le 5e échec : il ne
reste alors qu'un seul essai). 6 essais maximum ; score de 1000 (1er essai) à 250 (6e),
multiplié par itinéraire (×1 / ×1,5 / ×2) ; en cas d'échec au 6e, score de proximité
dégressif sur la dernière réponse : 250 × (1 − d/300), 0 si d dépasse 300 km.
À terme, le jeu proposera plusieurs modes de jeu (quotidien + partie à la demande :
périmètre Europe ou France & train, difficulté et nombre de tours au choix,
cf. §1.5 du document) ; le mode quotidien reste le mode de référence.

RÈGLES NON NÉGOCIABLES
1. Logique 100 % côté serveur : la destination et l'itinéraire complet ne sont JAMAIS
   envoyés au client avant la fin de la partie.
2. Le rattachement du clic (lat/lng → ville > 5000 hab la plus proche) se fait côté
   serveur, sur la base GeoNames importée, avec un index spatial.
3. Les indices sont servis par le serveur selon le nombre d'essais enregistré en base.
4. Le défi du jour est identique pour tous les joueurs : sélection déterministe par
   PRNG avec la date comme graine.
5. Génération de l'itinéraire UNE FOIS par jour via cron (API SNCF/Navitia pour le
   rail, estimation orthodromique pour les vols), avec itinéraire de repli si les
   APIs échouent. Aucune génération à la volée par joueur.

STACK ET STRUCTURE
Next.js 14+ (App Router, TypeScript strict), PostgreSQL + Prisma, MapLibre GL JS +
tuiles OpenFreeMap, NextAuth, Vitest. Suis exactement la structure de dossiers du
document de spécification. Le dossier src/server/ ne doit jamais être importé par
du code client.

MODALITÉS DE TRAVAIL
Nous avançons jalon par jalon (M0 à M5, cf. §8 du document). À chaque jalon :
- écris le code complet, sans fonctions vides ni TODO ;
- ajoute les tests unitaires du jalon et fais-les passer ;
- liste à la fin ce qui est fait, ce qui reste, et les variables d'environnement
  à définir.
Attends ma validation d'un jalon avant de passer au suivant. Si une information
te manque, choisis l'option la plus simple et signale-la explicitement plutôt que
de demander et d'attendre.

QUALITÉ ATTENDUE
TypeScript strict sans any non justifié ; gestion d'erreur explicite sur tous les
appels d'API externes (timeout + fallback) ; durées en minutes entières côté métier,
formatées à l'affichage ; commits/étapes courts et lisibles.
```

---

## 10. Pièges à éviter (rétro-planning des erreurs classiques)

- **Ne pas calculer l'itinéraire à chaque joueur** : un défi par jour, stocké, servi depuis la base.
- **Ne pas envoyer le `journey` au client** même « masqué » : filtrer côté serveur, toujours.
- **Ne pas payer pour les vols** : l'Amadeus gratuit est fermé aux nouveaux comptes ; l'estimation orthodromique suffit à un jeu.
- **Ne pas faire le snap en parcourant 30 000 villes** : index geohash ou PostGIS.
- **Ne pas laisser la date du client piloter quoi que ce soit** : fuseau Europe/Paris, graine = date serveur, sinon un joueur peut rejouer ou deviner le lendemain.
- **Ne pas générer des indices à la main** : tout découle de la projection du champ `journey` (§4) ; un seul endroit à maintenir.
- **Ne pas bâtir sur l'API temps réel** : les horaires théoriques suffisent ; le temps réel n'apporte rien à un puzzle et double les points de panne.

---

## 11. Prochaines décisions à prendre (hors périmètre du modèle)

1. **Nom définitif + domaine.** À trancher avant le M5 (partage, page d'accueil).
2. **Déploiement.** Vercel + Postgres managé (Neon, Supabase) est le chemin le plus court ; un VPS suffit aussi (node-cron + Docker).
3. **Curseur de difficulté.** Ajouter plus tard un filtrage des destinations par distance (ex. défis « courts » en début de semaine, longs le week-end) — le champ `journey` et la graine datée le permettent sans migration.
4. **Villes ambiguës.** Décider de la politique pour les homonymes (ex. Saint-Étienne) : identification par `id` GeoNames, jamais par nom.
5. **Seuil de population des villes « devinables ».** Constat M1 : autour des grandes villes, des communes de 5 000–10 000 habitants captent les clics approchants (à 20 km de Reims, le clic rattache à Bétheny, Épernay ou Fismes). Options : (a) garder la règle stricte > 5 000 hab. (comportement actuel, fidèle à la demande initiale) ; (b) réserver les villes devinables à un seuil supérieur (ex. > 15 000 hab.) tout en rattachant le clic sur le jeu complet — le joueur verrait « proche de X » quand il vise une banlieue. Décision attendue avant le jalon M3 (elle change le référentiel de comparaison, pas l'algorithme).
6. **Mode à la demande (§1.5).** Décisions prises à l'écran (M6) : périmètre `europe` / `france`, difficulté = 3 seuils de population, tours 3–5. Restent ouverts : multiplicateurs exacts échelonnés de ×1 à ×2 sur N manches (proposé : linéaires, ex. 5 manches → ×1 / ×1,25 / ×1,5 / ×1,75 / ×2) ; classement ou non pour les parties à la demande (proposé : non, score personnel) ; quota de créations de matchs par jour (proposé : 10 créations, 1 match actif à la fois).
