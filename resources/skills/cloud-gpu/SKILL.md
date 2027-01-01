---
name: cloud-gpu
description: "Run renders, physics simulations, training and other GPU work on a machine the user owns or rents, or rent one with the user's approval, over SSH, and bring the result back to the workspace."
version: "1.1.0"
metadata:
  author: CoWork OS Contributors <info@coworkosapp.com>
---

# Cloud GPU Work

## Purpose

Some work needs a GPU this computer does not have: a path-traced film, a fluid simulation, a fine-tune. This skill runs it on a machine the user added in **Settings > Git & Machines > GPU Machines**, or on one it rents with their approval, keeps the bill small, and brings back the files the user asked for.

CoWork OS reaches the machine over SSH with the user's key. Every rental and every higher budget is the user's own yes on a card with the real price. You can end only a machine that this session rented.

## When to use

- A video, animation or still is rendered with code or Blender and needs a GPU.
- A simulation, training run or batch job is too slow on this computer.
- The user names a rented machine (Lambda, RunPod, Vast.ai) or a workstation to run something on.

Hand off for hosted video and image generation models, for ordinary servers and deployments, and for work this computer finishes in a few minutes.

## The tools

| Tool | Use |
| --- | --- |
| `gpu_machines` | List the machines; with `machine` set, show GPUs, free disk, tools and this task's jobs |
| `gpu_run_command` | Short commands: install, compile, one test frame |
| `gpu_upload`, `gpu_download` | Copy between the workspace and the task's folder on the machine |
| `gpu_preview` | Show the user frames or a short clip in the chat, and see the frames yourself |
| `gpu_job_start` | Anything longer than a few minutes; it keeps running when CoWork OS closes |
| `gpu_job_wait` | Continue when the job ends, without polling |
| `gpu_job_status`, `gpu_job_stop` | Read the log; end a job that went wrong |
| `gpu_rental_offers` | Prices of the user's cloud accounts, with time and cost for your estimate |
| `gpu_rent` | Ask the user, rent one machine and wait until it is ready |
| `gpu_rental_status`, `gpu_rental_extend` | Cost so far and budget left; ask for a higher budget |
| `gpu_end_rental` | End it once its files are downloaded, and get the real cost |

The task and its sub-agents share one folder per machine: `cowork/<task>` in the home folder, or in the folder the user chose for that machine.

In a Studio film use `studio_job_start` instead of `gpu_job_start`. It sends the film's changed scripts and settings by itself; name `.blend` files, textures and models in `upload`. A file changed on the machine stays there as `name_machine-<time>` beside the new one.

## Renting for one job

1. **Estimate.** Time a test frame here or use a known measurement, multiply by the frames and scale to the GPU. Say what it rests on.
2. **Compare.** `gpu_rental_offers` with `work_minutes`. The cheapest hour is often not the cheapest job.
3. **Rent.** `gpu_rent` with a budget of about 1.5 times the estimated cost. The user sees estimate and budget apart.
4. **Check.** See what is installed and install only what is missing. The clock runs from the start.
5. **Test.** One frame at full quality, then estimate again. If the budget left does not cover it, make the job smaller or call `gpu_rental_extend` at once.
6. **Run** a job, **wait**, and show a preview. Results carry the budget left and warn when it is nearly used up: download then, do not wait for the last frame.
7. **Download** the result and check its length, size and a few frames.
8. **End** with `gpu_end_rental` and report the real cost beside the estimate.

The budget ends the machine even in the middle of a job, and erases it. An attached disk of the user stays; what should outlive the machine belongs there or in the workspace.

## Rules that protect the user's money

- Measure before committing: time one small frame, multiply, and say how long the full render will take.
- CoWork OS knows a machine's price only when the user entered it. Give a cost only then; never guess a price.
- Set `max_hours` close to that estimate.
- Render frames to separate files and skip the ones that exist, so a stopped job continues instead of starting over.
- End a machine you rented as soon as its results are here and checked, also after a failure.
- For any other machine, tell the user when it is no longer needed: they end it with their provider, or in **Studio > Machines** when they rented it there.
- Never rent a second machine because the first is slow to appear or its state is unclear.

## References index

| File | What it holds |
| --- | --- |
| `references/rendering.md` | Choosing a renderer, OptiX setup, a resumable frame loop, previews, encoding |
| `references/agent-team.md` | Splitting a film among sub-agents and GPUs |
