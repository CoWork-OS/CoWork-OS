# Cloud GPU machines

CoWork can run heavy work on a GPU machine you rent or own: a path-traced film, a
physics simulation, a training run. It connects over SSH, starts the work, waits
for it without using the model, and copies the result back into your folder.

It works with any provider that gives you a Linux machine and an SSH login, such as
Lambda, and with your own workstation. For a machine you add yourself CoWork needs no
provider account or API key, and never starts it or shuts it down.
[Studio](studio.md#rent-a-machine) can also rent one for you from Lambda, Runpod or
Shadeform, after you see the price and agree to it.

## Add a machine

1. Rent a machine with your provider and note its IP address, user name (often
   `ubuntu`) and the SSH key you chose.
2. Open **Settings > Git & Machines > GPU Machines** and choose **Add machine**.
3. Fill in the form and choose **Save and connect**.
4. If CoWork shows the machine's fingerprint, compare it with the one your provider
   gives and choose **Trust this machine**. A machine you already reach with `ssh` on
   this computer needs no question: CoWork accepts the key in your `known_hosts`.

CoWork then reports the GPUs, free disk and installed tools it found.

| Field | What to enter |
| --- | --- |
| **Name** | How you will refer to the machine, for example "Lambda H100" |
| **Address** | An IP address, a host name, or a name from your SSH config |
| **User name**, **Port** | Empty uses your SSH config, then the defaults |
| **Private key file** | The path of the key. Empty uses your SSH agent or config. CoWork stores the path, never the key |
| **Folder on the machine** | Where task files and job logs go. Empty means the home folder. Choose your provider's persistent disk to keep files after the machine is shut down |
| **Price per hour** | Optional: what the provider charges for the whole machine. CoWork does not look prices up. With a price it estimates what jobs cost; without one it shows no cost anywhere |

The machine needs `bash`, `tar`, `setsid` and `timeout`, which common Linux images
have. A key with a passphrase must be loaded in your SSH agent, because CoWork cannot
ask for it. If the machine presents a new host key, for example after you rented a new
one at the same address, CoWork stops connecting until you trust the new key.

## Use it in a task

Ask for the result and name the machine if you have several:

> Render a five-second extreme macro shot of a dew drop landing on a leaf on my Lambda
> machine. Use two GPUs and bring me the video.

The first time a task needs the machine, CoWork asks you, also in **Full access**, because
the task copies files there and the machine may cost money. **Allow for this task** covers
that task, its sub-agents and that machine, nothing else. A task that cannot ask you is
refused at once and tells you so: scheduled and **Autonomous** tasks, tasks from a channel
and `cowork run`. Start such work as a normal session. CoWork asks once more after you
restart it, or after you change what the task may do, such as its access profile. Choosing
**Always allow** for something else, such as looking at pictures, does not make it ask again.

The agent normally writes the code in your folder, uploads it, tries one small frame,
starts the long work as jobs and downloads the result. For a film with several shots it
can give each sub-agent one shot and its own GPUs.

### Jobs

Work that takes more than a few minutes runs as a job. A job

- keeps running when the connection drops, the computer sleeps or you quit CoWork;
- ends at its time limit, 8 hours unless the agent sets another, 72 at most;
- can be tied to certain GPUs, so several jobs share a machine.

The **GPU jobs** section of the task panel shows each job's state, elapsed time and last
log line. The square button stops a job after a second click. While only jobs are left to
wait for, the task shows as waiting, uses no model calls, and continues within about two
minutes of the end of a job. If CoWork was closed, it continues when you open it again.

### Previews

Ask how the work looks at any time, also while a job runs: the agent brings back a few
frames or a short clip and shows them in the chat. It does the same on its own when that is
worth it: after a good first test frame, partway through a long render, or to hear what you
think before it spends hours on a look. The agent's model sees the frames too, so it can
notice a mistake early. Previews are working copies in `.cowork/tmp/gpu-previews/`, apart
from the files the task delivers.

### Files

CoWork uses `cowork/<task>/` for a task and `cowork/<project>/` for a
[Studio project](studio.md#run-a-job-on-linux). Job logs live in `.cowork/jobs/`. CoWork does not
delete them. One copy can hold up to 20,000 files or 8 GB. An upload leaves out `.git`,
`.cowork` and files that usually hold keys or sign-ins, such as `.env` and `.pem` files.
A download leaves out links and tells the agent which. Studio sends only what changed and
keeps a file that was changed on the machine beside the new one.

## What it costs

You pay your provider for as long as the machine exists, whether or not a job runs.
Download what you need before ending the machine. Its disk is usually erased. Use your provider
for a machine you rented there. For a Studio rental, use **Machines** and check the
[automatic ending plan](studio.md#rent-a-machine). Only films can use a frame-based ending.

## Runpod and Shadeform connectors

Runpod and Shadeform each have an MCP server of their own. With it the agent can work in your
account there: compare prices, read billing, and create, change or delete machines, volumes and
templates. It is separate from the machines above: CoWork OS sets **no budget and no end time** for
what such a connector starts. To rent a machine for a job, use Studio.

Add one under **Settings > Tools & Integrations > MCP Servers > Browse Registry**:

- **Runpod**: install it, then choose **Sign in**.
- **Shadeform**: install it, choose **Configure**, paste your API key, save, and turn the server on.

Reading runs without a question. Every call that can change your account asks, each time: a saved
**Always allow** does not cover the next one. Under **Full access**, which never asks, such a call is
refused. Lambda has no MCP server of its own.

## Safety

- The agent sees machine names, never addresses, user names or key paths.
- Commands on the machine run with the rights of its user and are not sandboxed there.
  Do not add a machine that holds data the agent must not see.
- The workspace must allow network access. Your folder's file rules apply to every copy.
- Bots that work in their own folder cannot use GPU machines.

More in the [security model](security/security-model.md#gpu-machines).

## Tests

`src/electron/gpu-machines/__tests__/`, `src/electron/agent/tools/__tests__/gpu-machine-tools.test.ts`,
`src/electron/agent/tools/__tests__/gpu-preview.test.ts`,
`src/electron/ipc/__tests__/gpu-machine-handlers.test.ts` and
`src/renderer/components/__tests__/gpu-machines-ui.test.ts` cover the behavior described here.
For the connectors: `src/electron/mcp/__tests__/server-cost-policy.test.ts` and
`src/electron/agent/tools/__tests__/registry-gpu-cloud-approval.test.ts`. No test calls a real account.
