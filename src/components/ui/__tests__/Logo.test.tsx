import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { markShape, shapeToSvg, wordmarkShape } from "@/components/brand/logoGeometry";
import { WORDMARK } from "@/components/brand/logoPaths";
import { Logo } from "../Logo";

describe("Logo « Point »", () => {
  it("is named Binivole, or hidden when decorative", () => {
    const { rerender } = render(<Logo />);
    expect(screen.getByRole("img", { name: "Binivole" })).toBeInTheDocument();
    rerender(<Logo decorative />);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("wordmark: black glyphs « binivole » and a red square on the baseline, 0.22 em, 0.07 em away", () => {
    const shape = wordmarkShape();
    expect(WORDMARK.maxX).toBeCloseTo(321.79, 1); // « binivol »: 268.05
    expect(shape.glyphs.fill).toBe("#000000");
    expect(shape.square).toMatchObject({ size: 22, y: -22, fill: "#E30613" });
    expect(wordmarkShape("white").glyphs.fill).toBe("#FFFFFF");
  });

  it("mark: 48 black square, radius 8, white b, red square inside the icon", () => {
    const shape = markShape();
    expect(shape.background).toEqual({ size: 48, radius: 8, fill: "#000000" });
    expect(shape.glyphs.fill).toBe("#FFFFFF");
    expect(shape.square.fill).toBe("#E30613");
    expect(shape.square.x + shape.square.size).toBeLessThan(48);
    expect(shapeToSvg(shape, 64)).toMatch(
      /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="64" height="64"/,
    );
  });

  it("never a red cross: the only red is one square", () => {
    const svg = shapeToSvg(wordmarkShape(), 200);
    expect(svg.match(/#E30613/g)).toHaveLength(1);
    expect(svg).toMatch(/<rect[^>]*width="22" height="22" fill="#E30613"/);
  });
});
