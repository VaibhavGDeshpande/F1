"use client";

import { Download, ExternalLink, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const DOC = /^\/system\/files\/decision-document\/[\w.%()\-]+\.pdf$/i;
const proxy = (path: string, download = false) => `/api/fia-pdf?path=${encodeURIComponent(path)}${download ? "&download=1" : ""}`;

/**
 * Link to an FIA document that opens a preview popup with Download / Open on FIA, instead of fia.com's forced download.
 * Ctrl/middle-click still opens fia.com in a new tab.
 * shortcut: the preview is the browser's own PDF viewer in an iframe; Android Chrome can't show PDFs there, so it
 * shows the buttons only. Render pages with pdf.js (unpdf) if that matters.
 */
export function FiaPdf({ path, title, className = "link", children }: { path: string; title: string; className?: string; children: ReactNode }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const href = `https://www.fia.com${path}`;
  if (!DOC.test(path)) return <a href={href} target="_blank" rel="noreferrer" className={className}>{children}</a>;
  return (
    <>
      <a href={href} target="_blank" rel="noreferrer" className={className}
        onClick={(e) => {
          if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
          e.preventDefault();
          setOpen(true);
        }}>
        {children}
      </a>
      {/* mounted in <body> only while open: links sit inside <p>/<td>, where a <dialog> is invalid HTML */}
      {open && createPortal(
      <dialog aria-label={title}
        ref={(d) => {
          dlg.current = d;
          if (!d) return;
          d.onclose = () => setOpen(false); // Esc, ✕ and backdrop all end in the native close event
          if (!d.open) d.showModal();
        }}
        onClick={(e) => e.target === dlg.current && dlg.current.close()}
        className="m-auto h-[90vh] w-[min(56rem,calc(100vw-2rem))] max-w-none rounded-xl border border-neutral-800 bg-neutral-950 p-0 text-neutral-100 backdrop:bg-black/70">
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-2 border-b border-neutral-800 px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={title}>{title}</span>
            <a href={proxy(path, true)} download className="inline-flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-500">
              <Download size={13} /> Download
            </a>
            <a href={href} target="_blank" rel="noreferrer" className="link hidden items-center gap-1 text-xs sm:inline-flex">FIA <ExternalLink size={11} /></a>
            <button onClick={() => dlg.current?.close()} aria-label="Close preview" className="rounded p-1 hover:bg-neutral-800"><X size={16} /></button>
          </div>
          <iframe src={proxy(path)} title={title} className="min-h-0 w-full flex-1 bg-neutral-900" />
        </div>
      </dialog>, document.body)}
    </>
  );
}
