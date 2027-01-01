import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ViewedCount } from "../ViewedToggle";

it("says all is viewed only when every changed file is listed", () => {
  const text = (viewed: number, partial?: boolean) =>
    renderToStaticMarkup(<ViewedCount viewed={viewed} total={3} partial={partial} />).replace(
      /<[^>]+>/g,
      "",
    );
  expect(text(0)).toBe("");
  expect(text(2)).toBe("2 of 3 viewed");
  expect(text(3)).toBe("All viewed");
  expect(text(3, true)).toBe("3 of 3 viewed, more not shown");
});
