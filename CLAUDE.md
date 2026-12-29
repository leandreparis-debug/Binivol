# Règles permanentes — Binivole

## Produit

L'application s'appelle **Binivole** (logo « binivole. »). Les noms techniques restent
`binivol` (dépôt, `package.json`, base, `binivol_share`, URL, cookies, clés d'import).

Binivole gère les bénévoles de l'unité locale (UL) de Versailles de la Croix-Rouge française :
candidature, intégration (dossier signé en ligne, compte Gaia, NIVOL), formations, nominations,
points de suivi, départ. Les bénévoles **n'ont pas de compte** ; les candidats remplissent leur
dossier depuis un lien sécurisé, sur téléphone.

**Tout responsable avec un compte actif voit tout et peut tout modifier** (ADR-074). Six
**fonctions**, cumulables et facultatives, répartissent les alertes, les rappels et les blocs de
« Chiffres » ; elles ne donnent aucun droit. À l'écran, « fonction », jamais « profil » (le code et
la base gardent `Profile`, `user_profiles`) :

| Fonction      | Suit                                                   |
| ------------- | ------------------------------------------------------ |
| **TOPAZE**    | DLUS : toute l'unité                                   |
| **ACTION**    | adjoint missions de secours : bénévoles PSC / PSE      |
| **LASER**     | adjoint urgence : bénévoles TCAU et/ou PSE             |
| **FORMAT**    | adjoint formation interne : formations de tous         |
| **FORMAT GP** | adjoint formation grand public : formateurs/assistants |
| **DIAMANT**   | adjoint animation des équipes : candidats, intégration |

## Architecture portable (obligatoire)

- Next.js 15 App Router, Server Components par défaut, React 19, TypeScript strict
  (`noUncheckedIndexedAccess`), Tailwind v4 (CSS-first, `@theme`), pnpm.
- PostgreSQL standard, Prisma comme seul accès aux données (à partir de l'étape 2).
- Production sur un VPS, avec Docker (ADR-078, `docs/deploy.md`). L'application reste portable :
  - **jamais** de SDK ni de service propre à un hébergeur dans le code métier (Supabase, Vercel…) ;
  - fichiers derrière `StorageService`, mails derrière `MailService` (SMTP), tâches planifiées
    via une route HTTP protégée ;
  - Docker fourni et fonctionnel.
- **Les composants et les pages n'accèdent jamais à la base.** Chaîne autorisée :
  page / action / route → `src/server/services` → `src/server/repositories` → Prisma.
- Toute entrée est validée par Zod (variables d'environnement incluses, `src/lib/env.ts`).
- Fichiers : `StorageService` (`src/server/storage/`, pilotes `local` et `s3`), clés aléatoires,
  type vérifié par la signature binaire, **jamais d'URL publique ni présignée** : tout fichier
  est servi par une route qui vérifie les droits et écrit un `AccessLog` (`docs/storage.md`).

## Aucune donnée réelle

Les données de bénévoles sont des données personnelles classées C3 confidentiel. Dans le dépôt,
les tests, les seeds, les captures et les exemples : **uniquement des données synthétiques**,
marquées « Données fictives » à l'écran (`FakeDataBanner`) **en mode démonstration seulement**
(`AUTH_DEMO_LOGIN`, `DemoDataBanner`) : la production n'affiche pas ce bandeau. Jamais de vrai
nom, NIVOL, mail, téléphone ni adresse.

**La production, elle, contient de vraies personnes** : ne jamais lire ni copier leurs fiches. Des
totaux seulement, si c'est nécessaire.

## Langue

Interface **en français** (libellés, messages, erreurs, dates `JJ/MM/AAAA`, fuseau
`Europe/Paris`), **tutoiement** partout (`tutoiement.test.ts`), phrases courtes. Code, noms de fichiers, variables, commentaires de code et commits **en
anglais**. Routes en kebab-case français (`/benevoles`, `/candidats`, `/formations`, `/chiffres`).

## Direction artistique

- **« Version claire »** (ADR-073 ; `docs/design-system.md`) : pages blanches, texte noir,
  bandeau vert pâle, cartes de rayon 24 à icône dans l'angle, menu flottant. Police Plus Jakarta
  Sans (`next/font`, auto-hébergée).
- Couleurs par les tokens de `src/app/globals.css`. Verts, jaune, saumon, lilas et ciel sont des
  **fonds sous du texte noir** : jamais de texte coloré pâle, jamais de blanc dessus
  (`contrast.test.ts`, `colourUsage.test.ts`).
- **Un état a toujours un mot**, jamais la seule couleur. L'élément choisi : fond, contour noir
  de 1 px et gras (`src/components/ui/Chosen.tsx`).
- **Bord des champs noir**, pas vert : écart voulu avec les maquettes.
- **Une seule `StatCard variant="highlight"` par écran.**
- **Motifs (hachures) réservés aux données**, jamais en décoration.
- Boutons, menu, recherche et étiquettes en pilule ; champs de rayon 16 ; pas d'ombre sur les
  cartes. Jamais de rayon écrit en dur quand un token existe.
- Logo : `src/components/ui/Logo.tsx`, jamais de croix rouge.
- Accessibilité WCAG 2.1 AA : contraste ≥ 4,5:1, focus visible (`focus-ring`), cibles ≥ 44 px,
  `prefers-reduced-motion` respecté, champs à 16 px sur mobile.
- Composants dans `src/components/ui/`, écrits à la main, typés, documentés en JSDoc, `className`
  fusionnable via `cn()`.
- La taille `sm` du `Button` (44 px, texte plus petit) sert aux lignes de liste.

## Menu

Cinq rubriques, décrites dans `src/components/layout/sections.ts` : **Aujourd'hui**,
**Bénévoles**, **Parcours**, **Formations**, **Chiffres** (`/chiffres`). Dans le bandeau à partir
de 1024 px, en menu flottant en bas en dessous. Recherche, cloche et compte en haut ;
l'administration (`/admin`, `adminGroups.ts`, trois groupes) et l'aide sont dans le compte. Le menu
est le même pour tous. Une page que la matrice interdirait n'aurait pas d'onglet.

## Base de données

- Modèle documenté dans `docs/data-model.md` ; le schéma est `prisma/schema.prisma`.
- Toute évolution passe par `pnpm db:migrate --create-only`, puis relecture du SQL avant
  application. **Ne jamais modifier une migration déjà poussée** : en ajouter une nouvelle.
- SQL brut uniquement dans les migrations (`CHECK`, déclencheurs, fonctions) ; un index partiel
  s'écrit dans le schéma, sous la forme restituée par PostgreSQL.
- **Pas de suppression physique** de données métier : `archivedAt` ou annulation tracée
  (`cancelledAt`, `cancelledById`, `cancelReason`). Les journaux sont en ajout seul.
- Toute écriture métier passe par `withAudit()` (`src/server/audit.ts`) ; les valeurs sensibles
  sont masquées.
- Les données sensibles sont dans `PersonSensitive`, `EmergencyContact` et `Document` : ne
  jamais les charger dans une liste ni les écrire dans un log.
- NIVOL : toujours via `normalizeNivol()` (11 chiffres + 1 lettre).
- `pnpm test:db` (base réelle) avant de pousser une modification du schéma ou de `src/server/`.
- Production : `db:seed:base` **uniquement**. `db:seed:demo` et `db:fresh` sont réservés aux
  bases locales (ils le vérifient).
- **Jamais de vrai classeur ni de fichier `.xlsx` réel dans le dépôt** : seuls les classeurs
  fictifs de `tests/fixtures/` (générés par `pnpm fixtures:classeur`) sont versionnés. Le fichier
  importé n'est jamais stocké (`src/server/import/`).

## Connexion et droits

- Seuls les responsables se connectent : identifiant + mot de passe (argon2id), compte ouvert par
  un lien d'invitation d'un autre responsable (`docs/auth.md`, ADR-070). Les liens d'accès ne sont stockés
  que par leur empreinte SHA-256, à usage unique ; jamais de mot de passe ni de jeton dans un log.
  Les droits sont décrits dans `docs/permissions.md`, généré par `pnpm docs:permissions`.
- **Toutes les règles d'accès sont dans la politique** (`src/server/policy/`) : `can()` est
  pure, la matrice est dans `matrix.ts` et accorde tout à tout compte actif. Seule exception : la
  **tâche privée** (sans projet, sans autre assigné que son auteur) n'existe que pour son auteur.
  Continuer d'appeler `can()`, `authorize()` et `visibleSql()` partout.
- **Les fonctions ne servent qu'à `src/server/policy/concern.ts`** (qui reçoit quelles alertes,
  quels rappels, quels chiffres). Jamais de test de fonction ailleurs pour autoriser ou refuser.
  Ce qu'aucune fonction tenue ne suit arrive à tout le monde.
- Le dernier compte actif ne se désactive pas ; un compte actif peut n'avoir aucune fonction.
- **Toute action serveur passe par `defineAction`** (`src/server/actions/defineAction.ts`),
  ou par `definePublicAction` pour les seules actions sans session (connexion, liens d'accès,
  déconnexion, dossier en ligne).
  Un test d'architecture le vérifie.
- **Les données sensibles ne se lisent que par `src/server/sensitive.ts`**, qui journalise
  chaque consultation dans `access_logs`, **et le dossier en ligne que par
  `src/server/dossier/store.ts`** (revue journalisée, contexte « dossier »). Un test
  d'architecture le vérifie.
- **Dossier en ligne** (`docs/dossier.md`) : le jeton n'est jamais stocké ni journalisé (seule
  son empreinte SHA-256) ; les actions du candidat passent par `definePublicAction` et relisent
  le cookie de dossier ; le NIVOL et l'e-mail CRF déclarés ne sont jamais reportés dans la fiche.
- E-mails uniquement par `MailService` (`src/server/mail/`, `docs/mail.md`).
- **Signature électronique** (`docs/signature.md`) : codes stockés en HMAC seulement, PDF
  officiels remplis depuis `src/server/pdf/mappings.ts` et **aplatis**, modèles de
  `assets/modeles/` vérifiés par leur SHA-256 figé dans le code (jamais de modèle de
  remplacement), rien n'est régénéré en silence (nouvelle version, l'ancienne archivée). Le
  module `src/server/dossier/signing.ts` est le troisième module sensible autorisé.
- Chaque page appelle `requirePageAccess(action)` (ou `authorizePage` avec la personne) ; le
  middleware n'est pas une sécurité.
- **Jamais de donnée sensible dans le rendu initial d'une page** : elle s'affiche à la demande,
  par une action serveur qui passe par `readPersonSensitive` (journalisée). Seul l'âge, dérivé,
  sort de `sensitive.ts` sans journal.
- **Les listes filtrent en SQL avant de compter et de paginer** : `visibleSql()`
  (`src/server/policy/visibility.ts`), miroir de `can()`, testé contre lui sur le seed. Toute
  modification de la matrice se reporte dans `visibility.ts`.
- Sans compte actif, toute page mène à la connexion. Une personne inconnue et la tâche privée d'un
  autre sont **introuvables** (404, « Tâche introuvable. »), jamais « interdites ». La page 403 ne
  sert que si une restriction revient dans la matrice.
- **Passages d'étape des candidatures** : uniquement par la machine pure
  `src/server/candidacy/machine.ts` ; chaque passage porte l'étape attendue (concurrence) et écrit
  un `CandidacyEvent` dans la même transaction (`docs/integration.md`).
- Le compte et ses fonctions se relisent en base à chaque requête (`getActor`) : ne jamais les mettre en
  cache dans un cookie ou une session.
- La connexion démo (`AUTH_DEMO_LOGIN`) sert au développement et aux tests, **jamais en
  production** (`false` dans le `docker-compose.yml` du serveur). `AUTH_DEMO_ON_VERCEL` (ADR-035)
  ne concerne que l'ancien hébergement de test.

## Production et déploiement

- https://binivole.fr tourne sur le VPS, dans `/opt/apps/binivol`. **Suivre `docs/deploy.md`** ; la
  connexion au serveur est dans `VPS-README.md`, hors dépôt. Ne plus utiliser Vercel ni Supabase.
- `deploy.sh` déploie `main`, migre puis lance `db:seed:base` **pendant que l'ancienne version sert
  encore** : une migration doit fonctionner avec les deux versions.
- **Sauvegarder la base et les documents avant chaque déploiement** (`docs/sauvegarde.md`).
- **Pas de `migrate reset`, de `db push`, ni de SQL d'écriture à la main en production.**
- Jamais de `ports` sur une base, jamais de volume Docker supprimé. Demander avant toute action
  destructive sur le serveur.
- **Les secrets ne passent jamais par la conversation** : on les saisit sur le serveur. Ni mot de
  passe, ni clé, ni jeton dans un message, un commit ou un log.
- **Le dépôt est public** : jamais l'état du jour du serveur (ce qui manque, ce qui ne tourne pas, chemins
  des sauvegardes) dans un fichier versionné ou un commit. Le dépôt garde la règle et le mode
  d'emploi ; l'état va dans les notes privées du responsable.

## Workflow

- Conventional Commits : `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`, `ci:`.
  Un ou plusieurs commits par point de spécification.
- **`pnpm verify` avant chaque commit** (format, lint sans avertissement, typecheck, tests).
  `pnpm test:db` et `pnpm test:e2e` avant de pousser une étape.
- Aucun `console.log` laissé, aucun `any`, aucun secret en dur (`.env.example` documenté).
- Journal des décisions : `docs/decisions.md`. Design system : `docs/design-system.md`.
