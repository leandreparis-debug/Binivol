# Lot 2 : mêmes droits pour tous. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tout responsable qui a un compte actif voit tout et peut tout modifier ; les profils deviennent des fonctions qui répartissent seulement les alertes et les rappels.

**Architecture:** `matrix.ts` reste la seule source des droits et `authorize()` reste appelé partout : la matrice accorde chaque action à « ANY ». Ce qui répartissait le travail par profil quitte les droits et va dans un nouveau module, `policy/concern.ts` (« qui est concerné »). Les écrans qui parlent de profil suivent.

**Tech Stack:** Next.js 15, React 19, TypeScript strict, Prisma / PostgreSQL 16, Vitest (`unit`, `db`), Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-12-29-refonte-binivol-design.md`, sections 2 (Droits), 5 (décision 7), 8 (Droits) et 9.

## Pour le responsable : ce qui change

- Chaque compte actif ouvre toutes les pages : fiches complètes, données sensibles, résultat du B3, documents archivés, formations, candidats, import, exports, purge, comptes et journaux.
- « Profils » devient « Fonctions ». Une fonction décide seulement quelles alertes et quels rappels arrivent chez qui. On peut n'en avoir aucune.
- `/alertes` s'ouvre sur « Pour moi », avec un choix « Toutes ».
- Une tâche notée pour soi seul reste privée. **Toute tâche confiée à quelqu'un ou rangée dans un projet devient visible et modifiable par tous, commentaires compris, y compris celles qui existent déjà.**
- Chaque consultation sensible reste enregistrée avec son auteur.

### Quatre pièges trouvés dans le code

1. **Les comptes sans profil.** Aujourd'hui, retirer tous les profils bloque la connexion d'un compte. Avec la nouvelle règle, il aurait tous les droits. La mise à jour désactive donc d'abord les comptes actifs sans profil (tâche 3).
2. **Les e-mails d'alertes.** Ils sont filtrés par les droits. Sans précaution, chacun recevrait par e-mail les alertes de toute l'unité (tâche 2).
3. **Les blocs de « Chiffres ».** Eux aussi comptent « ce que le profil voit ». Le bloc Urgence compterait tout le monde (tâche 2).
4. **Les liens d'accès aux comptes.** Celui qui crée un lien de nouveau mot de passe voit ce lien : il pourrait entrer sous le nom d'un autre. La personne concernée sera prévenue par la cloche, et la création reste journalisée (tâche 3).

## Global Constraints

- Partir de `feat/refonte-lot-1` une fois son contrôle final terminé, dans une branche `feat/refonte-lot-2`.
- `can()` et `authorize()` restent appelés partout où ils le sont. Aucun test de profil hors de `src/server/policy/`, sauf la gestion des comptes, l'aide et le bloc de chiffres propre à une fonction.
- « Compte actif » = `users.active = true`. Sans compte ou compte désactivé : refus inchangé.
- Le journal des consultations sensibles (`access_logs`) et l'audit ne perdent aucune ligne.
- Une tâche privée = sans projet, et sans autre personne assignée active que son auteur.
- Aucune table ni colonne supprimée ou renommée. `binivol_share` inchangé. Les valeurs de l'énumération `Profile` ne changent pas.
- Les règles métier qui ne dépendent pas du profil restent : 7 jours pour annuler une intégration, minorité, âge, motifs obligatoires, confirmations.
- Textes : tutoiement, « fonction » et jamais « profil », phrases courtes, ni « · » ni « → » dans un texte nouveau.
- Données fictives uniquement. Un test de refus par profil n'est jamais supprimé sans son remplaçant : égalité des droits, ou refus sans compte actif.
- Hors du lot : parrainages (lot 5), déplacement des pages (lots 5 à 9), nouvelles actions `mission.manage`, `journal.write`, `trainee.manage` (créées avec leurs écrans).

## Review Focus

1. Un compte actif sans aucune fonction ouvre chaque page et peut agir ; il n'est jamais renvoyé à la connexion.
2. Un compte actif sans profil avant la mise à jour n'obtient aucun accès par la mise à jour.
3. Une alerte qu'aucun compte actif ne suit par sa fonction arrive à tout le monde ; elle ne disparaît jamais.
4. Une tâche privée reste introuvable (404) pour les autres par son adresse directe, un lien de rappel, sa page de personne ou son projet.
5. Une personne archivée n'apparaît dans l'annuaire, la recherche et les exports que si le filtre « archivées » est coché.

---

### Task 1: La matrice accorde tout à tout compte actif

**Files:**

- Modify: `src/server/policy/matrix.ts`, `can.ts`, `visibility.ts`, `describe.ts`, `permissionsDoc.ts`, `types.ts`
- Test: `src/server/policy/__tests__/can.test.ts`, `visibility.db.test.ts`, `permissionsDoc.test.ts`

**Interfaces:**

- Produces: `Grant.profiles: readonly Profile[] | "ANY"` ; constante `ANY = "ANY"` ; condition `todoShared` ; `isPrivateTodo(todo: TodoFacts): boolean` dans `can.ts` ; `todoVisibleSql(userId: string): Prisma.Sql` garde sa signature.
- `can`, `canSome`, `authorize`, `visibleSql`, `relevesOf`, `relevesOfSql`, `personPageAccess` gardent leur signature.

- [ ] **Step 1: Tests d'égalité, qui échouent**

```ts
const none = { userId: "u0", profiles: new Set<Profile>() };
it.each(POLICY_ACTIONS.filter((a) => !a.startsWith("todo.")))(
  "%s : tout compte, même sans fonction",
  (action) => {
    for (const profiles of [new Set<Profile>(), ...ALL_PROFILES.map((p) => new Set([p]))])
      for (const person of [candidate, volunteer, archived])
        expect(
          can({ userId: "u0", profiles }, action, { person, function: chefPaps }).allowed,
        ).toBe(true);
  },
);
it("tâche privée : son auteur seul", () => {
  expect(can({ ...none, userId: "a" }, "todo.read", { todo: privateOf("a") }).allowed).toBe(true);
  for (const action of ["todo.read", "todo.write", "todo.manage"] as const)
    expect(can(none, action, { todo: privateOf("a") }).allowed).toBe(false);
});
it("tâche confiée ou de projet : tout le monde", () => {
  for (const todo of [confided("a", "b"), inProject("a")])
    for (const action of ["todo.read", "todo.write", "todo.manage"] as const)
      expect(can(none, action, { todo }).allowed).toBe(true);
  expect(can(none, "todo.project.manage", { project: projectOf("a") }).allowed).toBe(true);
});
```

- [ ] **Step 2:** `pnpm vitest run --project unit src/server/policy` : échec attendu sur ces cas.
- [ ] **Step 3: Implémenter.** Chaque action devient `{ target, grants: [{ profiles: ANY, when: "always" }] }`, les trois actions `todo.*` prennent `when: "todoShared"` (vrai sans tâche précisée, sinon `!isPrivateTodo(todo) || todo.ownerId === userId`). `TodoFacts` reçoit `hasProject: boolean` (rempli par `loadTodoFacts`) : un projet sans membre reste un projet. Retirer les conditions que plus aucune ligne n'emploie, sauf `inScope`, qui sert de preuve dans les tests qu'une restriction peut être remise. `relevesOf` et `relevesOfSql` restent : la tâche 2 s'en sert. La raison d'un refus dit « Tâche privée de son auteur » ou « Personne non précisée ».
- [ ] **Step 4: Miroir SQL.** `visibility.db.test.ts` ajoute un compte actif sans fonction et vérifie que chaque compte obtient la même liste que `can()`. Volumes attendus de l'annuaire : 62 pour tous. `todos.db.test.ts` : la tâche privée d'un autre n'est jamais dans `todoVisibleSql`.
- [ ] **Step 5: Une restriction peut être remise.** Garder un test qui passe une règle fictive `{ profiles: ["TOPAZE"], when: "inScope" }` à la fonction interne d'évaluation et vérifie qu'elle refuse.
- [ ] **Step 6:** `pnpm docs:permissions`, avec un texte réécrit : la règle unique, l'exception des tâches privées, ce que fait une fonction. Le test de `permissionsDoc` passe.
- [ ] **Step 7: Commit** `feat(policy): give every active responsible the same rights`

### Task 2: Répartir le travail par fonction, sans toucher aux droits

**Files:**

- Create: `src/server/policy/concern.ts`, `src/server/policy/__tests__/concern.test.ts`, `concern.db.test.ts`
- Modify: `src/server/policy/alerts.ts`, `src/server/alerts/load.ts`, `src/server/services/{alerts,automation,dashboard,purge}.ts`, `src/server/reminders/engine.ts`, `src/app/(app)/alertes/page.tsx`, `src/app/(app)/page.tsx`, `src/app/(app)/chiffres/page.tsx`

**Interfaces:**

- Consumes: `relevesOf`, `relevesOfSql`, `trainingConcernsProfile`.
- Produces:
  - `TOPIC_FUNCTIONS: Record<AlertTopic, readonly { profile: Profile; when: "all" | "inScope" }[]>`, copie exacte de la répartition actuelle : `training` = TOPAZE et FORMAT (toutes), ACTION, LASER, FORMAT_GP (leur périmètre) ; `integration` = TOPAZE (toutes), DIAMANT (son périmètre) ; `admin` = TOPAZE ; `reference` = TOPAZE, FORMAT.
  - `concernedBy(topic, person: PersonFacts | null): Set<Profile>`
  - `concernsActor(actor, topic, person, staffed: ReadonlySet<Profile>): boolean`, où `staffed` est l'ensemble des fonctions tenues par au moins un compte actif. Vrai si une fonction de l'actrice est concernée, **ou si aucune fonction concernée n'est tenue**.
  - `staffedProfiles(db): Promise<ReadonlySet<Profile>>`
  - `alertsFor(db, actor, { day?, personIds?, scope: "mine" | "all" })` : `scope` devient obligatoire.

- [ ] **Step 1: Tests purs de `concern`**, dont les cas : FORMAT suit une formation d'un bénévole, pas d'un candidat ni d'une personne archivée ; DIAMANT suit un candidat ; un compte sans fonction n'est concerné par rien quand tout est tenu ; plus aucun DIAMANT ni TOPAZE actif : une relance de candidat concerne tout le monde.
- [ ] **Step 2: Test de non-régression en base.** Avant de modifier `load.ts`, enregistrer pour chaque compte de démonstration le nombre d'alertes par règle ; après, `scope: "mine"` rend exactement les mêmes nombres, et `scope: "all"` rend l'ensemble pour tous.
- [ ] **Step 3: Implémenter `concern.ts`, puis `alertsFor`.** « Pour moi » : accueil, cloche, e-mail récapitulatif. « Toutes » : pastille de l'annuaire et en-tête de fiche.
- [ ] **Step 4: Rappels.** `receives()` ne demande plus `can()` pour choisir un destinataire, mais les destinataires réglés pour la règle et `concernedBy`. Si aucun compte actif ne tient une fonction destinataire, tous les comptes actifs reçoivent le rappel. Même repli pour « fiches à purger ». Test en base : les destinataires de chaque règle sont les mêmes qu'avant sur la démonstration.
- [ ] **Step 5: Récapitulatif par e-mail.** Test : le compte LASER de démonstration ne reçoit aucune ligne sur un candidat.
- [ ] **Step 6: `/alertes`.** Deux choix en pilules, « Pour moi » (par défaut) et « Toutes » (`?pour=tous`). Un ancien lien `/alertes?regle=…` ou `?personne=…` sans `pour` s'ouvre sur « Toutes », pour ne rien cacher. État vide de « Pour moi » : « Rien pour toi en ce moment. » avec un lien « Voir toutes les alertes ». Accueil : « Alertes pour toi », pied « à traiter ».
- [ ] **Step 7: `/chiffres`.** Le tableau de bord DLUS s'affiche pour tous. Les blocs par fonction restent sous lui pour qui tient la fonction, et comptent les personnes de `relevesOfSql(profile)` au lieu de `visibleSql`. Test : mêmes chiffres qu'avant pour ACTION, LASER, FORMAT_GP, FORMAT et DIAMANT.
- [ ] **Step 8: Commit** `feat(alerts): route alerts and reminders by function, not by rights`

### Task 3: Comptes, connexion et fonctions

**Files:**

- Create: `prisma/migrations/<horodatage>_deactivate_accounts_without_profile/migration.sql`, test en base associé
- Modify: `src/server/auth/{loadActor,adapter,signIn,passwordSignIn,demo}.ts`, `src/server/services/{accounts,accountAccess,candidacies}.ts`, `src/server/errors.ts`, `scripts/admin.ts`, `src/app/(app)/admin/comptes/*`, `src/app/(app)/admin/adminGroups.ts`, `src/app/(app)/moi/page.tsx`
- Test: `accounts.db.test.ts`, `accountAccess.db.test.ts`, `auth.db.test.ts`, `signIn.test.ts`, `candidacies.db.test.ts`

**Interfaces:**

- Produces: `KnownUser` sans `profileCount` ; codes d'erreur `LAST_ACTIVE_ACCOUNT` (remplace `LAST_TOPAZE`) ; `SELF_TOPAZE_REMOVAL` et `NO_PROFILE` retirés ; `SELF_DEACTIVATION` conservé.

- [ ] **Step 1: Migration.** `UPDATE users SET active = false` pour les comptes actifs sans ligne dans `user_profiles`, et suppression de leurs sessions. Test en base : un compte sans profil est désactivé, un compte avec profil ne change pas, relancer l'instruction ne change rien. Commentaire en tête : pourquoi, et qu'un responsable peut réactiver le compte dans Comptes.
- [ ] **Step 2: Tests de connexion.** Un compte actif sans fonction se connecte et garde sa session ; un compte désactivé est refusé et sa session coupée ; un inconnu est refusé.
- [ ] **Step 3: Gardes.** Le dernier compte actif ne peut pas être désactivé, sous le même verrou qu'aujourd'hui (test avec deux désactivations simultanées). On ne désactive pas son propre compte. Retirer toutes ses fonctions, ou celles d'un autre, est permis. Message : « Impossible : c'est le dernier compte actif. »
- [ ] **Step 4: Lien d'accès créé pour quelqu'un d'autre.** `issueAccessLink` sur un compte qui a déjà un mot de passe crée dans la même transaction une notification pour ce compte : « [Nom] a créé un nouveau lien d'accès pour ton compte », corps « Si tu ne l'as pas demandé, préviens les autres responsables. ». L'e-mail du lien part comme aujourd'hui. Test : la notification existe, ne contient ni lien ni jeton ; aucune pour soi-même.
- [ ] **Step 5: Responsable d'un candidat.** `ownerOptions` rend tous les comptes actifs ; message « Le responsable doit avoir un compte actif. »
- [ ] **Step 6: Écrans.** Comptes : cases « Fonctions », aide « Elles servent à répartir les alertes et les rappels. Elles ne donnent aucun droit. » Aucune case n'est obligatoire. « Mon compte » : la liste des droits par profil disparaît, remplacée par « Tes fonctions » et « Comme chaque responsable, tu peux tout voir et tout modifier. ». `pnpm admin:grant` accepte zéro fonction.
- [ ] **Step 7: Commit** `feat(accounts): turn profiles into functions and guard the last active account`

### Task 4: Écrans qui montraient ou cachaient selon le profil

**Files:**

- Modify: `src/app/(app)/benevoles/{page,DirectoryList,DirectoryFilters}.tsx`, `benevoles/[ref]/{page,SensitivePanel,FollowUpTools,PersonActions}.tsx`, `src/server/services/{personProfile,directory,todos,guides,purge,trainings}.ts`, `src/server/repositories/todoRepository.ts`, `src/app/(app)/a-faire/**`, `src/app/(app)/formations/TeamTools.tsx`, `src/app/(app)/aide/page.tsx`, `src/app/(app)/rappels/page.tsx`, `src/app/api/rgpd/[ref]/route.ts`, `src/server/{errors,parameters,purgeRules}.ts`, `src/server/pdf/templates.ts`, `src/lib/labels.ts`
- Test: `directory.db.test.ts`, `person.db.test.ts`, `sensitive.db.test.ts`, `todos.db.test.ts`, `matrix.db.test.ts`, tests de composants voisins

- [ ] **Step 1: Archivées.** Tests : sans le filtre, une personne archivée est absente de l'annuaire, de la recherche, des exports et des compétences, pour tous ; avec le filtre, elle est présente pour tous et sa fiche s'ouvre avec un bandeau « Fiche archivée ».
- [ ] **Step 2: Sensible et B3.** Tests : un compte LASER lit les données sensibles d'un candidat et le résultat `FLAGGED`, et une ligne par lecture est écrite dans `access_logs`. L'option devient « Mention signalée ». `b3Restricted` et son texte disparaissent.
- [ ] **Step 3: Projets et tâches.** « Projets » montre tous les projets actifs, les miens d'abord, puis « Autres projets ». La page d'un projet s'ouvre pour tous. La page d'une personne montre toutes ses tâches non privées. « Ma liste » et « Confiées » ne changent pas. La cloche ne prévient que l'auteur, les assignés et les membres. Sous le champ d'ajout : « Pour toi seul, elle reste privée. Confiée ou dans un projet, tous les responsables la voient. »
- [ ] **Step 4: Aide.** Tous les guides pour tous, ceux de ses fonctions d'abord.
- [ ] **Step 5: Textes.** Remplacer « profil », « réservé à TOPAZE », « ton périmètre », « relève de tes profils » dans les textes affichés. Test `src/test/architecture` : aucun texte d'écran ne contient « profil » ni « réservé à TOPAZE » (exceptions nommées : l'étape « Profil » du dossier, les noms des fonctions).
- [ ] **Step 6: Référentiel.** « Nommée par » reste enregistré et affiché comme repère ; il ne bloque plus aucune nomination.
- [ ] **Step 7: Commit** `feat(app): show the same screens to every responsible`

### Task 5: Parcours complets, documentation et contrôle

**Files:**

- Modify: `e2e/parcours/droits.spec.ts`, `e2e/{directory,navigation,acces,formations,alertes,suivi,dlus,tableaux,import,candidates,rgpd,a11y,auth}.spec.ts`, `prisma/seed/index.ts` (un compte de démonstration sans fonction), `docs/{permissions,auth,rgpd,alertes,a-faire,mise-en-service,tableaux-de-bord,audit-securite}.md`, `docs/guides/*.md`, `docs/decisions.md` (ADR-074)

- [ ] **Step 1: `droits.spec.ts` réécrit.** Chaque compte de démonstration, dont celui sans fonction : 200 sur les huit pages et sur la fiche d'un candidat. Sans session : redirection vers `/connexion`. Compte désactivé pendant sa session : renvoyé à la connexion à la page suivante. Tâche privée d'un autre : 404.
- [ ] **Step 2: Menu.** Les cinq rubriques pour chaque compte.
- [ ] **Step 3: Documentation.** ADR-074 (tout le monde peut tout faire, ce qui protège à la place, les quatre pièges et leur réponse ; ADR-067 marqué remplacé en partie). `docs/rgpd.md` : qui accède à quoi. `docs/mise-en-service.md` : point à présenter au délégué à la protection des données avant toute vraie donnée ; avant la mise à jour, compter les comptes actifs sans profil (requête en lecture seule fournie). Guides relus avec les vrais écrans.
- [ ] **Step 4: `CLAUDE.md`.** Préparer un patch pour les lignes sur les profils et la règle 404. Ne pas l'appliquer : demander l'accord.
- [ ] **Step 5: Contrôle.** `pnpm verify`, `pnpm test:db`, `pnpm build`, `pnpm test:e2e` : tout réussi, sans test abandonné. Captures ordinateur et téléphone : comptes, alertes, mon compte, projets, fiche ouverte par LASER.
- [ ] **Step 6: Commit** `test(e2e): check equal rights and update the documentation`

## Ordre et travail en parallèle

La tâche 1 d'abord. Ensuite 2 et 3 en parallèle, chacune dans sa copie de travail. Puis 4, puis 5. Entre la tâche 1 et la fin de la tâche 2, la branche enverrait trop d'alertes : elle ne doit pas être mise en ligne dans cet intervalle.

## Retour en arrière

Revenir à la version précédente du code remet les anciens droits aussitôt : les profils des comptes sont conservés. Trois effets restent : les comptes désactivés par la migration restent désactivés, un compte créé sans fonction ne peut plus se connecter tant qu'on ne lui en donne pas une, et il faut qu'un compte actif garde la fonction TOPAZE pour gérer les autres.
