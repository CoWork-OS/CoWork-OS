import { describe, expect, it } from "vitest";

import { describeMissingEditArguments } from "../edit-tools";

describe("describeMissingEditArguments", () => {
  it("accepts a complete call", () => {
    expect(
      describeMissingEditArguments({
        file_path: "a.c",
        old_string: "one",
        new_string: "two",
      }),
    ).toBeNull();
  });

  it("names the parameter a misspelled key left missing", () => {
    const message = describeMissingEditArguments({
      file_path: "portfolio_optimized.c",
      old_string: "#include <math.h>\n",
      "#new_string": "",
    });

    expect(message).toContain("new_string");
    expect(message).toContain('"#new_string"');
    expect(message).not.toContain("file_path,");
  });

  it("names every missing parameter", () => {
    const message = describeMissingEditArguments({});

    expect(message).toContain("file_path");
    expect(message).toContain("old_string");
    expect(message).toContain("new_string");
    expect(message).toContain("no arguments");
  });

  it("rejects a non-text value", () => {
    expect(
      describeMissingEditArguments({ file_path: "a.c", old_string: "one", new_string: 2 }),
    ).toContain("new_string");
  });

  it("survives a call with no object at all", () => {
    expect(describeMissingEditArguments(undefined)).toContain("file_path");
  });
});
