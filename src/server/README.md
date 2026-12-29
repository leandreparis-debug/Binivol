# `src/server/` — couche d'accès aux données

Seul endroit du code qui parle à PostgreSQL. Les pages, Server Actions et Route Handlers
appellent cette couche ; ils n'importent jamais `@/generated/prisma/client` directement.

## Base commune

| Fichier                               | Rôle                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `db.ts`                               | client Prisma partagé (`getDb()`, adaptateur `pg`), types `Db`, `Tx`, `DbOrTx`, `inTransaction()`       |
| `audit.ts`                            | `withAudit(db, actor, fn)` : différentiel champ par champ, même transaction, valeurs sensibles masquées |
| `errors.ts`                           | `DomainError` et `translateDbError()` : contraintes → message français                                  |
| `sequences.ts`                        | numéros lisibles `P-`, `S-`, `F-` (`nextRef()`, `formatRef()`, `parseRef()`)                            |
| `reference.ts`                        | `computeExpiresAt()` : échéance d'une formation (mois ou 31/12)                                         |
| `perimeter.ts`                        | `computePerimeters()` (pur) et `perimetersOf()` (requête) : périmètres ACTION, LASER, FORMAT_GP         |
| `repositories/personRepository.ts`    | `findByRef()`, `search()` (sans accents, pagination par curseur), écritures techniques                  |
| `repositories/referenceRepository.ts` | `list({ kind, active })`, `findByCode()`                                                                |

## Connexion et droits

| Fichier                         | Rôle                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `auth/config.ts`                | Auth.js sans fournisseur : lit, renouvelle et ferme les sessions en base, LOGOUT    |
| `auth/session.ts`               | crée la session en base et le cookie (mot de passe, démo), écrit LOGIN              |
| `auth/password.ts`              | argon2id, règle de mot de passe, vérification factice (ADR-070)                     |
| `auth/passwordSignIn.ts`        | connexion identifiant + mot de passe, limitation par identifiant, LOGIN_DENIED      |
| `auth/credentials.ts`           | identifiants, jetons des liens d'accès (SHA-256), URL `/acces#…`                    |
| `services/accountAccess.ts`     | invitation, lien de nouveau mot de passe, usage unique du lien                      |
| `auth/adapter.ts`               | adaptateur minimal : ne crée jamais de compte, ne garde aucun jeton                 |
| `auth/signIn.ts`                | règles de connexion, pures (`evaluateSignIn`, `accountDenial`), messages            |
| `auth/actor.ts`, `loadActor.ts` | `getActor()`, `requireActor()` : compte et fonctions relus en base à chaque requête |
| `auth/demo.ts`                  | connexion de démonstration (`@binivol.test`), jamais en production                  |
| `auth/page.ts`                  | `requirePageAccess()`, `authorizePage()` : 403 par `forbidden()`                    |
| `policy/`                       | `can()` (pure), `matrix.ts`, `loadPersonFacts()`, `docs/permissions.md` généré      |
| `policy/concern.ts`             | quelles alertes, quels rappels et quels chiffres suivent quelle fonction (ADR-074)  |
| `actions/defineAction.ts`       | seul moyen d'écrire une action serveur                                              |
| `sensitive.ts`                  | **seul chemin** vers les données sensibles, avec `access_logs`                      |
| `projections/person.ts`         | vues annuaire et complète, jamais de champ sensible                                 |
| `services/accounts.ts`          | comptes : ajout, fonctions, activation ; le dernier compte actif reste              |

## Annuaire et fiche

| Fichier                     | Rôle                                                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------- |
| `policy/visibility.ts`      | `visibleSql()` : la matrice en SQL, testée contre `can()` (annuaire avant pagination)        |
| `policy/facts.ts`           | `loadPersonFactsMany()` : faits de la politique pour une page, en un nombre fixe de requêtes |
| `services/directory.ts`     | `listDirectory()` : recherche, filtres, compteur visible, pagination par curseur             |
| `services/personProfile.ts` | `lookupPerson()` (404/403), en-tête et onglets de la fiche, chacun autorisé par `can()`      |
| `services/personWrites.ts`  | statut, identité, correction de NIVOL, compétences annexes, langues, permis (audités)        |
| `services/documents.ts`     | dépôt (stockage puis base, sans orphelin), archivage, ouverture journalisée                  |
| `timeline.ts`               | `timelineOf()` : frise de la personne, filtrée par droit                                     |
| `storage/`                  | `StorageService`, pilotes `local` et `s3`, clés aléatoires (`docs/storage.md`)               |
| `documentFile.ts`           | signature binaire (PDF, JPEG, PNG), 10 Mo, nom d'origine nettoyé                             |
| `settings.ts`               | paramètres numériques (`ALERT_DAYS_BEFORE_EXPIRY`, `RETENTION_YEARS_AFTER_LEAVE`…)           |
| `trainingSummary.ts`        | état des qualifications (à jour, échéance proche, expirée, sans date), pur                   |

## Candidats et intégration

| Fichier                   | Rôle                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `candidacy/machine.ts`    | machine de passage pure : passages permis, champs exigés, boutons (`docs/integration.md`)                                |
| `candidacy/rules.ts`      | relances, jours sans action, regroupement des sources, classement des parrains (pur)                                     |
| `services/candidacies.ts` | création avec doublons, réengagement, passages (étape attendue), finalisation, parrainage, tableau `/parcours/candidats` |
| `services/parcours.ts`    | nombre de candidats en cours (onglets de « Parcours »)                                                                   |

## Autres dossiers

| Dossier ou fichier               | Rôle                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------- |
| `services/`                      | la logique métier, un fichier par sujet ; orchestre les repositories dans `withAudit()`             |
| `services/missions.ts`           | missions et présences, ordre des verrous (ADR-076)                                                  |
| `alerts/`, `reminders/`          | règles d'alerte et moteur des rappels (`docs/alertes.md`)                                           |
| `services/automation.ts`         | la tâche quotidienne (`docs/taches.md`)                                                             |
| `services/purge.ts`              | la purge RGPD, seule suppression physique (`docs/rgpd.md`)                                          |
| `dashboard/`                     | les indicateurs de « Chiffres » (`docs/tableaux-de-bord.md`)                                        |
| `dossier/`, `signature/`, `pdf/` | dossier en ligne, signature, PDF officiels (`docs/dossier.md`, `docs/signature.md`)                 |
| `import/`                        | import du classeur (`docs/import.md`)                                                               |
| `mail/`                          | `MailService`, pilotes `log` et `smtp` (`docs/mail.md`)                                             |
| `geo/`                           | suggestions d'adresse et codes postaux                                                              |
| `maintenance/`                   | sauvegarde chiffrée, garde-fou de `db:fresh` (`docs/sauvegarde.md`), `purge:dates` (`docs/rgpd.md`) |
| `deploy/`                        | ancien hébergement de test, ne sert plus (`docs/deploy.md`)                                         |

## Règles

- **Chaîne autorisée** : page / action / route → service → repository → Prisma.
- Un repository accepte `DbOrTx` : il fonctionne seul ou dans une transaction.
- Toute écriture métier passe par `withAudit()` ; les erreurs de base sont traduites par
  `translateDbError()` (ne jamais renvoyer ni journaliser l'erreur brute, qui peut contenir la
  ligne refusée).
- Les données sensibles (`PersonSensitive`, `EmergencyContact`, `Document`) ne sont jamais
  chargées par les listes.
- Aucun SDK propre à un hébergeur : PostgreSQL standard uniquement.
- Toute entrée est validée par Zod avant d'atteindre un service.
- Tests : fonctions pures dans `*.test.ts` (`pnpm test`), requêtes dans `*.db.test.ts`
  (`pnpm test:db`, vraie base).
