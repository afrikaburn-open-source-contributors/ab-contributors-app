"use client";

import * as React from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { markdownViewExtensions } from "./extensions";
import { cn } from "../../lib/utils";

// MarkdownView — read-only renderer for a bulletin body (the standalone bulletin
// page + compose preview). react-markdown is NOT in the dependency tree, so per
// the slice brief this renders via Tiptap instead: an editable:false editor with
// the same schema-constrained extensions. That schema IS the sanitiser — the
// rendered HTML can only contain the nodes/marks the extensions define, and
// `html: false` in the markdown parser keeps raw/script HTML out. Client-only
// (Tiptap uses the DOM).

// `normal-case`: a writer's "## Transport" stays as typed — the global h1/h2
// brand caps are for page headings, not for text someone wrote.
const PROSE_CLASS =
  "prose-view max-w-none text-sm leading-relaxed " +
  "[&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:normal-case [&_h2]:tracking-normal " +
  "[&_h3]:mb-2 [&_h3]:mt-3 [&_h3]:text-base [&_h3]:font-semibold " +
  "[&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 " +
  "[&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 " +
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 " +
  "[&_strong]:font-semibold";

export interface MarkdownViewProps {
  /** Bulletin body as a markdown string. */
  value: string;
  className?: string;
}

export function MarkdownView({ value, className }: MarkdownViewProps) {
  const editor = useEditor({
    extensions: markdownViewExtensions,
    content: value,
    editable: false,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: cn(PROSE_CLASS, className),
        // Tiptap 3.35+ puts `role="textbox"` on EVERY editor element, editable
        // or not, and lets `editorProps.attributes` override it. A read-only
        // bulletin announcing as "edit text" tells a screen-reader user they
        // can type into something they cannot. `none` restores the plain
        // div semantics this view had before; the headings, lists and links
        // inside keep their own roles.
        role: "none",
      },
    },
  });

  // Re-render when the source markdown changes.
  React.useEffect(() => {
    if (editor) editor.commands.setContent(value, { emitUpdate: false });
  }, [value, editor]);

  return <EditorContent editor={editor} />;
}
