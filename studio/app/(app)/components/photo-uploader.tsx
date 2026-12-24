"use client";

import { useRef, useState } from "react";
import { Image } from "./icons";

interface Photo {
  key: string;
  alt?: string;
}

export function PhotoUploader({ name = "photos" }: { name?: string }) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setError("");
    const list = Array.from(files).slice(0, 24 - photos.length);
    setBusy(list.length);

    for (const file of list) {
      try {
        const body = new FormData();
        body.append("file", file);
        const res = await fetch("/api/media/upload", { method: "POST", body });
        const data = (await res.json()) as { key?: string; error?: string };
        if (!res.ok || !data.key) throw new Error(data.error || "upload failed");
        setPhotos((prev) => [...prev, { key: data.key!, alt: file.name }]);
      } catch (err) {
        setError(String(err));
      } finally {
        setBusy((n) => n - 1);
      }
    }
  }

  return (
    <div className="stack">
      <input type="hidden" name={name} value={JSON.stringify(photos)} />

      <label
        className="dropzone"
        onClick={(e) => { if (e.target === e.currentTarget) fileInput.current?.click(); }}
      >
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => upload(e.target.files)}
        />
        <span className="icon-tile"><Image /></span>
        <b className="small">{busy ? `Uploading ${busy}…` : "Add listing photos"}</b>
        <span className="tiny faint">JPG or PNG · first photo becomes the cover</span>
      </label>

      {error ? <div className="notice notice-danger small">{error}</div> : null}

      {photos.length ? (
        <div className="media-grid">
          {photos.map((p) => (
            <div key={p.key} className="media media-square">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/media/${p.key}`} alt={p.alt || ""} />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
