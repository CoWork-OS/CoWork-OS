import { describe, expect, it, vi } from "vitest";
import { buildSshArguments, explainSshFailure, remoteScript, runRemote, shellQuote } from "../ssh";

const launch = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("An abandoned reading must never launch a process.");
  }),
);
vi.mock("child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("child_process")>()),
  spawn: launch,
}));

const machine = { id: "m1", name: "Lambda A10", host: "203.0.113.5" };

it("releases a connection cancelled as a project opens and closes, before starting SSH", async () => {
  // Repeat past the connection limit so a leak cannot hide behind an unused slot.
  for (let i = 0; i < 8; i++) {
    const stop = new AbortController();
    const reading = runRemote(machine, "true", { timeoutMs: 1000, signal: stop.signal });
    stop.abort();
    await expect(reading).rejects.toThrow("Cancelled.");
  }
  expect(launch).not.toHaveBeenCalled();
});

describe("ssh arguments", () => {
  it("never prompt, never accept a new key and give the machine no way back", () => {
    const args = buildSshArguments(
      { ...machine, user: "ubuntu", port: 2222, identityFile: "/keys/a.pem" },
      "echo hi",
      null,
    );
    for (const option of [
      "BatchMode=yes",
      "StrictHostKeyChecking=yes",
      "ForwardAgent=no",
      "ClearAllForwardings=yes",
      "PermitLocalCommand=no",
      "IdentitiesOnly=yes",
    ]) {
      expect(args).toContain(option);
    }
    expect(args.slice(-3)).toEqual(["--", "203.0.113.5", "echo hi"]);
    expect(args[args.indexOf("-i") + 1]).toBe("/keys/a.pem");
    expect(args[args.indexOf("-p") + 1]).toBe("2222");
    expect(args[args.indexOf("-l") + 1]).toBe("ubuntu");
  });

  it("use only the key the person trusted, under a name of its own", () => {
    const args = buildSshArguments(machine, "true", "/tmp/known here");
    expect(args).toContain("HostKeyAlias=cowork-gpu-m1");
    expect(args.find((arg) => arg.startsWith("UserKnownHostsFile="))).toContain("known here");
    expect(args.find((arg) => arg.startsWith("GlobalKnownHostsFile="))).toContain("known here");
  });

  it("never open a shared connection, nor use one in place of checking a trusted key", () => {
    expect(buildSshArguments(machine, "true", null)).toContain("ControlMaster=no");
    expect(buildSshArguments(machine, "true", null)).not.toContain("ControlPath=none");
    expect(buildSshArguments(machine, "true", "/tmp/known")).toContain("ControlPath=none");
  });

  it("quote every word, so a value can never become code", () => {
    expect(shellQuote("a'b; rm $X")).toBe(`'a'\\''b; rm $X'`);
    expect(remoteScript("echo $1", ["$(id)"])).toBe("'bash' '-c' 'echo $1' 'cowork' '$(id)'");
  });
});

describe("ssh failures", () => {
  it("say what the person can do", () => {
    expect(
      explainSshFailure(machine, "ubuntu@203.0.113.5: Permission denied (publickey).").message,
    ).toContain("refused the SSH key");
    expect(
      explainSshFailure(machine, "ssh: connect to host 203.0.113.5 port 22: Connection refused")
        .message,
    ).toContain("Check that it is running");
  });

  it("name the machine, not its address, since the agent reads them", () => {
    for (const line of [
      "ssh: connect to host 203.0.113.5 port 22: Connection refused",
      "Connection closed by 203.0.113.5 port 22",
      "Connection to 203.0.113.5 closed by remote host.",
      "kex_exchange_identification: Connection reset by 198.51.100.7 port 22",
    ]) {
      const { message } = explainSshFailure(machine, line);
      expect(message, line).not.toMatch(/\d+\.\d+\.\d+/);
      expect(message, line).toContain(machine.name);
    }
  });

  it("tell a new host key from a changed one", () => {
    const changed = explainSshFailure(
      machine,
      "@@@@\nWARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\n@@@@\nHost key verification failed.",
    );
    expect(changed.hostKeyIssue).toBe("changed");
    expect(changed.message).toContain("did not connect");
    const unknown = explainSshFailure(
      machine,
      "No ED25519 host key is known for 203.0.113.5 and you have requested strict checking.\nHost key verification failed.",
    );
    expect(unknown.hostKeyIssue).toBe("unknown");
  });
});
