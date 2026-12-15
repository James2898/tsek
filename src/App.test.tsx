import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "@/App";

describe("App", () => {
  it("renders the Tsek Grade heading and ready state", () => {
    render(<App />);

    expect(
      screen.getByRole("heading", { name: /tsek grade/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("data-ready", "true");
  });
});
