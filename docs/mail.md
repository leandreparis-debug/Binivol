# E-mails (`MailService`)

Binivol n'envoie des e-mails que par `MailService` (`src/server/mail/`), jamais par un SDK
d'hébergeur (ADR-041). Aujourd'hui, un seul message existe : le lien du dossier en ligne
(`dossierLinkMail`, `templates.ts`), qui ne contient que le prénom, le lien, sa date de fin et
le nom de l'unité locale.

## Pilotes

`MAIL_DRIVER` choisit le pilote, `log` par défaut.

| Pilote | Usage                               | Comportement                                                           |
| ------ | ----------------------------------- | ---------------------------------------------------------------------- |
| `log`  | développement, tests, démo hébergée | rien ne part : le message est écrit dans `outbound_mails`, **chiffré** |
| `smtp` | test réel (Brevo), puis VPS         | envoi SMTP par Nodemailer ; TLS direct sur le port 465, STARTTLS sinon |

### Pilote `log` et `/admin/courriels`

- Chaque message devient une ligne `outbound_mails` : destinataire, objet, date, auteur, et le
  corps chiffré en AES-256-GCM (`sealed.ts`, clé dérivée d'`AUTH_SECRET`). Un lien de dossier
  n'est donc jamais stocké en clair, même dans ce journal.
- Tout responsable lit ces messages dans le menu du compte, **Administration**, **E-mails**
  (`/admin/courriels`, action `mail.log.read`). La page déchiffre pour l'affichage. Chaque
  ouverture écrit une ligne dans `access_logs` (contexte `courriels:<n> messages`).
- **Les liens personnels sont masqués** (« lien masqué ») : un lien de dossier, d'invitation ou de
  nouveau mot de passe porte un jeton, qui permettrait d'agir au nom de quelqu'un d'autre. Pour
  transmettre un lien, copie-le au moment où tu le crées. En mode démonstration
  (`AUTH_DEMO_LOGIN`), ils restent affichés et cliquables : les tests e2e s'en servent.
- **Aucun écran ne dit « envoyé »** pour un message seulement consigné : pas de bouton « Envoyer par
  e-mail » pour le lien du dossier, « E-mail non envoyé » pour les documents signés, et « Aucun
  e-mail n'est parti » pour le récapitulatif Urgence.
- Avec `MAIL_DRIVER=smtp`, la page n'affiche rien et la ligne de l'administration disparaît.
- Si `AUTH_SECRET` change, les messages déjà consignés ne se déchiffrent plus (« contenu
  illisible ») : c'est un outil de test, pas un historique.

### Pilote `smtp`

| Variable        | Rôle                                         | Exemple (Brevo, test)               |
| --------------- | -------------------------------------------- | ----------------------------------- |
| `MAIL_DRIVER`   | `smtp`                                       | `smtp`                              |
| `SMTP_HOST`     | serveur SMTP (obligatoire)                   | `smtp-relay.brevo.com`              |
| `SMTP_PORT`     | port (587 par défaut : STARTTLS ; 465 : TLS) | `587`                               |
| `SMTP_USER`     | identifiant SMTP                             | identifiant du compte Brevo         |
| `SMTP_PASSWORD` | clé SMTP                                     | saisie dans Vercel, jamais ailleurs |
| `SMTP_FROM`     | expéditeur (obligatoire)                     | `Binivole <no-reply@exemple.org>`   |

Sur le VPS, les mêmes variables `SMTP_*` pointent vers le relais choisi. Les secrets se saisissent
directement dans Vercel ou sur le serveur : jamais dans un message, un commit ou un journal.

## Erreurs

Un SMTP en panne (connexion refusée, délai de 10 s dépassé, identifiants refusés) lève
`MailUnavailableError`. DIAMANT voit « L'e-mail n'a pas pu être envoyé pour le moment. Le lien reste valable : copie-le pour le transmettre. »
dans la boîte de dialogue ; **le lien reste valable** et peut être copié. L'envoi réussi est
journalisé (`DossierLink`, champ `sentByMail`, pilote utilisé), sans le contenu.

## E-mails automatiques (étape 12)

Tous passent par `MailService` ; textes dans `src/server/mail/automatedTexts.ts`
(tutoiement, **jamais l'âge**, pas de tiret cadratin, aucune donnée sensible). Chacun porte une
clé de dédoublonnage (`automated_messages`) : jamais envoyé deux fois ; un échec est conservé
(type, date, erreur générique) et visible dans `/admin/reglages`, et ne défait jamais ce qui a
été enregistré avant. Un message seulement consigné (`log`) ou sans destinataire est noté `SKIPPED`,
jamais `SENT`, et la tâche quotidienne ne le compte pas. Il n'est pas renvoyé au passage à `smtp` :
personne ne reçoit de vieux messages. Les lignes `SENT` écrites avant le lot 10 avec `log` restent
telles quelles, aucun écran ne les montre.

| E-mail                       | Quand                                                                                                                                                                                | Destinataires                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Récapitulatif des alertes    | `DIGEST_FREQUENCY` : le 1er du mois (défaut), le lundi, ou jamais                                                                                                                    | chaque responsable, ses alertes « Pour moi » ; rien s'il n'en a pas |
| Prévenance du pôle Urgence   | une session `URGENCE_NOTIFY_CODES` (TCAU) validée ou inscrite, **un e-mail par saisie de groupe**, après la transaction                                                              | `URGENCE_NOTIFY_RECIPIENTS` (vide : rien ne part)                   |
| Récapitulatif TCAU           | bouton sur `/formations`                                                                                                                                                             | idem                                                                |
| Anniversaire, engagement     | **désactivés par défaut** (`GREETING_EMAILS_ENABLED`) ; 29/02 fêté le 28 ; un seul message par jour et par personne ; case « Ne pas recevoir les messages d'anniversaire » respectée | la personne, depuis `SMTP_FROM`                                     |
| Relance de dossier non signé | règle `DOSSIER_UNSIGNED` (5 j) ; **sans le lien** (le jeton n'est jamais stocké) : invite à demander un nouveau lien                                                                 | le candidat                                                         |

Sur la démo hébergée (`MAIL_DRIVER=log`), tout est consigné dans `/admin/courriels` au lieu de
partir.
