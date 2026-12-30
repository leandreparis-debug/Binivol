# Exports

Tous les exports sont des **CSV pour Excel en français** (`src/lib/csv.ts`) : UTF-8 avec BOM,
séparateur `;`, fins de ligne CRLF, dates `JJ/MM/AAAA`, nom de fichier daté
(`binivol-prefecture-2026-11-06.csv`). Guillemets, `;` et retours à la ligne sont échappés ;
une cellule qui commence par `=`, `+`, `-` ou `@` est préfixée d'une apostrophe (injection de
formule).

Chaque export est **écrit dans le journal des accès** (`access_logs`, portée `EXPORT`,
contexte `export:<type>:<n> lignes`) avant que le fichier parte, et passe par la route
`/api/exports/<type>` (session obligatoire, droits vérifiés par le service). Tout compte actif a ces droits (ADR-074).

| Export      | Où                                   | Droit                    | Contenu                                                                                                                                                                                       |
| ----------- | ------------------------------------ | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Préfecture  | `/admin/exports`                     | `person.export`          | bénévoles **actifs** avec une formation valide de `PREFECTURE_CODES` (PSE, FPSE) : nom, prénom, NIVOL, formation, date d'obtention, échéance. Bandeau « À vérifier dans Pegass avant envoi ». |
| Annuaire    | `/benevoles` (« Exporter la liste ») | `person.export`          | la liste filtrée à l'écran, ou les personnes cochées (« Exporter ») ; colonnes non sensibles : référence, nom, prénom, NIVOL, statut, e-mail, téléphone, compétences                          |
| Compétences | `/benevoles/competences?vue=tableau` | `training.matrix.export` | la vue filtrée (catégorie), bénévoles présents ; symboles en clair                                                                                                                            |

**Personnes cochées** : `personnes=P-00001,P-00002` s'ajoute aux filtres de l'adresse. Une valeur vide ou
illisible n'exporte personne, jamais tout le monde.

Le rapport d'un import (`/admin/import`, route `/api/import/<id>/rapport`, droit `import.run`) laisse
la même trace : `export:rapport-import:<n> lignes`, où `<n>` compte les remarques du rapport.

**Export préfecture** : une formation sans date d'obtention y est, sauf si son échéance est connue et
dépassée.

Jamais de donnée sensible dans un export (ni date de naissance, ni adresse, ni B3).

## Tableau des compétences

`/benevoles/competences?vue=tableau` : lignes = bénévoles présents (`training.read`), colonnes =
formations actives du référentiel, filtre par catégorie (tronc commun, secours, formation
interne secours, grand public). Cellules depuis l'état unique (`docs/formations.md`) : `✔` (valide),
`✔?` (valide, date inconnue), `Exp. JJ/MM`, `Expirée`, `Inscrit(e) JJ/MM`, vide ; chaque
cellule a un libellé complet (`aria-label`). En-têtes figés, zone défilable au clavier ; sur
téléphone, une carte par personne.
