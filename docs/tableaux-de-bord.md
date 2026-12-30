# Chiffres

La rubrique **Chiffres** a deux onglets, les mêmes pour tous les comptes actifs. Aucun bloc ne dépend
des fonctions (ADR-081).

| Onglet    | Adresse              | Ce qu'il montre                                                                     | Code                                                         |
| --------- | -------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Effectifs | `/chiffres`          | qui est là, arrivées et départs, intégration, fidélisation, ancienneté, nominations | `services/dlusDashboard.ts`, `services/peopleFigures.ts`     |
| Activité  | `/chiffres/activite` | missions faites, heures, qui les fait                                               | `services/activityFigures.ts`, `services/missionActivity.ts` |

**Chaque chiffre ouvre la liste de ce qu'il compte**, avec le même total : le chiffre et sa liste
partagent une seule définition. Les listes sont `/chiffres/liste` et `/chiffres/activite/liste`,
l'annuaire (`/benevoles`) ou les candidats (`/parcours/candidats`). Le retour garde la période, la courbe
choisie, le type et l'ordre.

Droits : `dashboard.dlus.read` pour Effectifs, `mission.manage` pour Activité. Les personnes sont
filtrées en SQL par `visibleSql()` avant d'être comptées. Aucune table sensible n'est lue : ni âge,
ni nombre de mineurs, ni commentaire de départ.

## Règles de comptage

1. **Jour** : jour du calendrier à Paris. Une mission compte le jour où elle commence.
2. **Rien de futur ne compte** : une période s'arrête au plus tard aujourd'hui, inclus.
3. **Périodes**, mêmes mots et même `?periode=` sur les deux onglets : `12mois` = le mois en cours et les
   11 précédents, depuis le 1er ; `annee` = du 1er janvier à aujourd'hui ; `precedente` = toute l'année
   d'avant. Une valeur inconnue donne `12mois`. La somme des barres est donc toujours le chiffre.
4. **Présence faite** : « Présent », personne non retirée, mission non annulée, jour dans la période. Une
   **mission faite** a au moins une présence faite. Elle compte une fois pour l'unité, et une fois pour
   chaque personne présente.
5. **Heures** : le temps d'engagement de la personne, sinon celui de la mission, additionné sur les
   personnes (4 personnes pendant 8 h = 32 h). Il se calcule avec l'heure de début et l'heure de fin.
   Arrondi à l'écran seulement.
6. **Dans le volume** (missions, heures, classement) : toutes les personnes venues, même en pause,
   parties ou archivées depuis, avec leur statut en toutes lettres. Une personne purgée disparaît
   avec ses présences : un total passé peut donc baisser.
7. **Dans « Sans mission » et les moyennes** : les personnes actives et non archivées, aujourd'hui.

## Effectifs

![Effectifs](captures/chiffres-1440.png)

| Chiffre                               | Qui est compté                                                                                                     | Sa liste (`/chiffres/liste?voir=`, sauf mention) |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Indicateurs (secouristes, bénurs…)    | actifs avec une formation valide, ou inscrits (paramètre `DASHBOARD_INDICATORS`, plus bas)                         | `/benevoles?indicateur=CLÉ`                      |
| Bénévoles actifs, En pause, Suspendus | statut du jour                                                                                                     | `/benevoles?statut=`                             |
| « expirent sous N jours »             | comptés aujourd'hui, mais plus dans `ALERT_DAYS_BEFORE_EXPIRY` jours                                               | `expire`                                         |
| Évolution sur 12 mois                 | présents au dernier jour de chaque mois ; le dernier point est aujourd'hui                                         | `evolution`                                      |
| Arrivées, par mois et par activité    | date d'entrée dans la période, personnes archivées comprises, candidats exclus                                     | `arrivees`                                       |
| Départs, par mois et par motif        | date de départ dans la période ; exclusion et décès sont dans « Autre ou non renseigné », jamais nommés            | `departs`                                        |
| Durée médiane                         | candidatures abouties dans la période, du premier contact à la fin                                                 | `integration`                                    |
| Candidatures abouties                 | abouties / (abouties + abandonnées), closes dans la période                                                        | `integration&cle=closes`                         |
| Candidats en cours, par étape         | candidatures ouvertes ; durée moyenne d'un passage dans l'étape                                                    | `/parcours/candidats?responsable=tous&etape=`    |
| Relances en retard                    | candidatures ouvertes dont la relance est passée                                                                   | `/parcours/candidats?responsable=tous&retard=1`  |
| Dossiers à contresigner               | dossiers signés, avec ou sans candidature ouverte                                                                  | `contresigner`                                   |
| Fidélisation                          | par trimestre d'arrivée, les personnes restées au moins un an ; les 8 derniers trimestres dont l'année est écoulée | `fidelisation`                                   |
| Ancienneté                            | actifs, par années depuis l'arrivée ; le jour anniversaire ouvre la tranche suivante                               | `anciennete`                                     |
| Nominations                           | actifs ou en pause, nomination en cours, par fonction                                                              | `nomination`                                     |
| « sans date d'entrée »                | actifs sans date d'arrivée                                                                                         | `entree-inconnue`                                |

- **Le passé est une estimation.** Les statuts ne sont pas historisés : les personnes en pause, suspendues
  ou inactives aujourd'hui ne comptent dans aucun point passé. Sans date d'arrivée, une personne ne
  compte pas non plus dans le passé. La variation « depuis un an » compare donc seulement des
  personnes dont la date d'arrivée est connue.
- **Une formation est valide** si la plus récente datée l'est ; une formation sans date ne compte qu'à
  défaut. Une échéance connue s'applique toujours.
- Le nombre à côté d'une durée ou d'un taux compte des candidatures ; la liste montre des personnes.
- « n. c. » : rien à calculer, donc pas de liste. « Solde » est une différence : pas de liste non plus.
- Un mois qui n'a pas commencé reste à zéro, sans lien.

### Indicateurs

| Indicateur             | Définition par défaut                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| Secouristes (en avant) | actif avec PSE valide (`PSE`, ou `PSE1` / `PSE2` s'ils sont un jour ajoutés au référentiel)    |
| Bénurs                 | actif avec TCAU valide **et** sans PSE valide                                                  |
| Formateurs PSC         | actif avec FPSC valide                                                                         |
| Initiateurs GQS + IPS  | actif initiateur GQS (`I_GQS`) **ou** IPS (`I_IPS`) valide, compté une fois                    |
| Initiateurs IPSEN      | actif initiateur IPSEN (`I_IPSEN`) valide                                                      |
| Stagiaires formation   | actif inscrit à une date FPSC, FPSE, `I_GQS`, `I_IPS` ou `I_IPSEN` non terminée                |
| Stagiaires secours     | actif inscrit à une date PSE non terminée (un PSE valide qui prépare le niveau suivant compte) |

- **Actif** : ni en pause, ni suspendu. **Inscription en cours** : non annulée, à une date non annulée dont
  la fin (ou le début) est aujourd'hui ou plus tard. Une inscription n'a pas de passé, donc pas de
  variation : son résultat la remplace.
- Réglage : menu du compte, **Administration**, « Paramètres de l'unité locale », partie
  « Chiffres ». Une ligne par indicateur : « CLÉ | libellé | valide ou inscription | codes requis | codes exclus |
  dont X=CODES ». **Aperçu** donne le nombre de chaque ligne avant d'enregistrer. « dont PSE2 : n »
  n'apparaît que si le référentiel a `PSE2`.

Les dernières inscriptions en formation sont sur `/formations?inscriptions=recentes` (50 dernières) : ni
les demandes, ni les inscriptions à une date annulée.

## Activité

![Activité](captures/chiffres-activite-1440.png)

`?type=` (`poste`, `reseau`, `urgence`, `autre`) et `?tri=` (`missions`, `heures`, `moins`).

| Chiffre                           | Ce qui est compté                                                                        | Sa liste (`/chiffres/activite/liste?voir=`) |
| --------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------- |
| Postes, Réseaux, Urgences, Autres | missions faites, par type                                                                | `missions&type=`                            |
| Heures (en avant)                 | heures données par tous                                                                  | le classement, trié par heures              |
| Sans mission depuis 6 mois        | actifs, arrivés depuis 6 mois ou plus, sans présence faite depuis                        | `sans-mission`                              |
| Missions par mois                 | missions faites, par type                                                                | `missions&mois=`                            |
| Qui porte l'activité ?            | actifs, par nombre de missions ; part des 3 plus présents à partir de 4 personnes venues | `personnes&tranche=`                        |
| Bénévoles venus                   | au moins une présence faite                                                              | `personnes`                                 |
| Personnes par mission             | présences faites / missions faites                                                       | `missions`                                  |
| Absences                          | « Absent », par mission, sans dire qui                                                   | `absences`                                  |
| Stagiaires sur un poste           | présences faites comme stagiaire ; une ligne par présence                                | `stagiaires`                                |
| Par bénévole                      | missions, heures et dernière mission de chacun                                           | `missions&personne=`                        |

- « Sans mission » dit « Trop tôt », avec la date, pendant les 6 mois qui suivent la première mission notée.
- « Stagiaires sur un poste » compte des présences, toutes les personnes et la période choisie. « Poste »
  dans **Parcours** compte des personnes suivies aujourd'hui : les deux nombres diffèrent.
- « Stagiaires secours » (Effectifs) compte les inscrits à une date PSE, pas les personnes de **Parcours**.
- Une mission à confirmer ne compte pas encore : une ligne le dit, avec un lien vers les missions.

## Où sont passés les anciens blocs

Jusqu'au lot 9, chaque fonction avait un bloc à elle. Leurs listes sont maintenant ici. Elles montrent
tout le monde, et non les seules personnes que la fonction suivait.

| Ancien bloc                                  | Maintenant                                                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| DIAMANT : relances                           | **Parcours**, « Relances en retard » ; Effectifs, « Intégration »                                               |
| DIAMANT : points de suivi                    | **Bénévoles**, onglet **Suivi**                                                                                 |
| DIAMANT : dossiers à contresigner            | Effectifs, « Intégration »                                                                                      |
| DIAMANT : nouveaux bénévoles                 | Effectifs, « Ancienneté », « < 1 an » (les arrivées du mois ou de la période sont dans « Arrivées et départs ») |
| DIAMANT : entonnoir, fidélisation            | Effectifs, « Intégration » et « Fidélisation »                                                                  |
| ACTION : PSE valides                         | **Bénévoles**, onglet **Compétences**, ou `/benevoles?qualification=PSE`                                        |
| ACTION : PSE qui expirent                    | Effectifs, sous « Secouristes » ; **Formations**, onglet **À inscrire**                                         |
| ACTION : tronc commun incomplet              | `/?voir=corriger&pour=tous&regle=CORE_INCOMPLETE`                                                               |
| ACTION : équipiers disponibles               | `/benevoles?statut=ACTIVE&perimetre=ACTION`                                                                     |
| LASER : TCAU valides                         | **Bénévoles**, onglet **Compétences**, ou `/benevoles?qualification=TCAU`                                       |
| LASER : CI et CI SDIS nommés                 | Effectifs, « Nominations »                                                                                      |
| LASER : expirations à venir                  | **Formations**, onglet **À inscrire**                                                                           |
| FORMAT : dates à venir, résultats à reporter | **Formations**, onglet **Inscriptions**, compteurs « À venir » et « Résultats »                                 |
| FORMAT : demandes enregistrées               | **Formations**, onglet **À inscrire**                                                                           |
| FORMAT GP : formateurs et assistants         | Effectifs, et `/benevoles?statut=ACTIVE&perimetre=FORMAT_GP`                                                    |
| FORMAT GP : recyclages FCPSE et FCCI         | **Formations**, onglet **À inscrire**                                                                           |

Une personne déjà inscrite à une date n'est plus dans « À inscrire » : elle est sur sa date, dans
« Inscriptions ».

## Graphiques

Faits main (ADR-059), sans bibliothèque : `MonthChart`, `BarChart`, `FlowChart` (`docs/design-system.md`).
Motifs réservés aux données, jamais la couleur seule, un résumé pour les lecteurs d'écran, un tableau
à déplier ou des barres qui disent leur valeur. Une seule `StatCard` en avant par écran :
« Secouristes » sur Effectifs, « Heures » sur Activité.
