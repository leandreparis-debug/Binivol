# Sauvegardes

## Ce qu'il faut sauvegarder

| Quoi                         | Règle                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| Base PostgreSQL              | chaque jour, copies gardées 7 jours, et avant chaque déploiement                           |
| Documents (volume `storage`) | avant chaque déploiement, juste après la base. **La copie de la base ne les contient pas** |
| Secrets (`.env` du serveur)  | dans un gestionnaire de mots de passe, jamais avec les copies                              |
| Code                         | dépôt Git                                                                                  |

- La copie de la base contient aussi les données de Binitenue, qui partage la base.
- **Une copie contient des données personnelles C3.** Chiffre-la avant de la sortir du serveur, et
  garde la phrase de passe ailleurs.
- Garde aussi une copie hors du serveur : s'il est perdu, les copies qu'il contient le sont aussi.
- Supprime les copies qui ne servent plus.

L'état du jour des sauvegardes est dans les notes privées du responsable, hors dépôt.

## Avant un déploiement

Sur le serveur. D'abord la base, avec le script de sauvegarde (`VPS-README.md`, hors dépôt). Vérifie que
le fichier du jour existe et n'est pas vide. Ensuite les documents. Garde la même fenêtre de terminal
jusqu'au bout : les commandes se servent toutes du nom rangé dans `COPIE`.

```bash
cd /opt/apps/binivol
COPIE=~/binivol-documents-$(date +%F-%Hh%M).tar
(umask 077; docker compose exec -T app tar -cf - -C /var/lib/binivol storage > "$COPIE")
tar -tf "$COPIE" | wc -l
```

Le nombre compte les fichiers et les dossiers copiés. S'il est à 0 ou s'il y a une erreur, ne déploie
pas.

Chiffre la copie, puis rouvre-la : la phrase de passe est redemandée. Le fichier en clair n'est
supprimé que si le fichier chiffré s'ouvre et contient exactement la même chose.

```bash
(umask 077; gpg --symmetric --cipher-algo AES256 "$COPIE")
gpg --no-symkey-cache --decrypt "$COPIE.gpg" | cmp - "$COPIE" && rm "$COPIE"
ls -l "$COPIE"*
```

Il ne doit rester que le fichier `.tar.gpg`. Chiffre de la même façon une copie de la base avant de la
sortir du serveur.

## Restaurer la base

La copie est restaurée dans **une base neuve**, puis les deux bases échangent leurs noms. L'ancienne reste
intacte : on peut revenir en arrière. Ne restaure jamais directement dans la base en service : une copie
plus ancienne peut y passer sans erreur, et le déploiement suivant échoue.

Tout ce qui a été saisi depuis la copie est perdu, dans Binivole et dans Binitenue. Ne le fais que si les
données sont abîmées. Note l'heure de la copie, et la version de l'application qui servait à ce moment-là.
Garde la même fenêtre de terminal jusqu'au bout.

1. **Mets la copie choisie de côté**, sous un autre nom : le script de sauvegarde supprime les anciennes.
   Si elle est chiffrée, déchiffre-la d'abord.

   ```bash
   cd /opt/apps/binivol
   DUMP=~/binivol-a-restaurer.dump
   (umask 077; sudo cat CHEMIN_DU_FICHIER.dump > "$DUMP")
   ls -l "$DUMP"
   ```

2. **Garde l'image en service**, puis arrête Binitenue d'abord et Binivole ensuite :

   ```bash
   docker tag "$(docker inspect --format '{{.Image}}' "$(docker compose ps -a -q app)")" binivol-app:avant-restauration
   (cd /opt/apps/binitenue && docker compose stop)
   docker compose stop app
   ```

3. **Sauvegarde l'état actuel**, même abîmé, avec le script de sauvegarde.

4. **Regarde si la copie contient les droits d'accès** (lignes « ACL »). Binitenue en a besoin :

   ```bash
   docker compose exec -T db pg_restore -l < "$DUMP" | grep -c ' ACL '
   ```

   Si la réponse est 0, arrête-toi : prends une autre copie.

5. **Restaure dans une base neuve.** La base en service n'est pas touchée :

   ```bash
   docker compose exec -T db sh -c 'createdb -U "$POSTGRES_USER" binivol_neuve'
   docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d binivol_neuve --single-transaction' < "$DUMP" && echo "Restauration réussie"
   ```

   **Sans « Restauration réussie », n'échange pas les noms.** Supprime la base neuve avec la commande
   ci-dessous, puis recommence avec une autre copie, ou redémarre les deux applications
   (`docker compose start app`, puis Binitenue) : rien n'a changé.

   ```bash
   docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" binivol_neuve'
   ```

6. **Échange les noms**, les deux applications toujours arrêtées. Les deux changements passent ensemble, ou
   aucun :

   ```bash
   docker compose exec -T db sh -c 'psql --single-transaction -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "ALTER DATABASE \"$POSTGRES_DB\" RENAME TO binivol_avant" -c "ALTER DATABASE binivol_neuve RENAME TO \"$POSTGRES_DB\""'
   ```

   Elle affiche deux fois « ALTER DATABASE ». Sinon, rien n'a changé : ne passe pas à la suite.

7. **Remets la version de l'application qui allait avec la copie**, si un déploiement a eu lieu depuis,
   puis démarre Binivole :

   ```bash
   docker image ls binivol-app
   docker tag binivol-app:avant-lot3 binivol-app:latest
   ```

   ```bash
   docker compose up -d app
   ```

   Connecte-toi et ouvre quelques fiches.

8. **Refais les purges, puis les effacements d'adresse et de naissance** (plus bas, deux parties).

9. **Redémarre Binitenue en dernier.** Si Binitenue a été mise à jour depuis la copie, lance plutôt son
   propre déploiement : ses tables sont revenues à l'ancienne version.

   ```bash
   (cd /opt/apps/binitenue && docker compose start)
   ```

10. **Supprime la copie en clair** : `rm "$DUMP"`.

### Revenir à la base d'avant

Si la base restaurée ne convient pas. Arrête les deux applications, Binitenue d'abord, puis échange de
nouveau les noms et remets l'image qui servait avant :

```bash
(cd /opt/apps/binitenue && docker compose stop)
cd /opt/apps/binivol && docker compose stop app
docker compose exec -T db sh -c 'psql --single-transaction -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "ALTER DATABASE \"$POSTGRES_DB\" RENAME TO binivol_ecartee" -c "ALTER DATABASE binivol_avant RENAME TO \"$POSTGRES_DB\""'
```

Seulement si la commande a affiché deux fois « ALTER DATABASE » :

```bash
docker tag binivol-app:avant-restauration binivol-app:latest
docker compose up -d app
```

Vérifie, puis redémarre Binitenue. Si tu l'as redéployée après la restauration, sa version convient
toujours. **Ce qui a été saisi depuis l'échange reste dans `binivol_ecartee`** et n'est plus dans
l'application. Refais aussi les purges faites depuis l'échange.

### Supprimer l'ancienne base

`binivol_avant` contient de vraies données, y compris des personnes purgées depuis. Ne la garde que le
temps de vérifier. Avec l'accord du responsable du projet, **vérifie le nom deux fois** : la suppression
est définitive.

```bash
docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" binivol_avant'
```

Après un retour en arrière, c'est `binivol_ecartee` qu'il faut supprimer, de la même façon.

### Refaire les purges

**Les personnes purgées après la copie reviennent**, et la trace de leur purge disparaît avec l'ancienne
base. Ouvre **Purge RGPD** : les fiches dont la conservation est échue y sont de nouveau. Les
effacements anticipés n'y sont pas : reprends les demandes écrites (`docs/rgpd.md`).

### Refaire les effacements (adresse, naissance, personnes à prévenir)

Seulement si `SENSITIVE_ERASURE` a déjà été sur ON.

- **Une sauvegarde garde les adresses, les naissances et les personnes à prévenir effacées après elle**, jusqu'à sa suppression.
  C'est aussi le seul moyen de les retrouver. Ne garde donc pas de vieille copie, sauf celle mise de
  côté pour l'effacement, jusqu'à la date fixée (`docs/mise-en-service.md`, « Le jour de l'accord »).
- **Après une restauration, elles reviennent dans la base.** Le réglage revient aussi à sa valeur de la
  copie : vérifie-le. Les personnes déjà dans la file sont reprises par la tâche quotidienne. Pour les
  autres, relance la commande, avec un nouvel accord (`docs/mise-en-service.md`, « Le jour de l'accord »).

## Restaurer les documents

**Ne remets jamais toute la copie seule.** Elle ramènerait les fichiers des personnes purgées depuis, sans
fiche pour les retrouver. Deux cas seulement.

### Il manque des fichiers, la base est bonne

Une fiche affiche « Fichier absent ». Les commandes lisent dans la base la liste des fichiers attendus,
la comparent au volume, et ne remettent que ceux qui manquent. Les fichiers des personnes purgées ne sont
plus attendus : ils ne reviennent pas.

```bash
cd /opt/apps/binivol
COPIE=CHEMIN_DU_FICHIER.tar.gpg
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL' | LC_ALL=C sort > /tmp/attendus
SELECT storage_key FROM documents
UNION SELECT storage_key FROM dossier_attachments
UNION SELECT image_key FROM signatures WHERE image_key IS NOT NULL;
SQL
docker compose exec -T app sh -c 'cd /var/lib/binivol/storage && find . -type f' | sed 's|^\./||' | LC_ALL=C sort > /tmp/presents
LC_ALL=C comm -23 /tmp/attendus /tmp/presents | sed 's|^|storage/|' > /tmp/manquants
wc -l < /tmp/manquants
```

L'inverse, les fichiers présents sans fiche :

```bash
LC_ALL=C comm -13 /tmp/attendus /tmp/presents
```

Regarde-les, **n'en supprime aucun automatiquement** : c'est peut-être un dépôt en cours, un
fichier déposé après la copie restaurée, ou un fichier
qu'une purge n'a pas pu effacer (**Purge RGPD**, « Réessayer »).

Si le nombre de fichiers manquants te paraît juste :

```bash
[ -s /tmp/manquants ] && gpg --decrypt "$COPIE" | docker compose exec -T app tar -xf - -C /var/lib/binivol $(cat /tmp/manquants)
```

« not found in archive » : ce fichier a été déposé après la copie, elle ne peut pas le rendre. Les autres
sont remis.

À la fin, supprime les trois listes :

```bash
rm /tmp/attendus /tmp/presents /tmp/manquants
```

### La base aussi est à restaurer

Prends la copie des documents faite **au même moment** que celle de la base. Restaure la base jusqu'à
l'étape 7, remets les fichiers manquants avec les commandes ci-dessus, puis refais les purges : elles
effacent aussi les fichiers. Ne redémarre Binitenue qu'ensuite.

## `pnpm db:backup` et `pnpm db:restore`

Ces commandes du dépôt font une copie **chiffrée** (AES-256-GCM). **Elles ne marchent pas sur le serveur** :
l'image `migrate` ne contient pas `pg_dump`. Elles servent sur un poste qui a les outils PostgreSQL.

- `pnpm db:backup` copie la base de `DIRECT_URL` (sinon `DATABASE_URL`) dans `BACKUP_DIR`
  (`./backups` par défaut, non versionné), et garde les `BACKUP_KEEP` dernières copies (8 par défaut).
- `BACKUP_ENCRYPTION_KEY` est obligatoire : 32 octets (`openssl rand -hex 32`). Sans elle, la copie est
  illisible. Garde-la ailleurs que les copies.
- `pnpm db:restore <fichier>` ne lit que les copies de `db:backup`, pas celles du serveur. Elle
  n'écrit que dans une base **locale**, et refuse `NODE_ENV=production`.
