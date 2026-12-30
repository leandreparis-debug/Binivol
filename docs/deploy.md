# Déploiement (VPS)

Binivole tourne sur **https://binivole.fr**, sur un VPS loué en Allemagne (ADR-078). **Traite toujours sa base comme une base de vraies données.** L'adresse du serveur et la façon de
s'y connecter sont dans `VPS-README.md`, hors dépôt.

## Ce qui tourne où

Caddy reçoit le HTTPS et passe les requêtes à l'application. Tout le reste est dans
`/opt/apps/binivol` sur le serveur, géré par Docker Compose :

| Élément                | Rôle                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `docker-compose.yml`   | les services de production. Ce n'est **pas** celui du dépôt, qui sert au développement    |
| `.env`                 | les secrets. Jamais affiché, jamais versionné                                             |
| `deploy.sh`            | le script de déploiement                                                                  |
| `src/`                 | le code, branche `main`                                                                   |
| Service `app`          | l'application, image `binivol-app:latest` (`Dockerfile`, étape finale)                    |
| Service `migrate`      | les commandes `pnpm`, image `binivol-migrate:latest`. Lancé à la demande (profil `tools`) |
| Service `storage-init` | prépare le volume des documents                                                           |
| Service `db`           | PostgreSQL 16, sur un réseau interne, sans port ouvert                                    |
| Volume `db_data`       | la base                                                                                   |
| Volume `storage`       | les documents déposés et signés (`docs/storage.md`)                                       |

Binitenue lit la même base (`docs/binivol-share.md`).

## Règles

- **Jamais de section `ports` sur une base** : Docker l'ouvrirait sur Internet, malgré le pare-feu.
- **Jamais de volume Docker supprimé** : pas de `docker volume prune`, pas de
  `docker system prune --volumes`, pas de `docker compose down -v`.
- **Jamais de `migrate reset`, de `db push`, ni de SQL d'écriture à la main.** Le schéma ne change
  que par une migration, appliquée par `deploy.sh`.
- **Jamais `db:seed:demo` en production**, seulement `db:seed:base` (le script s'en charge).
- **Les secrets se saisissent sur le serveur**, jamais dans une conversation, un commit ou un
  journal. `docker compose config` les affiche : ajoute toujours `--quiet`.
- **Une migration doit fonctionner avec l'ancienne version**, qui sert encore pendant qu'elle passe.
  Pour retirer une colonne, retire d'abord son usage, puis la colonne au déploiement suivant.
- **Une migration passe en entier ou pas du tout** (depuis le lot 13) : une seule instruction, un bloc `DO` s'il
  y en a plusieurs. Elle attend un verrou 5 secondes au plus. Un test le vérifie.

## Avant

1. La CI est verte sur `main`. **Obligatoire** : le serveur ne relit plus le code en construisant l'image
   (`CHECKED_BY_CI`, dans le `Dockerfile`), faute de mémoire. Seule la CI vérifie le lint et les types.
2. Regarde ce qui va partir, et s'il y a des migrations :

   ```bash
   cd /opt/apps/binivol
   git -C src log -1 --oneline
   git -C src fetch origin main
   git -C src log --oneline HEAD..origin/main
   git -C src diff --stat HEAD origin/main -- prisma/migrations
   ```

3. Vérifie la place sur le disque : `df -h /`.
4. **Sauvegarde la base et les documents** (`docs/sauvegarde.md`, « Avant un déploiement »).
5. Garde l'image **du conteneur en service**, pour pouvoir revenir en arrière. Ne pars pas de `latest` :
   après un déploiement raté, ce nom peut désigner une version qui n'a jamais servi. Change
   `avant-lot3` à chaque fois :

   ```bash
   docker tag "$(docker inspect --format '{{.Image}}' "$(docker compose ps -q app)")" binivol-app:avant-lot3
   docker image ls binivol-app
   ```

## Pendant

Lance le script détaché, pour qu'une coupure de connexion ne l'arrête pas, puis suis son journal :

```bash
cd /opt/apps/binivol && setsid nohup ./deploy.sh > /tmp/deploy-binivol.log 2>&1 < /dev/null &
tail -f /tmp/deploy-binivol.log
```

Le script fait, dans l'ordre :

1. il avance `src/` jusqu'au dernier commit de `main` ;
2. il construit les deux images, en 5 à 12 minutes environ. L'ancienne version sert encore ;
3. il lance `migrate` : `pnpm db:deploy`, puis `pnpm db:seed:base`. L'ancienne version sert encore ;
4. il redémarre `app` et attend l'état « healthy », 150 secondes au plus.

## Si le script s'arrête en route

**Avant l'étape 4, l'ancienne version sert toujours.** Rien ne presse.

1. **Ne lance aucun `docker compose up -d app`, même pour changer une variable** : `latest` peut déjà
   être la nouvelle version, sur une base qui n'est pas prête.
2. Lis la fin du journal : `tail -50 /tmp/deploy-binivol.log`.
3. Ensuite, au choix :
   - corrige la cause sur `main`, puis relance le script ;
   - ou renonce, et remets l'image gardée sous le nom `latest`. L'application n'est pas redémarrée :

     ```bash
     docker tag binivol-app:avant-lot3 binivol-app:latest
     ```

### Si une migration échoue

Le journal dit `P3018` et le nom de la migration. Relancer le script donne alors `P3009` : Prisma refuse tout tant
que l'échec n'est pas réglé. **L'ancienne version sert toujours et ne risque rien.** Aucun volume à toucher,
aucune donnée à changer, aucune sauvegarde à restaurer.

1. **Lis la cause** : `grep -A 12 P3018 /tmp/deploy-binivol.log`.

   - `canceling statement due to lock timeout` : quelque chose occupait la base, par exemple une sauvegarde en
     cours. La migration a renoncé au bout de 5 secondes. Attends la fin, il n'y a rien à corriger.
   - Autre chose : corrige d'abord la migration sur `main`. Elle n'est passée nulle part, elle peut donc changer.

2. **Vérifie que rien n'est passé.** Ouvre `psql` en lecture seule (`docs/mise-en-service.md`, lot 2) :

   ```sql
   SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL;

   SELECT table_name, column_name FROM information_schema.columns
   WHERE table_schema = 'public' AND (table_name, column_name) IN (
     ('persons', 'notes_updated_at'), ('yearly_checks', 'id'),
     ('missions', 'end_time'), ('mission_attendances', 'role_reference_id'));
   ```

   La première requête nomme la migration en échec. `prisma migrate status` ne la montre pas. Dans la seconde,
   cherche ce qu'elle ajoute :

   | Migration                                           | Ajoute                                  |
   | --------------------------------------------------- | --------------------------------------- |
   | `20270103110000_person_note_change`                 | `persons.notes_updated_at`              |
   | `20270104100000_yearly_checks_and_contacts_erasure` | `yearly_checks.id`                      |
   | `20270106100000_mission_hours`                      | `missions.end_time`                     |
   | `20270106110000_mission_precise_role`               | `mission_attendances.role_reference_id` |

   **Absent : rien n'est passé**, puisque chacune passe en entier ou pas du tout. Les quatre autres du lot 13
   n'ajoutent pas de colonne et peuvent repasser sans effet : pour elles, continue. **Présent** : la migration est
   passée en entier et seule sa note manque, par exemple après une coupure. Au point 3, remplace alors
   `--rolled-back` par `--applied`. Une migration d'avant le lot 13 : arrête-toi et demande.

3. **Dis-le à Prisma**, avec le nom trouvé. Cette commande n'écrit que dans la liste des migrations :

   ```bash
   cd /opt/apps/binivol
   docker compose run --rm migrate pnpm exec prisma migrate resolve --rolled-back NOM_DE_LA_MIGRATION
   ```

4. Relance `deploy.sh`. Il reprend à cette migration.

**À l'étape 4 du script**, la nouvelle version a déjà pris la place de l'ancienne. Si elle ne devient pas
« healthy », lis `docker compose logs --tail 100 app`, puis suis « Revenir en arrière ».

## Après

```bash
cd /opt/apps/binivol
docker compose ps
git -C src log -1 --oneline
curl -fsS https://binivole.fr/api/health
docker compose logs --tail 100 app
```

- `app` est « healthy » et le commit est celui attendu.
- `/api/health` dit seulement que l'application répond. Elle ne teste pas la base, et son numéro de
  version ne change pas à chaque déploiement. **Connecte-toi donc et ouvre une fiche**, puis un
  document.
- Les journaux ne montrent pas d'erreur.

## Revenir en arrière

Remets l'image gardée avant le déploiement :

```bash
cd /opt/apps/binivol
docker image ls binivol-app
docker tag binivol-app:avant-lot3 binivol-app:latest
docker compose up -d app
```

**Ne lance pas le `db:seed:base` de l'ancienne version**, donc ni `deploy.sh` ni `migrate` sur cette
version. La base est déjà prête : son seed n'est pas fait pour elle.

Refais ensuite les vérifications ci-dessus. Corrige aussi `main` (`git revert`) : le prochain
déploiement repart de cette branche.

**Un retour en arrière ne défait pas** :

- les migrations : la base garde son nouveau schéma ;
- ce que les migrations ont changé, par exemple les comptes désactivés au lot 2 ;
- les lignes ajoutées par le seed de base ;
- ce que les responsables ont saisi, modifié ou purgé depuis ;
- les notifications créées et les documents déposés.

Lis aussi la partie du lot concerné dans `docs/mise-en-service.md` : après le lot 2, un retour en
arrière rend leurs anciens droits aux fonctions ; après le lot 4, il interdit les purges et les exports
RGPD tant qu'il dure ; après le lot 10, il interdit « Reporter dans la fiche ». Pour les lots 5 et 6, lis les
parties suivantes. **Avant de quitter le lot 11, mets `SENSITIVE_ERASURE` sur OFF** (`docs/mise-en-service.md`).

Restaurer la base est un autre geste, bien plus lourd : tout ce qui a été saisi depuis la sauvegarde
est perdu (`docs/sauvegarde.md`). Ne le fais que si les données sont abîmées.

**Ne compte pas sur une vieille image** : le nettoyage du serveur peut l'avoir retirée. Vérifie avec
`docker image ls binivol-app`.

## Lot 5 : journal et suivi

Une seule migration, qui ajoute la table du journal. Elle fonctionne avec la version précédente.

**Rappels des points de suivi.** Un point déplacé après son rappel en donne maintenant un nouveau, à sa
nouvelle date. Le premier passage de la tâche quotidienne peut donc rappeler des points qui avaient été
déplacés avant. C'est voulu. Un point rappelé et jamais déplacé n'est pas rappelé deux fois.

**Pendant un retour en arrière** :

- **Aucune purge et aucun export RGPD.** La version précédente ne connaît pas le journal. Sa purge
  supprime les commentaires de la personne, mais laisse leurs lignes d'audit reliées à elle (sans le
  texte, toujours masqué). Son export oublie le journal.
- Un point de suivi déjà rappelé peut l'être une deuxième fois. Un point déplacé après un ancien rappel
  peut ne plus l'être : regarde aussi **Bénévoles**, onglet **Suivi**.
- Les adresses reçues entre-temps ouvrent la fiche sur son premier onglet.
- Les commentaires restent dans la base et reviennent avec la nouvelle version.

**Après la mise en ligne**, ouvre une ancienne adresse de chaque sorte (`?onglet=integration`,
`fonctions`, `suivi`, `documents`, `historique`) : chacune mène au bon bloc.

## Lot 6 : parcours des stagiaires

Une seule migration, `20270101100000_trainee_tracks`. Elle ajoute une table vide et fonctionne avec la
version précédente. Aucun script n'y met personne.

**Après la mise en ligne** :

- La page **Parcours**, onglet **Stagiaires**, est vide. C'est normal : le prochain NIVOL ajouté ouvre le
  premier parcours. Pour quelqu'un qui est déjà bénévole, ouvre sa fiche, « Toutes les actions », « Suivre
  jusqu'au PSE ». Fais-le aussi pour une arrivée finalisée pendant le déploiement.
- Vérifie dans **Administration**, « Paramètres de l'unité locale », que le tronc commun contient CRB, GQS,
  TCAU et TCAS. Un module absent n'est demandé à personne.
- Ouvre `/candidats?retard=1` : la page mène à `/parcours/candidats?retard=1`.

**Pendant un retour en arrière** :

- La table reste. La version précédente ne ferme aucun parcours et n'applique pas la règle du PSE.
- **Aucun export RGPD** : le sien oublie le parcours. **Aucune purge** non plus : elle supprime le parcours
  avec la personne, mais laisse ses lignes d'audit reliées à elle.
- Les adresses `/parcours` n'existent plus. `/candidats` fonctionne.
- Quand la nouvelle version revient, une personne partie ou qui a eu son PSE entre-temps n'apparaît pas dans
  la liste. Son parcours se ferme à la prochaine modification qui la concerne. Une arrivée finalisée
  entre-temps n'a pas de parcours : « Suivre jusqu'au PSE ».

## Lot 13 : FCFPSE et troncs communs

Trois migrations, qui fonctionnent avec la version précédente :

- `20270105100000_fcfpse_counts_as_fcpse` change la vue `binivol_share.qualifications` (`docs/binivol-share.md`).
- `20270105110000_gqs_in_common_core` ajoute le GQS au tronc commun, seulement si le réglage est encore l'ancien
  réglage par défaut (CRB, TCAU, TCAS). Un autre choix est gardé.
- `20270105120000_ecg_label` renomme ECG en « Formation ECG », seulement si le libellé n'a pas été changé.

`seed:base` ajoute le code FCFPSE. S'il existe déjà avec d'autres réglages, il est gardé et le déploiement
affiche « À vérifier : … ».

**Après la mise en ligne** : dans **Administration**, vérifie le tronc commun (CRB, GQS, TCAU, TCAS) et le tronc
commun PSE (OPR, ECG). « À inscrire » et « À corriger » peuvent s'allonger d'un coup : c'est voulu, rien n'y
est en retard.

**Pendant un retour en arrière** : la version précédente garde le GQS pour les stagiaires seulement et ne compte
plus une FCFPSE comme une FCPSE. Aucune donnée n'est perdue.

## Lot 13 : fiche et dossier

Deux migrations, qui fonctionnent avec la version précédente. `20270103100000_assistant_formation` fait
d'« Assistant de formation » une formation, sauf si une personne y a déjà été nommée (ADR-091) : vérifie-le
ensuite dans le référentiel. `20270103110000_person_note_change` ajoute la date et l'auteur du dernier
changement de la note de la fiche.

La migration des vérifications annuelles est dans `docs/mise-en-service.md`, « Passage au lot 13 ».

## Lot 13 : missions

Deux migrations. `20270106110000_mission_precise_role` ajoute une colonne vide pour le rôle précis.
`20270106100000_mission_hours` calcule la fin des missions dont le début est connu et qui durent moins de
24 h, et ne change aucune durée. Elle n'invente pas les heures d'une personne notée par une durée. Les deux
fonctionnent avec la version précédente : quand elle n'écrit qu'une durée, des déclencheurs font suivre la fin
de la mission et vident les heures de la personne. Quand elle note quelqu'un stagiaire, ils retirent le rôle
précis.

**Après la mise en ligne**, ouvre une ancienne mission : sa durée est la même. « Pour » n'y est pas, c'est
normal. **Modifier** permet de le choisir.

**Pendant un retour en arrière** : **aucun export RGPD**, le sien oublie les heures de fin, « Pour »
et les rôles précis. Les missions, les présences et les chiffres restent justes. Une mission ajoutée
entre-temps n'a pas de « Pour ».

## Variables de production

| Variable                                            | Où                   | Valeur                                            |
| --------------------------------------------------- | -------------------- | ------------------------------------------------- |
| `APP_URL`, `AUTH_URL`                               | `.env`               | l'adresse publique                                |
| `AUTH_SECRET`                                       | `.env`               | secret (`docs/auth.md`)                           |
| `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD` | `.env`               | accès à la base                                   |
| `DATABASE_URL`, `DIRECT_URL`                        | `docker-compose.yml` | la même base : il n'y a pas de pooler             |
| `NODE_ENV`                                          | `docker-compose.yml` | `production`                                      |
| `MAIL_DRIVER`                                       | `docker-compose.yml` | `log` ou `smtp` (`docs/mail.md`)                  |
| `STORAGE_DRIVER`, `STORAGE_LOCAL_DIR`               | `docker-compose.yml` | `local`, `/var/lib/binivol/storage`               |
| `AUTH_DEMO_LOGIN`                                   | `docker-compose.yml` | `false`                                           |
| `CRON_SECRET`                                       | `.env`               | secret de la tâche quotidienne (`docs/taches.md`) |

Une variable absente de `docker-compose.yml` n'arrive pas à l'application, même écrite dans `.env`.
Après un changement : `docker compose config --quiet`, puis `docker compose up -d app`, mais jamais après
un déploiement arrêté en route (plus haut). Les autres variables possibles sont décrites dans
`.env.example`.

## Ancien hébergement de test

Avant le VPS, une démonstration à données fictives tournait sur Vercel et Supabase (ADR-035 à 037,
ADR-042). Il en reste du code, sans effet en production : `vercel.json`, `scripts/vercel-build.ts`,
`src/server/deploy/buildPlan.ts`, `scripts/hosted-demo-seed.ts` et la variable `AUTH_DEMO_ON_VERCEL`.
