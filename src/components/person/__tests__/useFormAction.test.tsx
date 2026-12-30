import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as Navigation from "next/navigation";
import { notFound, redirect } from "next/navigation";
import { Component, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ActionResult } from "@/server/actions/defineAction";
import { FormMessage, useFormAction } from "../useFormAction";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof Navigation>()),
  useRouter: () => ({ refresh }),
}));

type Call = () => Promise<ActionResult<null>>;
const LOST = "Connexion perdue. On ne sait pas si c'est enregistré. Vérifie avant de recommencer.";

function Form({ call, lost }: { call: Call; lost?: string }) {
  const [text, setText] = useState("");
  const { pending, feedback, run } = useFormAction<null>();
  return (
    <>
      <input
        aria-label="Texte"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
        }}
      />
      <button
        disabled={pending}
        onClick={() => {
          run(call, { success: "Enregistré.", ...(lost && { lost }) });
        }}
      >
        Enregistrer
      </button>
      <FormMessage feedback={feedback} />
    </>
  );
}

/** Stands for the boundaries of Next, which follow a redirect or show the 404. */
class Boundary extends Component<{ children: React.ReactNode }, { digest?: string }> {
  override state: { digest?: string } = {};
  static getDerivedStateFromError(error: { digest?: string }) {
    return { digest: error.digest ?? "none" };
  }
  override render() {
    return this.state.digest ? <p>digest {this.state.digest}</p> : this.props.children;
  }
}

const submit = () => userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("a lost network keeps the form and its values, and can be tried again", async () => {
  const call = vi.fn<Call>().mockRejectedValueOnce(new TypeError("Failed to fetch"));
  call.mockResolvedValue({ ok: true, data: null });
  render(<Form call={call} />);
  await userEvent.type(screen.getByLabelText("Texte"), "Bonjour");
  await submit();
  expect(await screen.findByRole("alert")).toHaveTextContent(LOST);
  expect(screen.getByLabelText("Texte")).toHaveValue("Bonjour");
  expect(refresh).not.toHaveBeenCalled();
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  });
  await submit();
  expect(await screen.findByRole("status")).toHaveTextContent("Enregistré.");
});

it("a form can say it in its own words", async () => {
  render(<Form call={() => Promise.reject(new TypeError("x"))} lost="Réessaie." />);
  await submit();
  expect(await screen.findByRole("alert")).toHaveTextContent("Réessaie.");
});

it.each([
  ["a server error", "An error occurred in the Server Components render."],
  ["a page older than the server", "Failed to find Server Action."],
])("%s says to reload, not that the network is lost", async (_, message) => {
  render(<Form call={() => Promise.reject(new Error(message))} lost="Réessaie." />);
  await userEvent.type(screen.getByLabelText("Texte"), "Bonjour");
  await submit();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Une erreur est survenue. On ne sait pas si c'est enregistré. Recharge la page et vérifie.",
  );
  expect(screen.getByLabelText("Texte")).toHaveValue("Bonjour");
});

it("an answer cut on the way is a lost network", async () => {
  render(<Form call={() => Promise.reject(new Error("Connection closed."))} />);
  await submit();
  expect(await screen.findByRole("alert")).toHaveTextContent(LOST);
});

it.each([
  ["redirect", () => redirect("/connexion"), /digest NEXT_REDIRECT.*\/connexion/],
  ["not found", () => notFound(), /digest NEXT_HTTP_ERROR_FALLBACK;404/],
] as const)("a %s of Next goes through", async (_, leave, digest) => {
  render(
    <Boundary>
      {/* eslint-disable-next-line @typescript-eslint/require-await -- throws like a Server Action */}
      <Form call={async () => leave()} />
    </Boundary>,
  );
  await submit();
  expect(await screen.findByText(digest)).toBeVisible();
});
