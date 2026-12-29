import {
  Building2,
  Download,
  Eraser,
  FileSpreadsheet,
  Mail,
  ScrollText,
  SlidersHorizontal,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { PolicyAction } from "@/lib/actions";
import { canSome } from "@/server/policy/can";
import type { Actor } from "@/server/policy/types";

interface AdminPage {
  href: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  /** The action checked by the page itself. */
  access: PolicyAction;
  /** Sent e-mails are kept only when the mail driver is `log`. */
  logDriverOnly?: true;
}

interface AdminGroup {
  title: string;
  pages: readonly AdminPage[];
}

/** The lines of /admin. The account menu links there when at least one is allowed. */
export const ADMIN_GROUPS: readonly AdminGroup[] = [
  {
    title: "Accès et réglages",
    pages: [
      {
        href: "/admin/comptes",
        label: "Comptes",
        hint: "Qui se connecte, avec quelles fonctions",
        icon: Users,
        access: "user.manage",
      },
      {
        href: "/admin/reglages",
        label: "Alertes, rappels et e-mails",
        hint: "Ce qui part tout seul",
        icon: SlidersHorizontal,
        access: "setting.manage",
      },
      {
        href: "/admin/parametres",
        label: "Paramètres de l'unité locale",
        hint: "Informations utilisées dans les documents",
        icon: Building2,
        access: "setting.manage",
      },
    ],
  },
  {
    title: "Données",
    pages: [
      {
        href: "/admin/import",
        label: "Importer le classeur",
        icon: FileSpreadsheet,
        access: "import.run",
      },
      {
        href: "/admin/exports",
        label: "Exporter vers Excel",
        icon: Download,
        access: "person.export",
      },
      {
        href: "/admin/purge",
        label: "Purge RGPD",
        hint: "Suppression définitive",
        icon: Eraser,
        access: "person.purge",
      },
    ],
  },
  {
    title: "Contrôle",
    pages: [
      {
        href: "/admin/journaux",
        label: "Journaux",
        hint: "Qui a fait quoi",
        icon: ScrollText,
        access: "audit.read",
      },
      {
        href: "/admin/courriels",
        label: "E-mails envoyés",
        icon: Mail,
        access: "mail.log.read",
        logDriverOnly: true,
      },
    ],
  },
];

/** The groups with their allowed lines; empty when the actor has no line at all. */
export function adminGroups(
  actor: Pick<Actor, "profiles">,
  mailDriver: "log" | "smtp",
): AdminGroup[] {
  return ADMIN_GROUPS.map(({ title, pages }) => ({
    title,
    pages: pages.filter(
      (page) => canSome(actor, page.access) && (!page.logDriverOnly || mailDriver === "log"),
    ),
  })).filter((group) => group.pages.length > 0);
}
