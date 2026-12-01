import { execFile } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import ffmpegStatic from "ffmpeg-static";

const exec = promisify(execFile);

/** Prefer the bundled binary when it exists; fall back to PATH (Docker). */
const bundled = process.env.FFMPEG_PATH || (ffmpegStatic as unknown as string) || "";
const FFMPEG = bundled && fsSync.existsSync(bundled) ? bundled : "ffmpeg";

const FONT_CANDIDATES = [
  process.env.FONT_PATH || "",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
  "C:/Windows/Fonts/arialbd.ttf",
  "C:/Windows/Fonts/arial.ttf",
].filter(Boolean);

async function pickFont(): Promise<string | null> {
  for (const f of FONT_CANDIDATES) {
    try {
      await fs.access(f);
      return f;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

function esc(text: string): string {
  return text
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/:/g, "\\:")
    .replace(/%/g, "\\%");
}

export interface RenderInput {
  images: Buffer[];
  title: string;
  subtitle?: string;
  audio?: Buffer;
  secondsPerImage?: number;
  width?: number;
  height?: number;
}

/**
 * Builds a vertical (default 1080x1920) slideshow with slow zoom, a title
 * overlay and an optional voiceover. Pure ffmpeg — no per-render cost.
 */
export async function renderSlideshow(input: RenderInput): Promise<Buffer> {
  const width = input.width ?? 1080;
  const height = input.height ?? 1920;
  const fps = 25;
  const secs = Math.max(2, Math.min(12, input.secondsPerImage ?? 5));
  const frames = secs * fps;
  const images = input.images.slice(0, 12);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rea-render-"));
  const out = path.join(dir, "out.mp4");

  try {
    const args: string[] = ["-y", "-hide_banner", "-loglevel", "error"];
    const filters: string[] = [];

    if (images.length) {
      for (let i = 0; i < images.length; i++) {
        const file = path.join(dir, `img${i}.jpg`);
        await fs.writeFile(file, images[i]);
        args.push("-loop", "1", "-t", String(secs), "-i", file);
        filters.push(
          `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,` +
            `crop=${width}:${height},` +
            `zoompan=z='min(zoom+0.0008,1.08)':d=${frames}:s=${width}x${height}:fps=${fps},` +
            `setsar=1[v${i}]`,
        );
      }
      if (images.length > 1) {
        const ins = images.map((_, i) => `[v${i}]`).join("");
        filters.push(`${ins}concat=n=${images.length}:v=1:a=0[vc]`);
      } else {
        filters.push(`[v0]null[vc]`);
      }
    } else {
      args.push("-f", "lavfi", "-i", `color=c=0x0c0a09:s=${width}x${height}:d=${secs}:r=${fps}`);
      filters.push(`[0:v]scale=${width}:${height},setsar=1[vc]`);
    }

    const font = await pickFont();
    const fontArg = font ? `fontfile=${font}:` : "";
    const title = esc(input.title);
    const subtitle = input.subtitle ? esc(input.subtitle) : "";

    const titleFilter =
      `${fontArg}text='${title}':fontcolor=white:fontsize=64:line_spacing=10:` +
      `x=(w-text_w)/2:y=h-580:box=1:boxcolor=black@0.45:boxborderw=28`;

    if (subtitle) {
      filters.push(`[vc]drawtext=${titleFilter}[vt]`);
      filters.push(
        `[vt]drawtext=${fontArg}text='${subtitle}':fontcolor=0xd6d3d1:fontsize=38:` +
          `x=(w-text_w)/2:y=h-440:box=1:boxcolor=black@0.35:boxborderw=20[vout]`,
      );
    } else {
      filters.push(`[vc]drawtext=${titleFilter}[vout]`);
    }

    const videoInputs = images.length || 1;
    let audioIndex = -1;
    if (input.audio) {
      const audioFile = path.join(dir, "audio.mp3");
      await fs.writeFile(audioFile, input.audio);
      args.push("-i", audioFile);
      audioIndex = videoInputs;
    }

    const total = images.length ? secs * images.length : secs;

    args.push("-filter_complex", filters.join(";"), "-map", "[vout]");
    if (audioIndex >= 0) {
      args.push("-map", `${audioIndex}:a`, "-c:a", "aac", "-b:a", "128k", "-shortest");
    }
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-t",
      String(total),
      out,
    );

    await exec(FFMPEG, args, { maxBuffer: 64 * 1024 * 1024 });
    return await fs.readFile(out);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
