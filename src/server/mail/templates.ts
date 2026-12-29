/**
 * The e-mail of a dossier link: the first name, the link, a plain text signed
 * by the local unit. **No other personal data.**
 */
export function dossierLinkMail(input: {
  firstName: string;
  url: string;
  ulName: string;
  expiresAt: Date;
}): { subject: string; text: string; html: string } {
  const until = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(input.expiresAt);
  const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);
  const subject = `${input.ulName} : ton dossier bénévole`;
  const text = [
    `Bonjour ${input.firstName},`,
    "",
    "Merci pour ton engagement. Pour compléter ton dossier bénévole, ouvre ce lien personnel :",
    input.url,
    "",
    `Le lien est valable jusqu'au ${until}. Tu peux remplir le dossier en plusieurs fois.`,
    "Ne transfère pas ce message : le lien ouvre ton dossier.",
    "",
    input.ulName,
    "Croix-Rouge française",
  ].join("\n");
  const html = `<p>Bonjour ${escape(input.firstName)},</p>
<p>Merci pour ton engagement. Pour compléter ton dossier bénévole, ouvre ce lien personnel :</p>
<p><a href="${escape(input.url)}">Compléter mon dossier</a></p>
<p>Le lien est valable jusqu'au ${until}. Tu peux remplir le dossier en plusieurs fois.<br>Ne transfère pas ce message : le lien ouvre ton dossier.</p>
<p>${escape(input.ulName)}<br>Croix-Rouge française</p>`;
  return { subject, text, html };
}

/**
 * The e-mail of the final documents, from the `FINAL_MAIL_TEXT` setting:
 * `{prenom}`, `{pieces}` (one line per attachment) and `{ul}` are replaced.
 */
export function finalDocumentsMail(input: {
  template: string;
  firstName: string;
  ulName: string;
  attachments: string[];
}): { subject: string; text: string; html: string } {
  const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);
  const pieces = input.attachments.map((a) => `- ${a}`).join("\n");
  const text = input.template
    .replaceAll("{prenom}", input.firstName)
    .replaceAll("{ul}", input.ulName)
    .replaceAll("{pieces}", pieces);
  const html = text
    .split(/\n{2,}/)
    .map((p) => `<p>${escape(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
  return { subject: `${input.ulName} : ton dossier de bénévole est complet`, text, html };
}

/** Invitation or new-password link of a responsible account (ADR-070). */
export function accessLinkMail(input: {
  name: string;
  url: string;
  ulName: string;
  purpose: "INVITE" | "RESET";
  expiresAt: Date;
}): { subject: string; text: string; html: string } {
  const until = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(input.expiresAt);
  const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);
  const invite = input.purpose === "INVITE";
  const subject = invite
    ? `${input.ulName} : ton accès à Binivole`
    : `${input.ulName} : nouveau mot de passe Binivole`;
  const intro = invite
    ? "On t'a ouvert un accès à Binivole. Pour choisir ton identifiant et ton mot de passe, ouvre ce lien personnel :"
    : "Pour choisir un nouveau mot de passe Binivole, ouvre ce lien personnel :";
  const text = [
    `Bonjour ${input.name},`,
    "",
    intro,
    input.url,
    "",
    `Le lien ne sert qu'une fois et reste valable jusqu'au ${until}.`,
    "Ne transfère pas ce message. Si tu n'attendais pas ce lien, ignore-le et préviens un responsable.",
    "",
    input.ulName,
    "Croix-Rouge française",
  ].join("\n");
  const html = `<p>Bonjour ${escape(input.name)},</p>
<p>${escape(intro)}</p>
<p><a href="${escape(input.url)}">${invite ? "Activer mon accès" : "Choisir un nouveau mot de passe"}</a></p>
<p>Le lien ne sert qu'une fois et reste valable jusqu'au ${escape(until)}.<br>Ne transfère pas ce message. Si tu n'attendais pas ce lien, ignore-le et préviens un responsable.</p>
<p>${escape(input.ulName)}<br>Croix-Rouge française</p>`;
  return { subject, text, html };
}
