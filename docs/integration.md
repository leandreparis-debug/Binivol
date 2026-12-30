# Candidats et intégration

Guide du parcours d'intégration (fonction **DIAMANT** en premier ; tout responsable peut agir) : de premier contact à bénévole
actif. Le code est dans `src/server/candidacy/` (règles pures), `src/server/services/candidacies.ts`
(écritures et lectures), la page `/parcours/candidats` et le bloc « Arrivée » de la fiche (onglet Dossier).
La suite, du NIVOL au PSE, est dans « Stagiaires », en bas de cette page.

## Le parcours en 6 étapes

| N°  | Étape               | Code            | Ce qui s'y passe                                                                                               |
| --- | ------------------- | --------------- | -------------------------------------------------------------------------------------------------------------- |
| 1   | Premier contact     | `FIRST_CONTACT` | un message, un appel, un salon, le site internet                                                               |
| 2   | Rencontre           | `MEETING`       | un entretien à l'unité locale (date et heure : `meetingAt`)                                                    |
| 3   | Engagement confirmé | `CONFIRMED`     | la personne veut s'engager                                                                                     |
| 4   | Dossier             | `FILE`          | dossier en ligne (`docs/dossier.md`) : créer le lien depuis « Confirmé » y fait passer ; la signature y a lieu |
| 5   | Création Gaia       | `GAIA`          | compte dans l'outil national, NIVOL et e-mail CRF : bloc « Gaia » (fiche à copier, liste à cocher)             |
| 6   | Intégré             | `DONE`          | bénévole actif, par la **finalisation** uniquement                                                             |
| —   | Abandon             | `ABANDONED`     | depuis n'importe quelle étape ouverte, avec un motif                                                           |

Une seule candidature **ouverte** par personne (index partiel `candidacies_one_open`).

## La machine de passage

Règles pures dans `src/server/candidacy/machine.ts` (`decideTransition`, `availableTransitions`),
testées sur chaque couple d'étapes. Les services refusent tout passage qu'elle refuse, même
appelé sans l'interface ; l'interface lui demande quels boutons afficher.

| De \ vers           | Premier contact | Rencontre | Confirmé | Dossier  | Gaia     | Intégré      | Abandon |
| ------------------- | --------------- | --------- | -------- | -------- | -------- | ------------ | ------- |
| **Premier contact** | —               | avancer   | avancer  | non      | non      | non          | motif   |
| **Rencontre**       | note            | —         | avancer  | non      | non      | non          | motif   |
| **Confirmé**        | note            | note      | —        | avancer  | non      | non          | motif   |
| **Dossier**         | note            | note      | note     | —        | avancer  | non          | motif   |
| **Gaia**            | note            | note      | note     | note     | —        | finalisation | motif   |
| **Intégré**         | non             | non       | non      | non      | non      | —            | non     |
| **Abandon**         | reprise*        | reprise*  | reprise* | reprise* | reprise* | non          | —       |

- **avancer** : sans champ obligatoire ; la prochaine action et la relance sont proposées
  (`CANDIDACY_FOLLOW_UP_DAYS`, 7 jours par défaut).
- **note** : retour en arrière, note obligatoire.
- **motif** : abandon, motif obligatoire (Ne répond plus, N'est plus intéressé(e), Pas disponible,
  Orienté(e) ailleurs, Autre motif), note facultative.
- **reprise\*** : seulement vers l'étape où la candidature a été abandonnée ; on rouvre la même
  candidature, et un événement « Abandon → étape » le trace.
- **finalisation** : NIVOL obligatoire et date d'entrée (voir plus bas).

```mermaid
stateDiagram-v2
    [*] --> FIRST_CONTACT
    FIRST_CONTACT --> MEETING
    FIRST_CONTACT --> CONFIRMED : saut
    MEETING --> CONFIRMED
    CONFIRMED --> FILE
    FILE --> GAIA
    GAIA --> DONE : finalisation
    MEETING --> FIRST_CONTACT : retour (note)
    CONFIRMED --> MEETING : retour (note)
    FILE --> CONFIRMED : retour (note)
    GAIA --> FILE : retour (note)
    FIRST_CONTACT --> ABANDONED : motif
    MEETING --> ABANDONED : motif
    CONFIRMED --> ABANDONED : motif
    FILE --> ABANDONED : motif
    GAIA --> ABANDONED : motif
    ABANDONED --> MEETING : reprise, vers l'étape d'abandon (ici Rencontre)
    DONE --> [*]
```

Le diagramme montre les retours d'une étape ; un retour de plusieurs étapes est aussi permis,
toujours avec une note.

Chaque passage écrit, **dans la même transaction**, la mise à jour de la candidature, son entrée
d'audit et un `CandidacyEvent` (qui, quand, de quelle étape vers laquelle, quelle note).

### Concurrence

Chaque passage envoie l'étape affichée à l'écran (`expectedStage`). La mise à jour ne s'applique
que si l'étape est toujours celle-là (`UPDATE … WHERE stage = expectedStage`) ; sinon le second
responsable reçoit « La candidature a changé entre-temps : recharge la page. », et rien n'est
écrit (ADR-033).

## Relances

- **En retard** : la date de relance est passée (pastille danger). **Aujourd'hui** : pastille
  warn. Le filtre « Relances en retard » de `/parcours/candidats` les montre, et la
  pastille de la rubrique « Parcours » les compte.
- **Sans action depuis N jours** : depuis le dernier événement de la candidature.
- Une relance échue est une ligne d'**Aujourd'hui**, en retard, et une alerte. Les rappels et la relance du candidat par e-mail dépendent de la
  tâche quotidienne et de l'envoi d'e-mails (`docs/alertes.md`, `docs/taches.md`).

## Création et doublons

Un nouveau candidat demande le prénom, le nom, et un e-mail **ou** un téléphone. Le reste est
facultatif : source (suggestions tirées des sources existantes, regroupées sans casse ni
accents), intérêt, date du premier contact (aujourd'hui par défaut), note.

Avant d'enregistrer, Binivole cherche les personnes de **tous statuts** qui ont :

- le même e-mail ;
- ou le même téléphone normalisé ;
- ou le même nom et prénom, sans accents ni casse.

Pour chaque fiche trouvée (ADR-034) :

| Fiche trouvée                                | Proposition                                  |
| -------------------------------------------- | -------------------------------------------- |
| partie ou inactive, sans candidature ouverte | « C'est la même personne : réengager »       |
| candidate avec une candidature en cours      | « C'est la même personne : ouvrir sa fiche » |
| bénévole active, en pause ou suspendue       | « déjà bénévole » : aucune candidature       |
| non visible dans l'annuaire du compte        | « une fiche existe déjà… », sans aucun champ |

« Créer quand même » crée la fiche et écrit dans l'audit la liste des fiches écartées. La
recherche ne montre que les champs de l'annuaire.

## Réengagement

Une personne partie ou inactive reçoit une **nouvelle** candidature sur sa fiche existante, à
« Premier contact ». Son statut ne change pas avant la finalisation ; la candidature la fait
entrer dans le périmètre DIAMANT. Le bloc « Arrivée » de sa fiche propose aussi
« Réengager cette personne ».

## Finalisation

Ouverte à tout compte actif (`candidacy.manage`), depuis « Création Gaia » :

- **NIVOL** obligatoire, normalisé (espaces retirés, majuscules), valide, sans doublon ; en cas
  de doublon, le message nomme la fiche si l'acteur peut la voir ;
- **e-mail CRF** facultatif, en `@croix-rouge.fr` ;
- **date d'entrée**, aujourd'hui par défaut.

En **une seule transaction** : la personne passe en Actif (départ effacé pour une personne
réengagée), la candidature est close en « Intégré », un point de suivi « Point à 3 mois » est
planifié à la date d'entrée + 3 mois, son parcours de stagiaire s'ouvre (sauf PSE valide), l'audit et l'événement sont écrits. Un échec au milieu
n'écrit rien.

Si `SENSITIVE_ERASURE` est sur ON, l'adresse, la naissance et les personnes à prévenir sont ensuite effacées
(une personne mineure ne perd que son adresse). La fenêtre l'annonce
avant, et le serveur refuse si ce qu'elle annonçait a changé (`docs/rgpd.md`). Après une clôture annulée,
« Ressaisir l'adresse et la naissance » est nécessaire avant de recommencer. Les personnes à
prévenir ne le sont pas.

## Assistant Gaia

Binivole **n'appelle jamais Gaia**, l'outil national (ADR-050) : il aide à la saisie, puis
enregistre le résultat. La partie « Gaia » du bloc « Arrivée » (`candidacy.manage`) apparaît
quand la candidature est à « Création Gaia », et dans les 7 jours qui suivent la clôture.

- **Fiche Gaia** : « Afficher la fiche Gaia » lit les valeurs à la demande (lecture journalisée
  par `readPersonSensitive`, contexte « gaia » ; rien de sensible dans le rendu initial). Une
  ligne par champ, dans l'ordre de l'écran de création de Gaia : civilité, nom de naissance, nom
  d'usage, prénom, date et lieu de naissance, pays de naissance, nationalité (non recueillie par
  le dossier : « À demander »), adresse, téléphone, e-mail, contact d'urgence. Un bouton
  « Copier » par champ, et « Tout copier » (une ligne par champ, libellé et valeur séparés par
  une tabulation). Dates en `JJ/MM/AAAA`. Les valeurs viennent de la fiche : reporter d'abord le
  dossier (« Voir le dossier »).
- **Liste à cocher**, enregistrée sur la candidature (`gaia_checklist`) avec qui et quand :
  « Personne créée dans Gaia », « Adhésion enregistrée » (seulement si une demande d'adhésion
  figure dans les documents ; aucune n'est plus acceptée depuis l'ADR-098), « Rattachement à l'UL de Versailles », « Compte @croix-rouge.fr
  demandé ». La liste est le paramètre `GAIA_CHECKLIST` (clé, libellé, adhésion seulement).
- **Saisie du résultat** : « Finaliser l'intégration » (ci-dessus). Le NIVOL passe par
  `normalizeNivol()` ; un doublon est refusé avec le nom de la fiche si l'acteur peut la voir. L'e-
  mail Croix-Rouge finit par `@croix-rouge.fr` et doit être **unique** parmi les personnes
  (comparaison sans casse) ; même message nominatif.
- **Attestation d'aptitude** : après la clôture, Binivole régénère l'attestation avec le NIVOL
  (nouvelle version de la copie UL, l'ancienne archivée, jamais effacée ; son empreinte est
  ajoutée à la preuve, dans `documentHashes`, sous « <fichier> (NIVOL …) »). Si le stockage
  manque (démo hébergée), la clôture réussit quand même et le bloc propose « Compléter
  l'attestation ».
- **Annuler la clôture** (tout compte actif, `candidacy.finalize.undo`, dans les 7 jours, motif
  obligatoire) : en une transaction, NIVOL, e-mail CRF et date d'entrée retirés de la fiche,
  statut « Candidat », candidature rouverte à « Création Gaia » avec un événement « Clôture
  annulée : motif », point à 3 mois annulé (`cancelled_at`, jamais supprimé), attestation au
  NIVOL archivée et version précédente rétablie. Tout est audité. Après 7 jours : refusé.
- **`/parcours/candidats`** : les candidats à « Création Gaia » portent « NIVOL à ajouter » ; `?gaia=1`
  ne garde qu'eux.

## Parrainage

Conservé, sans écran (ADR-079) : on n'attribue ni ne termine de parrainage. Les données
restent, et un départ clôt les parrainages en cours (`docs/suivi.md`).

## Droits

Tout compte actif ouvre `/parcours/candidats`, crée ou réengage un candidat, et voit
« Arrivée » sur chaque fiche (`candidacy.manage`, `candidacy.create`, ADR-074). Sans session, ou
avec un compte désactivé, on arrive à la connexion. Une fiche inconnue est introuvable (404).

`/parcours/candidats` applique `visibleSql(actor, "candidacy.manage")` en SQL, dans les cartes comme dans les
chiffres : une restriction remise dans la matrice s'y appliquerait aussitôt. Les fiches archivées
n'y sont pas.

## La page des candidats

![Candidats](captures/candidats-1440.png)

`/parcours/candidats` montre tout le monde, les relances en retard d'abord. « Où en sont-ils ? » filtre par
étape (`?etape=`), « Seulement avec moi » par responsable (`?responsable=moi`), « Relances en retard »
(`?retard=1`). Gaia, abandons et source sont sous « Plus de filtres ». Une ligne ouvre « Arrivée ».
Au bout de la ligne, le bouton de la prochaine étape (`candidateSteps`) : **Contresigner**, **Ajouter le
NIVOL**, **Appeler** ou **Relancer**. C'est la règle, la fenêtre et la protection contre un écran dépassé
d'**Aujourd'hui** (ADR-083). À l'étape « Engagement confirmé », quand la ligne dit d'envoyer le dossier, il devient
**Envoyer** et mène à « Arrivée », même si une relance est à faire. Une candidature abandonnée n'a pas de bouton, sauf **Contresigner** quand
un dossier signé attend.
`/candidats` y mène avec les mêmes paramètres ; l'ancien `relance=1` devient `retard=1`.

## Stagiaires

![Stagiaires](captures/stagiaires-1440.png)

Du NIVOL au PSE (ADR-082). Règles pures dans `src/server/trainees.ts` (les cas de `trainees.test.ts` font foi),
base de données dans `src/server/services/trainees.ts`, écrans sous `/parcours/stagiaires`.

| Étape        | Fait                                                | Prévu                                      |
| ------------ | --------------------------------------------------- | ------------------------------------------ |
| Tronc commun | module valide (`CORE_TRAINING_CODES`, GQS compris)  | inscription à un jour connu                |
| Matériel     | `gear_done_on`                                      | `gear_planned_on`                          |
| Poste        | présent comme **stagiaire** à une mission « Poste » | inscrit comme stagiaire à un poste à venir |
| PSE          | PSE, PSE1 ou PSE2 valide : le parcours se ferme     | inscription à un jour connu                |

- **Liste** (`/parcours/stagiaires`) : quatre cartes filtrent (`?etape=tronc`, `materiel`, `poste`, `pse`).
  Chaque ligne a un seul bouton, la prochaine étape. Un poste passé où la personne est encore « Inscrit » se
  lit « Présence à confirmer » : le bouton mène à la mission, « Placer » n'est pas proposé. Elle montre les personnes actives ou en pause ;
  `?retrait=1` montre celles qui sont suspendues ou inactives.
- **Page d'un stagiaire** : ses étapes et son journal, le même que sur la fiche. Sans parcours ouvert,
  elle mène à la fiche.
- **Annuaire** : raccourci « Stagiaires » (`?raccourci=stagiaires`), aussi sous « Filtres », « Situation ».
- **Fiche** : « Voir son parcours » sur la carte « Tronc commun ». Sans parcours, sans PSE valide et pour une
  personne active ou en pause : « Suivre jusqu'au PSE » dans « Toutes les actions ».

Le parcours s'ouvre, se ferme et se rouvre dans la transaction de l'événement (`settleTrack`) :

| Événement                                       | Effet                                                  |
| ----------------------------------------------- | ------------------------------------------------------ |
| NIVOL ajouté                                    | s'ouvre, ou reprend l'ancien ; rien avec un PSE valide |
| Arrivée annulée                                 | se ferme ; finaliser de nouveau reprend le même        |
| « Suivre jusqu'au PSE », « Ne vise pas le PSE » | s'ouvre, se ferme ; une inscription au PSE reste       |
| PSE obtenu, puis corrigé ou annulé              | se ferme, puis se rouvre s'il ne reste aucune réussite |
| Départ, puis retour                             | se ferme, puis reprend                                 |
| Import                                          | peut fermer, n'ouvre jamais                            |

L'inscription au PSE est refusée tant qu'une étape manque : voir `docs/formations.md`.
