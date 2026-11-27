// src/components/print/SignatureBlock.tsx
// Doctor's approved signature + name, degree, registration no. and company (text), and Vyora's
// round stamp as set by Super Admin (none / drawn / uploaded image). The fitness word appears in
// the drawn stamp only for clients who want it (owner decisions 27-11-2026).
export interface StampConfig {
  mode: string; // none | drawn | image
  text: string;
  imageDataUrl: string | null;
}

export function RoundStamp({ stamp, word, size }: { stamp: StampConfig; word: string | null; size: "a4" | "card" }) {
  if (stamp.mode === "none") return null;
  const cls = size === "a4" ? "sb-stamp sb-stamp-a4" : "sb-stamp sb-stamp-card";
  if (stamp.mode === "image" && stamp.imageDataUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={stamp.imageDataUrl} alt="Stamp" className={`${cls} sb-stamp-img`} />;
  }
  return (
    <div className={cls}>
      <span className="ring">{stamp.text}</span>
      {word && <span className="word">{word}</span>}
    </div>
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
  .sb-stamp { border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; color: #1d4ed8; flex-shrink: 0; }
  .sb-stamp-a4 { width: 30mm; height: 30mm; border: 3px double #1d4ed8; transform: rotate(-8deg); }
  .sb-stamp-a4 .ring { font-size: 7px; font-weight: 900; letter-spacing: .03em; max-width: 24mm; }
  .sb-stamp-a4 .word { font-size: 12px; font-weight: 900; margin-top: 3px; }
  .sb-stamp-card { width: 9mm; height: 9mm; border: .3mm dashed #1d3fbf; padding: .5mm; }
  .sb-stamp-card .ring { font-size: 2.5pt; font-weight: 800; line-height: 1.1; }
  .sb-stamp-card .word { font-size: 3.4pt; font-weight: 900; margin-top: .3mm; }
  .sb-stamp-img { border: 0 !important; object-fit: contain; transform: none; padding: 0; }
  .sb-doc { text-align: right; }
  .sb-doc-a4 { font-size: 11px; line-height: 1.45; }
  .sb-doc-a4 .sb-sig { display: block; margin-left: auto; height: 14mm; max-width: 55mm; object-fit: contain; }
  .sb-doc-a4 .sb-sig-space { height: 14mm; }
  .sb-doc-card { text-align: center; font-size: 4.6pt; line-height: 1.2; min-width: 20mm; }
  .sb-doc-card .sb-sig { height: 4mm; max-width: 18mm; object-fit: contain; display: block; margin: 0 auto; }
  .sb-doc-card .sb-sig-space { height: 4mm; }
  .sb-muted { color: #64748b; font-style: italic; }
`;
