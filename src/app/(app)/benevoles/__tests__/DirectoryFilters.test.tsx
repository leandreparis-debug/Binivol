import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDirectoryQuery } from "@/lib/directoryFilters";
import { DEFAULT_INDICATORS } from "@/lib/indicators";
import { DirectoryFilters, type DirectoryFiltersProps } from "../DirectoryFilters";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

beforeEach(() => {
  replace.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

function ui(params: Record<string, string> = {}, props: Partial<DirectoryFiltersProps> = {}) {
  return (
    <DirectoryFilters
      query={parseDirectoryQuery(params)}
      total={12}
      shortcuts={{ tous: 48, recycler: 6, secouristes: 21, corriger: 4 }}
      skills={[{ code: "PSE", label: "Premiers secours en équipe" }]}
      names={{ CHEF_PAPS: "Chef de PAPS" }}
      indicators={DEFAULT_INDICATORS}
      canSeeArchived
      emails={{ emails: ["anne@exemple.test"], without: 11 }}
      canExport
      {...props}
    >
      <p>La liste</p>
    </DirectoryFilters>
  );
}
const button = (name: string) => screen.getByRole("button", { name });
const advance = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const address = () => replace.mock.lastCall?.[0] as string;

describe("DirectoryFilters", () => {
  it("shows the shortcuts with their totals, one pressed at a time", async () => {
    const user = userEvent.setup();
    render(ui({ q: "anne", raccourci: "recycler" }));
    const shortcuts = within(screen.getByRole("group", { name: "Accès rapides" }));
    expect(shortcuts.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Tous 48",
      "À recycler 6",
      "Secouristes 21",
      "Fiche à corriger 4",
    ]);
    expect(button("À recycler 6")).toHaveAttribute("aria-pressed", "true");
    await user.click(button("Secouristes 21"));
    expect(address()).toBe("/benevoles?q=anne&raccourci=secouristes");
    await user.click(button("Tous 48"));
    expect(address()).toBe("/benevoles?q=anne");
  });

  it("says the filters in chips, and removes one", async () => {
    const user = userEvent.setup();
    render(ui({ avec: "PSE", sans: "ECG,OPR", sansMode: "aucune" }));
    expect(button("Retirer : Sans ECG ni OPR")).toHaveTextContent("Sans ECG ni OPR");
    await user.click(button("Retirer : Avec PSE"));
    expect(address()).toBe("/benevoles?sans=ECG,OPR&sansMode=aucune");
    expect(button("Filtres 2")).toHaveFocus();
  });

  it("reads « ou » by default, and names the skills in words", () => {
    render(ui({ sans: "ECG,CHEF_PAPS" }));
    expect(button("Retirer : Sans ECG ou Chef de PAPS")).toBeVisible();
  });

  it("keeps a removable chip for the filters without a control", () => {
    render(ui({ perimetre: "LASER", echeance: "proche", indicateur: "SECOURISTES" }));
    for (const label of ["Périmètre LASER", "Échéance proche", "Secouristes"])
      expect(button(`Retirer : ${label}`)).toBeVisible();
  });

  it("waits for the end of the typing", () => {
    vi.useFakeTimers();
    render(ui({ avec: "PSE" }));
    const field = screen.getByRole("searchbox", { name: "Chercher un nom ou un NIVOL" });
    fireEvent.change(field, { target: { value: "an" } });
    advance(200);
    fireEvent.change(field, { target: { value: "anne " } });
    advance(299);
    expect(replace).not.toHaveBeenCalled();
    advance(1);
    expect(replace).toHaveBeenCalledOnce();
    expect(address()).toBe("/benevoles?q=anne&avec=PSE");
    expect(field).toHaveValue("anne ");
  });

  it("a filter chosen while the typing waits keeps both", () => {
    vi.useFakeTimers();
    render(ui());
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "anne" } });
    fireEvent.click(button("À recycler 6"));
    expect(address()).toBe("/benevoles?q=anne&raccourci=recycler");
    advance(1000);
    expect(address()).toBe("/benevoles?q=anne&raccourci=recycler");
  });

  it("the field follows the address when the search is erased elsewhere", () => {
    const { rerender } = render(ui({ q: "anne" }));
    expect(screen.getByRole("searchbox")).toHaveValue("anne");
    rerender(ui());
    expect(screen.getByRole("searchbox")).toHaveValue("");
  });

  it("sorts by name or by last mission", async () => {
    const user = userEvent.setup();
    render(ui());
    const sort = within(screen.getByRole("group", { name: "Trier par" }));
    expect(sort.getByRole("button", { name: "Nom" })).toHaveAttribute("aria-pressed", "true");
    await user.click(sort.getByRole("button", { name: "Dernière mission" }));
    expect(address()).toBe("/benevoles?tri=mission");
  });

  it("exports the whole result with its filters", () => {
    render(ui({ avec: "PSE", raccourci: "recycler" }));
    for (const link of screen.getAllByRole("link", { name: "Exporter la liste (CSV)" }))
      expect(link).toHaveAttribute("href", "/api/exports/annuaire?avec=PSE&raccourci=recycler");
  });

  it("says when only the first e-mails are copied", () => {
    const emails = Array.from({ length: 500 }, (_, i) => `p${String(i)}@exemple.test`);
    const { rerender } = render(ui({}, { total: 620, emails: { emails, without: 20 } }));
    expect(
      screen.getAllByText("Seuls les 500 premiers e-mails sont copiés.").length,
    ).toBeGreaterThan(0);
    rerender(ui({}, { total: 520, emails: { emails, without: 20 } }));
    expect(screen.queryByText(/Seuls les/)).toBeNull();
  });

  it("nobody: no sort, no copy, no export", () => {
    render(ui({ q: "zzz" }, { total: 0, emails: { emails: [], without: 0 } }));
    expect(screen.getByText("0 bénévole")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Trier par" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copier les e-mails" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Exporter/ })).toBeNull();
  });
});
