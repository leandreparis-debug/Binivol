# Stockage des documents

Les fichiers (justificatifs, pièces du dossier, images de signature, PDF signés) passent par une
seule interface, `StorageService` (`src/server/storage/`). Le pilote se choisit par variable
d'environnement : `local` ou `s3`. **En production : `local`**, dans le volume Docker `storage`, monté
sur `/var/lib/binivol/storage`.

Données personnelles C3 : **aucun fichier n'est public**, aucun n'entre dans Git.

## Ce qui est stocké

| Où                    | Quoi                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------- |
| Stockage              | le fichier, sous une clé aléatoire `documents/<année>/<32 caractères hex>.<pdf/jpg/png>` |
| Table `documents`     | type, clé, nom d'origine nettoyé, type MIME détecté, taille, SHA-256, expiration         |
| Journal `audit_logs`  | dépôt et archivage, avec nom, clé et empreinte **masqués**                               |
| Journal `access_logs` | chaque téléchargement (`DOCUMENT_VIEW`)                                                  |

La clé ne contient jamais le nom de la personne. Un fichier n'est accepté que s'il est un PDF, un
JPEG ou un PNG d'après sa **signature binaire** (ses premiers octets), 10 Mo au maximum : un
`.exe` renommé `.pdf` est refusé. Un document ne se supprime pas : il est archivé, et reste lisible
par tout compte actif (`document.archived.read`). Seule la purge RGPD efface les fichiers
(`docs/rgpd.md`).

## Pilote `local` (production et développement)

```bash
STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=./storage
```

- Le dossier est créé au premier dépôt ; les fichiers sont écrits en mode `600`.
- Toute clé qui sortirait du dossier (`..`, chemin absolu, antislash) est refusée avant
  d'accéder au disque.
- `./storage/`, le dossier par défaut, est ignoré par Git et par Docker.
- **La copie de la base ne contient pas ces fichiers** : sauvegarde aussi le volume
  (`docs/sauvegarde.md`). Ne supprime jamais un volume Docker.

## Pilote `s3` (non utilisé en production)

Pour un service compatible S3 (MinIO ou autre) :

```bash
STORAGE_DRIVER=s3
S3_ENDPOINT=https://s3.exemple.org
S3_REGION=us-east-1
S3_BUCKET=binivol-documents
S3_ACCESS_KEY_ID=<clé>
S3_SECRET_ACCESS_KEY=<secret>
S3_FORCE_PATH_STYLE=true
```

- Compartiment **privé**, sans accès anonyme, et clés limitées à ce compartiment.
- Les cinq premières variables `S3_*` sont obligatoires : sans elles, l'application refuse de démarrer.
- `S3_FORCE_PATH_STYLE=true` pour MinIO (valeur par défaut).
- Le pilote utilise le client générique `@aws-sdk/client-s3` (ADR-026), jamais le SDK d'un hébergeur.
- Changer de pilote **ne déplace pas** les fichiers déjà déposés : il faut d'abord les copier, avec
  les mêmes clés.

## Pourquoi jamais d'URL publique ni présignée

Une URL publique ou présignée se transmet, se met en cache et se retrouve dans des journaux
hors de Binivole : elle échappe au contrôle des droits et à la trace de consultation. Le
navigateur ne connaît donc que `GET /api/documents/<id>`, qui :

1. vérifie la session et `document.read` sur la personne (et `document.archived.read` pour un
   document archivé) ;
2. écrit un `AccessLog` `DOCUMENT_VIEW` ;
3. renvoie le fichier avec `Content-Disposition: attachment`, `Cache-Control: no-store` et
   `X-Content-Type-Options: nosniff`.

`StorageService` n'a d'ailleurs aucune méthode qui produise une URL (ADR-027).

## Erreurs

| Situation                              | Résultat                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------- |
| Stockage injoignable au dépôt          | message « Le stockage des documents est injoignable… », aucune ligne créée |
| Base en échec après le stockage        | le fichier déposé est supprimé (pas d'orphelin)                            |
| Fichier absent (seed, import)          | « Fichier absent » dans la fiche, 404 au téléchargement                    |
| Stockage injoignable au téléchargement | 503 avec un message clair                                                  |
