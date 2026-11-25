// Copies the pdf.js helper into public/vendor so the lab desk can read PDFs without internet.
// Runs automatically before `npm run dev` and `npm run build`.
import fs from "fs";
import path from "path";
const src = path.join("node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs");
const dir = path.join("public", "vendor");
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(src, path.join(dir, "pdf.worker.min.mjs"));
console.log("pdf.js worker copied to public/vendor");
