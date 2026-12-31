import { describe, expect, it } from "vitest";
import {
  capitalized,
  hostNames,
  hostWords,
  itemName,
  itemPlace,
  onSameHost,
  repositoryKey,
} from "../code-host";

describe("code-host wording helpers", () => {
  it("returns GitHub words for missing host, null, undefined, and GitLab words for gitlab", () => {
    const github = {
      name: "GitHub",
      item: "pull request",
      mark: "#",
      cli: "gh",
      signIn: "gh auth login",
    };
    const gitlab = {
      name: "GitLab",
      item: "merge request",
      mark: "!",
      cli: "glab",
      signIn: "glab auth login --hostname gitlab.com",
    };

    expect(hostWords({})).toEqual(github);
    expect(hostWords(null)).toEqual(github);
    expect(hostWords(undefined)).toEqual(github);
    expect(hostWords({ host: "gitlab" })).toEqual(gitlab);
  });

  it("copies only the host in onSameHost", () => {
    expect(onSameHost({})).toEqual({});
    expect(onSameHost({ host: "gitlab" })).toEqual({ host: "gitlab" });
  });

  it("capitalizes the first character", () => {
    expect(capitalized("pull request")).toBe("Pull request");
    expect(capitalized("merge request")).toBe("Merge request");
    expect(capitalized("")).toBe("");
  });

  it("formats itemName for GitHub, missing host, and GitLab", () => {
    expect(itemName({ number: 12 })).toBe("Pull request #12");
    expect(itemName({ host: undefined, number: 12 })).toBe("Pull request #12");
    expect(itemName({ host: "gitlab", number: 12 })).toBe("Merge request !12");
  });

  it("formats itemPlace for GitHub, missing host, and GitLab", () => {
    expect(itemPlace({ owner: "octocat", repo: "hello", number: 12 })).toBe(
      "octocat/hello #12",
    );
    expect(
      itemPlace({ host: undefined, owner: "octocat", repo: "hello", number: 12 }),
    ).toBe("octocat/hello #12");
    expect(
      itemPlace({ host: "gitlab", owner: "group", repo: "project", number: 12 }),
    ).toBe("group/project !12");
  });

  it("builds case-insensitive repositoryKey and keeps the same name on two hosts apart", () => {
    const ghUpper = repositoryKey({ owner: "Acme", repo: "App" });
    const ghLower = repositoryKey({ owner: "acme", repo: "app" });
    const glUpper = repositoryKey({ host: "gitlab", owner: "Acme", repo: "App" });
    const glLower = repositoryKey({ host: "gitlab", owner: "acme", repo: "app" });

    expect(ghUpper).toBe("acme/app");
    expect(ghLower).toBe(ghUpper);
    expect(glUpper).toBe("gitlab:acme/app");
    expect(glLower).toBe(glUpper);
    expect(glUpper).not.toBe(ghUpper);
  });

  it("formats hostNames for no projects, one host, and both hosts", () => {
    expect(hostNames([])).toBe("GitHub");
    expect(hostNames([{}])).toBe("GitHub");
    expect(hostNames([{ host: "gitlab" }])).toBe("GitLab");
    expect(hostNames([{ host: "gitlab" }, {}])).toBe("GitHub and GitLab");
    expect(hostNames([{}, { host: "gitlab" }, {}])).toBe("GitHub and GitLab");
  });
});
