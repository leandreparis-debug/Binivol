# Design system Binivole : « Version claire »

Style retenu pour la refonte (ADR-073, qui remplace l'ADR-065 et l'ADR-066) : pages blanches,
bandeau vert pâle, cartes arrondies à icône nichée dans l'angle, menu flottant, texte noir.
La spec est `docs/superpowers/specs/2026-12-29-refonte-binivol-design.md`.

Les valeurs vivent dans `src/app/globals.css`, les composants dans `src/components/ui/`, la
coquille dans `src/components/layout/`, la géométrie du logo dans `src/components/brand/`.
La page `/design` montre le design system (toujours en développement, en production seulement
avec `ENABLE_DESIGN_PAGE=true`).

Tous les écrans suivent ce document.

## Nom

- L'application s'appelle **Binivole**. Le logo s'écrit « binivole. ».
- Les noms techniques restent `binivol` : dépôt, `package.json`, base, `binivol_share`,
  adresse du site, cookies, clés d'import, noms de fichiers d'images, migrations.
- `NEXT_PUBLIC_APP_NAME` vaut « Binivole » par défaut. L'ancienne valeur exacte « Binivol »
  est lue comme « Binivole » (`src/lib/env.ts`).

## Règles de couleur

1. Le texte est noir.
2. Les verts, le jaune, le saumon, le lilas et le bleu ciel sont des **fonds sous du texte
   noir**. Jamais une couleur de texte. Jamais sous du texte blanc.
3. Le blanc ne va que sur un fond noir ou rouge.
4. **Un état ne se lit jamais par la seule couleur.** Il a un mot.
5. **Une seule `StatCard highlight` par écran.**
6. **Les hachures sont réservées aux données**, jamais en décoration.
7. Jamais de croix rouge.

Trois tests gardent ces règles et la langue :

| Test                                    | Ce qu'il vérifie                                                                                                                      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/__tests__/contrast.test.ts`    | valeurs exactes des couleurs, rayons et tailles de texte, couleur du navigateur, contrastes AA, liste de la page `/design`            |
| `src/lib/__tests__/colourUsage.test.ts` | pas de texte coloré pâle, pas de blanc sur un fond pâle ou sans fond sombre, pas d'anneau de focus pâle, pas de surtitre en capitales |
| `src/test/__tests__/tutoiement.test.ts` | pas de vouvoiement dans `src`, `prisma/seed`, `scripts` et `docs/guides`, pas de trace de l'activité retirée                          |

## État choisi

Les verts et le blanc sont trop proches pour dire seuls ce qui est choisi. L'élément choisi a
trois marques (`src/components/ui/Chosen.tsx`) : un **fond**, un **contour noir de 1 px**
(dessiné à l'intérieur) et un **libellé en gras**.

| Où                               | Fond de l'élément choisi |
| -------------------------------- | ------------------------ |
| Onglet sur un rail vert pâle     | blanc                    |
| Filtre sur une page blanche      | `action`                 |
| Menu du bandeau et menu flottant | `action`                 |

`SteadyLabel` réserve la largeur du libellé en gras : choisir un onglet ne déplace rien. La
page ouverte porte aussi `aria-current="page"`.

## Couleurs

| Token                    | Valeur    | Usage                                                        |
| ------------------------ | --------- | ------------------------------------------------------------ |
| `canvas`, `surface`      | `#ffffff` | Pages, cartes, menus                                         |
| `band`                   | `#d6f2e5` | Bandeau, cartes vertes, boutons secondaires                  |
| `veil`, `line`           | `#d6f2e5` | Rails, blocs calmes, filets                                  |
| `ink`, `ink-2`, `muted`  | `#000000` | Texte                                                        |
| `action`, `accent`, `ok` | `#78d2aa` | Action principale, élément choisi, remplissage des données   |
| `action-hover`           | `#66c79b` | Survol de l'action principale                                |
| `ok-soft`                | `#d6f2e5` | Fond doux d'un état bon                                      |
| `warn`, `warn-soft`      | `#fff787` | Bientôt, aujourd'hui                                         |
| `danger-soft`            | `#f8cbc0` | En retard, expiré, message d'erreur                          |
| `danger`                 | `#e30613` | Point du logo, bord d'un champ en erreur, pastille à compter |
| `lilac`                  | `#e9e5ff` | Repères d'icône                                              |
| `sky`                    | `#bee8f9` | Repères d'icône                                              |
| `accent-ink`, `ok-ink`…  | `#000000` | Texte sur les fonds doux                                     |

La palette par défaut de Tailwind est désactivée : seuls ces noms existent, avec `white`,
`black`, `transparent` et `current`.

### Contrastes

- Le noir sur `action`, `band`, `danger-soft`, `warn-soft`, `lilac` ou `sky` dépasse 4,5 : 1.
- Le blanc sur `action` n'atteint que 1,81 : 1. Il est interdit.
- Le blanc sur `danger` atteint 4,88 : 1. `danger` ne porte que du blanc.

## Champs et focus

- **Le bord des champs est noir et fin**, pas vert. C'est voulu, et c'est le seul écart avec
  les maquettes : le vert `#78d2aa` sur blanc contraste trop peu pour délimiter un champ.
- Champ en erreur : bord `danger` de 2 px, et un message noir sur fond saumon.
- Champs à 16 px de texte (pas de zoom sur iPhone), 48 px de haut.
- `focus-ring` est le seul style de focus : anneau noir de 2 px, séparé par 2 px de blanc.
- **Boutons toujours visibles** (`src/components/ui/StickyBar.tsx`) : `StickyBar` pour un long
  formulaire de page, au-dessus du menu flottant ; `DialogBar` pour une fenêtre. Le formulaire porte
  `aboveStickyBar()` ou `aboveDialogBar`, pour qu'un champ actif ne passe jamais derrière.
- **Après un refus** (`useRefusalFocus`), le focus va au premier champ faux, sinon au message.
  `useFormAction` garde la saisie et prévient quand la connexion est perdue.

## Rayons

| Classe            | Valeur  | Usage                                         |
| ----------------- | ------- | --------------------------------------------- |
| `rounded-sheet`   | 32 px   | Feuille blanche sous le bandeau, panneaux bas |
| `rounded-panel`   | 28 px   | Menu, panneaux du bandeau, dialogues          |
| `rounded-card`    | 24 px   | Cartes                                        |
| `rounded-inner`   | 16 px   | Sous-blocs, lignes de liste                   |
| `rounded-field`   | 16 px   | Champs de saisie                              |
| `rounded-control` | 9999 px | Boutons, entrées de menu, recherche           |
| `rounded-mark`    | 9999 px | Étiquettes, onglets                           |
| `rounded-bar`     | 8 px    | Barres de graphique                           |
| `rounded-pill`    | 9999 px | Avatars, pastilles, compteurs                 |

## Ombres, traits, espacements

- Les cartes blanches n'ont pas d'ombre : un filet vert de 1,5 px (`card-edge`).
- `shadow-pop` : menus et dialogues. Le menu flottant a sa propre ombre.
- Grille de 4 px. Marge de page `px-page` (de 16 à 40 px). Largeur maximale `max-w-app`
  (1360 px).

## Typographie

Une seule famille, **Plus Jakarta Sans**, de 400 à 700. `next/font` la télécharge au build et
l'application la sert : aucune requête vers Google à l'exécution (la CSP n'autorise que
`font-src 'self'`). Les codes et NIVOL utilisent la même police avec des chiffres de largeur
égale (`font-mono`).

| Classe         | Taille / interligne | Poids | Interlettrage |
| -------------- | ------------------- | ----- | ------------- |
| `text-display` | 34 / 43             | 700   | −0,025em      |
| `text-figure`  | 34 / 40             | 700   | −0,025em      |
| `text-title`   | 26 / 33             | 700   | −0,025em      |
| `text-section` | 18 / 26             | 700   | −0,025em      |
| `text-body`    | 15 / 22             | 400   |               |
| `text-small`   | 14 / 20             |       |               |
| `text-mono`    | 12,5 / 18           |       |               |

Pas de petites capitales décoratives.

## Motifs et mouvement

- `bg-hatch-accent`, `bg-hatch-ink`, `bg-hatch-track` : hachures avec du noir, parce que les
  verts seuls sont trop pâles sur blanc. Pour les données seulement.
- `animate-grow`, `animate-grow-x`, `hover-lift`, `press`. Tout est neutralisé
  sous `prefers-reduced-motion`.

## Logo

- **Logotype** : « binivole » en tracés SVG (glyphes d'Inter Tight 700), noir, suivi d'un carré
  rouge `#e30613`. Version blanche sur fond noir (`tone="white"`).
- **Icône** : carré noir arrondi, « b » blanc et petit carré rouge.
- **Composant** : `src/components/ui/Logo.tsx`, variantes `full` et `mark`, nom « Binivole »
  (ou `decorative` dans un lien déjà nommé).
- **Fichiers** : `pnpm logo:paths` produit les tracés, `pnpm icons` produit les icônes et
  l'image des e-mails.

## Composants

| Composant                                        | Notes                                                                                                                   |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `Button`                                         | `primary` et `accent` (vert, texte noir), `soft` (vert pâle), `outline` (blanc, filet noir), `ghost` ; `sm`, `md`, `lg` |
| `IconButton`                                     | rond de 44 px, `aria-label` obligatoire                                                                                 |
| `Card`, `CardHeader`, `CardTitle`, `CardContent` | blanc, rayon 24, filet vert, sans ombre                                                                                 |
| `StatCard`                                       | `default` (vert pâle) ou `highlight` (vert) ; icône ou flèche dans une encoche blanche en haut à droite                 |
| `Chip`                                           | étiquette arrondie, toujours avec un texte                                                                              |
| `StatusDot`                                      | point cerné de noir **et** libellé ; statuts dans `src/lib/status.ts`                                                   |
| `SectionTabs`                                    | onglets sur un rail vert pâle, défilement horizontal si la place manque                                                 |
| `Field`, `Input`, `Textarea`, `Select`           | libellé obligatoire, aide et erreur reliées par `aria-describedby`                                                      |
| `PasswordInput`                                  | « Afficher » et « Masquer » ; caché de nouveau à l'envoi, pour les gestionnaires de mots de passe                       |
| `SearchInput`, `Checkbox`                        | champ avec loupe ; case à bord noir, coche noire sur vert                                                               |
| `Dialog`, `DropdownMenu`                         | carte au centre ; sur téléphone, le dialogue monte du bas                                                               |
| `DataTable`, `ScrollRegion`                      | cartes sur téléphone ; un tableau large défile dans la page                                                             |
| `EmptyState`                                     | carte vert pâle, icône dans un rond vert                                                                                |
| `ProgressBar`                                    | remplissage vert cerné de noir, `role="progressbar"`                                                                    |
| `BarChart`, `FlowChart`                          | séries distinguées par le noir et les hachures, avec un résumé ou un tableau lisible                                    |
| `MonthChart`                                     | une colonne par mois, 1 à 4 séries empilées ; `patterns` et `snapshot` (« Graphiques », plus bas)                       |
| `CopyField`, `Toast`, `Avatar`                   | « Copier », confirmation avec « Annuler », initiales sur vert                                                           |

### Fiche d'une personne

- **Bloc** : `Section` (`[ref]/parts.tsx`), une carte avec son titre, nommée pour les lecteurs d'écran.
- **Bloc replié** : titre, une phrase, un lien. Il s'ouvre par l'adresse (`voir=`) et ne charge rien avant.
- **Donnée à la demande** (« Personne à prévenir ») : une phrase dit que la consultation est enregistrée.
  Un seul bouton `soft` devient « Afficher » puis « Masquer », et garde le focus.
- **Journal** : « Sofia Lambert, 14 janvier 2026 » en gras, puis le texte avec ses retours à la ligne.
  « Retirer » demande confirmation, puis le focus revient au titre du journal.
- **Joindre quelqu'un** : `ContactButtons` et `ContactValue`. Le téléphone appelle, l'ordinateur montre la
  valeur en grand. Le pointeur décide, en CSS, jamais la largeur. En tête de fiche, les boutons seuls : ni
  numéro ni adresse écrits à côté, et une phrase dit ce qui manque.

La taille `sm` des boutons fait 44 px avec un texte plus petit. Tout ce qui se clique mesure au
moins 44 × 44 px.

### Graphiques

Un graphique n'est jamais le seul chemin : ses barres sont cachées aux lecteurs d'écran, une phrase les
résume et « Voir les données » déplie le tableau. Un chiffre qui a une liste y mène.

- **`MonthChart`** pour tout ce qui se compte par mois (missions, effectif). `series` : 1 à 4 noms,
  `values` dans le même ordre, `unit` au singulier et au pluriel.
  - `href` sur un mois : son total, dans le tableau, ouvre la liste.
  - `patterns` : un motif par série (`solid`, `green`, `hatched`, `dotted`), par défaut selon la
    position. À donner dès qu'une série peut être montrée seule, pour qu'elle garde le sien.
  - `snapshot` : les valeurs sont un état (personnes présentes), pas un flux. Les mois ne sont alors
    jamais additionnés, et le dernier est « aujourd'hui ».
- **`BarChart`** : avec `href` sur **chaque** barre et `unit`, chaque ligne devient un lien qui dit son
  libellé, sa valeur et son unité ; il n'y a plus ni légende ni tableau. S'il manque un seul `href`, le
  graphique reste sans lien.
- **`FlowChart`** : `arrivalsHref` et `departuresHref`, facultatifs, mettent un lien sur les deux chiffres
  du mois dans le tableau. Un mois à zéro n'a pas de barre.

## Menu

Cinq rubriques, décrites dans un seul fichier, `src/components/layout/sections.ts`. Il range
les pages existantes sous chaque rubrique.

| Rubrique    | Onglets                                |
| ----------- | -------------------------------------- |
| Aujourd'hui | Ma liste, Confiées, Projets            |
| Bénévoles   | Annuaire, Suivi, Compétences, Missions |
| Parcours    | Candidats, Stagiaires                  |
| Formations  | Inscriptions, À inscrire, Référentiel  |
| Chiffres    | Effectifs (`/chiffres`), Activité      |

- Une rubrique ouvre sa première page. Tout compte actif a les mêmes (ADR-074). Si une restriction
  revenait dans la matrice, l'onglet d'une page interdite disparaîtrait, et la rubrique avec lui si elle
  n'en a plus.
- Une rubrique avec une seule page n'affiche pas d'onglets.
- « Parcours » dessine ses onglets elle-même (`ownTabs`) : chacun porte le nombre de personnes.
- Un seul onglet est ouvert : celui dont l'adresse correspond le plus longuement à la page
  (`/benevoles/missions` l'emporte sur `/benevoles`). `also` rattache une autre adresse à un onglet :
  la page d'une date (`/formations/sessions/…`) est sous **Inscriptions**.
- Le titre d'une page de rubrique est le nom de la rubrique ; l'onglet dit le reste. Le titre
  de l'onglet du navigateur garde le nom de la page. Fiches, dates de formation et projets gardent leur
  propre titre.
- `/` rassemble tout ce qui est à faire (`docs/a-faire.md`). Les chiffres sont sur `/chiffres`.
- La pastille d'**Aujourd'hui** est le compteur « En retard » de la page, jamais un autre calcul.
- Titre d'une rangée d'**Aujourd'hui** : `rowTitleClasses`. Un lien de 44 px qui ne prend que la place de son
  texte : l'espace avant la deuxième ligne est le même, que le titre tienne sur une ligne ou deux.

## Coquille

- **Bandeau vert pâle** : logo, menu, puis recherche, cloche et compte en une seule forme
  blanche. La page est une feuille blanche aux coins hauts arrondis.
- **À partir de 1024 px** : le menu est dans le bandeau.
- **Sous 1024 px** : « b. » dans un rond, et un menu flottant en bas. Seule la rubrique ouverte
  montre son mot, à partir de 360 px ; les autres mots restent lus par un lecteur d'écran. Sur
  un écran très bas (zoom à 400 %), le menu ne flotte plus.
- **Compte** : Mon compte, Administration (si au moins une page est permise), Aide, Se
  déconnecter. Sous 1024 px, les panneaux de la cloche et du compte montent du bas.
- **Administration** (`/admin`, `src/app/(app)/admin/adminGroups.ts`) : trois groupes.

| Groupe            | Pages                                                                |
| ----------------- | -------------------------------------------------------------------- |
| Accès et réglages | Comptes ; Alertes, rappels et e-mails ; Paramètres de l'unité locale |
| Données           | Importer le classeur ; Exporter vers Excel ; Purge RGPD              |
| Contrôle          | Journaux ; E-mails (seulement avec `MAIL_DRIVER=log`)                |

- **Pages sans menu** (dossier du candidat) : bandeau avec le logo, puis la feuille blanche.
- **Connexion, lien d'accès, lien de dossier non valable** (`CardShell`) : fond vert pâle uni, une carte
  blanche de 400 px au centre avec le logo, une ligne discrète dessous. Aucune décoration, c'est un choix
  du responsable du projet.
- **Données fictives** : un seul repère, au bord de la feuille, en démonstration seulement.

## Langue

Tutoiement partout : écrans, erreurs, aide, e-mails, dossier du candidat. Phrases courtes, sans
jargon. Les PDF officiels de la Croix-Rouge ne sont pas réécrits.

## Captures

Produites par `pnpm captures` (`scripts/captures/captures.spec.ts`, seed fictif), dans `docs/captures/`.
Une capture n'y est que si un document ou un guide la montre (`src/test/architecture/captures.test.ts`).
Le nom finit par la largeur : 1440 px pour les responsables, 390 px pour le téléphone.

![Aujourd'hui, ordinateur](captures/accueil-topaze-1440.png)

![Aujourd'hui, téléphone](captures/accueil-topaze-390.png)
