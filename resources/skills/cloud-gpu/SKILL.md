---
name: cloud-gpu
description: "Run renders, physics simulations, training and other GPU work on a machine the user rents or owns, over SSH, and bring the result back to the workspace."
version: "1.0.0"
metadata:
  author: CoWork OS Contributors <info@coworkosapp.com>
---

# Cloud GPU Work

## Purpose

Some work needs a GPU this computer does not have: a path-traced film, a fluid simulation, a fine-tune. This skill runs it on a machine the user added in **Settings > Git & Machines > GPU Machines**, keeps the bill small, and brings back the files the user asked for.

CoWork OS reaches the machine over SSH with the user's own key. You cannot rent, start or shut down a machine. The user can rent one in **Studio > Machines**, where they see the price first.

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

The task and its sub-agents share one folder per machine: `cowork/<task>` in the home folder, or in the folder the user chose for that machine.

In a Studio film use `studio_job_start` instead of `gpu_job_start`. It sends the film's changed scripts and settings by itself; name `.blend` files, textures and models in `upload`. A file changed on the machine stays there as `name_machine-<time>` beside the new one.

## Rules that protect the user's money

- Measure before committing: time one small frame, multiply, and say how long the full render will take.
- CoWork OS knows a machine's price only when the user entered it. Give a cost only then; never guess a price.
- Set `max_hours` close to that estimate.
- Render frames to separate files and skip the ones that exist, so a stopped job continues instead of starting over.
- Tell the user when the machine is no longer needed. You cannot shut it down: they do that with their provider, or in **Studio > Machines** when they rented it there.

## References index

| File | What it holds |
| --- | --- |
| `references/rendering.md` | Choosing a renderer, OptiX setup, a resumable frame loop, previews, encoding |
| `references/agent-team.md` | Splitting a film among sub-agents and GPUs |
