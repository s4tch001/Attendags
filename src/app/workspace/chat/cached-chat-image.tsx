"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatMessage } from "../../../lib/chat";

export type ChatCacheScope = readonly ["chat", string, "conversation", string | null, number | null, number | null];

export function CachedChatImage({
  scope, message, alt, className, title,
}: {
  scope: ChatCacheScope;
  message: ChatMessage;
  alt: string;
  className: string;
  title?: string;
}) {
  const element = useRef<HTMLImageElement>(null);
  const queryClient = useQueryClient();
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const attachmentId = message.attachment?.id;
  const expiresAt = message.expiresAt;

  useEffect(() => {
    if (!element.current) return;
    if (!window.IntersectionObserver) {
      const frame = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(frame);
    }
    const observer = new IntersectionObserver((entries) => {
      setVisible(entries.some((entry) => entry.isIntersecting));
    }, { rootMargin: "150px" });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = element.current;
    if (!target || !visible || !attachmentId || !scope[3] || expiresAt <= Date.now()) return;
    let active = true;
    let objectUrl: string | undefined;
    const queryKey = [...scope, "image", null, attachmentId];
    const load = async () => {
      setLoading(true);
      setFailed(false);
      try {
        const image = await queryClient.fetchQuery({
          queryKey,
          staleTime: 60_000,
          gcTime: 60_000,
          queryFn: async ({ signal }) => {
            const response = await fetch(`/api/chat/media/${attachmentId}`, { cache: "no-store", signal });
            if (!response.ok) throw new Error("Unable to load image.");
            return { blob: await response.blob(), expiresAt };
          },
        });
        // Keep at most 32 recently fetched blobs, with the short query GC period as an additional bound.
        const cached = queryClient.getQueryCache().findAll({ queryKey: [...scope, "image"] })
          .filter((query) => query.state.fetchStatus === "idle" && query.state.data !== undefined)
          .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
        for (const query of cached.slice(32)) queryClient.removeQueries({ queryKey: query.queryKey, exact: true });
        if (!active || image.expiresAt <= Date.now()) return;
        objectUrl = URL.createObjectURL(image.blob);
        target.src = objectUrl;
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    };
    const frame = requestAnimationFrame(() => void load());
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      if (objectUrl) {
        const { width, height } = target.getBoundingClientRect();
        if (width && height) {
          target.style.width = `${width}px`;
          target.style.height = `${height}px`;
        }
        target.removeAttribute("src");
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [attachmentId, expiresAt, queryClient, scope, visible]);

  // Authenticated WebP blobs are already encoded by the chat upload pipeline.
  // eslint-disable-next-line @next/next/no-img-element
  return <img
    ref={element}
    data-chat-image={attachmentId}
    alt={failed ? `${alt} (unavailable)` : alt}
    title={title}
    className={`${className} min-h-12`}
    aria-busy={visible && loading}
    onLoad={(event) => {
      event.currentTarget.style.removeProperty("width");
      event.currentTarget.style.removeProperty("height");
    }}
  />;
}
