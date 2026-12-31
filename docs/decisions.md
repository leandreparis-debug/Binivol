# Journal des décisions (ADR)

Format court : contexte, décision, conséquences. Une entrée par décision, dans l'ordre.

## ADR-001 — Stack : Next.js 15, React 19, TypeScript strict, Tailwind v4, pnpm

**Contexte.** Une application interne, utilisée sur PC par six profils de responsables et sur
téléphone par les candidats, développée par une petite équipe assistée.

**Décision.** Next.js 15 (App Router, Server Components par défaut), React 19, TypeScript
`strict` + `noUncheckedIndexedAccess`, Tailwind CSS v4 (configuration CSS-first), pnpm. Tests
unitaires Vitest + Testing Library, e2e Playwright + axe. Composants UI écrits à la main, Radix
uniquement pour les primitives (Slot, DropdownMenu, Dialog).

**Conséquences.** Un seul framework pour le rendu, les routes API et les pages publiques.
Le rendu côté serveur limite le JavaScript envoyé aux téléphones des candidats. Pas de kit UI
complet à maintenir ni à thémer.

## ADR-002 — Portabilité : Vercel + Supabase en test, VPS en cible

**Contexte.** La phase de test tourne sur Vercel avec Supabase, utilisé **uniquement comme base
PostgreSQL**. La cible est un VPS auto-hébergé.

**Décision.** Aucun SDK Supabase, aucune authentification Supabase, aucune Edge Function, aucune
dépendance propre à Vercel dans le code métier. PostgreSQL standard via Prisma. Fichiers derrière
une interface `StorageService`, mails derrière `MailService` (SMTP), tâches planifiées exposées par
une route HTTP protégée appelée par un cron externe. Docker (`Dockerfile` multi-étapes,
`docker-compose.yml` avec `postgres:16`) fourni dès l'étape 1.

**Conséquences.** La migration vers le VPS se résume à changer `DATABASE_URL`, l'implémentation
du stockage et le cron. Le prix : ne pas profiter des services managés de Supabase.

## ADR-003 — Couche `src/server/` : repositories et services

**Contexte.** Les Server Components rendent tentant l'accès direct à la base depuis les pages.

**Décision.** Les pages, actions et routes appellent des services dans `src/server/services`,
qui appellent des repositories dans `src/server/repositories`, qui seuls importent Prisma. Les
entrées sont validées par Zod avant d'atteindre un service. Le dossier est créé vide à l'étape 1
avec un README qui fixe la règle.

**Conséquences.** Les droits par profil (étape 3) se vérifient à un seul endroit, les services.
Les tests unitaires des règles métier n'ont pas besoin d'un rendu React.

## ADR-004 — Direction artistique : le noir agit, l'accent signale

**Contexte.** Un outil consulté quotidiennement, qui doit rester calme et lisible, et dont les
statuts ont des conséquences (suspension, échéance expirée).

**Décision.** Fond gris `canvas`, cartes blanches sans ombre (rayon 24), boutons et navigation
en pilule. Le noir `ink` porte les actions principales et l'élément actif ; le bleu `accent` est
l'unique accent et signale (mise en avant, progression, focus). Une seule `StatCard highlight`
par écran. Un statut est toujours une pastille **et** un libellé. Les hachures sont réservées
aux données. Geist et Geist Mono embarquées. WCAG 2.1 AA : cibles de 44 px, contraste ≥ 4,5:1,
focus visible, mouvement réduit respecté. Les tokens sont des variables CSS sur `:root`, relues
par le bloc `@theme`, pour qu'un thème sombre puisse venir sans toucher aux composants.

**Conséquences.** `muted` a été assombri de `#717170` à `#6A6A69` pour atteindre 4,5:1 sur
`canvas` ; deux encres `ok-ink` et `danger-ink` ont été ajoutées pour les chips. Tout est
consigné dans `docs/design-system.md`.

## ADR-005 — Données synthétiques uniquement

**Contexte.** Les données des bénévoles sont des données personnelles classées C3 confidentiel.

**Décision.** Aucune donnée réelle dans le dépôt, les seeds, les tests, les captures ni les
exemples. Les écrans de démonstration portent la mention « Données fictives ». L'utilisateur de
développement (`src/lib/dev-user.ts`) est fictif et sera remplacé par la session réelle à
l'étape 3. L'import de l'ancien classeur (étape 4) se fera sur un fichier hors dépôt.

**Conséquences.** Les captures d'écran et les tests sont partageables sans précaution. La seed
de l'étape 2 génère des personnes inventées, marquées « Donnée fictive (seed) », avec des NIVOL
au bon format commençant par `000` et des e-mails en `@exemple.test`.

## ADR-006 — Un seul modèle `Person` pour le candidat et le bénévole

**Contexte.** Un candidat devient bénévole sans changer d'identité ; le classeur ne distinguait
qu'un statut. Deux tables obligeraient à copier la fiche, ses contacts et ses documents au
moment de l'intégration, et à reconstituer l'historique.

**Décision.** Une seule table `persons`, avec `status` (`CANDIDATE`, `ACTIVE`, `PAUSED`,
`SUSPENDED`, `INACTIVE`, `LEFT`). Le parcours d'intégration vit dans `candidacies` (une seule
ouverte à la fois, garantie par un index partiel) et `candidacy_events`. Les données sensibles
sont séparées dans `person_sensitive`, `emergency_contacts` et `documents`, pour que l'étape 3
en filtre l'accès à un seul endroit.

**Conséquences.** L'intégration est un changement de statut, pas une migration de données. Une
personne partie peut recandidater (nouvelle candidature). Les règles qui dépendent du statut
(NIVOL obligatoire hors CANDIDATE, LEFT et INACTIVE) sont des contraintes `CHECK`.

## ADR-007 — Périmètres des profils pilotés par le référentiel

**Contexte.** ACTION, LASER et FORMAT GP ne voient que « leurs » bénévoles : PSC et PSE pour
ACTION, TCAU et PSE pour LASER, formateurs et assistants pour FORMAT GP. Coder ces listes en
dur obligerait à redéployer à chaque évolution du référentiel.

**Décision.** Chaque `reference_items` porte un tableau `perimeters` (`ACTION`, `LASER`,
`FORMAT_GP`). `perimetersOf()` déduit les périmètres d'une personne de ses formations validées
et non expirées et de ses nominations actives. Valeurs par défaut : PSC → ACTION ; PSE →
ACTION et LASER ; TCAU → LASER ; FPSE, FPSC et ASSIST_FORM → FORMAT_GP.

**Conséquences.** Changer un périmètre est une modification de données, tracée dans l'audit.
TOPAZE, FORMAT et DIAMANT n'ont pas de périmètre : leur portée sera fixée par les règles de
l'étape 3.

## ADR-008 — Journaux en ajout seul garantis par la base

**Contexte.** L'audit et le journal des consultations sensibles doivent être fiables même face
à un bug applicatif ou à une manipulation directe en SQL.

**Décision.** Un déclencheur `BEFORE UPDATE OR DELETE OR TRUNCATE … FOR EACH STATEMENT` refuse
toute modification de `audit_logs` et `access_logs`, avec un message explicite. Seule une
transaction qui exécute `SET LOCAL binivol.allow_purge = 'on'` passe : ce sera la purge RGPD de
l'étape 14 (et la remise à zéro de la base de test). Les journaux n'ont pas de clé étrangère
pour survivre aux entités qu'ils décrivent. `withAudit()` écrit les entrées dans la même
transaction que la modification et masque les valeurs sensibles.

**Conséquences.** Un rôle superutilisateur peut toujours désactiver le déclencheur : en
production, l'application se connectera avec un rôle non propriétaire des tables (étape 15). Le
seed n'insère ses entrées d'audit qu'une fois (`ON CONFLICT DO NOTHING`).

## ADR-009 — Format du NIVOL : 11 chiffres suivis d'une lettre

**Contexte.** À l'étape 1, le format était une hypothèse large (6 à 20 caractères
alphanumériques). Les 46 NIVOL de l'ancien classeur ont tous la même forme : 11 chiffres suivis
d'une lettre, soit 12 caractères.

**Décision.** Règle `^\d{11}[A-Z]$`, appliquée après suppression des espaces et passage en
majuscules (`normalizeNivol()`, `isValidNivolFormat()`), et contrainte `CHECK
persons_nivol_format` en base sur la forme normalisée. Exemple fictif : `00012345678A`. Les NIVOL
du seed commencent par `000` pour ne jamais ressembler à un NIVOL réel connu.

**Conséquences.** Une saisie avec espaces ou minuscule est acceptée et normalisée par
l'application ; la base refuse toute forme non normalisée. Un NIVOL d'un autre format à l'import
sera signalé, pas tronqué.

## ADR-010 — Prisma 7 avec l'adaptateur `pg`, SQL brut limité aux migrations

**Contexte.** Le tag npm `latest` de Prisma pointait vers une version candidate (8.0.0-rc) ; la
dernière version stable est la 7.10.1. Prisma 7 se connecte par un adaptateur de pilote et ne
sait pas exprimer les contraintes `CHECK`, les déclencheurs ni les fonctions SQL.

**Décision.** Prisma 7.10.1 avec `@prisma/adapter-pg`, client généré dans `src/generated/prisma`
(ignoré par git, régénéré au `postinstall`). Les migrations passent par `DIRECT_URL`,
l'application par `DATABASE_URL`. Les index partiels sont déclarés dans le schéma (fonctionnalité
`partialIndexes`) ; `CHECK`, déclencheurs et fonctions vivent dans des migrations SQL relues. La
recherche sans accents utilise une fonction SQL pure (`binivol_normalize`) plutôt que
l'extension `unaccent`, pour rester sur un PostgreSQL nu. Pas de suppression physique en dehors
de la purge, pas de RLS : la sécurité est applicative (étape 3).

**Conséquences.** Aucune dépendance propre à Supabase. Avec l'adaptateur `pg`, le paramètre
`pgbouncer=true` est sans effet mais sans danger : le pilote n'utilise pas d'instructions
préparées nommées, ce qui est compatible avec le pooler en mode transaction.

## ADR-011 — Auth.js v5 en version bêta épinglée, sessions en base

**Contexte.** Il faut couper un compte immédiatement (C3) et rester portable (Vercel puis VPS).
La v5 de `next-auth`, seule à viser l'App Router, n'existe qu'en version bêta.

**Décision.** `next-auth` épinglé à **5.0.0-beta.32**, fournisseur Google seul, stratégie
`database` : sessions de 12 h renouvelées après chaque heure d'activité, cookie `HttpOnly`,
`SameSite=Lax`, `Secure` en HTTPS. La session n'expose que l'identifiant, le nom et l'e-mail ;
les profils sont relus en base à chaque requête (`loadActor`). Désactiver un compte supprime
ses sessions.

**Conséquences.** Une requête de plus par page (compte et profils), acceptable pour une
vingtaine d'utilisateurs. Chaque montée de version de la bêta sera testée avant d'être prise.

## ADR-012 — Adaptateur Auth.js maison, minimal

**Contexte.** `@auth/prisma-adapter` ne déclare la compatibilité qu'avec `@prisma/client`
jusqu'à la v6, crée un `User` à la première connexion et enregistre tous les jetons OAuth.

**Décision.** Adaptateur minimal sur notre client Prisma 7 (`src/server/auth/adapter.ts`) :
`createUser` lève toujours une erreur, `linkAccount` ne garde que l'identifiant Google, une
session d'un compte inactif ou sans profil est ignorée. Le lien par e-mail
(`allowDangerousEmailAccountLinking`) est activé, car le compte est créé à l'avance par TOPAZE
et l'adresse est vérifiée (Google, domaine) dans `signIn`.

**Conséquences.** Pas de dépendance supplémentaire. Aucun jeton Google en base.

## ADR-013 — Politique d'accès pure et centralisée

**Contexte.** Six profils cumulables, des droits qui dépendent de la personne visée, et une
sécurité applicative (pas de RLS).

**Décision.** Une seule fonction `can(actor, action, resource)` (`src/server/policy/can.ts`),
pure, qui applique une matrice déclarative (`matrix.ts`). Les faits sur la personne
(`PersonFacts`) sont calculés à part (`loadPersonFacts`). La liste des actions est fermée
(`src/lib/actions.ts`). `docs/permissions.md` est généré depuis la matrice, et un test échoue
s'il n'est pas à jour. Les pages appellent `requirePageAccess`/`authorizePage` (403 réel via
`forbidden()`, option `experimental.authInterrupts` de Next 15), les actions serveur passent
toutes par `defineAction` (ou `definePublicAction` pour la connexion et la déconnexion), ce
qu'un test d'architecture vérifie. Le middleware ne fait qu'une redirection rapide.

Choix de lecture : une personne **archivée** n'est visible que de TOPAZE, pour toutes les
actions (pas seulement l'annuaire). Un **candidat** ne relève que de DIAMANT (et TOPAZE), même
s'il a déjà une formation qui donne un périmètre. FORMAT agit sur les formations des
bénévoles, pas des candidats.

**Conséquences.** Toute évolution des droits est un changement de données relu et testé
(table de vérité indépendante de la matrice).

## ADR-014 — Un seul chemin vers les données sensibles

**Contexte.** Naissance, adresse, personnes à prévenir, B3, autorisation parentale et
documents sont les données les plus sensibles d'une donnée déjà C3.

**Décision.** Elles ne se lisent que par `src/server/sensitive.ts` (`readPersonSensitive`,
`readDocument`), qui autorise par la politique puis lit et journalise la consultation dans
`access_logs` **dans la même transaction**. Un refus ne lit et n'écrit rien. Un test
d'architecture échoue si `personSensitive`, `emergencyContact` ou `document` sont interrogés
ailleurs dans `src/` (hors tests). Les projections (`toDirectoryView`, `toFullView`) ne
contiennent jamais de champ sensible.

**Conséquences.** Chaque consultation est traçable ; ajouter une lecture sensible impose de
passer par ce module.

## ADR-015 — Périmètre DIAMANT et répartition des nominations

**Contexte.** DIAMANT suit les candidats et les nouveaux ; les nominations aux fonctions
relèvent de profils différents selon la fonction.

**Décision.** Une personne est dans le périmètre DIAMANT si elle est candidate, a une
candidature ouverte, est entrée depuis moins de `NEW_VOLUNTEER_MONTHS` mois (paramètre, 12)
ou a un parrainage en cours comme filleul. Les nominations sont pilotées par
`reference_items.managed_by` : CHEF_PAPS et CDPE par ACTION ; CI et CI_SDIS par LASER ; les
CH_* par ACTION et LASER ; ASSIST_FORM par FORMAT GP ; TOPAZE pour toutes. Un profil ne nomme
que les personnes qui relèvent de lui. Répartition par défaut, à confirmer.

**Conséquences.** Modifier la répartition ne demande pas de déploiement.

## ADR-016 — Le dossier `.next/standalone` contient le `.env` local

**Contexte.** `next build` copie le fichier `.env` du poste dans `.next/standalone`, constaté
à l'étape 2. Ce fichier peut contenir `DATABASE_URL`, `AUTH_SECRET` ou des secrets Google.

**Décision.** Ce dossier ne doit **jamais** être déployé ni copié depuis un poste de
développement. Le seul artefact de production est l'image Docker, construite sans `.env`
(exclu par `.dockerignore`), avec les variables fournies par l'hébergeur ; sur Vercel, le
build se fait sur leurs serveurs avec les variables du projet.

**Conséquences.** Pas de déploiement manuel par copie de fichiers. À rappeler dans la
procédure de l'étape 15.

## ADR-017 — Page 403 avec l'option `authInterrupts` de Next 15

**Contexte.** Une page refusée doit répondre un vrai statut HTTP 403, pas une page 200 avec un
message. Next 15 le permet avec `forbidden()` et `app/forbidden.tsx`, mais seulement sous
l'option expérimentale `experimental.authInterrupts`.

**Décision.** L'option est activée (`next.config.ts`) et `requirePageAccess()` /
`authorizePage()` appellent `forbidden()`. Les tests e2e vérifient le statut 403 et la page.

**Repli si l'option change ou disparaît.** Le seul point d'appel est `src/server/auth/page.ts`.
On remplacera `forbidden()` par un rendu explicite de la page 403 (composant partagé avec
`app/forbidden.tsx`) et un `notFound()` personnalisé pour les ressources, ou par un statut fixé
dans un Route Handler pour les téléchargements. Les tests e2e signaleront toute régression du
statut.

## ADR-018 — Seeds séparés et base neuve en local

**Contexte.** Un seed relancé sur une base ancienne laissait des formations inventées par les
versions précédentes ; et la production ne doit jamais recevoir de données fictives.

**Décision.** `pnpm db:seed:base` (référentiel, paramètres, règles de rappel ; aucune personne,
aucun compte) est **le seul seed autorisé en production**. `pnpm db:seed:demo` l'appelle puis
ajoute les comptes de démonstration et les 60 personnes fictives ; il refuse une base qui
contient une personne sans la note « Donnée fictive (seed) ». `pnpm db:seed` reste un alias de
`db:seed:demo`. `pnpm db:fresh` supprime et recrée la base, applique les migrations et le seed
de démonstration ; il refuse tout hôte autre que `localhost`, `127.0.0.1`, `::1` ou les
services Docker `db` / `db-test`, et `NODE_ENV=production`. Les tests e2e partent d'un
`db:fresh` à chaque exécution.

**Conséquences.** `pnpm db:reset` devient un alias de `db:fresh`. Le garde-fou Prisma qui
bloque `migrate reset` lancé par un agent n'est pas contourné : `db:fresh` est un outil
explicite, borné aux bases locales.

## ADR-019 — Lecture du `.xlsx` avec `exceljs`

**Contexte.** Il faut lire le classeur côté serveur, en mémoire, et écrire des fixtures de test
avec la même structure. Le paquet npm `xlsx` (SheetJS) n'est plus publié sur npm.

**Décision.** `exceljs` 4.4.0 : il lit et écrit le format `.xlsx`, charge un `Buffer` sans
fichier temporaire, expose les types de cellules (date, nombre, texte riche, formule) et est
typé. Son rythme de publication est lent (dernière version fin 2023) : il n'est utilisé que
derrière `src/server/import/workbook.ts`, pour pouvoir en changer sans toucher au reste.

**Conséquences.** Une dépendance de plus (et ses dépendances de compression). Le contrôle de la
signature du fichier (ZIP, `xl/workbook.xml`, fichier chiffré) est fait avant `exceljs`.

## ADR-020 — Import en une transaction, sous verrou, après simulation

**Contexte.** Un import partiel laisserait une base incohérente ; deux imports simultanés se
marcheraient dessus ; un import réel doit avoir été vu en simulation.

**Décision.** Le moteur (`importer.ts`) suit le même code en simulation (lecture seule) et en
import réel, donc le rapport de simulation est exactement ce que fera l'import. L'import réel
s'exécute dans **une seule transaction**, après `pg_try_advisory_xact_lock` : un second import
est refusé. Il n'est accepté que si une simulation **du même fichier** (même SHA-256), **par le
même compte**, a réussi **il y a moins de 30 minutes**, sans erreur bloquante. Chaque essai
(simulation, succès, échec) est gardé dans `import_runs`.

**Conséquences.** Une erreur au milieu annule tout et marque l'essai en échec. La simulation
n'écrit que dans `import_runs` (l'historique), jamais dans les tables métier.

## ADR-021 — Règle de conflit de l'import

**Contexte.** L'import est rejouable ; une donnée corrigée dans Binivol ne doit pas être
écrasée par un nouvel import du classeur.

**Décision.** Avant d'écrire une ligne qui changerait une entité existante, l'import cherche
une entrée d'audit autre que `IMPORT` sur cette entité depuis son dernier import. S'il en
trouve une, la ligne est « ignorée pour conflit », avec la liste des champs concernés. Une
ligne identique reste « inchangée » même après une modification dans Binivol.

**Conséquences.** Toute écriture métier doit passer par `withAudit()` (règle déjà en place) :
c'est ce qui rend la règle fiable.

## ADR-022 — Le fichier importé n'est jamais stocké

**Contexte.** Le classeur concentre toutes les données C3 de l'unité locale.

**Décision.** Le fichier est lu en mémoire et oublié : ni disque, ni `StorageService`, ni base.
Binivol garde le nom, la taille, l'empreinte SHA-256 et le rapport (compteurs, rejets et
avertissements, avec numéros de ligne et clés). Taille maximale 5 Mo ; signature vérifiée. Les
fichiers `*.xlsx` sont ignorés par Git, sauf les fixtures fictives de `tests/fixtures/`.

**Conséquences.** L'import réel demande de redéposer le fichier ; l'empreinte garantit que c'est
le même que celui de la simulation.

## ADR-023 — Les ID de l'ancien classeur vont dans `legacyRef`

**Contexte.** Les ID du classeur (`P-00001` pour un prospect, `S-…`, `F-…`) ressemblent aux
numéros lisibles de Binivol sans désigner la même chose.

**Décision.** Ils sont gardés dans `legacy_ref` (unique) de `candidacies`, `training_records` et
`appointments`, et servent de clé à l'import. Les `ref` de Binivol restent attribués par ses
séquences. Les personnes sont reconnues par leur NIVOL ; les lignes du Journal par
`audit_logs.legacy_hash`.

**Conséquences.** Un ID du classeur peut coïncider avec un `ref` de Binivol sans conséquence.

## ADR-024 — Oui/Non vide = inconnu

**Contexte.** Dans le classeur, une case Oui/Non vide signifie « on ne sait pas ».

**Décision.** `is_member`, `other_aasc`, `regular_minor_supervisor` (`persons`) et
`parental_authorization` (`person_sensitive`) deviennent nullables (défaut `false` pour une
saisie dans Binivol), comme `is_trainer`. L'import y écrit `null` pour une case vide.

**Conséquences.** Les écrans des étapes suivantes afficheront « Non renseigné » pour `null`.

## ADR-025 — Visibilité filtrée en SQL, testée contre `can()`

**Contexte.** L'annuaire ne doit jamais montrer une personne interdite, ni par le compteur ni par
la pagination. Charger tout le monde puis filtrer avec `can()` en mémoire ne tient pas à
l'échelle et fausse la pagination.

**Décision.** `src/server/policy/visibility.ts` traduit la matrice en conditions SQL sur
`persons p` (`visibleSql(actor, action)`, `directoryVisibilitySql`) : mêmes conditions que `can()`
(archivée, candidat, périmètres via formations et nominations actives, champ DIAMANT). La
condition est appliquée avant `count(*)` et avant la pagination par curseur. Un test sur base
(`visibility.db.test.ts`) compare, pour les 7 comptes du seed et les 15 actions portant sur une
personne, l'ensemble rendu par le SQL à celui de `can()` : ils doivent être identiques. Chaque
ligne passe encore par `can()` (défense en profondeur), et les droits par ligne (lien vers la
fiche, formations) viennent de `can()` sur des faits chargés par lot (`loadPersonFactsMany`).

**Conséquences.** Toute modification de `matrix.ts` ou de `relevesOf` doit être reportée dans
`visibility.ts` ; le test échoue sinon. Le nombre de requêtes d'une page est fixe (testé).

## ADR-026 — Couche de stockage `StorageService`

**Contexte.** Les documents sont testés sur Supabase puis iront sur un VPS. Pas de SDK Supabase.

**Décision.** Une interface `StorageService` (`put`, `get`, `delete`) et deux pilotes choisis par
`STORAGE_DRIVER` : `local` (un dossier, clés refusées si elles sortent du dossier) et `s3`
(n'importe quel service compatible S3 : Supabase Storage via son point d'accès S3, MinIO…). Une
seule dépendance : `@aws-sdk/client-s3`, client S3 officiel et générique, modulaire, maintenu,
sans lien avec un hébergeur ; le pilote est testé contre un double de test HTTP. Les clés sont
aléatoires (`documents/<année>/<32 hex>.<ext>`), jamais un nom de personne. Le fichier est
écrit **avant** la ligne `documents` ; si la base échoue, il est supprimé ; si le stockage
échoue, aucune ligne n'est créée.

**Conséquences.** Passer de Supabase à MinIO ou au disque d'un VPS est une affaire de variables.

## ADR-027 — Jamais d'URL publique ni présignée

**Contexte.** Une URL présignée, même courte, peut être transmise, mise en cache ou journalisée
ailleurs, sans contrôle des droits ni trace de consultation.

**Décision.** `StorageService` n'a aucune méthode qui rend une URL. Le navigateur ne voit que
`GET /api/documents/[id]`, qui vérifie `document.read` (et `document.archived.read` pour un
document archivé), écrit un `AccessLog` `DOCUMENT_VIEW`, puis renvoie le fichier en
`Content-Disposition: attachment`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.
Le compartiment S3 est privé.

**Conséquences.** Chaque téléchargement passe par le serveur (sans incidence au volume de l'UL).

## ADR-028 — Données sensibles affichées à la demande

**Contexte.** La fiche doit permettre de lire la naissance, l'adresse, les personnes à prévenir,
le B3 et l'autorisation parentale, mais chaque lecture doit être tracée.

**Décision.** Rien de sensible n'est rendu par le serveur dans la page initiale. Le bloc est
replié ; le bouton « Afficher les données sensibles » appelle une action serveur
(`person.sensitive.read`) qui passe par `readPersonSensitive` : un `AccessLog` `SENSITIVE_VIEW`
par affichage, avec la mention « Cette consultation est enregistrée. ». Exception assumée :
l'**âge** et la pastille « Mineur » (et le filtre « Mineurs » de l'annuaire) sont dérivés de la
date de naissance par `sensitive.ts` (`agesOf`, `minorSql`) sans journalisation, car seule une
valeur dérivée sort du module, jamais la date.

**Conséquences.** Règle ajoutée à `CLAUDE.md` : jamais de donnée sensible dans le rendu initial
d'une page.

## ADR-029 — Modifications concurrentes : le dernier enregistrement l'emporte

**Contexte.** Deux responsables peuvent modifier la même fiche en même temps.

**Décision.** Pas de verrou optimiste à cette étape : le dernier enregistrement l'emporte,
champ par champ pour les champs envoyés. L'audit garde les deux modifications (ancienne et
nouvelle valeur de chacune), ce qui permet de reconstituer et corriger.

**Conséquences.** Simple et suffisant au volume de l'UL ; un contrôle de version pourra être
ajouté si des conflits apparaissent.

## ADR-030 — Nouvelles actions de la politique

**Contexte.** Deux règles de l'étape 5 visaient TOPAZE seul : corriger un NIVOL, voir un document
archivé. Aucun test de profil n'est permis hors de la politique.

**Décision.** Deux actions ajoutées à la matrice : `person.nivol.correct` et
`document.archived.read`, toutes deux TOPAZE. `docs/permissions.md` est régénéré.

**Conséquences.** Les écrans demandent `can()`, jamais le profil.

## ADR-031 — Fiche réduite pour FORMAT

**Contexte.** FORMAT gère les formations de tous (`training.read`) sans avoir accès à la fiche
complète (`person.full.read`). À l'étape 5, il ne voyait les formations que résumées dans
l'annuaire.

**Décision.** La fiche s'ouvre avec `person.full.read` **ou** `training.read`
(`personPageAccess()` dans la politique, et son miroir SQL `personPageSql()`, testé contre lui).
Avec `training.read` seul, elle montre un en-tête limité aux champs de l'annuaire (projection
`toReducedView`) et le seul onglet Formations ; aucun autre onglet, aucun bloc sensible, aucune
action. Les candidats restent invisibles pour FORMAT (404).

**Conséquences.** Dans l'annuaire, FORMAT ouvre les 54 fiches non candidates du seed, en version
réduite. `docs/permissions.md` décrit les deux fiches.

## ADR-032 — Machine de passage centralisée

**Contexte.** Les passages d'étape d'une candidature ont des règles (sauts limités, retour avec
note, abandon avec motif, reprise, finalisation) qui ne doivent pas se disperser entre écrans
et services.

**Décision.** Un module pur, `src/server/candidacy/machine.ts`, décide de chaque passage
(`decideTransition`) et liste ceux d'une étape (`availableTransitions`), avec les champs exigés.
Les services l'appliquent à chaque écriture ; l'interface ne montre que ses boutons. Un test
couvre les 49 couples d'étapes et la reprise depuis chaque étape d'abandon.

**Conséquences.** Changer une règle se fait à un seul endroit, et le tableau de
`docs/integration.md` se vérifie contre le test.

## ADR-033 — Contrôle de concurrence sur l'étape attendue

**Contexte.** Deux responsables peuvent faire avancer la même candidature en même temps.

**Décision.** Chaque passage porte l'étape affichée (`expectedStage`). La mise à jour est
conditionnelle (`updateMany … where stage = expectedStage`) : si l'étape a changé, rien n'est
écrit et le message est « La candidature a changé entre-temps : rechargez la page. ». Les autres
champs (prochaine action, notes…) suivent la règle « le dernier l'emporte » (ADR-029).

**Conséquences.** Pas de double passage ni d'événement en double (testé avec deux appels
simultanés).

## ADR-034 — Règle des doublons à la création d'un candidat

**Contexte.** Un candidat peut déjà être connu : ancien bénévole, candidature précédente,
homonyme.

**Décision.** Avant toute écriture, recherche sur tous les statuts par e-mail, téléphone
normalisé, ou nom et prénom sans accents ni casse. Les fiches trouvées sont proposées : réengager
(partie ou inactive), ouvrir la fiche (candidature en cours), ou « déjà bénévole ». Une fiche que
l'acteur ne voit pas dans l'annuaire est signalée sans aucun champ. « Créer quand même » est
tracé dans l'audit (`duplicateOverride`).

**Conséquences.** Le réengagement garde l'historique sur la fiche existante au lieu d'en créer
une seconde.

## ADR-035 — Exception : connexion démo sur un déploiement Vercel de test

**Contexte.** Le responsable du projet veut tester l'application en ligne (Vercel + Supabase)
sans configurer la connexion Google. La connexion démo y était interdite (le serveur refusait de
démarrer).

**Décision.** Exception explicite, décidée par le responsable du projet le 05/11/2026 : la
connexion démo est acceptée sur Vercel **seulement** si `AUTH_DEMO_ON_VERCEL=true` s'ajoute à
`AUTH_DEMO_LOGIN=true`. Dans ce mode (« démo hébergée », `isHostedDemo()`) :

- la base ne contient que le seed de démonstration (60 personnes fictives, 7 comptes
  `@binivol.test`) ;
- **l'import de classeur est refusé** (page et actions), pour qu'aucun vrai fichier ne puisse y
  être déposé ;
- les documents sont inactifs (pas de stockage S3 configuré) ;
- l'adresse est protégée par la protection de déploiement de Vercel.

**Conséquences.** Quiconque passe la protection Vercel entre comme TOPAZE, sur des données
fictives. Cette exception ne doit jamais s'appliquer à la base de production : la mise en ligne
réelle (étape 15) retire les deux variables et passe par Google.

## ADR-036 — Le build Vercel ne migre et ne seede qu'en production

**Contexte.** À l'étape 6, chaque déploiement (prévisualisations comprises) lançait
`prisma migrate deploy` et le seed démo : une branche aurait pu modifier la base partagée.

**Décision.** `planVercelBuild()` (pure, testée) : migrations seulement si
`VERCEL_ENV=production` ; seed démo seulement en production avec `AUTH_DEMO_LOGIN=true` et
`AUTH_DEMO_ON_VERCEL=true` ; `next build` toujours. Le script de seed revérifie la production.

**Conséquences.** Une prévisualisation qui apporte une migration peut échouer à l'exécution tant
que la migration n'est pas en production. C'est voulu : la base n'évolue que par `main`.

## ADR-037 — Fonctions Vercel en `cdg1` (Paris)

**Contexte.** Le premier déploiement tournait à Washington (`iad1`), loin de Supabase
(`eu-west-3`, Paris) : latence et données personnelles hors d'Europe pendant le traitement.

**Décision.** `vercel.json` fixe `"regions": ["cdg1"]`.

**Conséquences.** Requêtes plus rapides vers la base, traitement en Europe. Sur VPS, le
serveur sera aussi hébergé en France.

## ADR-038 — Le jeton du dossier est échangé contre un cookie

**Contexte.** Le candidat n'a pas de compte : un lien porte un jeton. Laissé dans l'adresse, il
finirait dans l'historique, les favoris, l'en-tête `Referer` et les captures d'écran.

**Décision.** Le jeton (32 octets aléatoires, base64url) n'est stocké que par son empreinte
SHA-256. L'ouverture du lien (route `/dossier/[token]`, remplacée par `/dossier/ouvrir#<jeton>`,
ADR-043) le vérifie, pose un cookie de session de dossier (`HttpOnly`,
`SameSite=Lax`, chemin `/dossier`, `Secure` en HTTPS, 2 h glissantes, signé HMAC avec une clé
dérivée d'`AUTH_SECRET`, contenant seulement l'identifiant du lien), puis redirige vers
`/dossier`. Les pages `/dossier*` envoient `Referrer-Policy: no-referrer`,
`Cache-Control: no-store` et `X-Robots-Tag: noindex`. Tout refus donne la même page neutre.

**Conséquences.** Le jeton ne quitte plus la première requête. Il reste visible dans les journaux
d'accès de l'hébergeur pour cette requête (point ouvert, `docs/dossier.md`). Les actions du
candidat sont des actions publiques (`definePublicAction`) qui relisent le cookie et le lien à
chaque appel.

## ADR-039 — Lien réutilisable jusqu'à l'envoi, puis fermé

**Contexte.** Un dossier se remplit rarement d'une traite. Un lien à usage strictement unique
obligerait à en renvoyer un à chaque reprise.

**Décision.** Le lien reste utilisable jusqu'à sa date de fin pour reprendre le brouillon.
L'envoi du dossier le marque utilisé (`usedAt`) : il ne s'ouvre plus. Un nouveau lien révoque les
précédents, et le brouillon déjà saisi le suit.

**Conséquences.** Une personne qui a le lien peut lire et modifier le brouillon tant qu'il n'est
pas envoyé : d'où une durée courte (7 jours par défaut), la révocation et l'avertissement « Ne
transférez pas ce message » dans l'e-mail.

## ADR-040 — Revue par DIAMANT avant tout report dans la fiche

**Contexte.** Le dossier est saisi par le candidat : fautes de frappe, champs mal compris, NIVOL
recopié d'un autre. Écrire directement dans la fiche mélangerait des données non vérifiées aux
données de l'unité.

**Décision.** Le dossier envoyé reste dans `dossier_submissions`. DIAMANT le compare à la fiche
(consultation journalisée) et choisit les champs à reporter ; les champs vides de la fiche sont
cochés par défaut. Le report tient en une transaction auditée. Le NIVOL et l'e-mail Croix-Rouge
déclarés ne sont jamais reportés (étape 9).

**Conséquences.** Une étape de plus pour DIAMANT, mais aucune donnée n'entre dans la fiche sans
un responsable. Le dossier envoyé reste la source des PDF de l'étape 8.

## ADR-041 — `MailService`, pilotes `smtp` et `log`

**Contexte.** L'architecture doit rester portable (Vercel puis VPS) : pas de SDK d'envoi propre
à un fournisseur. Les tests et la démo ne doivent rien envoyer.

**Décision.** `MailService` (`src/server/mail/`) avec deux pilotes : `smtp` (Nodemailer : Brevo
en test, relais du VPS ensuite) et `log` (par défaut), qui écrit le message chiffré dans
`outbound_mails`, lisible par TOPAZE dans `/admin/courriels`.

**Conséquences.** Changer de fournisseur ne demande que les variables `SMTP_*`. Le pilote `log`
sert aux tests e2e (le lien y est récupéré) sans jamais stocker un jeton en clair.

## ADR-042 — Seed de la démo hébergée : les personnes saisies hors seed sont conservées

**Contexte.** `seed:demo` refuse toute base contenant une personne sans la note du seed, pour ne
jamais mêler données fictives et réelles. Sur la démo hébergée, des testeurs créent des
candidats : le seed de l'étape 7 a donc été ignoré en production.

**Décision.** Quand `AUTH_DEMO_ON_VERCEL=true` (démo hébergée, ADR-035), la base est fictive par
définition : `seedDemo({ hostedDemo: true })` conserve les personnes créées hors seed sans les
modifier, les liste par référence dans le journal de build, et ajoute ou met à jour ses propres
données. Partout ailleurs, le refus strict reste inchangé.

**Conséquences.** La démo reçoit les données de chaque étape sans base neuve. Le journal de build
ne contient que des références (`P-000xx`), jamais de nom.

## ADR-043 — Le jeton du dossier passe après `#`

**Contexte.** Avec `/dossier/[token]`, le jeton figurait dans l'adresse de la première requête :
les journaux d'accès de l'hébergeur (Vercel, proxy du VPS) pouvaient le conserver (point ouvert
de l'étape 7).

**Décision.** Le lien devient `/dossier/ouvrir#<jeton>`. Le fragment n'est jamais envoyé au
serveur. La page lit le jeton côté navigateur, l'efface de l'adresse (`history.replaceState`),
puis l'envoie dans le corps d'un `POST` à l'action publique `openDossierLinkAction`, qui pose le
cookie (ADR-038). L'ancienne route est retirée : aucun vrai lien n'avait été envoyé.

**Conséquences.** Le jeton n'apparaît dans aucune adresse reçue ni dans aucun journal d'accès ;
un test e2e le vérifie. L'ouverture demande JavaScript (message `<noscript>` sinon), ce qui est
déjà le cas du formulaire.

## ADR-044 — Le lien est consommé à la signature, plus à l'envoi

**Contexte.** À l'étape 7, l'envoi du dossier marquait le lien utilisé. L'étape 8 ajoute la
signature après l'envoi : le candidat doit pouvoir revenir signer avec le même lien.

**Décision.** Entre l'envoi et la signature, le lien ne rouvre que les écrans de signature (le
formulaire n'est plus modifiable). `usedAt` est posé quand toutes les signatures requises sont
réunies : le bénévole, et le représentant légal pour un mineur. Un nouveau lien reprend le
dossier envoyé non signé.

**Conséquences.** Le lien reste actif plus longtemps qu'avant, mais il ne permet plus de changer
le contenu ; sa durée (7 jours) et la révocation restent les garde-fous.

## ADR-045 — `pdf-lib` pour remplir et aplatir les PDF officiels

**Contexte.** Les trois documents officiels sont des PDF AcroForm. Il faut les remplir, y poser
des signatures et rendre le résultat non modifiable, sans service externe ni binaire système.

**Décision.** `pdf-lib` (pur JavaScript, licence MIT) avec `@pdf-lib/fontkit` : remplissage par
nom exact de champ (`src/server/pdf/mappings.ts`), images de signature dans le rectangle du
champ, puis aplatissement (plus aucun champ, plus d'AcroForm). Les défauts des modèles sont
traités dans le code et documentés (champ à deux widgets de l'attestation, cases sans
apparence « Off »).

**Conséquences.** La génération tourne partout où Node tourne (Vercel, VPS). Les fichiers
finaux ont une empreinte stable une fois produits ; un test relit chaque PDF généré.

## ADR-046 — Police Unicode embarquée (Geist), et Caveat pour les noms saisis

**Contexte.** Les polices standard des PDF (WinAnsi) ne couvrent pas « Ł », « Ő » ou « Ș » :
un nom d'Europe de l'Est serait mal rendu.

**Décision.** Geist (OFL), embarquée en sous-ensemble dans chaque PDF, dans `assets/fonts/` avec
sa licence et son empreinte. Les signatures saisies au clavier sont dessinées en Caveat (OFL),
en deux sous-ensembles (latin, latin étendu) choisis caractère par caractère.

**Conséquences.** Les fichiers grossissent de quelques dizaines de Ko ; tous les noms
s'affichent.

## ADR-047 — Empreinte des modèles figée dans le code

**Contexte.** Un modèle remplacé par erreur (ou modifié) produirait des documents officiels
faux, sans que personne ne s'en aperçoive.

**Décision.** Le SHA-256 de chaque modèle de `assets/modeles/` (et des polices) est écrit dans
`src/server/pdf/templates.ts`. Un fichier différent bloque la génération avec un message clair ;
un test le vérifie.

**Conséquences.** Changer un modèle officiel est un changement de code relu (nouvelle empreinte,
mapping vérifié par le test de couverture des champs).

## ADR-048 — La copie bénévole n'est pas stockée une seconde fois

**Contexte.** Le bénévole reçoit ses trois PDF par e-mail ; l'unité locale garde sa copie.

**Décision.** Les PDF envoyés sont les mêmes fichiers que la copie UL : seule la copie UL est
rangée dans le stockage ; leur empreinte figure dans la preuve. « Renvoyer l'e-mail » relit la
copie UL et vérifie son empreinte avant l'envoi.

**Conséquences.** Pas de doublon de données personnelles dans le stockage ; un renvoi envoie
exactement les fichiers signés.

## ADR-049 — Pas de copie de diplôme stockée

**Contexte.** Le dossier en ligne de l'étape 7 acceptait des copies de diplômes. L'ancien outil
ne les gardait pas : Pegass, l'outil national, fait foi pour les diplômes. Une copie serait une
donnée personnelle conservée sans usage (minimisation, RGPD).

**Décision.** `DIPLOMA_COPY` est retiré des pièces du dossier, du formulaire et du choix de
l'onglet Documents ; les services refusent tout nouveau fichier de ce type
(`RETIRED_DOCUMENT_KINDS`). La valeur reste dans l'énumération pour les lignes existantes. Le
formulaire dit : « Tes diplômes seront vérifiés dans Pegass, tu n'as pas à les envoyer ».

**Conséquences.** Réversible : remettre la valeur dans `DOSSIER_ATTACHMENT_KINDS` et la retirer
de `RETIRED_DOCUMENT_KINDS`. Les diplômes déclarés (texte) restent demandés et reportables.

## ADR-050 — Binivol n'appelle jamais Gaia

**Contexte.** Gaia est l'outil national de la Croix-Rouge : il attribue le NIVOL et l'adresse
`@croix-rouge.fr`. Aucune interface ouverte n'est prévue pour une unité locale, et une
intégration automatique ferait sortir des données personnelles vers un système tiers sans cadre.

**Décision.** Binivol assiste la saisie manuelle : une fiche dans l'ordre de l'écran de Gaia
(lue à la demande, journalisée), « Copier » champ par champ ou « Tout copier », une liste à
cocher datée (paramètre `GAIA_CHECKLIST`). Le responsable saisit ensuite le résultat (NIVOL,
e-mail CRF) dans Binivol.

**Conséquences.** Aucune dépendance à Gaia ni secret à gérer ; la saisie reste humaine. Une
clôture faite par erreur s'annule par TOPAZE dans les 7 jours, motif obligatoire.

## ADR-051 — L'attestation d'aptitude est régénérée avec le NIVOL

**Contexte.** À la signature (étape 8), le NIVOL n'existe pas encore : le champ de l'attestation
reste vide. Il est connu à la clôture (étape 9).

**Décision.** Après la clôture, l'attestation est régénérée depuis le dossier signé et les
signatures stockées, avec le NIVOL de la fiche (jamais le NIVOL déclaré) : nouvelle version de la
copie UL, l'ancienne archivée, l'empreinte ajoutée aux `documentHashes` de chaque signature. Sans
stockage, la clôture n'est pas bloquée : « Compléter l'attestation » permet de réessayer.

**Conséquences.** La preuve PDF d'origine ne change pas (elle porte les empreintes des documents
signés) ; la nouvelle empreinte figure dans la base. Une annulation de la clôture archive cette
version et rétablit la précédente.

## ADR-052 — Un état unique par compétence, calculé en un seul endroit

**Contexte.** La fiche, l'annuaire, « Trouver » et bientôt la matrice (étape 13) affichent l'état
des formations ; dupliquer la règle mène à des écarts (une personne « valide » ici, « expirée »
là).

**Décision.** `src/server/qualification.ts` donne un seul état par personne et entrée du
référentiel (Valide, Valide sans date, Expire bientôt, Expirée, Inscrit, À confirmer, fonction en
cours ou terminée, Aucune) : lignes annulées ignorées, réussite la plus récente gagnante. Le SQL
de l'annuaire et de « Trouver » en est le miroir, testé contre lui sur le seed.

**Conséquences.** Toute évolution de la règle se fait dans ce module et dans son miroir SQL.

## ADR-053 — Avertir sans bloquer

**Contexte.** L'ancien outil laissait le terrain saisir : une date manquante ou un prérequis
non à jour ne doit pas empêcher d'enregistrer une formation réellement suivie.

**Décision.** Seules les vraies erreurs bloquent (format, obligatoire, dates incohérentes, hors
périmètre, mineur et fonction interdite). Les autres contrôles (`src/server/warnings.ts`) sont des
avertissements affichés avant l'enregistrement, calculés pour tout un groupe à la fois ;
« Enregistrer quand même » écrit la liste acceptée dans l'audit.

**Conséquences.** Les données peuvent contenir des situations signalées mais acceptées ; les
rappels (étape 12) et la matrice (étape 13) les font ressortir.

## ADR-054 — Aucune copie du casier judiciaire (B3)

**Contexte.** Les encadrants réguliers de mineurs (`regularMinorSupervisor`) doivent avoir un
bulletin n° 3 vérifié chaque année. Une copie du casier est une donnée d'infraction (RGPD,
art. 10) : la conserver n'apporte rien à l'UL et crée un risque.

**Décision.** Binivol n'enregistre que la **date** de vérification, l'**issue** (`CLEAR` ou
`FLAGGED`) et **qui** a vérifié, dans `PersonSensitive` ; lecture par `sensitive.ts`
(journalisée). Une vérification par année civile. L'issue `FLAGGED` n'est lisible que par TOPAZE
(`b3.manage`) ; les autres profils voient « issue réservée à TOPAZE ». L'audit ne retient que la
date. Le dépôt d'un document `B3_ATTESTATION` est refusé, comme la copie de diplôme (ADR-049).

**Conséquences.** Pas de preuve documentaire dans Binivol : la preuve reste le bulletin montré
par la personne. Rétention : ces champs suivent la fiche, purgée `RETENTION_YEARS_AFTER_LEAVE`
ans (5 par défaut, paramètre) après le départ (`purgeEligibleAt`, étape 14).

**Remplacé en partie (ADR-092).** L'issue n'est plus demandée, ni gardée : une case « B3 vu » par année.

## ADR-055 — Le compte rendu d'un point de suivi n'est pas une donnée sensible

**Contexte.** Le compte rendu d'un point de suivi (2 000 caractères au plus) décrit l'intégration
d'un bénévole. Le classer sensible imposerait un journal à chaque ouverture de l'onglet Suivi.

**Décision.** Le compte rendu est une donnée ordinaire de la fiche (onglet Suivi, profils
`followUp.manage`), **jamais affichée dans une liste** (tableau de suivi, exports) ni écrite dans
un e-mail. L'aide du champ rappelle de ne pas y écrire de donnée de santé ou d'infraction. La
liste des points est une section de `/candidats` (`/candidats/suivi`) : mêmes responsables
(DIAMANT, TOPAZE), pas de nouvelle entrée dans la navigation principale.

**Conséquences.** Si l'usage révèle des comptes rendus sensibles, il faudra les déplacer dans
`PersonSensitive` (nouvelle migration) et les lire par `sensitive.ts`.

## ADR-056 — Des alertes calculées, visibles par sujet

**Contexte.** L'ancien outil calculait des contrôles de qualité chaque semaine. Les stocker
imposerait de les tenir à jour à chaque écriture.

**Décision.** Les alertes sont **calculées à la demande** (`src/server/alerts/`) : fonctions
pures testées une à une, chargement groupé (sept requêtes, pas de N+1). Chaque règle a un
sujet ; chaque sujet est une action de la matrice (`alert.training.read`,
`alert.integration.read`, `alert.admin.read`, `reference.manage`), appliquée en SQL par
`visibleSql()`. Les rappels, eux, sont **datés et stockés** (`Notification`, dédoublonnés par
`dedupeKey`).

**Conséquences.** Une alerte disparaît d'elle-même ; ajouter une règle = une fonction pure,
un test, une ligne dans `ALERT_RULES`. Le coût est payé à l'affichage (moins d'une seconde
pour 500 personnes).

## ADR-057 — Une seule tâche quotidienne, derrière un secret et un verrou

**Contexte.** Le plan gratuit de Vercel n'autorise qu'un cron par jour ; plus tard, un cron
système sur le VPS.

**Décision.** Une route `GET|POST /api/taches/quotidienne` fait tout ; `Authorization: Bearer
<CRON_SECRET>` comparé en temps constant ; sans secret configuré, refus total. Verrou
`job_runs` (une ligne par tâche et par jour de Paris) ; chaque envoi est en plus dédoublonné.

**Conséquences.** Le passage au VPS ne change que l'appelant. Un jour manqué n'est pas
rattrapé automatiquement (les règles portent sur des échéances passées ou atteintes : le
lendemain les reprend).

## ADR-058 — Faits sensibles dérivés pour les alertes et les anniversaires

**Contexte.** Les règles ont besoin de l'âge, de la date du dernier B3, de l'autorisation
parentale ; les anniversaires, de savoir qui est né ce jour-là.

**Décision.** `sensitive.ts` expose `alertSensitiveFacts` et `birthdaysOn`, qui ne rendent que
des faits dérivés (âge, date du B3 sans l'issue, oui/non, liste d'identifiants), sans journal
d'accès, comme `agesOf` : personne ne consulte une valeur sensible. L'issue du B3 et la date
de naissance ne sortent jamais.

**Conséquences.** Le module sensible reste le seul à lire ces tables (test d'architecture).

## ADR-059 — Graphiques SVG faits main

**Contexte.** L'accueil a besoin de quelques barres (entonnoir, cohortes, flux). Une
bibliothèque de graphiques pèse des centaines de Ko et impose son accessibilité et son style.

**Décision.** Un composant `BarChart` écrit à la main en SVG : barres horizontales (libellés
longs lisibles), série secondaire hachurée, résumé textuel et tableau de données dépliable,
légende nommée. Pas de dépendance.

**Conséquences.** Pas d'axes fins ni d'animations ; suffisant pour des tableaux de bord
d'unité locale. Un graphique plus riche se discutera le jour où il sera nécessaire.

## ADR-060 — Exports journalisés, CSV neutralisé

**Contexte.** Un export fait sortir des données personnelles de l'application ; Excel exécute
une cellule qui commence par `=`.

**Décision.** Tout export passe par une route authentifiée et un service qui vérifie la
politique (`person.export`, `training.matrix.export`) et écrit l'`AccessLog` (qui, quand,
combien de lignes). Le CSV préfixe d'une apostrophe toute cellule commençant par `=`, `+`, `-`
ou `@`.

**Conséquences.** Un numéro de téléphone `+33…` apparaît `'+33…` dans Excel (affichage
inchangé) ; c'est le prix de la sûreté.

## ADR-061 — Purge validée à la main par défaut

**Contexte.** La purge RGPD est la seule suppression physique de l'outil, irréversible.

**Décision.** `PURGE_MODE=MANUAL` par défaut : la tâche quotidienne prévient TOPAZE, qui
valide sur `/admin/purge` en tapant « PURGER ». Chaque fiche est revérifiée au moment de la
purge (jamais une fiche non éligible, sauf effacement anticipé motivé par TOPAZE). Le mode
`AUTOMATIC` existe pour plus tard. Les fichiers sont supprimés après la transaction ; un échec
est gardé et retenté, il ne bloque pas la purge.

**Conséquences.** Une fiche éligible peut rester quelques jours de plus en base, le temps que
TOPAZE valide : c'est le prix d'une suppression sans surprise.

## ADR-062 — Journaux anonymisés, pas supprimés

**Contexte.** Les journaux sont en ajout seul et servent de preuve ; ils nomment la personne
purgée (identifiants, valeurs).

**Décision.** À la purge, dans la même transaction (`binivol.allow_purge`), les lignes qui la
concernent reçoivent un **pseudonyme aléatoire** (non dérivé de l'identifiant) et perdent
leurs valeurs ; une trace « 1 fiche purgée, par X, règle Y » est ajoutée. Les autres lignes ne
changent pas.

**Conséquences.** Le journal reste cohérent (qui a fait quoi, quand) sans plus permettre de
retrouver la personne.

## ADR-063 — Un ZIP écrit à la main pour l'export RGPD

**Contexte.** L'export d'une personne est une archive de quelques fichiers.

**Décision.** `src/server/zip.ts` écrit le format ZIP (deflate, noms UTF-8) avec `node:zlib`,
sans dépendance ; le résumé PDF est fait avec `pdf-lib`, déjà utilisé.

**Conséquences.** Pas de ZIP64 (archives de moins de 4 Go, largement suffisant).

## ADR-064 — Direction « Suisse » (rayons et pilules remplacés par l'ADR-066)

**Contexte.** La première direction artistique (Geist, cartes de rayon 24, boutons et
navigation en pilule) est remplacée par la direction « Suisse », validée par Léandre le
06/11/2026 sur le canevas https://claude.ai/artifact/CrnbH9ZGwWK5RHrRUyMiKM (page Maquettes,
ligne 01).

**Décision.** Grille nette, noir et blanc, un seul bleu pour signaler : fond `#F4F4F2`, cartes
blanches de rayon 12 sans ombre, encre `#0F0F0F`, accent `#1F5BFF` (et `accent-2` `#A9C1FF`
pour les hachures seulement). Boutons rayon 8, navigation rayon 6, plus de pilule (le rond reste
aux avatars, pastilles et compteurs). Titres en **Inter Tight 700** (−0,035em), texte en
**Inter**, polices chargées par `next/font/google` : téléchargées au build, servies par
l'application (aucune requête vers Google à l'exécution ; la CSP reste `font-src 'self'`). Le
paquet `geist` est retiré. Navigation principale : barre latérale (≥ 1024 px), rail
(640–1023 px), barre basse (téléphone). Mouvement discret (apparition, montée des barres,
survol, pression), neutralisé sous `prefers-reduced-motion`.

**Police mono : Geist Mono** (et non JetBrains Mono). Elle garde la continuité avec les PDF
officiels, remplis avec la Geist de `assets/fonts/` (empreinte figée, non modifiée par cette
refonte), et les NIVOL, références et codes gardent exactement leur mise en page actuelle
(largeurs de colonnes et cellules mono déjà réglées et testées) : pas de risque de régression
pour un gain visuel faible.

**Conséquences.** Les principes ne changent pas (le noir agit, l'accent signale ; une seule
StatCard highlight ; statut = pastille + libellé ; hachures réservées aux données). Deux
ajustements de contraste : texte sur `accent-soft` en `accent-ink`, StatCard highlight en accent
plein (le dégradé vers le nouvel `accent-2` serait illisible). Aucune modification de
`src/server/`, du schéma ni de la logique métier.

## ADR-065 — Logo « Point » en tracés SVG (remplacé par l'ADR-073)

**Contexte.** La piste A « Point » est validée le 06/11/2026 : « binivol » en minuscules, Inter
Tight 700, suivi d'un carré bleu ; l'icône est un carré encre avec un « b » blanc.

**Décision.** Les glyphes sont convertis **une fois** en chemins SVG (`pnpm logo:paths`, depuis
le fichier de la police, non stocké) et versionnés dans `src/components/brand/logoPaths.ts`. Le
composant `Logo.tsx` (variantes `full` et `mark`) et le script `pnpm icons` (favicon, icône Apple
180, manifeste 192 et 512, PNG pour les e-mails) partagent la même géométrie
(`logoGeometry.ts`).

**Conséquences.** Le logo est identique partout et ne dépend d'aucune police chargée (e-mails,
favicon, PDF). Changer le logo = relancer les deux scripts. Le PNG des e-mails est produit
(`public/brand/binivol-email.png`) ; il n'est pas encore inséré dans les modèles d'e-mail, qui
vivent dans `src/server/mail/` (hors du périmètre de cette refonte) : une ligne à ajouter en
tête du HTML des modèles.

## ADR-066 — Direction « Galet » (cartes arrondies, pilules, navigation flottante) (remplacé par l'ADR-073)

**Contexte.** Le 06/11/2026, le responsable du projet a jugé la direction « Suisse » trop
austère et fourni deux tableaux de bord de référence. Deux maquettes ont été proposées sur le
canevas https://claude.ai/artifact/1ghHKS95R4X3UQebu3XB1Q : A « Sobre » (fond gris chaud,
grandes cartes, pilules, accent bleu unique) et B « Couleur » (aplats lilas, citron, corail).
**La maquette A est retenue.**

**Décision.** On garde de l'ADR-064 la palette (encre, accent bleu unique, `accent-2` pour les
hachures), les polices et le mouvement. Changent : fond `#F0EEE9` (gris chaud ; `#EDEBE6` de la
maquette devient `veil`, car `accent` n'y atteint que 4,41 : 1), cartes de rayon 24, navigation
latérale en panneau blanc flottant de rayon 28, boutons, boutons-icônes, navigation, recherche,
onglets et étiquettes en pilule, champs en rayon 12, barres en rayon 8, chiffres clés à 44 px.
L'accueil reçoit la date du jour au-dessus du titre, des StatCard avec une flèche quand elles
sont des liens, et une liste « à faire » en lignes teintées. La recherche de la barre du haut
devient un vrai formulaire (elle ouvre l'annuaire avec `?q=`) ; le bouton-loupe précédent
n'avait pas d'action. La carte « Importer le classeur » de la navigation n'apparaît qu'à qui a
le droit `import.run` (calculé dans le layout, comme le menu du compte).

**Conséquences.** Les principes restent : le noir agit, l'accent signale ; une seule StatCard
highlight ; statut = pastille + libellé ; hachures réservées aux données ; pas d'ombre sur les
cartes. La règle « jamais de pilule » de l'ADR-064 est levée. La jauge et les cartes sombres de
la maquette (taux de formations à jour) demanderaient un nouvel indicateur dans
`src/server/services/dashboard.ts` : non fait dans cette refonte, purement visuelle.

## ADR-067 — « À faire » : listes personnelles et projets, sans passe-droit (remplacé en partie par l'ADR-074)

Les règles de visibilité et de gestion ci-dessous (auteur, assigné, membre, OWNER) sont remplacées
par l'ADR-074 : toute tâche qui n'est pas privée est visible et modifiable par tous. Le reste vaut
toujours.

**Contexte.** Léandre demande (06/11/2026) une liste de tâches par responsable, avec la
possibilité de confier une tâche, de la partager et de monter des projets d'équipe, sans
complexité (ni Gantt ni sous-sous-tâches).

**Décision.**

- **Visibilité relationnelle** : on voit une tâche si on en est l'auteur, un assigné actif ou
  un membre actif de son projet. **TOPAZE n'a pas de passe-droit** : ce sont des listes de
  travail personnelles et d'équipe, pas un outil de contrôle. Les règles restent dans la
  politique (`can()`, conditions `todoParticipant`, `todoManager`, `projectOwner`), avec un
  miroir SQL testé.
- Quatre actions au lieu des trois demandées : `todo.read`, `todo.write`, `todo.project.manage`,
  plus **`todo.manage`** (modifier, réattribuer, archiver une tâche : l'auteur ou un OWNER du
  projet), qui ne se confond ni avec cocher/commenter ni avec gérer un projet.
- **Une tâche partagée est faite dès qu'un assigné la coche** (`completed_by_id` dit qui) :
  une seule case, pas de « fait à 2 / 3 ».
- Une tâche sans assigné revient toujours à son auteur (création, refus, désactivation).
- Titres, notes et commentaires ne sont jamais écrits dans le journal d'audit (masqués) ;
  l'interface rappelle de ne pas y écrire de donnée sensible.
- Notifications dans la cloche seulement en V1 (pas d'e-mail).

**Conséquences.** Le menu gagne une entrée « À faire » (6 entrées en barre basse sur
téléphone). Un responsable qui quitte l'équipe ne bloque rien : désactiver son compte retire
ses assignations et transmet ses projets au membre le plus ancien.

## ADR-068 — Saisie assistée du dossier : adresses par le serveur, codes postaux embarqués

**Contexte.** Léandre demande (06/11/2026) des adresses proposées pendant la saisie du dossier,
des diplômes choisis dans une liste et la copie des valeurs à la réception.

**Décision.**

- Rues : **API Adresse de la Géoplateforme** (Base Adresse Nationale, IGN, service public
  gratuit sans clé). URL vérifiée le 06/11/2026 sur le service lui-même :
  `https://data.geopf.fr/geocodage/search` (paramètres `q`, `autocomplete=1`, `limit`,
  `index=address` ; réponse GeoJSON avec `name`, `postcode`, `city`, `type`) ; l'ancienne
  `api-adresse.data.gouv.fr` est remplacée par la Géoplateforme.
- Communes et codes postaux : fichier **local** tiré de la « Base officielle des codes postaux »
  de La Poste (data.gouv.fr, `laposte_hexasmal`, **Licence Ouverte 2.0** : réutilisation libre
  avec mention de la source), régénéré par `pnpm geo:postal-codes`. Pas de réseau pour ce cas.
- **Le navigateur n'appelle jamais un tiers** : `AddressService` (pilotes `ban`, `none`,
  `fake`) derrière une route serveur. La route est **`POST /dossier/adresse`** et non
  `/api/dossier/adresse` comme demandé : le cookie du dossier est limité au chemin `/dossier`
  (ADR-038) et l'élargir à tout le site affaiblirait sa protection. Le texte voyage dans le
  corps (les adresses de requête finissent dans les journaux de l'hébergeur), n'est jamais
  journalisé ni mis en cache ; limite par dossier.
- Diplômes : catalogue en paramètre (`DECLARED_DIPLOMA_CATALOG`), codes alignés sur le
  référentiel, ouverture « à vérifier dans Pegass » seulement sur proposition.

**Conséquences.** Le service public reçoit des morceaux d'adresse, sans nom ni identifiant :
la notice d'information le dit (à faire valider par le DPO). Avec `ADDRESS_PROVIDER=none`, la
fonction se réduit aux codes postaux locaux. Le fichier des codes postaux (≈ 850 Ko) est inclus
dans le serveur (`outputFileTracingIncludes`).

## ADR-069 — Tableau de bord DLUS : un indicateur = une condition SQL partagée avec l'annuaire

**Contexte.** Léandre demande (06/11/2026) que l'accueil de TOPAZE devienne une vue d'ensemble
de l'unité (effectifs opérationnels, inscriptions, arrivées), chaque chiffre ouvrant la liste
des personnes comptées.

**Décision.**

- Chaque indicateur est une **définition paramétrable** (`DASHBOARD_INDICATORS` : libellé,
  type « qualification valide » ou « inscription en cours », codes requis et exclus) traduite
  en **une** condition SQL (`src/server/dashboard/indicators.ts`). Le tableau de bord compte
  avec `directoryConditions()` de l'annuaire (visibilité d'abord) plus cette condition ;
  l'annuaire filtre `?indicateur=` avec la même : même filtre, même total, par construction et
  par test.
- Un droit dédié, `dashboard.dlus.read` (TOPAZE), plutôt qu'un test de profil.
- Référentiel : ajout de `I_GQS`, `I_IPS`, `I_IPSEN` (seed:base). **Hypothèses à confirmer** :
  le « GQS » de l'ancien classeur est la formation suivie, pas le droit de l'enseigner ; le
  référentiel n'a qu'un `PSE` (pas de niveaux), donc pas de « dont PSE2 » et un stagiaire
  secours est un inscrit à une session PSE ; « Confirmé » = inscription issue d'une liste
  d'attente.
- La variation sur 12 mois reconstruit le passé sans statut historisé (entrée et départ).

**Conséquences.** Changer une définition change à la fois le chiffre et la liste. Les trois
initiateurs de démonstration entrent dans le périmètre FORMAT GP.

## ADR-070 — Connexion par identifiant et mot de passe, comptes ouverts par lien d'invitation

**Contexte.** La connexion Google @croix-rouge.fr (étape 3) n'a jamais été mise en service : aucun
client OAuth n'existe, et le responsable du projet décide (11/11/2026) qu'il préfère un
identifiant et un mot de passe par personne, le compte étant ouvert par une invitation. Le
serveur de test (VPS) envoie ses e-mails en `MAIL_DRIVER=log` : le lien doit pouvoir être copié.
Les fournisseurs « identifiants » d'Auth.js ne fonctionnent pas avec les sessions en base.

**Décision.**

- **Auth.js reste, sans aucun fournisseur**, pour lire, renouveler et fermer les sessions en
  base (12 h, cookie `HttpOnly`) et pour la déconnexion. La connexion par mot de passe crée la
  ligne `sessions` et le cookie elle-même (`src/server/auth/session.ts`), exactement comme la
  connexion démo le faisait déjà : même nom, même durée, mêmes contrôles.
- **Google est supprimé** (fournisseur, variables `AUTH_GOOGLE_*` et `AUTH_ALLOWED_DOMAIN`,
  restriction de domaine des comptes, origine Google de la CSP). Garder une option jamais
  testée ni configurée ajoutait du code et une surface d'attaque. La table `accounts` reste
  (l'adaptateur Auth.js l'attend), vide. Pour rétablir un fournisseur OAuth, il suffit de le
  remettre dans `providers` avec un callback `signIn` qui appelle `accountDenial()`.
- **Hachage argon2id** (`@node-rs/argon2`, binaires précompilés, musl compris : rien à compiler
  dans l'image Alpine), paramètres minimaux OWASP (19 Mio, 2 passes, 1 voie), chaîne PHC qui
  porte ses paramètres. Une contrainte `CHECK` n'accepte que `$argon2id$…`. Règle de mot de
  passe NIST : 12 à 128 caractères, sans règle de composition, sans l'identifiant.
- **Identifiant** distinct de l'e-mail (`users.username`, unique, minuscules, `CHECK` du
  format) : fixé par TOPAZE dans l'invitation ou choisi par la personne. L'e-mail reste
  obligatoire (contact, envoi du lien), de n'importe quel domaine.
- **Liens d'accès** (`account_tokens`) : 32 octets aléatoires, seule l'empreinte SHA-256 est
  stockée ; invitation 7 jours, nouveau mot de passe 24 h ; usage unique par mise à jour
  conditionnelle (`used_at IS NULL AND revoked_at IS NULL AND expires_at > now()`) dans la même
  transaction que l'écriture du mot de passe ; un nouveau lien révoque les précédents ; un mot
  de passe refusé ou un identifiant pris ne consomme pas le lien ; un nouveau mot de passe
  ferme toutes les sessions du compte. Le jeton est dans le **fragment** (`/acces#…`), comme le
  dossier (ADR-043) : il n'atteint aucun journal d'accès. Le lien est affiché une fois à TOPAZE
  pour être copié, et envoyé par `MailService` seulement si `MAIL_DRIVER=smtp`.
- **Réinitialisation** : uniquement par TOPAZE (« Lien de nouveau mot de passe », ou
  `pnpm admin:grant` pour un compte existant). Pas de « mot de passe oublié » en libre-service :
  il exigerait un e-mail fiable et ouvrirait l'énumération des comptes.
- **Limitation des tentatives** (table `rate_limits` existante) : 30 essais par client et par
  quart d'heure, et **5 échecs par identifiant** et par quart d'heure quel que soit le client
  (clé = SHA-256 de l'identifiant et du secret). Un identifiant inconnu, un compte sans mot de
  passe et un mauvais mot de passe reçoivent la même réponse, dans le même temps (vérification
  argon2 factice). Les liens : 20 ouvertures ou essais par client et par quart d'heure.
- **Journal** : `LOGIN` (méthode `password` ou `demo`), `LOGIN_DENIED` (identifiant saisi et
  motif : `bad_credentials`, `rate_limited`, `inactive`, `no_profile`), création d'un lien
  (`AccountToken`, empreinte masquée), mot de passe défini ou changé, lien utilisé. Jamais de
  jeton, d'empreinte ni de mot de passe (`SENSITIVE_FIELDS`).
- **Premier TOPAZE** : `pnpm admin:grant <email> TOPAZE --name "…" [--username …]` crée le
  compte et affiche le lien d'invitation, construit sur `APP_URL` (ou `AUTH_URL`).

**Conséquences.** Plus aucune dépendance à Google ni à un domaine d'adresse. `APP_URL` (ou
`AUTH_URL`) devient nécessaire pour les liens produits en ligne de commande. Le blocage par
identifiant permet à un tiers qui connaît un identifiant de bloquer son titulaire pendant un
quart d'heure : accepté pour une poignée de comptes, TOPAZE peut toujours émettre un lien. La
connexion démo (`@binivol.test`, ADR-035) est inchangée.

## ADR-071 — Matrice éditable, recherche « sans », bandeau en démonstration seulement

**Contexte.** Le responsable du projet demande (12/11/2026) de pouvoir corriger une formation
depuis la matrice, de chercher les personnes qui n'ont **pas** une qualification, et de retirer
le bandeau « Données fictives » de l'accueil : le serveur de test n'a que le seed de base.

**Décision.**

- **Matrice** : une case n'est cliquable que si le compte a `training.write` sur la personne
  (calculé en SQL par `visibleSql`, miroir de `can()`, testé contre lui). Le clic ouvre les
  lignes de la case ; ajout, modification (résultat, date) et suppression **par annulation
  motivée** réutilisent les services de l'étape 10 (`recordTrainingGroup`,
  `setTrainingResults`, `cancelTrainingRecord`), qui réautorisent chaque personne et écrivent
  sous `withAudit`. Les actions de la matrice sont gardées par `training.write` avec la
  personne en ressource (et non `trainingSession.manage` comme les écrans de session).
- **« Sans »** : paramètre `sans=CODE` dans l'annuaire et dans « Trouver », négation exacte
  du filtre « avec », combinable avec lui. Un filtre sur les formations (avec **ou** sans)
  restreint en plus la liste à `visibleSql(actor, "training.read")` : sinon « sans PSE »
  révélerait à ACTION ou DIAMANT l'absence de formation de personnes dont ils ne peuvent pas
  lire les formations. Cette restriction s'applique aussi au filtre « avec » existant.
- **Bandeau** : `DemoDataBanner` n'affiche « Données fictives » qu'en mode démonstration
  (`AUTH_DEMO_LOGIN`). Les autres écrans le conditionnaient déjà ; `/design` (vitrine du design
  system, exemples fictifs) le garde.

**Conséquences.** Avec un filtre de qualification, ACTION, LASER, FORMAT GP et DIAMANT ne
voient plus que les personnes de leur périmètre de formation (avant : toute leur visibilité
d'annuaire). TOPAZE et FORMAT ne sont pas concernés.

## ADR-072 — Signature sans code reçu par e-mail

**Contexte.** Le responsable du projet demande (08/12/2026) de retirer le code à 6 chiffres
demandé au bénévole et au représentant légal avant de signer (ADR-044, étape 8). La
signature elle-même (tracé ou nom saisi, PDF aplatis, preuve, contresignature) reste.

**Décision.**

- En ligne, le signataire signe depuis le **lien personnel du dossier** (jeton haché, échangé
  contre le cookie du dossier, `docs/dossier.md`) : tracé ou nom saisi, écran
  « Confirmation », puis « Signer ». Aucun code n'est créé ni envoyé. Nouvelle méthode
  `DOSSIER_LINK` ; `verified_email` reste vide (aucune adresse n'a été vérifiée).
- **Sur place**, seule la vérification en présence reste (case « J'ai vérifié l'identité de la
  personne », méthode `IN_PERSON`), désormais obligatoire.
- **Conservés pour l'historique** : la valeur `OTP_EMAIL`, la table `otp_challenges` et la
  colonne `signatures.otp_challenge_id`, preuve des signatures faites avec un code avant ce
  changement. Plus rien ne les écrit. La valeur par défaut de `signatures.method` est retirée :
  le code donne toujours la méthode.
- Retirés : `src/server/signature/code.ts`, l'e-mail du code, les actions « Recevoir mon
  code » (en ligne et sur place), les codes d'erreur `OTP_*`, la variable `OTP_SECRET`. La
  signature en ligne passe par la limite `dossierWrite` comme les autres écritures du dossier.

**Conséquences.** La preuve est plus faible : elle ne montre plus qu'une personne contrôlait
la boîte e-mail du signataire au moment de signer, seulement qu'elle détenait le lien du
dossier (envoyé à l'adresse du candidat, valable jusqu'à la signature). Le **représentant
légal** d'un mineur signe sur le même lien que le candidat : rien ne prouve plus qu'il a
signé lui-même ; la contresignature par un responsable reste le contrôle. Le faisceau
d'éléments de `docs/signature.md` est mis à jour en conséquence ; l'avis du DPO et du service
juridique reste à recueillir avant l'usage réel. Revenir au code demanderait de rétablir le
module et l'écran, les tables sont toujours là.

## ADR-073 — Binivole : nom, aspect et menu à cinq rubriques

Remplace l'ADR-065 et l'ADR-066.

**Contexte.** L'information était dispersée et le menu changeait selon le profil. Une refonte
par lots a été validée le 29/12/2026
(voir la spec, `docs/superpowers/specs/2026-12-29-refonte-binivol-design.md`). Le lot 1 change le nom, l'aspect, le menu et le ton. Il ne change ni les
règles, ni les droits, ni les données.

**Décision.**

- **Nom.** L'application s'appelle « Binivole », le logo « binivole. » avec un carré rouge. Les
  noms techniques restent `binivol`. L'ancienne valeur `NEXT_PUBLIC_APP_NAME=Binivol` est lue
  comme « Binivole ».
- **Aspect « Version claire ».** Pages blanches, texte noir, bandeau vert pâle, vert `#78d2aa`
  pour l'action et le choix, saumon pour le retard, jaune pour bientôt, cartes de rayon 24,
  police Plus Jakarta Sans. Détail dans `docs/design-system.md`.
- **État choisi.** Fond, contour noir de 1 px et gras. Jamais la seule couleur.
- **Champs.** Leur bord est noir et fin, alors que les maquettes le montrent vert. L'écart est
  voulu : le vert contraste trop peu sur blanc pour délimiter un champ.
- **Menu.** Cinq rubriques : Aujourd'hui, Bénévoles, Parcours, Formations, Chiffres. Elles sont
  dans le bandeau sur ordinateur et dans un menu flottant en bas sous 1024 px. L'administration
  (page `/admin`, trois groupes) et l'aide sont dans le compte. Les chiffres passent sur
  `/chiffres`. Les autres adresses ne changent pas dans ce lot.
- **Ton.** Tutoiement partout.
- **Gardes.** Les tests `contrast`, `colourUsage` et `tutoiement` tiennent ces règles.

**Conséquences.** La barre latérale, le rail, le bleu unique, Inter et Geist Mono disparaissent
de l'interface. Les couleurs pâles ne peuvent jamais servir de texte. Chaque rubrique changera
ses adresses et ses écrans dans son lot ; d'ici là, un onglet sans page n'est pas affiché et une
rubrique interdite à un profil reste masquée pour lui. Les droits identiques pour tous viennent
au lot 2.

## ADR-074 — Mêmes droits pour tous, les fonctions répartissent le travail

Remplace en partie l'ADR-067 (visibilité et gestion des tâches).

**Contexte.** Les droits dépendaient de six profils. Une personne en remplaçait souvent une autre
et se heurtait à des pages fermées. Le responsable du projet a décidé le 29/12/2026 que tout
responsable avec un compte actif voit tout et peut tout modifier (voir la spec,
`docs/superpowers/specs/2026-12-29-refonte-binivol-design.md`).

**Décision.**

- **Une seule règle.** `matrix.ts` accorde chaque action à tout compte actif (`ANY`). `can()`,
  `authorize()` et `visibleSql()` restent appelés partout : une restriction se remet dans la
  matrice, sans toucher aux écrans.
- **Une exception : la tâche privée.** Une tâche sans projet, et sans autre personne assignée que
  son auteur, n'est visible que de lui. Pour les autres, elle est introuvable. Confiée ou rangée
  dans un projet, elle est visible et modifiable par tous, commentaires compris, y compris les
  tâches d'avant ce changement.
- **Les profils deviennent des fonctions.** Une fonction ne donne aucun droit dans Binivole. Elle
  décide quelles alertes, quels rappels et quels blocs de « Chiffres » (retirés par l'ADR-081) arrivent chez qui
  (`src/server/policy/concern.ts`). Un compte peut n'en avoir aucune. L'énumération `Profile` et la
  table `user_profiles` gardent leur nom.
- **Ce qui protège à la place.** Un compte s'ouvre seulement par invitation, et se désactive avec
  effet immédiat. Chaque lecture de données sensibles est journalisée avec son auteur, chaque
  modification est dans l'audit. Les données sensibles s'affichent à la demande. Les confirmations,
  les motifs obligatoires, l'âge et le délai de 7 jours pour annuler une intégration ne changent
  pas.

**Quatre pièges, et leur réponse.**

1. **Les comptes sans profil.** Ils étaient bloqués à la connexion, ils auraient reçu tous les
   droits. La migration `20261229150000_deactivate_accounts_without_profile` les désactive avant le
   démarrage de la nouvelle version. Le dernier compte actif ne peut plus être désactivé (avant :
   le dernier TOPAZE).
2. **Les e-mails d'alertes.** Ils étaient filtrés par les droits : chacun aurait reçu les alertes de
   toute l'unité. Le récapitulatif, l'accueil et « Pour moi » suivent maintenant les fonctions. Une
   alerte que personne ne suit arrive à tout le monde. Un rappel sans destinataire va aux comptes
   qui ont la fonction réglée, sinon à tout le monde. Le responsable d'une candidature ouverte reçoit
   en plus les alertes et les rappels d'intégration de son candidat, quelle que soit sa fonction.
3. **Les blocs de « Chiffres ».** Chaque bloc compte les personnes que sa fonction suit, et non
   celles que le compte peut voir. Le tableau de bord DLUS est montré à tous.
4. **Les liens d'accès aux comptes.** Celui qui crée un lien de nouveau mot de passe voit ce lien et
   pourrait entrer sous le nom d'un autre. La personne est prévenue par la cloche, et la création
   reste journalisée.

**Conséquences.** Plus de responsables ouvrent les données sensibles : le délégué à la protection
des données doit donner son accord avant la mise en service (`docs/rgpd.md`,
`docs/mise-en-service.md`). La page 403 reste pour une restriction future, mais aucun compte ne la
rencontre. Le journal d'audit montre l'existence d'une tâche privée (auteur, échéance, personne
liée), jamais son texte. L'export d'une personne laisse de côté les tâches privées des autres et le
dit. `binivol_share` ne change pas : Binitenue garde ses propres règles et lit encore la fonction
TOPAZE.

## ADR-075 — Dates de formation sans places, « À inscrire » calculé

Remplace en partie l'ADR-053 (avertissement « session complète ») et la règle des listes d'attente.

**Contexte.** L'unité ne gère pas un nombre de places. Elle connaît des jours, inscrit des personnes,
puis note le résultat. Les listes d'attente étaient saisies à la main : après un échec, une absence ou
une date annulée, la personne était oubliée (spec, § 7).

**Décision.**

- **Une date n'a pas de places.** `capacity` reste dans la base, vide et plus lue. Une date existe
  dès que quelqu'un y est inscrit. À l'écran, on dit « date », jamais « session ».
- **« À inscrire » est calculé à l'affichage**, jamais stocké, avec ses raisons : demande, échec,
  absence, date annulée, formation expirée ou bientôt, inscription sans date (`NO_DATE`).
- **Douze mois** (`RETRY_MONTHS`) : un échec, une absence ou une date annulée plus anciens ne ramènent
  plus la personne. Sinon l'historique importé remplirait la liste.
- **Un jour n'est jamais inventé.** « Valider », la saisie en lot et la matrice demandent le jour d'un
  échec ou d'une absence. Les anciens, importés sans date, restent dans la liste avec « date
  inconnue » jusqu'à une réussite ou une inscription.
- **Pas d'échec ni d'absence avant le premier jour**, par aucun chemin : placé dans le futur, il
  l'emporterait sur une réussite.
- **« À confirmer »** : les lignes datées de moins de 12 mois sont dans « Résultats à saisir ». Les
  autres ne cachent aucun besoin : personne n'est absent des deux listes.
- **Déplacer une inscription n'écrit pas au pôle Urgence.** L'inscription et la réussite, si.
- **Page plus à jour** : chaque écriture porte ce que l'écran montrait, le jour compris. Une
  différence refuse tout l'enregistrement.
- **Avertissements acceptés** : l'audit garde des codes, une entrée par ligne. Une commande remplace
  d'anciens textes par des codes.

**Précision (30/12/2026).** « Inscriptions » suit la maquette : trois compteurs, la liste des dates, et la date
choisie à côté (dans l'adresse, `?date=`), où l'on inscrit, retire et annule sans ouvrir sa page. Une date annulée qui garde des inscrits compte parmi ce qui attend.

**Conséquences.** Aucune migration. Les anciennes adresses redirigent. Le calcul lit les formations
de toutes les personnes présentes à chaque affichage, ce qui suffit pour une unité. Le lot 6 lira
« qui est stagiaire » dans le même calcul (`openTraineeIds`).

## ADR-076 — Missions et présences

**Contexte.** L'unité veut noter ses missions (poste, réseau, urgence, autre), qui y est inscrit et
qui était là, depuis un téléphone (spec, § 3 et § 8).

**Décision.**

- **Deux tables**, `missions` et `mission_attendances`, et un seul droit, `mission.manage`, accordé
  comme les autres à tout compte actif (ADR-074). Aucune fonction n'y change rien.
- **Le statut est calculé**, jamais stocké : annulée, à confirmer, à venir, faite.
- **Une seule ligne par personne et par mission**, garantie par la base. Retirer quelqu'un remplit
  `removed_at` ; le remettre réutilise sa ligne. Une mission annulée garde ses lignes, qui ne comptent
  nulle part.
- **Une présence se confirme à partir du jour de la mission.** « Présent » est proposé à l'écran, rien
  n'est enregistré avant le bouton. Un candidat ne peut pas être ajouté.
- **Deux responsables en même temps** : chaque ligne envoyée porte les valeurs lues. Si elles ont changé,
  tout l'enregistrement est refusé. Verrous : la mission, puis les personnes par id, puis les lignes.
- **RGPD** : l'export contient toutes les missions de la personne, retirées et annulées comprises. La
  purge verrouille la personne, supprime ses lignes et anonymise leur trace. Ce qui concerne une
  personne est donc écrit dans l'audit sous sa ligne, jamais sous la mission.

**Conséquences.** Le nom, le lieu et le motif d'annulation sont du texte libre que la purge ne relit
pas : l'écran demande de n'y mettre aucun nom. Pas encore de statistiques, d'import de l'historique ni
d'export CSV. `binivol_share` ne lit pas ces tables.

## ADR-077 — Dossier en quatre étapes

**Contexte.** Le dossier en ligne avait neuf étapes et bloquait à chacune. Il demandait des
informations que l'UL n'utilise pas : niveaux, année et organisme des diplômes, trois questions sur
le NIVOL et l'e-mail Croix-Rouge. Un candidat peut être en train de remplir le sien au moment du changement.

**Décision.**

- **Quatre étapes, cinq avant 18 ans**, les obligatoires d'abord. Rien ne bloque avant l'envoi, que
  le serveur refuse tant qu'il manque une réponse obligatoire.
- **Version 4 du JSON, même forme** : aucune clé ajoutée, renommée ni changée de type. La version
  précédente de l'application peut la relire, donc un retour en arrière ne perd aucune section.
- **Un dossier envoyé n'est jamais converti.** Ses PDF sont produits après la signature : changer
  un libellé ou un niveau modifierait un document signé. Seuls les brouillons sont modernisés.
- **Aucune règle sur un champ invisible.** Un ancien brouillon peut contenir une année fausse que
  plus aucun écran ne montre : elle ne bloque pas, et n'est pas envoyée.
- **Aucun niveau inventé.** `person_skills.level` et `person_languages.level` restent obligatoires,
  car la version précédente ne sait pas lire une valeur vide. Une colonne `level_declared` (vrai
  par défaut) dit si le niveau a été donné ; sinon, la fiche et l'export n'en montrent pas.
- **À 16 et 17 ans**, l'autorisation parentale est proposée, pas exigée. Le parent ou tuteur de
  tout mineur signe la charte.

**Conséquences.** Dans le PDF « Dossier-Bénévole », les 21 cases de niveau restent vides, et
jusqu'à 8 champs sur le NIVOL et l'e-mail (`docs/dossier.md`). La mise en ligne et le retour en
arrière sont décrits dans `docs/mise-en-service.md`.

## ADR-078 — Production sur un VPS en Allemagne

Remplace l'ADR-037 (Paris) et la phase de test de l'ADR-002. Les ADR-035, 036 et 042 ne concernent plus
que l'ancien hébergement de test.

**Contexte.** L'application devait passer de Vercel et Supabase à un serveur auto-hébergé. Elle
contient maintenant de vraies données.

**Décision.** La production tourne sur un VPS loué en Allemagne : Docker Compose,
PostgreSQL 16 sur un réseau interne, documents dans un volume, Caddy pour le HTTPS. Un script sur le
serveur déploie `main` (`docs/deploy.md`). Vercel et Supabase ne servent plus ; leur code reste, sans
effet.

**Conséquences.** Les données restent dans l'Union européenne, mais plus en France comme le prévoyait
l'ADR-037. Les sauvegardes, les mises à jour et la tâche quotidienne sont à notre charge
(`docs/sauvegarde.md`, `docs/taches.md`). Un déploiement n'a plus de prévisualisation : on revient en
arrière avec l'image précédente, sans défaire les migrations.

## ADR-079 — Fiche en quatre onglets, journal à part

**Contexte.** La fiche avait sept onglets. Ce qu'une personne sait faire, ce qui lui manque et ce qui
la concerne étaient dispersés. Les responsables n'avaient aucun endroit pour écrire une remarque datée
et signée.

**Décision.**

- **Quatre onglets** : Aperçu, Formations, Activité, Dossier. L'en-tête et « Toutes les actions »
  restent sur tous. Seul l'onglet ouvert est chargé.
- **« Peut faire » montre le nom court connu** (PSE, PSC, TCAU). Un code interne, reconnu à son tiret bas
  (`F_CI`), est remplacé par le libellé du référentiel. La règle est la même dans l'annuaire et dans
  « Compétences » (`src/lib/skillLabel.ts`). (ADR-099 change ce que « Peut faire » montre.)
- **Dossier** contient, dans l'ordre : journal, coordonnées, personne à prévenir, données sensibles,
  engagement, documents, « Arrivée », « Historique complet ». Les deux derniers sont repliés et ne
  chargent rien avant d'être ouverts. Pour un candidat, « Arrivée » est en premier, et ouverte.
- **Le journal est une table à part** (`person_comments`). Les notes de la fiche n'ont ni auteur ni date :
  elles restent où elles sont, affichées au-dessus sous « Note de la fiche », et n'y sont jamais copiées.
  Les comptes rendus restent avec leur point de suivi, dans Activité.
- **Un commentaire ne se corrige pas.** On le retire, puis on le réécrit. Le texte retiré reste dans
  l'export RGPD et part avec la purge.
- **« Personne à prévenir » a son propre bouton.** En cas d'urgence, on lit ces contacts sans afficher la
  naissance, l'adresse ni le B3. `readEmergencyContacts` écrit la même ligne `SENSITIVE_VIEW`, avec son
  contexte. « Masquer » oublie les valeurs : les afficher de nouveau est une nouvelle consultation.
- **Les parrainages quittent la fiche** et son historique. Les données restent, et un départ les clôt
  toujours.
- **Les anciennes adresses redirigent**, après la vérification des droits. Toutes les adresses de la
  fiche sont construites par `src/lib/personTabs.ts`.

- **Complément (lot 13) : la note de la fiche monte dans l'en-tête**, sur tous les onglets et sur la page
  d'un stagiaire. On la change sur place. C'est son seul endroit : elle quitte « Modifier la fiche » et le
  journal. Elle garde qui l'a changée en dernier et quand, mais pas son ancien texte. Si quelqu'un d'autre
  l'a changée entre-temps, rien n'est écrasé : l'écran montre sa version et garde le texte tapé. Un import
  ne remplace jamais une note changée dans Binivole ; il le signale. Les lignes d'audit écrites avant ce
  lot gardent l'ancien texte en clair, car ce journal est en ajout seul.

**Conséquences.** Une migration, qui ajoute une table seulement. Attribuer ou terminer un parrainage n'a
plus d'écran. Le retour en arrière est décrit dans `docs/deploy.md`.

## ADR-080 — Annuaire, Suivi, Compétences : une seule règle pour détenir une compétence

Remplace la recherche « sans » de l'ADR-071 et la page « Trouver » de l'étape 10.

**Contexte.** « Trouver » et l'annuaire filtraient les compétences avec deux règles différentes. Une
personne pouvait être listée d'un côté et pas de l'autre. Rien ne montrait qui n'avait pas été vu
depuis longtemps (spec, § 3).

**Décision.**

- **Une règle, `heldSql`** (`src/server/skillSql.ts`), pour « Avec », « Sans », les totaux de
  « Compétences » et les indicateurs de « Chiffres ». C'est le miroir de `trainingState` et de `functionState`, testé contre eux. « Sans »
  est sa négation exacte.
- **La réussite la plus récente décide.** Une réussite datée passe avant une réussite sans date, donc
  une formation expirée le reste même si une ancienne ligne sans date existe. Une réussite sans date
  dont l'échéance connue est passée est expirée.
- **Exception : `?perimetre=`** (`perimeterSql`). Ce filtre dit quelles personnes une fonction suit, pas
  qui détient une compétence. Une seule réussite non expirée y suffit, même suivie d'une réussite plus
  récente expirée.
- **Équivalences** : PSE1 et PSE2 valent PSE, PSE2 vaut PSE1. Rien d'autre. PSC ne se déduit pas de
  PSE, ni PSE de FCPSE. (ADR-094 ajoute : FCFPSE vaut FCPSE.)
- **Les personnes suspendues quittent la liste par défaut.** Elles se retrouvent dans « Autres
  filtres », avec les inactifs, les partis et les archivés. Le tableau des compétences les garde, avec
  leur statut.
- **« À relancer »** : personne active ou en pause dont la dernière mission, le dernier point et
  l'arrivée datent de plus de `CALL_BACK_MONTHS` mois (3 par défaut). Un point en retard ou prévu dans
  les 31 jours suffit à la retirer, comme une pause qui dure encore plus de 31 jours.
- **La liste commence 3 mois après la première mission notée.** Aucune mission passée n'est dans
  Binivole : sans cela, presque tout le monde y serait le premier jour. L'écran donne la date.
- **Trois anciennes adresses redirigent**, filtres compris, après la vérification de l'accès :
  `/formations/trouver`, `/formations/matrice` et `/candidats/suivi`.

**Conséquences.** Aucune migration : le paramètre a une valeur par défaut. Les totaux par défaut de
l'annuaire baissent du nombre de personnes suspendues. En cas de retour à l'image précédente, les
nouvelles adresses n'existent plus et `avec=` est ignoré : la liste montre alors plus de monde, jamais
quelqu'un de caché. Les stagiaires arrivent avec le lot 6.

## ADR-081 — Chiffres : une définition par chiffre et par liste, aucun bloc par fonction

Remplace en partie l'ADR-069 (mise en page et variation du tableau de bord) et la partie « blocs de
Chiffres » de l'ADR-074.

**Contexte.** `/chiffres` montrait l'effectif, puis un bloc par fonction. Chaque bloc comptait à sa façon,
pour les seules personnes que la fonction suivait, et plusieurs chiffres n'ouvraient aucune liste. Rien
ne montrait les missions.

**Décision.**

- **Une définition par chiffre, partagée avec sa liste.** Pour les effectifs, une condition SQL sur
  `persons` sert au compte et à la liste ; pour les missions, les deux partent des mêmes présences. Un
  test ouvre chaque liste et compare. Tout chiffre a une liste, sauf une différence ou un calcul
  impossible.
- **Les périodes commencent le 1er du mois.** « 12 mois » est le mois en cours et les 11 précédents : la
  somme des barres est le chiffre.
- **Qui compte.** Dans le volume des missions, toutes les personnes venues, même parties depuis : sinon le
  passé changerait à chaque départ. Dans « Sans mission » et les moyennes, les personnes actives
  seulement. Dans l'évolution, les personnes en pause, suspendues ou inactives aujourd'hui ne comptent
  dans aucun point passé, puisque les statuts ne sont pas historisés.
- **Plus de bloc par fonction.** Les mêmes chiffres pour tous. Les fonctions répartissent les alertes et
  les rappels, rien d'autre. Chaque ancienne liste a une place, dans `docs/tableaux-de-bord.md` ; avant
  de retirer le code, un test a comparé les personnes, une à une, sur les données de démonstration.
- **Aucune donnée sensible** : ni âge, ni mineurs, ni commentaire. Une exclusion ou un décès est compté
  dans « Autre ou non renseigné », jamais nommé.

**Conséquences.** Une purge fait baisser des totaux passés. Un responsable voit toute l'unité et non plus
« ses » personnes : l'annuaire garde le filtre `?perimetre=`. Aucune migration, aucun droit nouveau,
aucun export CSV des chiffres.

## ADR-082 — Parcours : un stagiaire suivi du NIVOL au PSE, une seule règle avant l'inscription

Complète l'ADR-053 (avertir sans bloquer) par une exception, et l'ADR-075 (« À inscrire »).

**Contexte.** Le suivi s'arrêtait au NIVOL. Entre l'arrivée et le PSE, il faut le tronc commun, la
découverte du matériel et un poste de secours comme stagiaire : personne ne voyait qui en était où. On
pouvait inscrire au PSE quelqu'un qui n'avait rien fait de tout cela.

**Décision.**

- **« Candidats » devient « Parcours »**, avec deux pages : les candidats jusqu'au NIVOL, les stagiaires
  jusqu'au PSE. `/candidats` redirige avec tous ses paramètres.
- **Une table, `trainee_tracks`, garde ce que rien d'autre ne sait** : début, matériel prévu et fait, fin
  et motif. Le tronc commun, le poste et le PSE sont lus dans les formations et les missions, jamais
  recopiés. Un seul parcours ouvert par personne.
- **Le NIVOL ouvre le parcours**, sauf avec un PSE valide. Le PSE obtenu, le départ, l'arrivée annulée et
  « Ne vise pas le PSE » le ferment. Un ancien bénévole qui revient sans PSE valide reprend le sien où il
  l'avait laissé, matériel compris. Ni la migration ni un import n'ajoutent quelqu'un : pour les autres,
  « Suivre jusqu'au PSE », sur la fiche.
- **L'inscription au PSE est refusée tant que les deux parcours ne sont pas en ordre** : chaque module
  fait ou daté, matériel fait, poste fait. C'est un refus, pas un avertissement : « Enregistrer quand
  même » n'est pas proposé. Le serveur le vérifie sur tous les chemins (`pseGate`). Dans un groupe, une
  seule personne non prête refuse tout le groupe, avec les noms. Pour les autres bénévoles, rien ne change.
- **Un candidat sans NIVOL ne peut pas être inscrit au PSE.** Même refus.
- **Restent acceptés** : le changement de jour d'une date entière, l'import, une demande de PSE, un diplôme
  déclaré et un résultat. Ce ne sont pas des inscriptions, ou elles existaient déjà.

**Précisions.**

- **Un diplôme déclaré, encore à confirmer, n'est pas un module daté.** Le module manque jusqu'à la
  confirmation. « Daté » veut dire inscrit à un jour connu.
- **Une personne qui revient termine d'abord son arrivée**, puis s'inscrit au PSE. Ne sont pas concernées
  celles qui ont un NIVOL et un PSE valide. La liste et sa page disent « arrivée » et y mènent.
- **« À confirmer » sur un jour à venir est refusé comme « Inscrit »** : sinon, ce serait un moyen de
  contourner la règle. Sur un jour passé ou sans date, il reste accepté.
- **Une date du tronc commun annulée après l'inscription au PSE ne retire pas cette inscription.** Elle est
  affichée « à vérifier », avec ce qui manque, dans la liste, sur la page du stagiaire et dans « À traiter ».
  C'est la même chose si le matériel, la mission ou la présence est corrigé.
- **Le poste vient après le matériel.** Le serveur refuse l'ordre inverse depuis la page du stagiaire.
- **Une fenêtre restée ouverte n'efface rien** : si le matériel a changé depuis son ouverture,
  l'enregistrement est refusé et « Recharger » montre ce qui est noté.
- Un module prévu après le PSE donne un avertissement, pas un refus.
- Le raccourci « Stagiaires » de l'annuaire et la liste de « Parcours » partagent une condition SQL
  (`inTrackSql`) : le total est le même.

**Conséquences.** Une migration, qui ajoute une table vide. Une pause ou une suspension laisse le parcours
ouvert ; les personnes suspendues ou inactives sont comptées à part. Un PSE qui expire ne rouvre rien. Le
retour en arrière est décrit dans `docs/deploy.md`.

## ADR-083 — Aujourd'hui : une seule liste, un fait une ligne

Complète l'ADR-067 (tâches), l'ADR-074 (fonctions) et l'ADR-058 (alertes calculées).

**Contexte.** Le travail d'un responsable était sur quatre pages : En bref, Ma liste, Rappels, Alertes. Un
candidat à rappeler était une alerte, un rappel et une ligne de Parcours. Les présences à confirmer n'étaient
nulle part.

**Décision.**

- **Des lignes et des corrections.** Ce qui a un jour est une ligne : en retard, aujourd'hui, cette semaine.
  Ce qui est faux ou manque dans une fiche est « À corriger », sans jour, donc jamais en retard, B3 compris.
- **Un fait, une ligne.** Chaque ligne sait quelles alertes elle dit. Une alerte dite par une de mes lignes
  n'est pas répétée dans mes corrections. Aucune règle n'est écartée par son nom : une alerte sans ligne reste
  toujours visible. Une ligne par candidat et par date de formation, quel que soit le nombre de raisons.
- **À moi** : ma liste de tâches, ce que mes fonctions suivent, ce dont je suis personnellement responsable.
  La personne responsable s'ajoute aux fonctions, elle ne les remplace pas. Ce que personne ne suit va à tous.
- **Présences à confirmer, selon le type** : ACTION pour les postes et le réseau, LASER pour l'urgence, TOPAZE
  pour tout, et la personne qui a créé la mission.
- **La pastille du menu est le compteur « En retard »** : le même calcul, une fois par requête. Toute action
  qui change une source la met à jour, un test le vérifie.
- **Rappels, récapitulatif et notifications ne changent pas** : mêmes règles, destinataires, textes et
  adresses. Les anciennes adresses redirigent. « Rappels » devient la cloche.
- **« Toutes »** reste, dans « À corriger » seulement : des fiches, jamais la liste d'un collègue.

**Précisions.**

- **Une pause en cours peut recevoir une nouvelle date**, à partir de demain. Sans cela, la ligne « Retour de
  pause » ne se fermait que par un faux statut. L'écran envoie la date qu'il montrait : si elle a changé,
  l'enregistrement est refusé. L'historique dit « Pause prolongée » ou « Pause raccourcie », motif ou non.
- **Reporter un candidat compare aussi l'étape et la prochaine étape affichées**, pas seulement la date. Deux
  responsables ne s'écrasent pas.
- **Un module expiré d'un stagiaire est dit une fois**, par sa rangée de stagiaire, avec le mot « expirée ».
  Cette rangée prend la priorité la plus haute de ce qu'elle remplace, et son groupe aussi.
- **Un poste passé encore « Inscrit » attend sa confirmation** : Stagiaires et **Aujourd'hui** disent la même
  chose, et « Placer » n'est pas proposé.
- **« Candidats » porte le même bouton que la ligne d'Aujourd'hui** (30/12/2026), pour chaque candidat, suivi
  par moi ou non. Sans ligne, rien n'est à faire tout de suite : une personne engagée reçoit alors « Envoyer le
  dossier ».
- Quand rien n'est en retard ni pour aujourd'hui, la page le dit et ne garde d'« À corriger » que le compteur.

**Conséquences.** Aucune migration, aucun droit, aucun réglage. Les lignes sont calculées à chaque page, pour la
pastille : 24 requêtes au plus. La liste des B3 quitte Suivi et dépend de la règle `B3_DUE` : la désactiver la
retire. En cas de retour en arrière, seuls les favoris vers `/confiees`, `/projets` et `/?voir=` ne mènent plus
au bon endroit.

## ADR-084 — Adresse et naissance : effacées après le NIVOL, réglage désactivé par défaut

**Contexte.** L'adresse et la naissance servent à créer le compte Gaia. Une fois le NIVOL donné, Gaia les
garde et Binivole n'en a plus besoin. Un effacement est définitif : une erreur ne se rattrape que par une
sauvegarde.

**Décision.**

- **Un réglage, `SENSITIVE_ERASURE`, sur OFF par défaut.** Seule la valeur exacte « ON » active. Ni la
  migration, ni le seed, ni un déploiement, ni une tâche ne le change ; un test d'architecture le vérifie.
  Sur OFF, tout se passe comme avant ce lot.
- **Une marque, puis l'effacement.** `person_sensitive.erasure_due_at` dit qu'un effacement est dû. Trois
  choses la posent : l'ajout du NIVOL, l'abandon de la candidature d'un ancien qui revient, et l'import
  pour une personne qu'il crée ou qui a déjà été effacée une fois. La commande pose la sienne. Une seule
  fonction efface, `eraseIfReady`, et elle relit tout sous verrou.
- **L'attestation d'abord.** L'effacement a lieu quand l'attestation au NIVOL est rangée et que son fichier
  a été relu avec la bonne empreinte. Sans dossier complet, il n'y a rien à ranger : tout de suite.
- **Une personne mineure garde sa naissance jusqu'à ses 18 ans**, date et lieu. Une seule source qui la dit
  mineure suffit. Une naissance effacée veut dire « majeure ».
- **La tâche quotidienne reprend ce qui attend**, après les anniversaires et avant le récapitulatif. Elle ne
  marque personne.
- **Les personnes déjà là : une commande**, `pnpm sensitive:erase`, qui compte par défaut. Pour écrire, il
  faut le réglage sur ON, le nombre exact en option et ce même nombre tapé dans un terminal. Aucun écran
  ne la lance.

**Écarts avec la demande de départ.**

- L'effacement n'est pas dans la transaction du NIVOL quand il y a un dossier, mais dans celle qui range
  l'attestation : une panne du stockage ne doit pas annuler le NIVOL.
- Le lieu de naissance suit la date, pour une personne mineure : l'attestation a besoin des deux.
- L'attestation n'est pas refaite après l'effacement, même si le NIVOL est corrigé : elle garde l'ancien.

**Précisions.**

- **Dans le doute, garder.** Une date illisible, une date inconnue alors qu'un parent a signé ou autorisé,
  un dossier signé et jamais terminé, une attestation perdue : rien n'est effacé, et une alerte le dit. Un
  dossier signé par une personne mineure et jamais par son parent attend donc sans fin.
- **« Classer ce dossier »** débloque un dossier envoyé que personne n'a signé, seulement sur ON et quand un
  effacement l'attend. Ses réponses restent jusqu'à l'effacement.
- **Un retour abandonné n'efface que ce que cette candidature a apporté.** Une personne arrivée avant le
  passage sur ON n'est jamais touchée par ce chemin.
- **Une marque plus vieille qu'une autre candidature ne couvre plus rien.** Après un retour en arrière,
  `--old-marks` les retire avant de remettre ON.
- **La commande ne touche pas aux personnes mineures**, adresse comprise, et ne les marque pas : une date
  corrigée plus tard ferait partir une naissance sans que personne ne l'ait compté.
- **Ni à aucune personne dont la naissance est inconnue**, avec ou sans trace d'un parent : elle les compte
  à part. Il faut saisir la date, ou décider à part avec le responsable du projet.
- **`--old-marks` retire aussi la marque d'une personne mineure.** La garder ne servirait à rien, elle ne
  couvre plus rien ; en poser une neuve effacerait son adresse sans l'avoir comptée. Il faut relancer la
  commande à ses 18 ans.
- **Sur ON, une date valide du classeur remplace une naissance douteuse** ou celle d'une personne mineure,
  et remplit une naissance inconnue partout s'il reste une adresse ou un lieu de naissance.
- **Dans les journaux de l'application, les erreurs sont coupées** : il n'en reste que la classe, le code et
  l'endroit, car leur texte peut citer une valeur. Les actions et les routes relancent une erreur réduite à
  cela. Pour les pages et ce que Next affiche lui-même, la console est filtrée au démarrage : elle coupe
  les erreurs, seules ou rangées dans un objet simple ou une liste. **Elle ne coupe rien d'autre** : un
  texte ou un autre objet passe tel quel. Le code ne doit donc jamais y écrire une valeur. C'est vrai aussi
  sur OFF. Le texte entier reste affiché en développement. PostgreSQL tient ses propres
  journaux, que Binivole ne règle pas.

**Ce qui reste.** Les PDF signés et leurs versions, les fichiers déposés, le B3, l'autorisation parentale,
les personnes à prévenir, les textes libres, les sauvegardes jusqu'à leur suppression (`docs/rgpd.md`).

**Conséquences.** Une migration, trois colonnes vides, aucune donnée modifiée. Une personne effacée n'a plus
d'âge et ne reçoit plus de message d'anniversaire. Une clôture annulée oblige à ressaisir. Une panne est
plus difficile à comprendre avec les seuls journaux. Le retour en arrière demande OFF d'abord
(`docs/mise-en-service.md`).

## ADR-090 — Téléphone et e-mail professionnels : plus demandés, plus montrés

**Contexte.** Le responsable du projet n'en veut plus.

**Décision.**

- **Retirés partout où on les voit** : fiche, « Modifier la fiche », dossier en ligne, relecture et ses
  copies, « Reporter dans la fiche ». Les deux cases du PDF officiel restent vides.
- **Les colonnes restent**, sans être écrites. L'export RGPD et la purge les lisent encore.
- **Un brouillon qui en contient les perd** à sa prochaine ouverture, et l'envoi ne les vérifie plus : une
  valeur fausse que personne ne voit ne bloque pas.
- **Un dossier déjà envoyé garde ses réponses** dans la base, sans les montrer. S'il n'est pas encore
  contresigné, son PDF final laisse les deux cases vides. C'est la seule réponse signée qui n'y est plus
  écrite.
- **Un classeur avec ces colonnes** s'importe : « Colonne inconnue, ignorée », comme avant.

**Conséquences.** Aucune migration. Un retour en arrière remontre les champs.

## ADR-091 — « Assistant de formation » est une compétence, pas une fonction

**Contexte.** `ASSIST_FORM` était une hypothèse de Binivole, rangée avec les nominations. Le responsable du
projet la corrige : ce n'est pas une fonction.

**Décision.** `ASSIST_FORM` devient une formation, comme « Initiateur GQS » : on la note avec « Ajouter une
formation ». Personne n'y est plus nommé, et `managed_by` est vide. Son périmètre reste FORMAT GP : cette
fonction suit toujours les assistants.

**Migration.** `20270103100000_assistant_formation` change une ligne du référentiel et l'écrit dans le
journal d'audit. Le seed n'ajoute que ce qui manque, il ne pouvait pas le faire.

- **S'il existe une seule nomination, même annulée, elle ne touche à rien** : une nomination doit porter sur
  une fonction.
- Elle fonctionne pendant que l'ancienne version sert : celle-ci lit une formation de plus. Une nomination
  saisie au même moment attend, puis est refusée.
- Relancée, elle ne change rien.

**Conséquences.** Une base de démonstration déjà remplie garde l'ancienne fonction, car elle a des
nominations fictives : la recréer. Un retour en arrière ne défait pas le changement et n'en souffre pas.
Sans durée de validité, elle donne une ligne d'information de plus sur le référentiel, comme « Initiateur GQS ».

## ADR-092 — « B3 vu » et « Autorisation de conduite » : une case par année, sans fichier ni résultat

**Contexte.** Le responsable voit le B3 et ne veut noter que cela. L'issue (ADR-054) disait qu'une personne a
un casier : une donnée d'infraction que rien n'oblige à garder. L'autorisation de conduite se donne aussi
pour l'année.

**Décision.**

- **Une table, `yearly_checks`**, pour les deux : même geste, même durée, même correction. Des colonnes sur la
  fiche n'auraient gardé que la dernière année. Une ligne par personne, sorte et année civile, avec le
  jour et l'auteur ; un index unique partiel n'en laisse qu'une valable. Décocher l'annule, sans la supprimer.
- **Le B3 n'est demandé qu'à qui encadre des mineurs.** La case « Encadre des mineurs » est sur la fiche, et
  « B3 vu » dessous seulement quand elle est cochée. Le serveur relit cette case sous verrou avant
  d'accepter un B3. La décocher cache le B3 et retire l'alerte, sans rien effacer.
- **L'autorisation de conduite est pour tout le monde**, sans alerte et sans effet sur les nominations.
- **Plus aucune issue.** La migration vide `b3_status` et un déclencheur la garde vide, même si une ancienne
  version écrit encore. La colonne et son type restent : cette version les lit.
- **Aucun fichier de B3.** `B3_ATTESTATION` reste refusé. Sous un autre type, un fichier dont le nom dit
  « B3 », « bulletin n° 3 » ou « casier judiciaire » est refusé aussi, sur la fiche et dans le dossier.
- **La carte est dans le premier affichage de la fiche**, sans journal de consultation : elle dit si, quand et
  par qui, jamais ce qui a été lu. L'alerte « B3 à vérifier » le disait déjà.
- `b3_checked_at` reste, comme dernier B3 connu : l'import, les alertes et l'ancienne version s'en servent.

**Conséquences.** Un fichier de B3 au nom neutre passe encore : Binivole ne lit pas le contenu. Les anciens
documents « Attestation B3 », s'il y en a, restent visibles et se retirent à la main. Un B3 vu par une
personne qui n'encadre pas de mineurs ne peut pas être noté.

## ADR-093 — Les personnes à prévenir sont effacées avec l'adresse et la naissance

**Contexte.** Le responsable demande de les retirer « une fois le NIVOL ajouté », comme l'adresse et la
naissance. Ce sont des données de quelqu'un d'autre, et Gaia les a. L'ADR-084 les gardait.

**Décision.**

- **Le même chemin, le même réglage.** `SENSITIVE_ERASURE` reste sur OFF par défaut. `eraseIfReady` reste la
  seule fonction qui efface, avec les mêmes conditions, dans une seule transaction : tout part, ou rien.
- **Où.** Les lignes `emergency_contacts` de la fiche sont supprimées, et toute la partie `emergency` est
  retirée des réponses de tous les dossiers. `contacts_erased_at` garde le jour.
- **Une personne mineure les garde avec sa naissance, jusqu'à ses 18 ans.** La tâche quotidienne efface
  alors les deux. Même condition : une seule source qui la dit mineure suffit, et le doute garde tout. Une
  partie `emergency` illisible est un doute.
- **Rien ne les ramène.** L'import ne les écrit pas. « Reporter dans la fiche » ne les propose plus et le
  serveur les refuse, sauf si une naissance encore connue dit mineure. Un report qui corrige cette date en
  celle d'une personne majeure ne les écrit pas non plus. Aucun écran ne permet de les saisir à la main.
- **Les personnes effacées avant cette version** ont gardé leurs personnes à prévenir et n'ont plus de marque.
  `pnpm sensitive:erase` les compte et les efface : une naissance effacée veut dire « majeure ». Sans date
  d'effacement de la naissance, il faut un effacement terminé et aucune trace d'un parent. Une personne
  mineure encore marquée les perd à ses 18 ans, par la tâche.
- **La commande efface ce qui a été compté, rien de plus.** Elle dit à part ce qui est sur la fiche et dans les
  dossiers en ligne. `--births-only` limite le compte et l'effacement aux naissances ; une marque déjà
  posée est remise telle quelle, le reste est toujours dû. Si une fiche contient autre chose que ce qui a été
  compté, la commande refuse, ou laisse cette personne.
- **Avec un NIVOL, aucune alerte ni liste ne réclame la naissance**, sur ON comme sur OFF : Gaia l'a. Restent
  les alertes qui protègent l'effacement : trace d'un parent sans date connue, dossier signé sans date.
- **Une ligne d'audit par personne effacée**, sans valeur, avec la fiche concernée : la purge doit retrouver
  et rendre anonymes les anciennes lignes d'audit qui parlent d'elle.
- **Clôture annulée** : elles ne reviennent pas, et rien ne les demande pour recommencer. L'aperçu du dossier
  et de la charte est alors refusé, il ne ressemblerait plus à ce qui a été signé.

**Ce qui reste.** Les PDF signés, et le parent ou tuteur d'une personne mineure dans son dossier (il a signé).

**Conséquences.** Sur une mission, le numéro de la personne à prévenir n'est plus dans Binivole : il faut Gaia,
ou le PDF signé. C'est à accepter avant de passer sur ON. L'avis du délégué doit porter aussi sur elles. Pendant
un retour en arrière sur ON, l'ancienne version effacerait l'adresse et la naissance seulement : la
commande reprend le reste.

## ADR-094 — Une FCFPSE vaut une FCPSE

**Contexte.** Un formateur PSE se recycle avec la FCFPSE, « Formation continue formateur PSE ». Ce recyclage
vaut aussi pour son PSE. Binivole ne connaissait pas ce code et réclamait une FCPSE.

**Décision.**

- **Un code, `FCFPSE`** : 12 mois, puis le 31/12. Faite en 2026, elle est valide jusqu'au 31/12/2027. La FCPSE
  garde sa règle : le 31/12 de l'année.
- **Une FCFPSE vaut une FCPSE jusqu'à sa propre échéance**, jamais l'inverse. La meilleure des deux dates
  compte. Une seule table le dit, `SKILL_HELD_BY`, avec son miroir SQL.
- **Seule une réussite compte.** Pas obtenue, annulée, à confirmer ou prévue : rien. Sans date : seulement si
  aucune des deux n'a de date.
- **Un recyclage est dit une fois**, pour la formation qui décide. Une FCFPSE prévue à un jour connu retire le
  recyclage FCPSE de « À inscrire ».
- **`seed:base` ajoute le code sans rien réécrire.** S'il existe déjà avec d'autres réglages, ils restent et
  le déploiement le signale.

**Conséquences.** Dans `binivol_share.qualifications`, la FCFPSE qui compte donne la ligne FCPSE et remplace
celles de la personne (`docs/binivol-share.md`). Si l'entrée FCFPSE est désactivée, « À inscrire » demande la FCPSE.

## ADR-095 — Tronc commun pour tous, tronc commun PSE, et FCPSE sans PSE

**Contexte.** Le GQS n'était demandé qu'aux stagiaires. Le manque d'OPR ou d'ECG après le PSE n'était qu'une
alerte. Une FCPSE pouvait « expirer » chez une personne sans PSE.

**Décision.**

- **Le GQS est demandé à tous**, comme CRB, TCAU et TCAS. Une migration l'ajoute au réglage seulement si
  celui-ci est resté à l'ancien défaut.
- **Le PSE ne vaut pas le GQS**, faute de décision. Si elle change, une ligne dans `SKILL_HELD_BY` suffit.
- **Tronc commun PSE** : OPR et ECG pour qui a le PSE valide, actif ou en pause. Une carte sur la fiche, une
  raison dans « À inscrire », une alerte dans « À corriger », jamais en retard. Les codes viennent de
  `REQUIRED_COMPANIONS`.
- **Les modules du tronc commun ne sont dans « À inscrire » que pour les stagiaires**, comme avant. Pour les
  autres, la carte et l'alerte suffisent.
- **Une FCPSE ou une FCFPSE sans PSE n'a pas d'échéance.** Elle garde un PSE en vie : sans lui, il n'y a rien
  à recycler. Un PSE réussi suffit (PSE, PSE1, PSE2), daté ou non, même expiré.
- **« Avec FCPSE » répond non** pour cette personne : elle ne peut rien faire avec. « Sans » reste la
  négation exacte.
- **Le PSE est toujours un prérequis de la FCPSE et de la FCFPSE** : un avertissement, pas un refus
  (ADR-053). La règle est dans le code, le référentiel n'est pas modifié.

**Conséquences.** Plus de lignes dans « À inscrire » et « À corriger » le premier jour. Une personne
suspendue ou partie n'y est pas.

## ADR-096 — Missions : un début et une fin, le temps d'engagement est calculé

**Contexte.** Une mission demandait une durée tapée à la main. Le responsable veut une heure de début et une
heure de fin. Les chiffres lisent `duration_minutes`, qui est obligatoire.

**Décision.**

- **Deux heures, jamais de durée.** Elles sont obligatoires pour une nouvelle mission. Une seule fonction
  calcule, `engagementMinutes()`. `duration_minutes` et `minutes` restent en base, calculés ; un `CHECK`
  refuse toute autre valeur, avec la même règle en SQL, comparée à la fonction par un test.
- **Une fin plus tôt que le début est le lendemain**, et le formulaire le dit. Une fin égale au début est
  refusée. Une mission de 24 h ou plus se note donc en plusieurs missions.
- **Changement d'heure : on compte les heures de l'horloge.** De 22:00 à 06:00, 8 h, toute l'année. Ces deux
  nuits, l'écart avec le temps réel est d'une heure au plus. Une règle simple, qu'on peut refaire de tête,
  vaut mieux qu'un chiffre surprenant deux fois par an.
- **Une personne a ses propres heures** quand elles diffèrent de celles de la mission, proposées au départ.
- **Heures de la mission changées ensuite** : les personnes sans heures propres suivent ; les autres gardent
  les leurs, car ce sont des heures constatées. Le formulaire dit combien elles sont, avant
  l'enregistrement, et la page de la mission montre leurs heures à côté du nom.
- **Des heures loin de la mission sont signalées, pas refusées.** À plus d'une heure avant le début ou après
  la fin, « Confirmer » nomme la personne et demande « Enregistrer quand même ». Pour une ancienne mission sans
  heures, c'est la durée qui est comparée.
- **Deux personnes modifient la même mission** : la seconde n'écrase rien. Le formulaire dit qui a changé quoi,
  garde ce qu'elle a tapé et prend le reste. Elle enregistre ensuite.

**Ce qui existait.** La migration calcule la fin d'une mission quand le début est connu et que la durée est sous
24 h. Sinon rien n'est inventé : l'ancienne durée reste affichée et comptée jusqu'à ce qu'on donne les deux
heures. Pour une personne notée par une durée, on ne sait pas quand elle est venue : ses heures restent vides,
et on peut les donner ou compter le temps de la mission. Aucun chiffre passé ne change.

**La version précédente écrit encore pendant la migration.** Deux déclencheurs s'en chargent quand une écriture
ne donne que la durée : la fin de la mission suit, les heures propres d'une personne sont vidées. Ils pourront partir quand aucun retour à cette version ne sera
plus possible.

## ADR-097 — Missions : pour qui

**Contexte.** L'unité fait des missions pour elle-même, pour la DT78 et pour d'autres. Rien ne le disait.

**Décision.** « Pour » : UL Versailles, DT78, ou Autre avec un texte de 60 caractères au plus. Obligatoire pour
une nouvelle mission, sans choix par défaut, pour ne pas enregistrer une réponse que personne n'a donnée. Les
anciennes missions n'en ont pas : l'écran n'affiche rien, et **Modifier** permet de le choisir. Une fois
choisi, on peut le changer mais plus le vider. Un `enum` et un texte, liés par un `CHECK`. La liste a un filtre
`?pour=` (`ul`, `dt78`, `autre`).

**Conséquence.** « Chiffres » n'en tient pas compte : ce n'était pas demandé, et les anciennes missions
formeraient une part « non renseigné ».

## ADR-098 — Dossier en ligne : seulement les questions utiles

**Contexte.** Le responsable du projet trouve le dossier trop long. Il veut les activités en quatre mots, le
permis de conduire et le NIVOL des personnes déjà bénévoles. Il ne veut plus des autres noms, des compléments
de contact, des diplômes, de la profession ni de l'adhésion.

**Décision.**

- **Une question retirée l'est partout** : formulaire, résumé, relecture. Elle n'est posée nulle part ailleurs ;
  un responsable peut compléter la fiche.
- **« Nom » demande le nom de naissance** : c'est la case du PDF officiel. S'il diffère du nom de la fiche, la
  revue le propose comme « Nom de naissance », coché, et la fiche garde son nom. La fiche Gaia donne alors les
  deux : le nom de la fiche y est le nom d'usage. Un dossier de version 4 ou moins se reporte comme avant.
  Dans un brouillon, un nom de naissance déjà noté à part devient le nom.
- **Activités : Secours, Urgence, Formation, Autre.** Les anciens libellés d'un brouillon sont convertis ;
  Logistique et Communication deviennent Autre. Chiffres compte ensemble les anciens et les nouveaux. Pour
  comparer un dossier à la fiche, deux activités différentes ne deviennent jamais la même.
- **Permis de conduire : la seule question obligatoire de « Ton profil ».** Après « Oui », au moins une
  catégorie. Ni copie, ni numéro. Le PDF officiel n'a pas de case « Non » : il reste vide, et la revue le dit.
- **NIVOL demandé après « Déjà bénévole : Oui », sans bloquer l'envoi**, vide ou mal écrit. Un texte qui n'a pas
  la bonne forme part tel quel, et la revue dit « NIVOL à vérifier ». Il reste une déclaration.
- **La demande d'adhésion n'est plus acceptée**, ni dans le dossier ni sur la fiche. Les fichiers déjà
  déposés se lisent. Dans un brouillon, celui qui est là peut seulement être retiré.
- **Un dossier déjà envoyé n'est jamais converti** : il s'ouvre, se reporte et se contresigne avec ses
  réponses, et son PDF montre ce qui a été signé.

**Gardés**, car il ne les a pas cités : e-mail Croix-Rouge, langues, autres compétences, parent ou tuteur.

**Conséquences.** Version 5 du dossier, aucune migration de la base. Un brouillon perd à son ouverture les
réponses qui ne sont plus demandées. L'étape « Adhésion enregistrée » de la liste Gaia n'apparaît que pour une
demande déjà déposée. En cas de retour en arrière, l'ancienne version ignore la réponse sur le permis et garde
les catégories.

## ADR-099 — « Peut faire » dit le terrain, et la FCCI se fait chaque année

**Contexte.** « Peut faire » mélangeait ce qu'une personne fait sur le terrain et les formations qu'elle a
suivies. La Formation chef d'intervention demande une FCCI chaque année, et Binivole ne la réclamait pas.

**Décision.**

- **« Peut faire » montre** le PSE, l'OPR, le droit d'enseigner et les fonctions en cours. Les formations et le
  tronc commun n'y sont plus : ils restent dans **Formations**. La fiche et l'annuaire lisent `canDo`.
- **L'ECG s'y lit « PSE en réseau »**, à côté du PSE. Sans PSE, il n'y ajoute rien.
- **Un code ajouté plus tard** : une fonction est montrée, une formation ne l'est pas.
- **Filtres, Compétences et exports ne changent pas** : on cherche toujours « avec ECG ».
- **La FCCI est à faire chaque année** par qui a la Formation chef d'intervention, sauf l'année de celle-ci.
  Sans date connue, elle est à faire tout de suite.
- **Une ligne par personne, jamais en retard, rien de bloqué** (ADR-053), comme le tronc commun PSE.
- **Une table, pas un cas de plus** : `KEEPS_ALIVE` dit ce que chaque formation continue garde en vie et si elle
  est réclamée. La FCPSE ne l'est pas à qui ne l'a jamais faite : rien n'a été décidé pour elle.

**Conséquences.** Une FCCI échue n'est plus « expirée » mais « à faire ». Elle n'est donc plus en priorité
haute. Le premier jour, « À inscrire » a une ligne FCCI pour chaque chef d'intervention sans FCCI valide.

## ADR-100 — Missions : le rôle parmi ce que la personne peut faire

**Contexte.** Une présence ne disait que Bénévole ou Stagiaire. Le responsable veut noter le vrai rôle : PSE,
CI, chauffeur.

**Décision.**

- La liste propose Bénévole (par défaut), Stagiaire, puis ce que la personne peut faire **le jour de la
  mission** : la règle de « Peut faire », jamais une formation suivie. Un rôle par personne et par mission.
- Le rôle précis est à côté de `role`, dans `role_reference_id`. `role` ne change pas de sens : les chiffres et
  le parcours des stagiaires n'y voient rien. Une stagiaire n'a pas de rôle précis (`CHECK`).
- « PSE en réseau » n'est pas un code de la liste de référence. Il est gardé comme l'ECG, qui le donne.
- Le serveur refuse un rôle que la personne n'a pas ce jour-là. Un rôle déjà noté reste, et se lit encore, si
  elle perd la fonction, si la mission change de date ou si le code n'est plus utilisé.
- L'écran est une liste du téléphone, sous « Heures ou rôle » : certaines personnes ont dix rôles.

**Conséquence.** Aucun chiffre par rôle : ce n'était pas demandé.

**Complété par l'ADR-093** : les personnes à prévenir partent aussi.

## ADR-101 — Une date d'obtention manquante n'est plus une alerte

**Contexte.** Beaucoup de formations reprises de l'ancien outil n'ont pas de date. L'alerte « Fiche
incomplète » les réclamait presque toutes, sans aider personne. Le responsable a demandé de la retirer.

**Décision.**

- Une réussite sans date ne rend plus une fiche « à corriger » : ni alerte, ni filtre, ni « À régler ».
- « Fiche incomplète » ne parle plus que de l'e-mail et, sans NIVOL, de la date de naissance.
- La fiche continue d'écrire « Date d'obtention inconnue » : c'est une information.

**Conséquence.** Une FCPSE sans date compte comme valide et n'annonce aucune échéance.

## ADR-102 — Missions : PSE d'office

**Contexte.** Presque tout le monde vient comme PSE. Le choisir une personne après l'autre prenait du temps.
Demande du responsable.

**Décision.** Complète l'ADR-100.

- Une personne ajoutée à une mission reçoit le rôle PSE si elle a un PSE le jour de la mission. Le rôle se
  change à la main.
- Sans PSE ce jour-là : Bénévole. Un stagiaire sur un poste reste Stagiaire, son étape en dépend.
- Une personne retirée puis remise repart avec le rôle d'office.

**Conséquence.** Les listes déjà faites ne changent pas : on ne sait pas ce que les personnes y ont fait.

## ADR-103 — Une formation programmée sort des alertes

**Contexte.** Une formation expirée avec une date prise n'alertait déjà plus. Une formation qui va expirer, un
module du tronc commun ou un prérequis alertait encore. Demande du responsable.

**Décision.**

- Une inscription avec une date, aujourd'hui ou plus tard, retire tout ce qui réclame cette formation : alertes,
  rappel de la cloche, « À régler » dans l'annuaire, « À traiter » sur la fiche. Une FCFPSE programmée vaut
  aussi pour la FCPSE.
- « Manque : … » ne nomme que les modules sans date.
- Une inscription au PSE à vérifier (étape manquante) reste dans « À traiter ».
- Une FCPSE sans PSE reste à corriger, même avec un PSE programmé : c'est une erreur de saisie.
- La liste « À recycler » garde la personne, avec « date prise le … ».

**Conséquence.** La date passée, « résultat à saisir » prend le relais. Pas obtenue ou date annulée : l'alerte
revient.

## ADR-104 — Proposer des dates par e-mail

**Contexte.** Pour remplir une formation, il faut écrire à tous ceux qui ne l'ont pas. Demande du responsable :
copier les adresses, avoir un message prêt, et garder la trace sur chaque fiche.

**Décision.**

- « Proposer des dates » se trouve sur chaque formation de « À inscrire », et dans l'annuaire quand le filtre
  « Sans » porte sur une seule formation. La page reprend alors ces personnes.
- Sont laissés de côté, avec leur nombre : qui a une date prise ou attend un résultat, qui n'est pas prêt pour le
  PSE, qui est parti ou archivé. Qui n'a pas d'e-mail est nommé avec son téléphone.
- Binivole rédige, le responsable envoie depuis sa messagerie. Les adresses vont en copie cachée. Le message
  vouvoie : il part aux bénévoles, ce n'est pas un texte de l'application.
- « C'est envoyé, noter sur les fiches » écrit une ligne dans le journal de chaque personne cochée. L'onglet
  Formations de sa fiche la montre aussi, sous « Dates proposées ». C'est un
  geste à part : Binivole ne peut pas savoir si le message est parti.
- La même ligne n'est pas écrite deux fois le même jour. La page rappelle la dernière proposition.

**Conséquence.** Proposer n'inscrit personne : l'alerte reste jusqu'à l'inscription. Pas de table en plus : la
ligne suit les règles du journal (retrait, export RGPD, effacement).
