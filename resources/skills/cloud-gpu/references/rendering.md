# Rendering on a GPU machine

## Choose the lightest renderer that gives the look

1. **ffmpeg or a short Python script**: titles, charts, 2D motion.
2. **Blender with Cycles**: modelled scenes, glass, liquids, depth of field. Run it without a window: `blender -b --python scene.py`. Turn on the GPU inside the script; Cycles uses the processor otherwise:

   ```python
   import bpy
   prefs = bpy.context.preferences.addons["cycles"].preferences
   prefs.compute_device_type = "OPTIX"  # or "CUDA"
   prefs.get_devices()
   for device in prefs.devices:
       device.use = device.type != "CPU"
   bpy.context.scene.render.engine = "CYCLES"
   bpy.context.scene.cycles.device = "GPU"
   ```

3. **A custom path tracer in CUDA or OptiX**: only when the look needs something the others cannot do, or the user asks for one. Plan on hours of building before the first good frame.

## Check the machine first

`gpu_machines` with `machine` set reports the GPU, the driver, whether the OptiX runtime is installed and which tools exist.

- OptiX programs need the runtime (it comes with the NVIDIA driver) and the OptiX headers (separate; the header version decides the oldest driver that works). If the runtime is missing, use CUDA.
- Data-center cards such as the A100 and H100 have no ray tracing cores. OptiX still runs on them, more slowly than on an A10, L40S or RTX card.
- `nvcc` may be missing even when the driver is fine. Install the CUDA toolkit, or use a machine image that has it.
- Installing with `apt` needs root. If `sudo -n true` fails, install into the task's folder instead (static ffmpeg, Blender's portable archive, a Python environment).

## Work up in steps

1. One frame at a quarter of the size and few samples. Look at it with `gpu_preview`.
2. One frame at full quality. Time it: `time ./render --frame 40`.
3. Estimate: frame time × frames ÷ GPUs. Tell the user the hours before starting a long job, and the cost only when `gpu_machines` shows `usd_per_hour`.
4. A low-quality pass of the whole shot, to judge the motion.
5. The full render as a job.

## A frame loop that can be resumed

```bash
set -euo pipefail
mkdir -p frames
for f in $(seq -f %04g 1 240); do
  [ -s "frames/$f.png" ] && continue
  ./render --frame "$f" --out "frames/$f.tmp.png"
  mv "frames/$f.tmp.png" "frames/$f.png"
  echo "frame $f of 240"
done
```

Writing to a temporary name first means a half-written frame is never mistaken for a finished one.

## Preview a render that still runs

`gpu_preview` shows PNG, JPEG, WebP and GIF frames and MP4 or WebM clips, up to 60 MB each. Pass finished frames directly, two or three that differ:

```text
paths: ["frames/0040.png", "frames/0120.png", "frames/0200.png"]
```

You see the frames, not a clip. To judge motion, make a contact sheet for yourself and a clip for the user:

```bash
mkdir -p preview
ffmpeg -y -v error -framerate 24 -i frames/%04d.png -vf "select='not(mod(n,12))',scale=480:-2,tile=4x3" -frames:v 1 preview/sheet.png
ffmpeg -y -v error -framerate 24 -i frames/%04d.png -vf scale=960:-2 -c:v libx264 -pix_fmt yuv420p -movflags +faststart preview/so-far.mp4
```

ffmpeg stops at the first missing number, so with jobs on several GPUs give it one job's range (`-start_number`). Convert EXR or PPM frames to PNG first. This runs beside the render: keep it on the processor.

## Encode where the frames are

Encode on the machine and download only the video:

```bash
ffmpeg -y -framerate 24 -i frames/%04d.png -c:v libx264 -crf 16 -pix_fmt yuv420p -movflags +faststart out.mp4
ffprobe -v error -show_entries stream=width,height,nb_frames,duration -of default=nw=1 out.mp4
```

Then look at the result: `gpu_preview` a few frames from the start, middle and end, and check them before calling it done.
