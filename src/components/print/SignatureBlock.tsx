// src/components/print/SignatureBlock.tsx
// Doctor's approved signature + name, degree, registration no. and company (text), and Vyora's
// round stamp as set by Super Admin (none / drawn / uploaded image). The fitness word appears in
// the drawn stamp only for clients who want it (owner decisions 27-11-2026).
export interface StampConfig {
  mode: string; // none | drawn | image
  text: string;
  imageDataUrl: string | null;
}

/** Vyora's round stamp: only the image uploaded by Super Admin (never drawn by the system). */
export function RoundStamp({ stamp, word, size }: { stamp: StampConfig; word: string | null; size: "a4" | "card" }) {
  if (stamp.mode !== "image" || !stamp.imageDataUrl) return null;
  const cls = size === "a4" ? "sb-stamp sb-stamp-a4" : "sb-stamp sb-stamp-card";
  // eslint-disable-next-line @next/next/no-img-element
  const img = <img src={stamp.imageDataUrl} alt="Stamp" className={`${cls} sb-stamp-img`} />;
  if (!word) return img;
  // Clients who want the fitness word: printed just under the stamp.
  return (
    <span className="sb-stamp-wrap">
      {img}
      <span className="word">{word}</span>
    </span>
  );
}

export function DoctorBlock({
  doctor,
  company,
  size,
}: {
  doctor: { name: string; qualification: string; regNo: string; signatureDataUrl: string | null } | null;
  company: string;
  size: "a4" | "card";
}) {
  if (!doctor) return <div className={`sb-doc sb-doc-${size} sb-muted`}>Not signed yet</div>;
  return (
    <div className={`sb-doc sb-doc-${size}`}>
      {doctor.signatureDataUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={doctor.signatureDataUrl} alt="Signature" className="sb-sig" />
      ) : (
        <div className="sb-sig-space" />
      )}
      <b>{doctor.name}</b>
      {doctor.qualification && <div>{doctor.qualification}</div>}
      <div>Reg. No: {doctor.regNo}</div>
      <div>{company}</div>
    </div>
  );
}

export const SIGNATURE_BLOCK_CSS = `
  /* Vyora's round stamp: the image uploaded by Super Admin (never drawn). */
  .sb-stamp { border-radius: 50%; flex-shrink: 0; object-fit: contain; }
  .sb-stamp-a4 { width: 30mm; height: 30mm; }
  .sb-stamp-card { width: 9mm; height: 9mm; }
  .sb-stamp-wrap { display: inline-flex; flex-direction: column; align-items: center; flex-shrink: 0; }
  .sb-stamp-wrap .word { color: #1d4ed8; font-weight: 900; }
  .sb-stamp-wrap:has(.sb-stamp-a4) .word { font-size: 12px; margin-top: 2px; }
  .sb-stamp-wrap:has(.sb-stamp-card) .word { font-size: 3.4pt; margin-top: .3mm; }
  .sb-doc { text-align: right; }
  .sb-doc-a4 { font-size: 11px; line-height: 1.45; }
  .sb-doc-a4 .sb-sig { display: block; margin-left: auto; height: 14mm; max-width: 55mm; object-fit: contain; }
  .sb-doc-a4 .sb-sig-space { height: 14mm; }
  .sb-doc-card { text-align: center; font-size: 4.6pt; line-height: 1.2; min-width: 20mm; }
  .sb-doc-card .sb-sig { height: 4mm; max-width: 18mm; object-fit: contain; display: block; margin: 0 auto; }
  .sb-doc-card .sb-sig-space { height: 4mm; }
  .sb-muted { color: #64748b; font-style: italic; }
`;
