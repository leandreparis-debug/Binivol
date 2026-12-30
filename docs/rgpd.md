# RGPD : registre, droits des personnes, purge

> **BROUILLON à faire valider par le DPO de la Croix-Rouge française avant toute utilisation
> réelle.** Ce document décrit ce que fait Binivole ; il ne remplace pas le registre officiel
> de l'association.

## Registre de traitement (brouillon)

| Rubrique               | Contenu                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Responsable            | Croix-Rouge française, unité locale de Versailles (par délégation).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Finalités              | Recrutement et intégration des bénévoles ; suivi des formations, compétences et nominations ; organisation des missions ; points de suivi (et anciens parrainages, conservés sans écran) ; obligations (export préfecture, vérification du B3 pour l'encadrement de mineurs).                                                                                                                                                                                                                                                                                                                                       |
| Base légale            | Intérêt légitime de l'association et engagement bénévole (mesures précontractuelles pour les candidats) ; obligation légale pour le B3 et l'export préfecture ; consentement pour les e-mails d'anniversaire (opposition possible à tout moment).                                                                                                                                                                                                                                                                                                                                                                   |
| Personnes concernées   | Candidats, bénévoles, anciens bénévoles, personnes à prévenir.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Catégories de données  | Identité, coordonnées, NIVOL, parcours (formations, nominations, missions et présences, suivi, commentaires du journal) ; **données sensibles** séparées (`PersonSensitive`, contacts d'urgence, documents) : naissance, adresse, le jour où le B3 d'une personne qui encadre des mineurs a été vu (**ni copie du casier, ni résultat**, ADR-092), autorisation parentale. Autorisation de conduite : une case par année.                                                                                                                                                                                           |
| Destinataires          | Tous les responsables de l'UL qui ont un compte actif, sans distinction de fonction (« Qui accède à quoi », plus bas) ; le pôle Urgence (prévenance TCAU, noms seulement) ; la préfecture (export annuel, après vérification dans Pegass).                                                                                                                                                                                                                                                                                                                                                                          |
| Durées de conservation | Bénévole parti : `RETENTION_YEARS_AFTER_LEAVE` ans après le départ (5 par défaut) ; candidature abandonnée : `ABANDONED_RETENTION_MONTHS` mois (12) ; journaux : anonymisés à la purge de la personne, conservés sinon ; adresse, naissance et personnes à prévenir : « Effacer l'adresse, la naissance et les personnes à prévenir », plus bas.                                                                                                                                                                                                                                                                    |
| Mesures de sécurité    | Connexion des seuls responsables, par identifiant et mot de passe argon2id après invitation, tentatives limitées ; comptes ouverts sur invitation et désactivés avec effet immédiat ; mêmes droits pour tous les comptes actifs (politique unique, testée) ; données sensibles lues à la demande et **journalisées** ; fichiers jamais publics ; journaux en ajout seul (déclencheur) ; sauvegarde quotidienne de la base, gardée 7 jours, copies à chiffrer avant toute sortie du serveur (`docs/sauvegarde.md`) ; VPS loué en Allemagne (hébergeur à nommer au registre), HTTPS, base sans accès depuis Internet. |
| Transferts hors UE     | Aucun prévu : le serveur est en Allemagne, dans l'Union européenne. Le contrat de sous-traitance avec l'hébergeur est à joindre au registre.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

L'information des personnes est le paramètre `RGPD_NOTICE`, affiché dans le dossier en ligne
et sur la page publique **`/confidentialite`** (liée depuis le dossier). Elle doit mentionner
les e-mails d'anniversaire et le droit de s'y opposer.

## À savoir sur la purge et les copies

- **L'avis de fiche à purger vient de la tâche quotidienne** (`docs/taches.md`). Si elle ne tourne pas,
  ouvre **Administration**, **Purge RGPD** une fois par mois : la liste y est toujours à jour.
- **Une personne purgée reste dans les sauvegardes** jusqu'à leur suppression. Ne garde pas de vieilles
  copies. Après une restauration, refais les purges faites depuis la copie.
- **Fiches importées « Parti(e) »** : l'import calcule la date de purge comme un départ normal. Si des
  fiches parties n'ont pas de date de purge, `pnpm purge:dates` les complète (ci-dessous).

### Compléter les dates de purge manquantes

**Demande l'accord du responsable du projet avant de l'utiliser en production**, et fais une sauvegarde
(`docs/sauvegarde.md`). Lance-la quand personne ne saisit. Sur le serveur, dans `/opt/apps/binivol` :

```bash
docker compose run --rm migrate pnpm purge:dates
```

Cette commande **n'écrit rien** : elle affiche des nombres, sans aucun nom. Si le résultat convient :

```bash
docker compose run --rm migrate pnpm purge:dates --write
```

- La date est le départ plus la durée de conservation réglée dans l'application. Chaque date écrite est
  dans le journal d'audit, avec l'auteur « CLI ». Relancée, la commande ne change rien de plus.
- **Elle ne supprime personne.** Les fiches dont la conservation est échue arrivent dans **Purge RGPD**,
  où un responsable valide. Elle refuse d'écrire si la purge est en mode automatique.
- Ensuite, un import qui changerait l'une de ces fiches la signale « ignorée pour conflit » et n'y touche
  pas. C'est normal et sans danger (`docs/import.md`).

## Qui accède à quoi

Depuis l'ADR-074, **chaque responsable qui a un compte actif accède à tout**. Ses fonctions n'y
changent rien.

| Donnée                                                                            | Qui y accède                                            | Trace                                                        |
| --------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------ |
| Annuaire, fiches, formations, missions et présences, suivi, journal, candidatures | tout compte actif                                       | chaque modification, dans l'audit                            |
| Activité par bénévole (missions, heures, dernière mission)                        | tout compte actif, les responsables seulement           | aucune, comme l'annuaire                                     |
| Naissance, adresse, personnes à prévenir, autorisation parentale                  | tout compte actif, à la demande (jamais dans une liste) | chaque lecture, avec son auteur (`access_logs`)              |
| Documents, documents archivés compris                                             | tout compte actif                                       | chaque téléchargement, avec son auteur                       |
| Exports, export d'une personne, journaux, purge, comptes                          | tout compte actif                                       | chaque export et chaque purge, avec son auteur               |
| E-mails consignés (`/admin/courriels`, seulement avec `MAIL_DRIVER=log`)          | tout compte actif, liens personnels masqués             | chaque ouverture de la page, avec son auteur (`access_logs`) |
| Tâche privée (sans projet, confiée à personne)                                    | son auteur seul                                         | l'audit garde son existence, jamais son texte                |
| Candidats et bénévoles                                                            | aucun compte ; le candidat ouvre son seul dossier       | `docs/dossier.md`                                            |

**À faire valider par le délégué à la protection des données** : l'ouverture de toutes les fiches,
données sensibles et B3 compris, à tous les responsables. Le nombre de comptes actifs est à lui
donner, il se lit dans **Administration**, **Comptes**.

Ce qui limite cet accès : un compte par personne, ouvert sur invitation ; un compte désactivé perd
l'accès aussitôt ; les consultations répétées se repèrent dans les journaux. Un responsable qui
quitte l'équipe doit être désactivé le jour même.

## Droits des personnes

| Droit                      | Comment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accès, portabilité         | Tout responsable actif, fiche de la personne : « Exporter les données (RGPD) ». Une archive ZIP : `donnees.json` (tout, données sensibles comprises, commenté ; avec `taches_liees` : titre et dates des tâches « À faire » qui lui sont rattachées, sans les tâches privées des autres responsables : l'export le dit toujours, qu'il y en ait ou non. Il faut demander à chacun s'il en a. Personne ne voit celles d'un compte désactivé : pour les vérifier, il faut d'abord réactiver ce compte ; avec `missions` : ses missions et ses présences, y compris les missions annulées et celles dont elle a été retirée, sans nommer les autres participants ; avec `journal` : les commentaires écrits sur elle et leurs dates, y compris ceux qui ont été retirés, sans nommer leur auteur), `resume.pdf` (lisible) et les documents stockés. Journalisé (« export RGPD »). Un fichier absent du stockage est listé dans l'archive. **Relis l'archive avant de la remettre** : les textes libres (notes, commentaires, comptes rendus) et les documents peuvent nommer quelqu'un d'autre. |
| Rectification              | Par la fiche (« Modifier »), tracé dans le journal d'audit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Opposition (anniversaires) | Case « Ne pas recevoir les messages d'anniversaire » de la fiche.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Opposition, effacement     | **Qui décide** : le DLUS (TOPAZE), sur demande écrite de la personne, après avis du DPO si besoin. **Comment** : `/admin/purge`, « Effacement anticipé » : référence, motif (gardé dans la trace), confirmation « PURGER ». **Ce qui doit rester** : ce qu'une obligation légale impose (par exemple une vérification du B3 encore requise, un litige en cours) ; dans ce cas, refuser l'effacement et répondre à la personne.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## Purge

- **Éligibles** : personne partie dont `purgeEligibleAt` est passé ; candidat jamais devenu
  bénévole (ni date d'entrée ni NIVOL) dont toutes les candidatures sont abandonnées depuis plus
  de `ABANDONED_RETENTION_MONTHS` mois.
- **Mode** (`PURGE_MODE`) : `MANUAL` par défaut, la tâche quotidienne ne fait que prévenir
  les comptes TOPAZE, ou tout le monde si personne n'a cette fonction (une notification par nouvelle
  liste) ; un responsable valide sur `/admin/purge` (liste, tout cocher, « PURGER »). `AUTOMATIC` : la tâche quotidienne purge seule.
- **Ce que fait la purge** (`src/server/services/purge.ts`), en une transaction par personne :
  1. les journaux qui la concernent sont **anonymisés** (pas supprimés) : dans `audit_logs`,
     l'identifiant de la personne et de toutes ses lignes (formations, présences aux missions,
     commentaires du journal, candidatures, documents…) est remplacé par un pseudonyme aléatoire, les valeurs avant/après effacées ; dans
     `access_logs`, l'identifiant de la personne est remplacé et le contexte effacé ;
  2. les tâches qui lui étaient rattachées sont **détachées** (`person_id` à nul) :
     elles restent dans les listes des responsables, sans lien vers personne ;
  3. la personne est **supprimée physiquement**, et tout ce qui en dépend par cascade (la seule
     suppression physique autorisée). Ses présences aux missions partent avec elle ; les missions
     et les présences des autres restent. Le nom et le lieu d'une mission, et le motif de son
     annulation, sont du texte libre que la purge ne relit pas : n'y mets jamais de nom de personne.
     Ses commentaires du journal partent aussi, retirés compris. Un commentaire écrit sur une autre
     personne reste : n'y écris pas le nom de quelqu'un d'autre.
     Un e-mail consigné est supprimé si toutes ses adresses sont à elle seule. Une adresse qu'un
     compte, ou la fiche, le dossier ou la personne à prévenir de quelqu'un d'autre utilise aussi
     (un parent de deux enfants) n'est pas à elle seule. L'e-mail qui porte ses documents est
     supprimé même s'il est parti à une telle adresse. Un e-mail sans document envoyé à une adresse
     partagée reste : rien ne dit de qui il parle. Si quelqu'un d'autre l'a reçu aussi, l'e-mail
     reste : les adresses à elle seule et son nom dans les fichiers joints y sont remplacés par
     « effacé ». Son NIVOL est effacé des rapports d'import ;
  4. une **trace minimale** est écrite : « 1 fiche purgée, par X, règle Y » (action `PURGE`,
     sans donnée personnelle) ;
  5. après la transaction, ses fichiers (documents, pièces jointes du dossier, images de
     signature) sont supprimés du stockage ; un fichier qui ne se supprime pas est gardé dans
     `storage_orphans` et retenté (bouton « Réessayer », et chaque jour).
- Les journaux sont en ajout seul : seule une transaction qui pose `SET LOCAL
binivol.allow_purge = 'on'` peut les modifier (migration `20261104090200_constraints_and_triggers`) ; la purge est la seule.
- Testé : plus aucune ligne en base qui nomme la personne, dans aucune table, et rien de changé pour
  les autres ; journaux cohérents, trace présente. Une nouvelle table ou une nouvelle colonne sur une
  personne fait échouer `src/test/db/personTables.db.test.ts` tant que l'export ne la contient pas.

## Effacer l'adresse, la naissance et les personnes à prévenir

**Désactivé par défaut. À faire vérifier par le délégué à la protection des données avant de
l'activer** : ce qui est effacé, ce qui est gardé, et le cas des personnes déjà là. Le réglage est
`SENSITIVE_ERASURE`, dans **Administration**, **Paramètres de l'unité locale** (ADR-084, ADR-093).

**Sur OFF** (« Désactivé »), rien n'est effacé et rien ne change.

**Sur ON** (« Activé »), quand un NIVOL est ajouté, l'adresse, la naissance et les personnes à prévenir ont
servi à créer le compte Gaia. Binivole les efface ensemble :

- **Quand** : dès que l'attestation au NIVOL est rangée et que son fichier a été relu. Sans dossier en
  ligne, tout de suite. S'il manque quelque chose, l'effacement attend et une alerte le dit.
- **Où** : dans la fiche et dans les réponses de tous ses dossiers.
- **Personne mineure** : son adresse est effacée. Sa naissance (date et lieu) et ses personnes à prévenir
  sont gardées jusqu'à ses 18 ans, puis effacées par la tâche quotidienne (`docs/taches.md`).
- **Date illisible** : rien n'est effacé, une alerte demande de regarder.
- **Date inconnue partout**, alors qu'un parent a signé ou donné son autorisation : rien n'est effacé non
  plus, elle est peut-être mineure. Une alerte demande de saisir la date. Sans aucune trace d'un parent,
  l'effacement a lieu.
- **Trace** : le journal d'audit dit « adresse », « naissance » ou « personnes à prévenir », la date et
  l'auteur, jamais la valeur.
- **Ensuite** : ni l'import ni « Reporter dans la fiche » ne les ramènent, sauf la naissance et la personne à
  prévenir d'une personne mineure. La fiche dit de regarder dans Gaia pour les personnes à prévenir. L'export d'une personne dit
  « Effacée le… », différent de « non renseignée ».

**Ce qui reste** :

- les PDF signés, versions archivées comprises : ils contiennent l'adresse, la naissance et la personne à
  prévenir, et servent
  de preuve. Chaque téléchargement est journalisé ;
- **les fichiers déposés** : bulletin d'adhésion, autorisation parentale scannée, copies d'anciens
  diplômes, autres documents. Ils peuvent montrer une adresse ou une naissance ;
  Binivole ne les relit pas ;
- le jour où le B3 a été vu et l'autorisation parentale ;
- le parent ou tuteur d'une personne mineure : son nom et ses coordonnées dans le dossier, sa signature ;
- la date d'envoi des messages d'anniversaire déjà partis ;
- les textes libres (journal, comptes rendus) : Binivole ne les relit pas. N'y écris jamais une adresse
  ni une naissance ;
- **les sauvegardes**, jusqu'à leur suppression (`docs/sauvegarde.md`) ;
- **les journaux de PostgreSQL**, selon leur réglage : quand la base refuse une écriture, ils peuvent
  citer la ligne. Dans ceux de Binivole, le texte des erreurs est coupé.

**Un dossier signé mais jamais terminé** attend : rien n'est effacé tant qu'il est en cours.

### Les personnes déjà là

Activer le réglage ne touche à aucune personne arrivée avant. Pour elles, il y a une commande, que
rien ne lance automatiquement. **Elle est définitive** : la procédure est dans `docs/mise-en-service.md`,
« Le jour de l'accord ».

```bash
docker compose run --rm migrate pnpm sensitive:erase
```

Sans option, elle **n'écrit rien** et affiche des nombres, la fiche et les dossiers en ligne à part. Avec
`--births-only`, elle compte et efface **seulement les naissances**, dans la fiche et dans les dossiers. Elle ne touche jamais aux personnes mineures,
adresse comprise, ni à celles dont la date de naissance est inconnue ou illisible, le dossier ou la
candidature en cours, ou l'attestation introuvable : elle les compte à part. Une personne effacée
avant le lot 13 a gardé ses personnes à prévenir : la commande les efface, avec les mêmes conditions. Avec l'écriture, elle masque aussi les naissances
illisibles citées dans les anciens rapports d'import.

## Journaux

`/admin/journaux` (tout compte actif) : journal d'audit (période, auteur, type d'objet, personne, action)
et journal des consultations sensibles (période, utilisateur, personne, portée), paginés par le
serveur, valeurs sensibles masquées comme à l'écriture. Filtre « consultations répétées » :
5 lectures ou plus de la même personne par le même utilisateur en 24 h. Export CSV journalisé.
