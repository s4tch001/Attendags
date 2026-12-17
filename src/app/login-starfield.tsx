"use client";

import { useEffect, useRef } from "react";
import { getTheme, subscribeToTheme } from "./theme";

// Adapted from Hakim El Hattab's rymd. See THIRD_PARTY_NOTICES.md.
type Star = { x: number; y: number; depth: number; opacity: number };
type Point = { x: number; y: number };

const overflow = 36;
const pointerGain = 0.028;
const maxDrift = 1.6;
const maxCanvasPixels = 1_800_000;

function limitDrift(value: number) {
  return Math.max(-maxDrift, Math.min(maxDrift, value));
}

export function LoginStarfield() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const area = canvas?.parentElement;
    const context = canvas?.getContext("2d");
    if (!canvas || !area || !context) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const coarsePointer = window.matchMedia("(pointer: coarse)");
    let width = 0;
    let height = 0;
    let stars: Star[] = [];
    let color = getTheme() === "dark" ? "#fff" : "#000";
    let pointer: Point | null = null;
    const drift: Point = { x: 0, y: 0 };
    const target: Point = { x: 0, y: 0 };
    let frame = 0;
    let lastDraw = 0;

    function draw() {
      if (!context) return;
      context.clearRect(0, 0, width, height);
      context.strokeStyle = color;
      for (const star of stars) {
        context.globalAlpha = star.opacity;
        context.lineWidth = 3 * star.depth;
        context.beginPath();
        context.moveTo(star.x, star.y);
        context.lineTo(star.x + drift.x * 2 + 0.35, star.y + drift.y * 2 + 0.35);
        context.stroke();
      }
    }

    function tick(timestamp: number) {
      const interval = coarsePointer.matches ? 1000 / 30 : 1000 / 60;
      const elapsed = lastDraw ? timestamp - lastDraw : interval;
      if (elapsed >= interval - 1) {
        lastDraw = timestamp;
        const step = Math.min(elapsed, 50) / (1000 / 60);
        const decay = 0.91 ** step;
        const ease = 1 - 0.68 ** step;
        target.x *= decay;
        target.y *= decay;
        drift.x += (target.x - drift.x) * ease;
        drift.y += (target.y - drift.y) * ease;

        for (const star of stars) {
          star.x += (drift.x + (star.x - width / 2) * 0.0005) * star.depth * step;
          star.y += (drift.y + (star.y - height / 2) * 0.0005) * star.depth * step;
          star.depth += 0.0005 * step;
          if (star.x < -overflow || star.x > width + overflow || star.y < -overflow || star.y > height + overflow) {
            star.x = Math.random() * width;
            star.y = Math.random() * height;
            star.depth = 0.16;
          }
        }
        draw();
      }
      frame = requestAnimationFrame(tick);
    }

    function syncAnimation() {
      cancelAnimationFrame(frame);
      lastDraw = 0;
      pointer = null;
      target.x = target.y = drift.x = drift.y = 0;
      if (document.hidden) return;
      draw();
      if (!reducedMotion.matches) frame = requestAnimationFrame(tick);
    }

    function resize() {
      if (!canvas || !context || !area) return;
      const nextWidth = area.clientWidth;
      const nextHeight = area.clientHeight;
      if (!nextWidth || !nextHeight || (nextWidth === width && nextHeight === height)) return;
      width = nextWidth;
      height = nextHeight;
      const scale = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(maxCanvasPixels / (width * height)));
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
      context.lineCap = "round";

      const count = Math.min(coarsePointer.matches ? 140 : 300, Math.ceil((width + height) / 8));
      stars = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        depth: 0.2 + Math.random() * 0.8,
        opacity: 0.5 + Math.random() * 0.5,
      }));
      if (!document.hidden) draw();
    }

    function movePointer(event: PointerEvent) {
      if (!event.isPrimary || reducedMotion.matches) return;
      if (pointer) {
        const direction = event.pointerType === "touch" ? 1 : -1;
        target.x = limitDrift(target.x + (event.clientX - pointer.x) * pointerGain * direction);
        target.y = limitDrift(target.y + (event.clientY - pointer.y) * pointerGain * direction);
      }
      pointer = { x: event.clientX, y: event.clientY };
    }

    function resetPointer() {
      pointer = null;
    }

    const unsubscribe = subscribeToTheme(() => {
      color = getTheme() === "dark" ? "#fff" : "#000";
      if (!document.hidden) draw();
    });
    const observer = new ResizeObserver(resize);
    observer.observe(area);
    resize();
    syncAnimation();
    area.addEventListener("pointermove", movePointer, { passive: true });
    area.addEventListener("pointerleave", resetPointer);
    area.addEventListener("pointerup", resetPointer);
    area.addEventListener("pointercancel", resetPointer);
    document.addEventListener("visibilitychange", syncAnimation);
    reducedMotion.addEventListener("change", syncAnimation);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      unsubscribe();
      area.removeEventListener("pointermove", movePointer);
      area.removeEventListener("pointerleave", resetPointer);
      area.removeEventListener("pointerup", resetPointer);
      area.removeEventListener("pointercancel", resetPointer);
      document.removeEventListener("visibilitychange", syncAnimation);
      reducedMotion.removeEventListener("change", syncAnimation);
    };
  }, []);

  return <canvas ref={canvasRef} className="login-starfield" aria-hidden="true" />;
}
