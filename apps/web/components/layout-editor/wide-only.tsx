"use client";

import { useSyncExternalStore, type ReactNode } from "react";

// Editing needs 768 px (docs/specifications/12-camp-layout-editor.md: 360 is
// view-only). The server cannot know the width, so it renders nothing here;
// the browser mounts the children only once the viewport is wide enough.
// A phone therefore never mounts the editor at all: no palette, no
// warnings panel, no autosave, no Konva — not merely hidden by CSS.

const QUERY = "(min-width: 768px)";

/** True once the viewport is at least 768 px wide; always false on the
 * server. */
export function useWideEnough(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(QUERY);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}

/** Mounts its children only on a viewport wide enough to edit. */
export function WideOnly({ children }: { children: ReactNode }) {
  return useWideEnough() ? children : null;
}
