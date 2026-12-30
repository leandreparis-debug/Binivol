# Tâche quotidienne

Elle ne tourne que si **deux conditions** sont réunies : un secret `CRON_SECRET` réglé sur le serveur, et
un appel de la route chaque jour. Sans elle, il n'y a :

- aucun rappel et aucune notification de tâche due dans la cloche ;
- aucun récapitulatif, aucune relance de dossier, aucun message d'anniversaire ;
- aucune reprise des effacements en attente, si `SENSITIVE_ERASURE` est sur ON ;
- aucun avis de fiche à purger, et aucune purge automatique.

**Aujourd'hui** (lignes et « À corriger ») n'est pas concernée : tout est calculé à l'ouverture de la page. La
purge à la main (`/admin/purge`) fonctionne aussi sans la tâche.

## Ce qu'elle fait

Une seule route, `POST /api/taches/quotidienne` (ou `GET`), appelle `runDailyTask`
(`src/server/services/automation.ts`). Dans l'ordre :

1. les rappels des règles actives, dans la cloche ;
2. la relance par e-mail des dossiers non signés ;
3. les messages d'anniversaire, désactivés par défaut ;
4. les effacements en attente, seulement si `SENSITIVE_ERASURE` est sur ON (ci-dessous) ;
5. le récapitulatif des alertes, le 1er du mois par défaut ;
6. la purge : elle prévient en mode manuel, elle **supprime** en mode automatique (`docs/rgpd.md`) ;
7. les tâches dues aujourd'hui. Une tâche déjà en retard ne prévient personne.

Règles de la route :

- En-tête obligatoire : `Authorization: Bearer <CRON_SECRET>`, comparé en temps constant
  (`src/server/cron.ts`).
- Sans secret, ou avec moins de 32 caractères, elle répond 503 et ne fait rien. Mauvais secret : 401.
- **Une exécution par jour de Paris** (table `job_runs`). Rappelée le même jour, elle répond `already`.
  Une exécution en échec peut être relancée : rappels et messages ont chacun une clé qui évite les
  doublons.
- Si l'application s'arrête en pleine exécution, la ligne reste « en cours » et ce jour-là ne se
  relance pas. Le lendemain, la tâche repart normalement.

### Les effacements en attente

Sur **OFF**, la valeur par défaut, cette étape ne lit aucune donnée sensible et ne dit rien.

Sur **ON**, elle reprend l'effacement de l'adresse, de la naissance et des personnes à prévenir des seules personnes déjà dans la
file (ADR-084) : une attestation rangée après coup, une personne qui a 18 ans aujourd'hui (sa
naissance et ses personnes à prévenir partent alors, ADR-093).

- Elle passe après les anniversaires, pour que le message des 18 ans parte, et avant le récapitulatif,
  pour qu'il n'annonce pas en retard ce qu'elle vient d'effacer.
- Elle essaie au plus 100 effacements par jour, les plus anciens d'abord. Un échec n'arrête ni les
  suivants, ni le reste de la tâche.
- Elle n'ajoute personne à la file et ne lance jamais `pnpm sensitive:erase`.
- Sa réponse donne trois nombres : `erased`, `waiting`, `failed`. Jamais un nom ni une date.
- Après le passage sur ON, rien ne se passe avant la prochaine exécution, sauf pour les arrivées
  finalisées entre-temps.

## Avant la première exécution

La première exécution rattrape d'un coup ce qui est déjà dû. Regarde ces points **avant** :

- **La purge.** Ouvre **Administration**, **Purge RGPD** : la page dit le mode et liste les fiches
  éligibles. En mode **manuel** (par défaut), la tâche envoie seulement un avis. En mode
  **automatique, elle supprimerait toutes ces fiches d'un coup, pour toujours**. Vérifie que la page dit
  « manuel ». Le mode se règle dans **Administration**, **Paramètres de l'unité locale**.
- **Les rappels.** Chaque destinataire reçoit une notification **par personne concernée**. La règle
  « Bénévole sans activité depuis 6 mois » compte aussi les bénévoles sans aucune activité connue :
  après un import, TOPAZE peut en recevoir beaucoup. Pour l'éviter, désactive la règle dans
  **Administration**, **Alertes, rappels et e-mails**. En janvier s'ajoute un rappel de B3 par
  encadrant de mineurs non vérifié dans l'année.
- **Les e-mails.** Avec `MAIL_DRIVER=log`, rien ne part : les relances et récapitulatifs sont consignés et
  notés « Non envoyé ». Le jour où les e-mails partiront vraiment, **ces relances ne repartiront pas**. Si tu
  comptes passer bientôt en `smtp` (`docs/mail.md`), fais-le avant.
- **La date.** Le 1er du mois, elle écrit aussi un récapitulatif par responsable.

## Mettre en route

Sur le serveur, dans `/opt/apps/binivol`. Fais d'abord une sauvegarde (`docs/sauvegarde.md`).

1. **Le secret.** Vérifie qu'il n'existe pas déjà :

   ```bash
   cd /opt/apps/binivol
   grep -c '^CRON_SECRET=' .env
   ```

   **Seulement si la réponse est 0**, crée-le. Il s'écrit dans `.env` sans s'afficher : ne le copie nulle
   part.

   ```bash
   printf '\nCRON_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env
   ```

2. **La variable de l'application.** Dans `docker-compose.yml`, service `app`, partie `environment`,
   ajoute à côté des autres variables :

   ```yaml
   CRON_SECRET: ${CRON_SECRET:-}
   ```

   Puis vérifie le fichier et redémarre l'application. Garde `--quiet` : sans lui, la commande affiche
   les secrets.

   ```bash
   docker compose config --quiet && docker compose up -d app
   ```

3. **Le script d'appel.** Crée `/opt/apps/binivol/tache-quotidienne.sh`. L'appel part de l'intérieur du
   conteneur, qui connaît déjà le secret : il n'apparaît ni dans ce fichier, ni dans le cron, ni dans
   la liste des processus.

   ```bash
   #!/bin/sh
   cd /opt/apps/binivol || exit 1
   exec docker compose exec -T app node -e '
   fetch("http://127.0.0.1:3000/api/taches/quotidienne", {
     method: "POST",
     headers: { Authorization: "Bearer " + process.env.CRON_SECRET },
   })
     .then(async (r) => {
       console.log(new Date().toISOString(), r.status, await r.text());
       process.exitCode = r.ok ? 0 : 1;
     })
     .catch((e) => {
       console.error(new Date().toISOString(), e.name);
       process.exitCode = 1;
     });
   '
   ```

   ```bash
   chmod 700 tache-quotidienne.sh
   ```

4. **Le premier appel, à la main.** Il fait le vrai travail du jour :

   ```bash
   ./tache-quotidienne.sh
   ```

   La réponse attendue est `200` et `"status":"done"`, avec des nombres et aucun nom. `503` : le secret
   n'arrive pas à l'application (étapes 1 et 2).

5. **Le cron.** Avec `crontab -e`, ajoute la ligne ci-dessous. L'heure est celle du serveur (`date`) ;
   5 h passe après la sauvegarde de 3 h.

   ```cron
   0 5 * * * /opt/apps/binivol/tache-quotidienne.sh >> /opt/apps/binivol/tache-quotidienne.log 2>&1
   ```

## Vérifier

**Administration**, **Alertes, rappels et e-mails** (`/admin/reglages`), carte « Tâche quotidienne » :
les 7 dernières exécutions, avec leur état et leur heure. À côté, les e-mails automatiques en échec.
Regarde le lendemain de la mise en route, puis de temps en temps : **l'application ne prévient personne
si la tâche ne tourne plus**.

Pour l'arrêter : retire la ligne du cron.
