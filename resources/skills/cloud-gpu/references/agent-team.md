# Several agents on one film

Sub-agents of a task share its folder on the machine, and the user's permission for that machine covers them. Only the main task can ask for it: call `gpu_machines` with `machine` set there before you start the first sub-agent. The user's yes to `gpu_rent` covers the sub-agents too. Only the main task can rent, extend or end a machine; it ends it after the last sub-agent is done.

## Split by shot, not by layer

Give each sub-agent one shot with a complete brief: what is seen, the length, the size, the frame rate and the folder it owns (`shots/<name>/`). Build shared code first (`engine/`), and let one agent own it.

## Keep them off each other

- Give agents that work at the same time different GPUs through `gpus`. With one GPU, let them take turns: one long job at a time.
- Each agent writes only below its own folder.
- Name jobs after the shot, such as `render-shot-3`.

## Who waits

A sub-agent starts its render, checks the first frames in the log, and reports the job id with its result. The main task then waits with `gpu_job_wait`, one job after the other, and downloads and joins the shots. This way no sub-agent sits idle for hours.

## Review loop

Judge every shot from its real frames with `gpu_preview`, not from the code or the log. A sub-agent's previews also appear in the chat of the main task. For each problem name one cause, change that, and render only the frames that show it.
