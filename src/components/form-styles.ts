// Shared Tailwind class strings for forms. Plain module (no "use client") so server components can import
// the values directly. Exporting them from a client module turns them into client references, which
// render as a function body in server HTML.
export const inputCls =
  "w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none";
export const btnCls =
  "rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer";
