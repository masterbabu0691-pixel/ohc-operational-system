// src/app/not-found.tsx — unknown address: a plain Vyora page (no technical details).
export default function NotFound() {
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6">
      <div className="max-w-sm w-full text-center bg-white border border-slate-200 rounded-2xl shadow-lg p-6 space-y-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/vyora-logo.png" alt="Vyora" className="h-12 w-auto mx-auto" />
        <h1 className="text-lg font-black text-[#002642]">Page not found</h1>
        <p className="text-sm text-slate-600">This address does not exist. (Code 404)</p>
        <a href="/" className="inline-block px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold">
          Home
        </a>
      </div>
    </div>
  );
}
