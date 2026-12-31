import { describe, expect, it } from "vitest";
import { parseDirectoryQuery } from "@/lib/directoryFilters";
import { proposalMailto, proposalMessage, trainingName, type ProposedDate } from "../proposalText";
import { proposeHref } from "../proposeHref";

const today = new Date("2026-12-31T00:00:00.000Z");
const date = (day: string, extra: Partial<ProposedDate> = {}): ProposedDate => ({
  day,
  lastDay: "",
  startTime: "",
  endTime: "",
  place: "",
  ...extra,
});
const never = { again: false, until: null };
const write = (extra: Partial<Parameters<typeof proposalMessage>[0]> = {}) =>
  proposalMessage({
    name: "ECG",
    needs: [never, never],
    dates: [date("2027-02-07"), date("2027-01-16")],
    answerBy: "",
    author: "Alix Fictive",
    today,
    ...extra,
  });

describe("proposalMessage", () => {
  it("writes the whole message, the dates in order", () => {
    expect(
      write({
        dates: [
          date("2027-02-07", { startTime: "09:30" }),
          date("2027-01-16", { startTime: "09:00", endTime: "17:00", place: " Local (fictif) " }),
        ],
        answerBy: "2027-01-08",
      }),
    ).toEqual({
      subject: "Formation ECG : dates proposées",
      body: `Bonjour à toutes et à tous,

Vous n'avez pas encore la formation ECG. Voici les prochaines dates :
- samedi 16 janvier 2027, de 9 h à 17 h, lieu : Local (fictif)
- dimanche 7 février 2027, à partir de 9 h 30

Répondez à ce message avec la ou les dates qui vous conviennent, avant le 8 janvier 2027.

Merci pour votre engagement,
Alix Fictive
Croix-Rouge de Versailles`,
    });
  });

  it("one person, one course of two days", () => {
    const { subject, body } = write({
      needs: [never],
      dates: [date("2027-01-16", { lastDay: "2027-01-17", endTime: "18:00" })],
    });
    expect(subject).toBe("Formation ECG : date proposée");
    expect(body).toMatch(/^Bonjour,\n/);
    expect(body).toContain("- du samedi 16 au dimanche 17 janvier 2027, jusqu'à 18 h");
    expect(body).toContain("dire si cette date vous convient.");
  });

  it("says why: to do again, before when, or some of each", () => {
    const again = (until: string | null) => ({ again: true, until });
    const why = (...needs: { again: boolean; until: string | null }[]) => write({ needs }).body;
    expect(why(again("2027-03-01"), again("2027-03-01"))).toContain(
      "Votre formation ECG est à refaire avant le 1er mars 2027.",
    );
    expect(why(again("2027-03-01"), again(null))).toContain("Votre formation ECG est à refaire.");
    expect(why(again(null), never)).toContain("elle est à faire, ou à refaire.");
  });

  it("does not say « Formation » twice", () => {
    expect(trainingName("Formation continue")).toBe("Formation continue");
    expect(trainingName("ECG")).toBe("Formation ECG");
  });
});

describe("proposalMailto", () => {
  const message = { subject: "Dates & lieux", body: "Bonjour,\nà bientôt" };

  it("puts everybody in blind copy", () => {
    const { href, withPeople } = proposalMailto(["a+b@exemple.test", "c@exemple.test"], message);
    expect(withPeople).toBe(true);
    expect(href).toBe(
      "mailto:?bcc=a%2Bb%40exemple.test,c%40exemple.test&subject=Dates%20%26%20lieux&body=Bonjour%2C%0D%0A%C3%A0%20bient%C3%B4t",
    );
  });

  it("leaves the addresses out when the link would be too long", () => {
    const many = Array.from({ length: 90 }, (_, i) => `personne.${String(i)}@exemple.test`);
    const { href, withPeople } = proposalMailto(many, message);
    expect(withPeople).toBe(false);
    expect(href).not.toContain("exemple.test");
  });
});

it("the address keeps the search of the directory", () => {
  expect(proposeHref("ECG")).toBe("/formations/proposer?formation=ECG");
  expect(proposeHref("ECG", parseDirectoryQuery({ sans: "ECG", statut: "ACTIVE" }))).toBe(
    "/formations/proposer?formation=ECG&annuaire=1&statut=ACTIVE&sans=ECG",
  );
});
