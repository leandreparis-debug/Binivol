import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button, buttonVariantClasses, type ButtonVariant } from "@/components/ui/Button";

describe("Button", () => {
  it.each(Object.keys(buttonVariantClasses) as ButtonVariant[])(
    "renders the %s variant",
    (variant) => {
      render(<Button variant={variant}>Action</Button>);
      const button = screen.getByRole("button", { name: "Action" });
      expect(button).toHaveClass("rounded-control");
      for (const cls of buttonVariantClasses[variant].split(" ")) {
        expect(button).toHaveClass(cls);
      }
    },
  );

  it.each(["primary", "accent"] as const)(
    "%s: black on the action green, 46 px pill",
    (variant) => {
      render(<Button variant={variant}>Valider</Button>);
      const button = screen.getByRole("button", { name: "Valider" });
      expect(button).toHaveClass("bg-action", "text-ink", "h-[46px]", "font-semibold", "press");
      expect(button).toHaveClass("hover:bg-action-hover");
    },
  );

  it("wraps a label wider than its container on a phone", () => {
    render(<Button>Ajouter une compétence annexe</Button>);
    expect(screen.getByRole("button")).toHaveClass(
      "max-sm:max-w-full",
      "max-sm:h-auto",
      "max-sm:min-h-[46px]",
      "max-sm:whitespace-normal",
    );
  });

  it("small buttons keep a 44 px target", () => {
    render(<Button size="sm">Rouvrir</Button>);
    expect(screen.getByRole("button")).toHaveClass("h-11");
  });

  it("defaults to type=button", () => {
    render(<Button>Action</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "button");
  });

  it("is disabled and aria-busy while loading", () => {
    render(<Button loading>Enregistrer</Button>);
    const button = screen.getByRole("button", { name: "Enregistrer" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.querySelector("svg")).not.toBeNull();
  });

  it("renders left and right icons", () => {
    render(
      <Button leftIcon={<span data-testid="left" />} rightIcon={<span data-testid="right" />}>
        Texte
      </Button>,
    );
    expect(screen.getByTestId("left")).toBeInTheDocument();
    expect(screen.getByTestId("right")).toBeInTheDocument();
  });

  it("renders the child element with asChild", () => {
    render(
      <Button asChild variant="accent">
        <a href="https://exemple.test/aide">Voir les bénévoles</a>
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Voir les bénévoles" });
    expect(link.tagName).toBe("A");
    expect(link).toHaveClass("bg-action", "text-ink", "hover:bg-action-hover");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
