# Cloud GPU machines

CoWork can run heavy work on a GPU machine you rent or own: a path-traced film, a
physics simulation, a training run. It connects over SSH, starts the work, waits
for it without using the model, and copies the result back into your folder.

It works with any provider that gives you a Linux machine and an SSH login, such as
Lambda, and with your own workstation. For a machine you add yourself CoWork needs no
provider account or API key, and never starts it or shuts it down.
CoWork OS can also rent one from Lambda, Runpod or Shadeform with your own account, after
you see the price and agree to it: [in a session](#let-a-session-rent-a-machine) or
[in Studio](studio.md#rent-a-machine).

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
A machine that a session rented itself needs no second question, also after a restart, until
you change what the session may do or the machine's address.

The agent normally writes the code in your folder, uploads it, tries one small frame,
starts the long work as jobs and downloads the result. For a film with several shots it
can give each sub-agent one shot and its own GPUs.

If a machine does not answer, CoWork OS tries to connect up to four times, about 40 seconds in
all. Only an attempt that never reached the machine is repeated, so no command runs twice.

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

## Let a session rent a machine

Add the API key of your provider once, under **Studio > Machines > Clouds**. Then ask:

> Rent a Lambda GPU for this render, bring me the video and shut the machine down.

1. The agent estimates the time, for example from a test frame on your computer, and compares the
   prices of your accounts.
2. A card asks you. It shows the machine, region, price per hour, the **estimate** with start and
   set-up, and apart from it the **budget**, which is the most the machine may cost, with the time
   at which the machine ends at the latest. It also names the SSH key and the disk. The agent's
   reason is in quotes. You are asked each time, also in **Full access** and **Autonomous**, and
   there is no **Always allow**. If the price rises before the order, nothing is rented and you are
   asked again.
3. After your yes, CoWork OS rents the machine, connects to it and works there without the question
   for a GPU machine. Starting takes several minutes: **Rented GPU** in the task panel shows when the
   machine waits for its address, boots and is being connected to. It counts as running once the
   provider reports it as active, its own set-up is over and it has answered three times in a row;
   after five minutes of trying it is handed over anyway, since it costs money. The same place
   shows the cost so far and when the budget ends it.
4. When the result is on your computer, the agent ends the machine, waits until the provider
   confirms it and tells you the cost. It can't end the machine while a job runs or while files in
   the task's folder were not downloaded, unless it has listed them and gives them up. While other
   work runs there, such as a Studio render or another session's job, it can't end the machine at all.

**The budget is a hard stop.** CoWork OS ends the machine about two minutes before the money is used
up, whatever runs there. The agent is warned 5 to 20 minutes earlier and can ask you for more.
Lambda ends nothing by itself, so keep CoWork OS open and your computer awake. CoWork OS keeps the
computer from falling asleep by itself while such a machine is open, but closing a laptop or
quitting stops the watch, and quitting warns you. A machine that is over its budget is ended as soon
as CoWork OS runs again. With Runpod and Shadeform the provider also gets the end time.

**If the session ends first** and nothing is left to save, the machine is ended after a countdown of
10 minutes that you can stop. If a job still runs or files are only there, the machine is kept and
you get an urgent notice with the reason. The budget still ends it.

**Disks**: on Lambda the agent can attach one persistent disk you already have in the same region.
CoWork OS never creates or deletes one, and it stays when the machine is ended. A Lambda disk costs
money on its own.

Costs are without tax and without storage you already pay for. CoWork OS counts them from the price
and the time; your provider's invoice decides. With Runpod and Shadeform you may have to confirm the
machine's fingerprint once in Studio, because they give no key to recognize it by. Scheduled tasks,
tasks from a channel, `cowork run`, sub-agents and agents of Studio projects can't rent. An
Autonomous session can only ask when you wrote its request yourself. To stop a machine yourself, use
**Studio > Machines**.

## What it costs

You pay your provider for as long as the machine exists, whether or not a job runs.
Download what you need before ending the machine. Its disk is usually erased. Use your provider
for a machine you rented there. A machine a session rented ends at its budget. For a Studio
rental, use **Machines** and check the
[automatic ending plan](studio.md#rent-a-machine). Only films can use a frame-based ending.

## Runpod and Shadeform connectors

Runpod and Shadeform each have an MCP server of their own. With it the agent can work in your
account there: compare prices, read billing, and create, change or delete machines, volumes and
templates. It is separate from the machines above: CoWork OS sets **no budget and no end time** for
what such a connector starts. To rent a
machine for a job, [let a session rent it](#let-a-session-rent-a-machine) or use Studio.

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
For rentals by a session: `src/electron/agent/tools/__tests__/gpu-rental-flow.test.ts`,
`src/electron/studio/rentals/__tests__/task-rentals.test.ts` and
`src/electron/studio/rentals/__tests__/task-files.test.ts`. No test rents a real machine.

For the connectors: `src/electron/mcp/__tests__/server-cost-policy.test.ts` and
`src/electron/agent/tools/__tests__/registry-gpu-cloud-approval.test.ts`. No test calls a real account.
