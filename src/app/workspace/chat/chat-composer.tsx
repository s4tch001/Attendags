"use client";

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { ImagePlus, LoaderCircle, Send, X } from "lucide-react";
import type { ChatMessage } from "../../../lib/chat";
import { CHAT_IMAGE_MAX_BYTES, isLosslessWebP, sourceChatImageType } from "../../../lib/chat-storage";

type DraftImage = {
  id: string;
  name: string;
  source: Blob;
  preview: string;
  uploadKey?: string;
  attachmentId?: string;
  error?: string;
};

type Progress = { label: string; position?: number; total?: number; bytes?: number; size?: number };
const MAX_DRAFT_IMAGES = 30;

export type ChatComposerHandle = { stageFiles: (files: File[]) => void };

type ComposerProps = {
  recipientId: string | null;
  resetKey: string;
  onSent: (message: ChatMessage) => void;
  onError: (error: string) => void;
  ref?: Ref<ChatComposerHandle>;
};

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : "Unable to send this image.";
}

async function cancelUpload(uploadKey: string) {
  const response = await fetch(`/api/chat/media/${uploadKey}`, { method: "DELETE", keepalive: true });
  if (!response.ok) throw new Error("Unable to cancel this upload. Try again.");
}

async function decodeImage(source: Blob): Promise<{
  picture: CanvasImageSource; width: number; height: number; close: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(source);
      return { picture: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Some browser codecs are available through HTMLImageElement only.
    }
  }
  const url = URL.createObjectURL(source);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Image could not be decoded."));
      image.src = url;
    });
    return { picture: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (cause) {
    URL.revokeObjectURL(url);
    throw cause;
  }
}

async function checkedImage(file: File) {
  if (file.size > CHAT_IMAGE_MAX_BYTES) throw new Error("Image must be 2 MB or smaller.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sourceChatImageType(bytes);
  if (!type) throw new Error(/\.(heic|heif)$/i.test(file.name) || /image\/hei[cf]/i.test(file.type)
    ? "HEIC/HEIF is unsupported. Choose a JPEG or PNG image."
    : "Choose a valid, static JPEG, PNG, WebP, GIF or BMP image.");
  const source = new Blob([bytes], { type });
  const bitmap = await decodeImage(source);
  try {
    if (!bitmap.width || !bitmap.height) throw new Error("Image could not be decoded.");
    if (bitmap.width * bitmap.height > 16_000_000) throw new Error("Image exceeds the 16 megapixel limit.");
  } finally {
    bitmap.close();
  }
  return source;
}

const paint = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

async function encodeImage(source: Blob, report: (stage: string) => void) {
  report("Reading image");
  await paint();
  const bitmap = await decodeImage(source);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  let pixels: ImageData;
  try {
    if (!context) throw new Error("Image conversion is unavailable.");
    context.drawImage(bitmap.picture, 0, 0);
    pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
  report("Converting to lossless WebP");
  await paint();
  const { encode } = await import("@jsquash/webp");
  const encoded = await encode(pixels, { lossless: 1, near_lossless: 100, exact: 1 });
  if (encoded.byteLength > CHAT_IMAGE_MAX_BYTES) throw new Error("Image exceeds 2 MB after lossless encoding.");
  if (!isLosslessWebP(new Uint8Array(encoded))) throw new Error("Lossless WebP conversion failed.");
  return encoded;
}

class UploadError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

function uploadImage(
  data: ArrayBuffer,
  recipientId: string,
  uploadKey: string,
  signal: AbortSignal,
  report: (loaded: number, total: number) => void,
) {
  return new Promise<string>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Canceled", "AbortError")); return; }
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/chat/media?recipientId=${encodeURIComponent(recipientId)}&uploadId=${encodeURIComponent(uploadKey)}`);
    xhr.setRequestHeader("Content-Type", "image/webp");
    xhr.responseType = "json";
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    xhr.upload.onprogress = (event) => report(event.loaded, event.lengthComputable ? event.total : data.byteLength);
    xhr.onload = () => {
      const body = xhr.response as { attachmentId?: string; error?: string; code?: string } | null;
      if (xhr.status >= 200 && xhr.status < 300 && body?.attachmentId) resolve(body.attachmentId);
      else reject(new UploadError(body?.error || "Image upload failed. Try again.", body?.code));
    };
    xhr.onerror = () => reject(new UploadError("Image upload was interrupted. Try again."));
    xhr.onabort = () => reject(new DOMException("Canceled", "AbortError"));
    xhr.send(data);
  });
}

async function postMessage(recipientId: string, text: string, clientMessageId: string, signal: AbortSignal, attachmentId?: string) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "send", recipientId, text, attachmentId, clientMessageId }),
    signal,
  });
  const body = await response.json().catch(() => null) as { message?: ChatMessage; error?: string } | null;
  if (!response.ok || !body?.message) throw new Error(body?.error || "Message could not be sent. Try again.");
  return body.message;
}

function DraftComposer({ recipientId, onSent, onError, ref }: Omit<ComposerProps, "resetKey">) {
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<DraftImage[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const draftsRef = useRef<DraftImage[]>([]);
  const busy = useRef(false);
  const active = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const sendController = useRef<AbortController | null>(null);
  const textId = useRef<string | null>(null);

  useLayoutEffect(() => {
    const element = textarea.current;
    if (!element) return;
    function resize() {
      if (!element) return;
      element.style.height = "auto";
      const borderHeight = element.offsetHeight - element.clientHeight;
      element.style.height = `${element.scrollHeight + borderHeight}px`;
    }
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [text]);

  function updateDrafts(update: (current: DraftImage[]) => DraftImage[]) {
    draftsRef.current = update(draftsRef.current);
    if (active.current) setDrafts(draftsRef.current);
  }

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      sendController.current?.abort();
      for (const draft of draftsRef.current) {
        URL.revokeObjectURL(draft.preview);
        if (draft.uploadKey) void cancelUpload(draft.uploadKey).catch(() => {});
      }
      draftsRef.current = [];
    };
  }, []);

  const stageFiles = async (files: File[]) => {
    if (!recipientId || busy.current || !files.length) return;
    const available = MAX_DRAFT_IMAGES - draftsRef.current.length;
    const selected = files.slice(0, available);
    if (!selected.length) { onError(`You can stage up to ${MAX_DRAFT_IMAGES} images at a time.`); return; }
    busy.current = true;
    onError("");
    try {
      for (let index = 0; index < selected.length; index++) {
        if (!active.current) break;
        const file = selected[index];
        setProgress({ label: `Reading ${file.name}`, position: index + 1, total: selected.length });
        try {
          const source = await checkedImage(file);
          if (!active.current) break;
          const draft = { id: crypto.randomUUID(), name: file.name, source, preview: URL.createObjectURL(source) };
          updateDrafts((current) => [...current, draft]);
        } catch (cause) {
          if (active.current) onError(`${file.name}: ${errorMessage(cause)}`);
        }
      }
    } finally {
      busy.current = false;
      if (active.current) {
        if (selected.length < files.length) onError(`Only ${MAX_DRAFT_IMAGES} images can be staged at a time. Additional images were skipped.`);
        setProgress(null);
      }
    }
  };

  useImperativeHandle(ref, () => ({ stageFiles: (files) => { void stageFiles(files); } }));

  const remove = (draft: DraftImage) => {
    if (busy.current) return;
    URL.revokeObjectURL(draft.preview);
    updateDrafts((current) => current.filter((item) => item.id !== draft.id));
    if (draft.uploadKey) void cancelUpload(draft.uploadKey).catch(() => {
      if (active.current) onError("Image removed from the draft. The remaining upload will be cleaned automatically.");
    });
  };

  const send = async () => {
    const value = text.trimEnd();
    const images = draftsRef.current;
    if (!recipientId || busy.current || (!value && !images.length)) return;
    busy.current = true;
    onError("");
    const controller = new AbortController();
    sendController.current = controller;
    try {
      if (value) {
        const key = textId.current ?? crypto.randomUUID();
        textId.current = key;
        setProgress({ label: "Sending message" });
        try {
          const message = await postMessage(recipientId, value, key, controller.signal);
          if (!active.current) return;
          onSent(message);
          setText("");
          textId.current = null;
        } catch (cause) {
          if (active.current) onError(errorMessage(cause));
        }
      }
      for (let index = 0; index < images.length; index++) {
        if (!active.current || controller.signal.aborted) break;
        const draft = images[index];
        const update = (changes: Partial<DraftImage>) => updateDrafts((current) =>
          current.map((item) => item.id === draft.id ? { ...item, ...changes } : item));
        const report = (label: string, bytes?: number, size?: number) => {
          if (active.current) setProgress({ label, position: index + 1, total: images.length, bytes, size });
        };
        update({ error: undefined });
        try {
          let attachmentId = draft.attachmentId;
          if (!attachmentId) {
            const encoded = await encodeImage(draft.source, report);
            if (controller.signal.aborted) break;
            let uploadKey = draft.uploadKey ?? crypto.randomUUID();
            update({ uploadKey });
            const upload = () => {
              report("Uploading image", 0, encoded.byteLength);
              return uploadImage(encoded, recipientId, uploadKey, controller.signal, (bytes, size) => report("Uploading image", bytes, size));
            };
            try {
              attachmentId = await upload();
            } catch (cause) {
              if (!(cause instanceof UploadError) || cause.code !== "UPLOAD_PENDING") throw cause;
              await cancelUpload(uploadKey);
              if (controller.signal.aborted) break;
              uploadKey = crypto.randomUUID();
              update({ uploadKey });
              attachmentId = await upload();
            }
            update({ attachmentId });
          }
          if (!active.current) break;
          report("Sending image");
          const message = await postMessage(recipientId, "", draft.id, controller.signal, attachmentId);
          if (!active.current) break;
          onSent(message);
          URL.revokeObjectURL(draft.preview);
          updateDrafts((current) => current.filter((item) => item.id !== draft.id));
        } catch (cause) {
          if (!active.current) break;
          update({ error: errorMessage(cause) });
        }
      }
    } finally {
      sendController.current = null;
      busy.current = false;
      if (active.current) setProgress(null);
    }
  };

  const hasWork = Boolean(progress);
  return (
    <form aria-busy={hasWork} onSubmit={(event) => { event.preventDefault(); void send(); }}
      className="border-t border-[var(--line)] bg-[var(--surface)] p-3 sm:px-6 sm:py-4">
      {Boolean(drafts.length) && (
        <div className="mb-3">
          <p className="mb-2 text-xs font-semibold text-[var(--ink-muted)]">{drafts.length} image{drafts.length === 1 ? "" : "s"} ready to send</p>
          <ul className="flex max-w-full gap-2 overflow-x-auto pb-2" aria-label="Pending images">
            {drafts.map((draft) => (
              <li key={draft.id} className="w-24 shrink-0 sm:w-28">
                <div className="relative aspect-square overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--page)]">
                  {/* The source is a validated local object URL. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={draft.preview} alt={draft.name} className="h-full w-full object-cover" />
                  <button type="button" onClick={() => remove(draft)} disabled={hasWork}
                    className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-black/75 text-white focus-visible:outline-2 focus-visible:outline-white disabled:opacity-50"
                    aria-label={`Remove ${draft.name}`} title={`Remove ${draft.name}`}><X size={16}/></button>
                </div>
                <p className="mt-1 truncate text-xs text-[var(--ink-muted)]" title={draft.name}>{draft.name}</p>
                {draft.error && <p role="alert" className="mt-1 text-xs text-[var(--error)]">{draft.error}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {progress && (
        <div role="status" aria-live="polite" className="mb-3 rounded-xl bg-[var(--page)] px-3 py-2">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--ink)]">
            <LoaderCircle className="shrink-0 text-[var(--accent)] motion-safe:animate-spin" size={15} />
            <span className="min-w-0 flex-1 truncate">{progress.label}</span>
            {progress.position && <span className="shrink-0 text-[var(--ink-muted)]">{progress.position} of {progress.total}</span>}
            {progress.bytes !== undefined && progress.size && (
              <span className="shrink-0 text-[var(--ink-muted)]">{Math.round(progress.bytes / progress.size * 100)}%</span>
            )}
          </div>
          <progress className="mt-2 h-1.5 w-full accent-[var(--accent)]" aria-label={progress.label}
            max={progress.size} value={progress.bytes}/>
        </div>
      )}
      <div className="flex items-end gap-2">
        <input ref={input} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
          className="hidden" onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void stageFiles(files);
          }} />
        <button type="button" disabled={!recipientId || hasWork} onClick={() => input.current?.click()}
          className="rounded-xl p-3 text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40" aria-label="Attach images"><ImagePlus size={21}/></button>
        <textarea ref={textarea} value={text} rows={1} maxLength={4000} disabled={hasWork} placeholder="Write a message…" aria-label="Message"
          onChange={(event) => { setText(event.target.value); textId.current = null; }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
          }}
          className="max-h-32 min-h-12 min-w-0 flex-1 resize-none overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--page)] px-4 py-3 text-sm outline-[var(--focus)] disabled:opacity-60"/>
        <button type="submit" disabled={!recipientId || hasWork || (!text.trim() && !drafts.length)}
          className="rounded-xl bg-[var(--accent)] p-3 text-[var(--primary-ink)] disabled:opacity-40" aria-label="Send message">
          {hasWork ? <LoaderCircle className="motion-safe:animate-spin" size={21}/> : <Send size={21}/>}
        </button>
      </div>
      <p className="mt-2 text-center text-xs text-[var(--ink-muted)]">Enter to send · Shift + Enter for a new line · Attach or drop images · 2 MB per image</p>
    </form>
  );
}

export function ChatComposer({ resetKey, ...props }: ComposerProps) {
  return <DraftComposer key={resetKey} {...props}/>;
}
