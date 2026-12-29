# Refonte Binivole, lot 1 : aspect, nom et menu. Plan de développement

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Donner à toute l'application son nouveau nom, son nouvel aspect, son menu à cinq rubriques et le tutoiement, sans changer les règles, les droits ni les données.

**Architecture:** L'aspect passe par les jetons de `globals.css` et les composants de `src/components/ui/`, donc toutes les pages changent d'un coup. Le menu est décrit dans un seul fichier, `sections.ts`, qui range les pages existantes sous les cinq rubriques. Les adresses ne bougent pas dans ce lot : chaque rubrique changera les siennes quand elle sera refaite.

**Tech Stack:** Next.js 15, React 19, TypeScript strict, Tailwind v4, Radix, Vitest, Playwright + axe, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-29-refonte-binivol-design.md` (sections 2, 7, 8 « Pages », 9). Maquettes : `docs/maquettes/`, dont `MenuOrdi`, `AujOrdi`, `AujListe`, `MenuCompte`, `MenuAdmin`, `DosJoindre` (`.dc.html`, lisibles comme du HTML).

## Résumé pour la relecture

| Tâche | Ce que vous verrez                                                 |
| ----- | ------------------------------------------------------------------ |
| 1     | Le logo « binivole. » avec point rouge, et le nom partout          |
| 2     | Les nouvelles couleurs et la nouvelle police                       |
| 3     | Boutons, champs, cartes, onglets et compteurs du nouveau style     |
| 4     | Le classement des pages sous les cinq rubriques (invisible seul)   |
| 5     | Le nouveau bandeau, le menu flottant et la page Administration     |
| 6     | Les pages rangées à leur place, avec Chiffres séparé d'Aujourd'hui |
| 7     | Le tutoiement partout, textes relus                                |
| 8     | Contrôle complet, captures et documentation                        |

**Pas encore dans ce lot :** les droits identiques pour tous (lot 2) ; les missions, les stagiaires et les nouveaux écrans (lots suivants). D'ici là, un onglet sans page n'est pas affiché, et une rubrique interdite à un profil reste masquée pour lui.

## Global Constraints

- Dépôt : `/Users/leandreparis/Binivol-sigcode`, branche de départ `feat/signature-sans-code`. Travailler dans un nouveau worktree, branche `feat/refonte-lot-1` (skill `superpowers:using-git-worktrees`). Ne jamais modifier le worktree de départ.
- Aucun changement de schéma, de migration, de politique d'accès (`src/server/policy/`) ni d'adresse existante. Seules adresses nouvelles : `/chiffres` et `/admin`.
- Nom affiché : `Binivole`. Restent `binivol` : dépôt, `package.json`, base, `binivol_share`, URL, cookies, clés d'import, noms de fichiers d'images, migrations.
- Couleurs exactes : `#78d2aa` action et choisi, `#d6f2e5` bandeau, cartes et boutons secondaires, `#f8cbc0` retard et erreur, `#fff787` bientôt, `#e9e5ff` et `#bee8f9` repères d'icône, `#e30613` point du logo et bord d'un champ en erreur, `#000000` texte, `#ffffff` fond.
- Jamais de texte blanc sur `#78d2aa` (contraste 1,81). Noir sur ces couleurs : 11,6 au minimum, sauf sur `#e30613` (4,3), qui ne porte que du blanc (4,88).
- Police : Plus Jakarta Sans, 400 à 700, par `next/font` (auto-hébergée, la CSP n'autorise que `'self'`).
- Bord des champs : noir fin, pas vert. Cibles d'au moins 44 px, champs à 16 px, focus visible, `prefers-reduced-motion` respecté.
- Un état a toujours un mot, jamais la seule couleur.
- Textes en français, tutoiement, phrases courtes ; pas de petites capitales décoratives, pas de « → » ni de « · » dans ce que ce lot écrit ou réécrit. Les « · » des autres pages partiront avec leur rubrique.
- Uniquement des données fictives. Aucun secret lu, affiché ou commité (`.env`).
- `pnpm verify` avant chaque commit ; commits conventionnels en anglais. Ne pas pousser ni déployer sans l'accord du responsable du projet.
- Tests existants adaptés, jamais supprimés sans remplacement.
- Skills : `superpowers:test-driven-development` pour chaque tâche ; `apple-design` et `frontend-design` aux tâches 3 et 5 ; `design:ux-copy` à la tâche 7 ; `design:accessibility-review` et `superpowers:verification-before-completion` à la tâche 8.

## Review Focus

1. **Écran étroit ou zoom à 400 % (320 px)** : le menu bas de cinq entrées tient sans défilement horizontal ; le libellé de l'entrée active se masque sous 360 px mais reste lu par un lecteur d'écran. (Tâche 5)
2. **Profil qui n'a pas accès à la première page d'une rubrique** : la rubrique ouvre sa première page permise, jamais une page interdite. (Tâche 4)
3. **Page à cheval sur deux rubriques** (`/candidats/suivi`, `/formations/matrice`) : une seule rubrique allumée, la bonne. (Tâche 4)
4. **Variable `NEXT_PUBLIC_APP_NAME=Binivol` déjà enregistrée sur le serveur** : elle l'emporterait sur le nouveau nom ; l'ancienne valeur exacte doit être lue comme « Binivole ». (Tâche 1)
5. **Brouillon de dossier contenant un choix retiré** : il s'ouvre et s'enregistre encore. (Tâche 7)

## Fichiers

| Fichier                                                                      | Rôle                                                        |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `src/app/globals.css`, `src/app/layout.tsx`                                  | jetons, police                                              |
| `src/components/brand/*`, `scripts/generate-{logo-paths,icons}.ts`           | logo et icônes                                              |
| `src/components/ui/*`                                                        | composants                                                  |
| `src/components/layout/sections.ts` (nouveau)                                | les cinq rubriques, leurs pages, leur première page permise |
| `src/components/layout/SectionNav.tsx` (nouveau)                             | onglets de la rubrique ouverte                              |
| `src/components/layout/MainNav.tsx` (nouveau)                                | menu du bandeau, ordinateur                                 |
| `src/components/layout/HeaderTools.tsx` (nouveau)                            | recherche, cloche, compte en forme continue                 |
| `src/components/layout/{AppShell,TopBar,BottomNav,UserMenu,BellMenu}.tsx`    | coquille                                                    |
| `src/components/layout/{SideNav.tsx,navigation.ts,activePath.ts}`            | supprimés ou réduits (tâche 5)                              |
| `src/app/(app)/chiffres/page.tsx`, `src/app/(app)/admin/page.tsx` (nouveaux) | Chiffres, Administration                                    |
| `src/test/uiTexts.ts`, `src/test/__tests__/tutoiement.test.ts` (nouveaux)    | recherche du vouvoiement                                    |

## Préparation

- [ ] Créer le worktree, `pnpm install`, copier `.env` du worktree de départ sans l'afficher.
- [ ] Vérifier que la base en ligne ne contient que des données fictives, comme l'écrit `docs/mise-en-service.md` : **le demander au responsable du projet**, ne pas interroger la base hébergée.
- [ ] Démarrer Docker Desktop (arrêté au moment d'écrire ce plan), puis la base locale (`docker compose up -d` pour le seul service PostgreSQL), `pnpm db:deploy`, `pnpm db:seed:demo`. Ne jamais supprimer un volume existant.
- [ ] Point de départ : `pnpm verify` puis `pnpm test:e2e`. Noter les échecs déjà présents avant de toucher au code.
- [ ] Copier la spec et ce plan dans `docs/superpowers/` du worktree et commiter : `docs: add redesign spec and lot 1 plan`.

---

### Task 1: Nom et logo

**Files:**

- Modify: `scripts/generate-logo-paths.ts`, `scripts/generate-icons.ts` (commentaires), `src/components/brand/logoGeometry.ts`, `src/components/ui/Logo.tsx`, `src/lib/env.ts`, `src/app/manifest.ts`, `src/app/layout.tsx`, `.env.example`, `docker-compose.yml`
- Regenerate: `src/components/brand/logoPaths.ts`, `src/app/icon.svg`, `src/app/apple-icon.png`, `public/icons/*`, `public/brand/binivol-email.png`
- Modify: tous les textes affichés contenant « Binivol » (recherche à l'étape 5)
- Test: `src/components/ui/__tests__/Logo.test.tsx`, `src/lib/__tests__/env.test.ts`

**Interfaces:**

- Produces: `LOGO_INK = "#000000"`, `LOGO_RED = "#E30613"` (remplace `LOGO_BLUE`), `wordmarkShape(tone)`, `markShape()` et `<Logo>` inchangés de signature.

- [ ] **Step 1: Adapter les tests**

```ts
// Logo.test.tsx
expect(screen.getByRole("img", { name: "Binivole" })).toBeInTheDocument();
expect(WORDMARK.maxX).toBeCloseTo(321.79, 1); // « binivol » : 268.05
expect(wordmarkShape().square).toMatchObject({ size: 22, y: -22, fill: "#E30613" });
expect(wordmarkShape().glyphs.fill).toBe("#000000");
expect(markShape().background).toEqual({ size: 48, radius: 8, fill: "#000000" });
// « never a red cross » : un seul rect rouge, carré, et aucun autre tracé rouge
const svg = shapeToSvg(wordmarkShape(), 200);
expect(svg.match(/#E30613/g)).toHaveLength(1);
expect(svg).toMatch(/<rect[^>]*width="22" height="22" fill="#E30613"/);

// env.test.ts
expect(parseEnv({}).NEXT_PUBLIC_APP_NAME).toBe("Binivole");
expect(parseEnv({ NEXT_PUBLIC_APP_NAME: "Binivol" }).NEXT_PUBLIC_APP_NAME).toBe("Binivole");
expect(parseEnv({ NEXT_PUBLIC_APP_NAME: "Binivol test" }).NEXT_PUBLIC_APP_NAME).toBe(
  "Binivol test",
);
```

- [ ] **Step 2: Lancer** `pnpm vitest run --project unit Logo env`. Attendu : échec sur le nom et les couleurs.
- [ ] **Step 3: Régénérer le tracé.** Dans le script, `word("binivole", TRACKING)`. La police n'est pas dans le dépôt : utiliser Inter Tight 700 déjà téléchargée par Next (un des `.next/static/media/*.woff2` du worktree de départ ; `fontkit` lit le woff2, le bon fichier donne `fullName` « Inter Tight Bold » et contient le « e »), sinon la télécharger depuis Google Fonts. Lancer `pnpm logo:paths <fichier>`. Contrôle : le début du tracé est identique à l'ancien, seul un « e » s'ajoute.
- [ ] **Step 4: Couleurs et icônes.** Remplacer `LOGO_BLUE` par `LOGO_RED`, passer `LOGO_INK` à `#000000`, `aria-label` à « Binivole », puis `pnpm icons`. Regarder les cinq fichiers produits.
- [ ] **Step 5: Renommer les textes affichés.** `grep -rnE "\bBinivol\b" src prisma/seed scripts docs/guides`. Changer écrans, e-mails, manifeste, producteur et texte des preuves PDF, guides. Laisser les commentaires de migrations, `binivol_share` et les noms techniques. `titleTemplate` devient `%s, Binivole`. Dans `env.ts`, l'ancienne valeur exacte « Binivol » est convertie en « Binivole ».
- [ ] **Step 6: Lancer** `pnpm verify`. Attendu : tout passe, y compris les tests d'e-mails et de PDF adaptés au nouveau nom. Si un test compare un modèle PDF officiel par SHA-256, il ne doit **pas** changer.
- [ ] **Step 7: Commit** `feat(brand): rename the product Binivole and redraw the logo`

---

### Task 2: Couleurs et police

**Files:**

- Modify: `src/app/globals.css`, `src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/(app)/design/_sections/tokens.ts`
- Test: `src/lib/__tests__/contrast.test.ts`, `src/lib/__tests__/colourUsage.test.ts` (nouveau)

**Interfaces:**

- Produces: les classes Tailwind `bg-action`, `bg-action-hover`, `bg-band`, `bg-lilac`, `bg-sky`, en plus des classes existantes, dont les valeurs changent.

Valeurs de `:root` :

| Jeton                                                    | Valeur    | Jeton                                      | Valeur                |
| -------------------------------------------------------- | --------- | ------------------------------------------ | --------------------- |
| `--canvas`, `--surface`                                  | `#ffffff` | `--action` (nouveau)                       | `#78d2aa`             |
| `--band` (nouveau), `--veil`, `--line`                   | `#d6f2e5` | `--action-hover` (nouveau)                 | `#66c79b`             |
| `--ink`, `--ink-2`, `--muted`                            | `#000000` | `--lilac` / `--sky` (nouveaux)             | `#e9e5ff` / `#bee8f9` |
| `--accent`, `--ok`                                       | `#78d2aa` | `--accent-2`, `--accent-soft`, `--ok-soft` | `#d6f2e5`             |
| `--accent-ink`, `--ok-ink`, `--warn-ink`, `--danger-ink` | `#000000` | `--warn`, `--warn-soft`                    | `#fff787`             |
| `--danger`                                               | `#e30613` | `--danger-soft`                            | `#f8cbc0`             |

Rayons : `card` 24, `panel` 28, `inner` 16, `field` 16, `sheet` (nouveau) 32. Titres : `display` 34/43, `figure` 34/40, `title` 26/33, `section` 18/26, tous en 700 et −0,025em. Texte : `body` 15/22, `small` 14/20.

- [ ] **Step 1: Écrire les tests**

```ts
// contrast.test.ts : remplacer la liste
(["ink on action", T.ink, T.action],
  ["ink on band", T.ink, T.band],
  ["ink on danger-soft", T.ink, T.dangerSoft],
  ["ink on warn-soft", T.ink, T.warnSoft],
  ["ink on lilac", T.ink, T.lilac],
  ["ink on sky", T.ink, T.sky],
  ["white on danger", T.white, T.danger]);
// ≥ 4.5 pour tous ; et la raison de la règle :
expect(contrast("#ffffff", T.action)).toBeLessThan(4.5);
// bord des champs et anneau de focus : ≥ 3
expect(contrast(T.ink, T.surface)).toBeGreaterThanOrEqual(3);

// colourUsage.test.ts : lit src/**/*.tsx et src/lib/*.ts, hors tests et generated
it("no accent-coloured text: too pale on white"); // aucun /\btext-(accent|ok|warn)\b(?!-)/
it("no white text on a pale background"); // aucune chaîne de classes avec text-white et bg-(accent|action|ok|warn)\b(?!-)
it("no upper-case eyebrow"); // aucun « eyebrow » en classe
```

- [ ] **Step 2: Lancer** `pnpm vitest run --project unit contrast colourUsage`. Attendu : échec.
- [ ] **Step 3: Écrire les jetons.** Retirer l'utilitaire `eyebrow`. `focus-ring` devient un anneau `ink` de 2 px décalé de 2 px. Les hachures gardent leur rôle (données seulement) : `accent` sur `accent-2`.
- [ ] **Step 4: Police.** `Plus_Jakarta_Sans({ subsets: ["latin", "latin-ext"], variable: "--font-jakarta", display: "swap" })` remplace Inter, Inter Tight et Geist Mono. `--font-sans`, `--font-display` et `--font-mono` y pointent toutes ; `font-mono` ajoute `tabular-nums` pour garder les NIVOL alignés. `themeColor` et le manifeste passent à `#d6f2e5`.
- [ ] **Step 5: Corriger les pages signalées** par `colourUsage` : texte en `text-ink`, fond pâle avec texte noir. Ne rien changer d'autre dans ces pages.
- [ ] **Step 6: Lancer** `pnpm verify`. Attendu : passe. Ouvrir `/design` et une fiche pour voir qu'aucun texte n'a disparu.
- [ ] **Step 7: Commit** `feat(design): switch tokens to the light green charter and Plus Jakarta Sans`

---

### Task 3: Composants de base

**Files:**

- Modify: `src/components/ui/{Button,IconButton,Card,Field,Checkbox,Chip,StatCard,SectionTabs,Dialog,DropdownMenu,Avatar,Toast,DataTable,ProgressBar,BarChart,HatchedBarChart,FlowChart,DotMatrix}.tsx`, `src/components/person/TabNav.tsx`, `src/components/layout/PageHeader.tsx`, `src/components/dossier/fields.tsx`
- Modify: les pages qui utilisent encore `bg-ink` pour un élément choisi, et les 4 `variant="dark"`
- Test: les tests existants de `src/components/ui/__tests__/`, plus `Dialog.test.tsx` (nouveau)

**Interfaces:**

- Consumes: classes de la tâche 2.
- Produces: `StatCard` : `variant?: "default" | "highlight"` (le `dark` disparaît, ses usages passent à `default`) et `iconTone?: "salmon" | "yellow" | "lilac" | "sky" | "green"` (défaut `lilac`). `PageHeader` : `eyebrow` devient `overline`, même type, sans capitales. Les autres signatures ne changent pas.

Règles visuelles (mesures des maquettes) :

| Composant                           | Aspect                                                                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button `primary`, `accent`          | `bg-action text-ink`, 46 px, pilule, graisse 600                                                                                                    |
| Button `soft` / `outline` / `ghost` | `bg-band` / blanc à bord noir / transparent                                                                                                         |
| Field                               | hauteur 48, rayon 16, bord noir 1 px ; erreur : bord `danger` 2 px et message `bg-danger-soft text-ink`                                             |
| Card                                | fond blanc, bord intérieur `line` 1,5 px, rayon 24, sans ombre ni animation d'entrée                                                                |
| StatCard                            | fond `band` (choisi : `action`), icône de 44 px nichée dans l'angle, encoche blanche de 52 px à raccords arrondis de 14 px                          |
| SectionTabs, TabNav                 | rail `band` de rayon 26, onglet choisi en blanc, 44 px                                                                                              |
| Chip                                | texte noir ; fond selon le ton : `band`, `lilac`, `action`, `warn-soft`, `danger-soft`, `ink` (texte blanc)                                         |
| Dialog                              | ordinateur : carte centrée de rayon 28 ; sous 640 px : feuille collée en bas, rayon haut 32, défilement interne, `pb-[env(safe-area-inset-bottom)]` |

`bg-ink` reste pour : `Toast`, voile du `Dialog`, `Chip` ton `ink`, icône du logo, barres de graphiques.

- [ ] **Step 1: Adapter et écrire les tests**

```tsx
expect(screen.getByRole("button", { name: "Valider" })).toHaveClass("bg-action", "text-ink");
expect(getByLabelText("Nom")).toHaveClass("border-ink");
expect(getByLabelText("Nom", invalid)).toHaveClass("aria-invalid:border-danger");
// SectionTabs et TabNav : un seul aria-current="page", classe bg-surface, rail bg-band
// StatCard : avec icon, [data-testid="corner"] présent et aria-hidden ; sans icon, absent
// StatCard : iconTone="salmon" donne bg-danger-soft
// Dialog : contenu plus haut que l'écran → la zone de contenu porte overflow-y-auto et max-h-[90dvh]
```

- [ ] **Step 2: Lancer** `pnpm vitest run --project unit src/components`. Attendu : échec.
- [ ] **Step 3: Modifier les composants** selon le tableau. L'encoche de `StatCard` est faite de trois `span` décoratifs, comme dans `AujListe.dc.html`. Un bouton se contracte à l'appui (utilitaire `press` existant), sauf en animation réduite.
- [ ] **Step 4: Reprendre les usages directs** : `grep -rln "bg-ink" src/app src/lib` ; un élément choisi passe en `bg-action text-ink`, une case cochée aussi.
- [ ] **Step 5: Mettre à jour `/design`** : la page montre chaque composant et les nouveaux jetons.
- [ ] **Step 6: Lancer** `pnpm verify`. Attendu : passe.
- [ ] **Step 7: Commit** `feat(ui): restyle base components`

---

### Task 4: Les cinq rubriques

**Files:**

- Create: `src/components/layout/sections.ts`
- Test: `src/components/layout/__tests__/sections.test.ts`

**Interfaces:**

- Produces:

```ts
export type SectionKey = "aujourdhui" | "benevoles" | "parcours" | "formations" | "chiffres";
/** "alerts" : accès donné par canSeeAlerts(actor), qui combine plusieurs actions. */
export type SectionAccess = PolicyAction | "alerts" | null;
export interface SectionPage {
  href: string;
  label: string;
  access: SectionAccess;
  exact?: boolean;
}
export interface Section {
  key: SectionKey;
  label: string;
  pages: readonly SectionPage[];
  prefixes?: readonly string[];
}
export interface AllowedSection {
  key: SectionKey;
  label: string;
  href: string;
  pages: { href: string; label: string; exact?: boolean }[];
}
export const SECTIONS: readonly Section[];
/** Sérialisable : passée du serveur aux composants client. Rubrique sans page permise : absente. */
export function allowedSections(
  allows: (access: Exclude<SectionAccess, null>) => boolean,
): AllowedSection[];
/** Préfixe le plus long, limité à un segment entier ; "/" exact ; null hors rubrique. */
export function sectionOf(pathname: string): SectionKey | null;
```

Contenu de ce lot (les noms définitifs viendront avec chaque rubrique) :

| Rubrique    | Pages                                                                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aujourd'hui | En bref `/` (exact), Ma liste `/a-faire` (exact), Confiées `/a-faire/confiees`, Projets `/a-faire/projets`, Rappels `/rappels`, Alertes `/alertes`                          |
| Bénévoles   | Annuaire `/benevoles`, Suivi `/candidats/suivi`, Compétences `/formations/matrice`, Trouver `/formations/trouver`                                                           |
| Parcours    | Candidats `/candidats` (exact)                                                                                                                                              |
| Formations  | Inscriptions `/formations/sessions`, Saisie de groupe `/formations/saisie`, À inscrire `/formations/attente`, Référentiel `/formations/referentiel` ; préfixe `/formations` |
| Chiffres    | Effectifs `/chiffres`                                                                                                                                                       |

Accès, relevés dans les `requirePageAccess` actuels :

| Pages                                                                     | `access`                                      |
| ------------------------------------------------------------------------- | --------------------------------------------- |
| `/`, `/chiffres`                                                          | `null`                                        |
| `/a-faire`, `/a-faire/confiees`, `/a-faire/projets`                       | `todo.read`                                   |
| `/rappels` ; `/alertes`                                                   | `notification.readOwn` ; `"alerts"`           |
| `/benevoles` ; `/candidats/suivi`                                         | `person.directory.read` ; `followUp.manage`   |
| `/formations/matrice`, `/formations/trouver`                              | `training.read`                               |
| `/candidats`                                                              | `candidacy.manage`                            |
| `/formations/sessions`, `/saisie`, `/attente` ; `/formations/referentiel` | `trainingSession.manage` ; `reference.manage` |

- [ ] **Step 1: Écrire les tests**

```ts
it.each([
  ["/", "aujourdhui"],
  ["/a-faire/projets/42", "aujourdhui"],
  ["/alertes", "aujourdhui"],
  ["/benevoles/AB12", "benevoles"],
  ["/candidats/suivi", "benevoles"],
  ["/formations/matrice", "benevoles"],
  ["/candidats", "parcours"],
  ["/formations", "formations"],
  ["/formations/sessions/7", "formations"],
  ["/chiffres", "chiffres"],
  ["/admin/comptes", null],
  ["/moi", null],
  ["/benevoles-x", null],
])("%s → %s", (path, key) => expect(sectionOf(path)).toBe(key));

it("opens the first allowed page of a section"); // avec reference.manage seul : Formations ouvre /formations/referentiel
it("hides a section without any allowed page"); // sans candidacy.manage : pas de « Parcours » ; training.read seul : pas de « Formations »
it("shows five sections to TOPAZE, in order"); // Aujourd'hui, Bénévoles, Parcours, Formations, Chiffres
it("every page exists"); // chaque href a un page.tsx sous src/app/(app)
```

- [ ] **Step 2: Lancer** `pnpm vitest run --project unit sections`. Attendu : échec, module absent.
- [ ] **Step 3: Écrire `sections.ts`.** « every page exists » échoue pour `/chiffres` jusqu'à la tâche 6 : créer dès maintenant `src/app/(app)/chiffres/page.tsx` avec son seul titre et `requireActor()`.
- [ ] **Step 4: Lancer** `pnpm verify`. Attendu : passe.
- [ ] **Step 5: Commit** `feat(nav): describe the five sections in one place`

---

### Task 5: Bandeau, menus et Administration

**Files:**

- Create: `src/components/layout/{MainNav,HeaderTools,SectionNav}.tsx`, `src/app/(app)/admin/page.tsx`
- Modify: `src/components/layout/{AppShell,TopBar,BottomNav,UserMenu,BellMenu,types}.tsx|ts`, `src/app/(app)/layout.tsx`
- Delete: `src/components/layout/SideNav.tsx`, `navigation.ts` (`badgeLabel` passe dans `sections.ts`) ; `activePath.ts` garde `isActivePath` sans les alias
- Test: `src/components/layout/__tests__/{MainNav,BottomNav,UserMenu,SectionNav}.test.tsx`, `e2e/{navigation,layout}.spec.ts`

**Interfaces:**

- Consumes: `AllowedSection`, `sectionOf` (tâche 4).
- Produces: `ShellProps { user: { name: string; email: string; canAdmin: boolean }; sections: AllowedSection[]; unreadNotifications: number; badges?: Partial<Record<SectionKey, number>>; canSearch: boolean }` et `<SectionNav sections={AllowedSection[]} />`, qui n'affiche rien si la rubrique n'a qu'une page ou si l'adresse est hors rubrique. `AppShell` la place en haut du contenu.

Mise en page :

- **Bandeau** `bg-band`, contenu de 1360 px au plus, non collant. Ordinateur (≥ 1024 px) : logo de 26 px, menu en pilule blanche (entrées de 46 px, icône et mot, choisi en `bg-action`), outils à droite. En dessous : icône « b. » ronde blanche de 44 px et outils.
- **Outils** : recherche, cloche et compte de 44 px reliés par des raccords concaves (tracés dans `MenuOrdi`, 288 px, et `AujListe`, 236 px). Sur ordinateur la recherche reste un vrai champ `name="q"` envoyé à `/benevoles` ; sur téléphone c'est un lien vers `/benevoles`. Sans droit à l'annuaire, la recherche et son raccord disparaissent.
- **Contenu** sur une feuille blanche, rayon haut 40 (32 sur téléphone).
- **Menu bas** sous 1024 px : pilule blanche flottante à 18 px du bord plus `safe-area-inset-bottom`, entrées de 46 px, mot visible pour la seule entrée active. Le contenu garde 100 px de marge basse.
- **Compteurs** : tâches urgentes sur Aujourd'hui, relances en retard sur Parcours, en `bg-danger-soft text-ink`, avec le texte lu existant.
- **Compte** : nom, « Responsable », puis Mon compte, Administration (si `canAdmin`), Aide, Se déconnecter. Les huit liens d'administration partent dans `/admin`.
- **`/admin`** : trois groupes, chaque ligne affichée seulement si l'action existante le permet ; aucune ligne permise : `forbidden()`.
  - Accès et réglages : Comptes ; Alertes, rappels et e-mails (`/admin/reglages`) ; Paramètres de l'unité locale.
  - Données : Importer le classeur ; Exporter vers Excel ; Purge RGPD.
  - Contrôle : Journaux ; E-mails envoyés (mode journal seulement, comme aujourd'hui).

- [ ] **Step 1: Écrire les tests**

```tsx
// MainNav, chemin /candidats/suivi : seul « Bénévoles » porte aria-current="page"
// BottomNav : 5 liens nommés même quand le mot est masqué ; l'actif porte aria-current
// BottomNav : compteur 3 sur Parcours → nom « Parcours, 3 relances en retard »
// UserMenu : canAdmin=false → pas de lien « Administration »
// SectionNav : /candidats → rien ; /rappels → 6 liens, « Rappels » actif ; /moi → rien
```

`e2e/navigation.spec.ts` : cinq rubriques, une seule active, titre visible ; menu bas à 5 liens sous 1024 px ; Administration ouvre `/admin` puis Comptes. `e2e/layout.spec.ts` : ajouter 320 × 640 aux tailles, `/chiffres` et `/admin` aux pages, et vérifier qu'à 320 px tous les liens du menu bas sont dans l'écran.

- [ ] **Step 2: Lancer** `pnpm vitest run --project unit src/components/layout`. Attendu : échec.
- [ ] **Step 3: Écrire les composants** et brancher `src/app/(app)/layout.tsx` sur `allowedSections((a) => (a === "alerts" ? canSeeAlerts(actor) : canSome(actor, a)))`.
- [ ] **Step 4: Écrire `/admin`** et supprimer les anciens fichiers.
- [ ] **Step 5: Reprendre les mises en page sans menu** : connexion, accès, dossier du candidat et mode sur place prennent le bandeau vert, le logo de 24 px et la feuille blanche. Pied de page public : « Croix-Rouge française, unité locale de Versailles ».
- [ ] **Step 6: Lancer** `pnpm verify`, puis `pnpm test:e2e navigation layout a11y`. Attendu : passe.
- [ ] **Step 7: Commit** `feat(shell): green header, floating menu and administration page`

---

### Task 6: Pages rangées à leur place

**Files:**

- Modify: `src/app/(app)/page.tsx`, `src/app/(app)/chiffres/page.tsx`, `src/app/(app)/DlusDashboard.tsx` (déplacé dans `chiffres/`, avec `DashboardBlocks.tsx`), `src/app/(app)/a-faire/layout.tsx`, `src/app/(app)/rappels/page.tsx`, `src/app/(app)/alertes/page.tsx`
- Move: `formations/{sessions,saisie,attente,referentiel,page.tsx,layout.tsx}` sous `formations/(inscriptions)/`, `formations/{matrice,trouver}` sous `formations/(competences)/` avec leur propre `layout.tsx` (les adresses ne changent pas)
- Delete: `TodoTabs.tsx`, `RemindersNav.tsx`, `navItems.ts`, `FormationsNav.tsx` (remplacés par `SectionNav`)
- Test: `e2e/{home,formations,a-faire,alertes,tableaux,dlus}.spec.ts`

**Interfaces:**

- Consumes: `SectionNav` affichée par `AppShell`.
- Produces: `/chiffres?periode=…`, qui remplace `/?periode=…`.

Titres (`h1`) : la rubrique et non plus la page, l'onglet disant le reste : « Aujourd'hui », « Bénévoles », « Parcours », « Formations », « Chiffres ». `metadata.title` garde le nom de la page (« Rappels »), pour les onglets du navigateur. Les fiches, sessions et projets gardent leur propre titre.

- [ ] **Step 1: Adapter les tests e2e**

```ts
// home : h1 « Aujourd'hui », la date du jour, « Derniers rappels », tâches ; plus de graphique
// chiffres (dlus.spec) : le tableau de bord et ses liens de période restent sur /chiffres
await page.goto("/?periode=annee"); // valeur existante d'ARRIVAL_PERIODS
await expect(page).toHaveURL(/\/chiffres\?periode=annee$/);
// chiffres, compte sans aucun bloc : message « Aucun chiffre à afficher », pas de page vide
// formations/matrice : h1 « Bénévoles », onglet « Compétences » actif
```

- [ ] **Step 2: Lancer** `pnpm test:e2e home dlus formations`. Attendu : échec.
- [ ] **Step 3: Déplacer.** `/` garde tâches, rappels et alertes ; `DlusDashboard` et `DashboardBlocks` vont dans `/chiffres` avec leurs appels de services inchangés ; `/` avec `periode` redirige vers `/chiffres`. Retirer les barres d'onglets locales. Une seule carte `highlight` par écran.
- [ ] **Step 4: Chercher les liens cassés** : `grep -rnE '"/\?periode|formations/FormationsNav|TodoTabs|RemindersNav' src`. Attendu : aucun résultat.
- [ ] **Step 5: Lancer** `pnpm verify`, puis `pnpm test:e2e`. Attendu : passe. Les liens des e-mails (`/candidats?relance=1`, `/alertes?regle=…`, `/benevoles/<ref>?onglet=…`) répondent toujours.
- [ ] **Step 6: Commit** `feat(nav): move existing pages under the five sections`

---

### Task 7: Tutoiement et textes

**Files:**

- Create: `src/test/uiTexts.ts`, `src/test/__tests__/tutoiement.test.ts`
- Modify: environ 75 fichiers signalés par le test (les plus gros : `DossierForm.tsx`, `mail/templates.ts`, `steps.tsx`, `prisma/seed/index.ts`, `dossierSchema.ts`), `src/lib/dossierForms.ts`, `prisma/seed/referenceData.ts`
- Test: les tests unitaires et e2e qui citent ces textes

**Interfaces:**

- Produces: `collectUiTexts(files: string[]): { file: string; line: number; text: string }[]`, qui lit chaînes, gabarits et textes JSX avec l'API du compilateur TypeScript, sans les commentaires ni les imports.

- [ ] **Step 1: Écrire les tests**

```ts
const VOUS = /\b(vous|votre|vos)\b|\b\p{L}{2,}ez\b/iu;
const NOT_VERBS = /^(chez|assez|nez|rendez-vous)$/i; // « rendez-vous » est retiré du texte avant le test
it("collects strings, templates and JSX text, not comments"); // exemple court en mémoire, 3 textes trouvés sur 4
it("never says « vous » to a user"); // src, prisma/seed, docs/guides ; hors tests et generated
it("keeps official wording only where it is official"); // chaque entrée de OFFICIAL_TEXTS existe encore
it("does not offer or name the removed activity"); // aucun texte ne contient « action sociale » ni « solidarité »
it("still parses a draft holding a removed activity"); // dossierDraftSchema accepte l'ancienne valeur
```

`OFFICIAL_TEXTS` liste, avec sa raison, chaque phrase reprise mot pour mot d'un document officiel de la Croix-Rouge. Rien d'autre n'y entre.

- [ ] **Step 2: Lancer** `pnpm vitest run --project unit tutoiement`. Attendu : échec, avec la liste des textes à reprendre. Elle sert de liste de travail.
- [ ] **Step 3: Réécrire.** Tutoiement réel, pas un remplacement de mots : verbes, possessifs et accords relus. Exemples fixés :

| Avant                                                             | Après                                                     |
| ----------------------------------------------------------------- | --------------------------------------------------------- |
| Vous n'avez pas accès à cette page                                | Tu n'as pas accès à cette page                            |
| Cochez au moins un champ à reporter.                              | Coche au moins un champ à reporter.                       |
| Votre liste, ce que vous avez confié, et les projets de l'équipe. | Ta liste, ce que tu as confié et les projets de l'équipe. |
| {UL} : votre accès à Binivol                                      | {UL} : ton accès à Binivole                               |

Le représentant légal d'un mineur est tutoyé lui aussi (« partout »). Une phrase qui parle du candidat au responsable garde la troisième personne.

- [ ] **Step 4: Retirer l'activité** de `ACTIVITY_OPTIONS` et de l'exemple du seed ; le libellé du TCAS devient « Module du tronc commun », code `TCAS` inchangé. Vérifier que `db:seed:base` met à jour un libellé existant ; sinon, le signaler avant de déployer.
- [ ] **Step 5: Lancer** `pnpm verify`, `pnpm test:db`, `pnpm test:e2e`. Attendu : passe. Les SHA-256 des modèles PDF n'ont pas changé.
- [ ] **Step 6: Commit** `feat(copy): address every user with « tu »`

---

### Task 8: Contrôle et documentation

**Files:**

- Modify: `CLAUDE.md` (produit, direction artistique), `docs/design-system.md`, `docs/decisions.md` (ADR-073 : nom, aspect, menu ; remplace ADR-065 et ADR-066), `docs/guides/*.md`, `docs/audit-accessibilite.md`
- Regenerate: `docs/captures/` par `pnpm captures`

- [ ] **Step 1: Contrôle automatique.** `pnpm verify`, `pnpm test:db`, `pnpm test:e2e` (axe compris), `pnpm build`. Garder les résultats exacts ; comparer aux échecs notés au départ.
- [ ] **Step 2: Contrôle à l'œil** à 1440, 1024, 768, 390 et 320 px : connexion, Aujourd'hui, annuaire, fiche, candidats, inscriptions, compétences, chiffres, administration, dossier du candidat (une étape, une erreur, la signature). Côte à côte avec les maquettes pour le bandeau, le menu, les boutons, les cartes et les champs.
- [ ] **Step 3: Clavier, zoom et animation** : tout le menu au clavier, focus visible sur blanc et sur vert, zoom à 400 %, animations réduites.
- [ ] **Step 4: Guides.** Remplacer les anciens noms de menu (Accueil, À faire, Rappels, Candidats) par le nouveau chemin, et vérifier que l'aide s'affiche.
- [ ] **Step 5: Documentation et ADR**, dont l'écart voulu avec les maquettes : le bord noir des champs.
- [ ] **Step 6: Commit** `docs: document the new design and menu`, puis relecture de toute la branche (`superpowers:requesting-code-review`).
- [ ] **Step 7: Montrer** les captures au responsable du projet et demander avant de pousser, d'ouvrir une demande de fusion ou de mettre en ligne. Sur le serveur, rappeler que `NEXT_PUBLIC_APP_NAME` peut être retirée.

**Retour arrière :** aucun changement de base ; revenir à la version précédente du site suffit. Seul le libellé du TCAS, réécrit par le seed, resterait.
