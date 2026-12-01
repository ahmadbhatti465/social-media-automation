"use client";

import { useState } from "react";

interface Photo {
  key: string;
  alt?: string;
}

export function PhotoUploader({ name = "photos" }: { name?: string }) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState("");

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
        className="card"
        style={{
          padding: 22,
          display: "grid",
          placeItems: "center",
          textAlign: "center",
          cursor: "pointer",
          borderStyle: "dashed",
        }}
      >
        <input
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => upload(e.target.files)}
        />
        <div>
          <b className="small">
            {busy ? `Uploading ${busy}…` : "Add listing photos"}
          </b>
          <div className="tiny faint" style={{ marginTop: 4 }}>
            JPG or PNG · first photo becomes the cover
          </div>
        </div>
      </label>

      {error ? <div className="notice notice-danger small">{error}</div> : null}

      {photos.length ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
          {photos.map((p) => (
            <div key={p.key} className="media" style={{ aspectRatio: "1 / 1" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/media/${p.key}`} alt={p.alt || ""} />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
