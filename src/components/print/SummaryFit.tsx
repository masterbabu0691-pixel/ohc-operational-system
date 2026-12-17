"use client";
// Owner 17-12-2026: one A4 page with sign + stamp whenever it fits (slightly long reports shrink down to 85 %). When
// it still does not fit it continues on a SECOND A4 page with the letterhead (or its blank space), the employee details from above
// the report heading (exam date, client, agency, serial no, UHID + name and emp code) and the footer; page 1 keeps
// the employee details and whatever else fits, page 2 continues with the rest, then the signature. Never cut off. Runs AFTER React has taken over the page (changing it earlier breaks hydration);
// sets <html data-fit-done="1"> so the PDF maker waits for it.
import { useEffect } from "react";

/** Owner 17-12-2026: a report a little too long for one page is made slightly smaller (down to 85 %, still easy to
 *  read) so it stays ONE page with sign + stamp; only if it still does not fit does it go onto a second page. */
const MIN = 0.85;

function availOf(page: HTMLElement) {
  const cs = getComputedStyle(page);
  return page.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
}
function reset(inner: HTMLElement) {
  inner.style.zoom = "";
  inner.style.width = ""; // never set: a % width is not shrunk by the zoom in Chrome (content was cut on the right); auto fills the page
  inner.style.minHeight = "0";
}
/** Shrinks the page content until it fits; true when it fits. */
function shrink(page: HTMLElement): boolean {
  const inner = page.querySelector<HTMLElement>(".a4in");
  if (!inner) return true;
  reset(inner);
  const avail = availOf(page);
  const h = inner.getBoundingClientRect().height; // natural height, on screen
  if (h <= avail + 1) {
    inner.style.minHeight = "";
    return true;
  }
  let z = Math.max(MIN, avail / h - 0.005);
  for (let i = 0; i < 6; i++) {
    inner.style.zoom = String(z);
    const hz = inner.getBoundingClientRect().height; // after shrinking, on screen
    if (hz <= avail + 1) {
      inner.style.minHeight = `${Math.floor(avail / z)}px`; // inside the zoom = exactly the page
      return true;
    }
    if (z <= MIN) break;
    z = Math.max(MIN, z * (avail / hz) - 0.005);
  }
  reset(inner);
  inner.style.minHeight = "";
  return false;
}
function overflowVisible(page: HTMLElement) {
  page.style.height = "auto";
  page.style.overflow = "visible";
  page.classList.add("a4-long");
}
function split(page: HTMLElement) {
  const inner = page.querySelector<HTMLElement>(".a4in");
  if (!inner) return;
  const kids = Array.from(inner.children) as HTMLElement[];
  if (kids.length < 6) return overflowVisible(page);
  const header = kids[0];
  const foot = kids[kids.length - 1];
  const sign = kids[kids.length - 2];
  const middle = kids.slice(1, kids.length - 2); // dates, title, employee details, history, …
  const KEEP = 3; // dates + title + employee details stay on page 1
  const p2 = document.createElement("section");
  p2.className = "a4 a4-cont";
  const draft = page.querySelector(".draft");
  if (draft) p2.appendChild(draft.cloneNode(true));
  const in2 = document.createElement("div");
  in2.className = "a4in";
  p2.appendChild(in2);
  in2.appendChild(header.cloneNode(true));
  // employee details again (the table above the report heading) + name / emp code, so page 2 stands on its own
  const idTable = middle[0].cloneNode(true) as HTMLElement;
  const person = new Map(
    Array.from(inner.querySelectorAll("td.k")).map((td) => [td.textContent?.trim() ?? "", td.nextElementSibling?.textContent?.trim() ?? ""] as const),
  );
  const who = ["Name", "Emp Code"].filter((k) => person.get(k));
  if (who.length) {
    const tr = document.createElement("tr");
    for (const k of who) {
      const th = document.createElement("td");
      th.className = "k";
      th.textContent = k;
      const td = document.createElement("td");
      td.textContent = person.get(k) ?? "";
      if (who.length === 1) td.colSpan = 3;
      tr.append(th, td);
    }
    idTable.querySelector("tbody")?.prepend(tr);
  }
  idTable.classList.add("cont-id");
  in2.appendChild(idTable);
  const contNote = document.createElement("div");
  contNote.className = "cont-note";
  contNote.textContent = "Medical examination report – continued (page 2)";
  in2.appendChild(contNote);
  page.parentNode?.insertBefore(p2, page.nextSibling);
  inner.appendChild(foot.cloneNode(true)); // page 1 keeps a footer too
  in2.appendChild(sign);
  in2.appendChild(foot); // signature + footer at the end of page 2
  const avail = availOf(page);
  reset(inner);
  for (let i = middle.length - 1; i >= KEEP; i--) {
    if (inner.getBoundingClientRect().height <= avail + 1) break;
    in2.insertBefore(middle[i], in2.children[3]); // after page 2's letterhead + employee details, in order
  }
  page.dataset.split = "1";
  if (!shrink(page)) overflowVisible(page);
  if (!shrink(p2)) overflowVisible(p2);
}
function fitAll() {
  document.querySelectorAll<HTMLElement>(".a4").forEach((page) => {
    if (page.dataset.split === "1" || page.classList.contains("a4-cont")) return;
    if (!shrink(page)) split(page);
  });
  document.documentElement.dataset.fitDone = "1";
}

export function SummaryFit() {
  useEffect(() => {
    // fonts and the logo / signature images change heights: fit once everything is laid out
    const run = () => requestAnimationFrame(() => fitAll());
    if (document.readyState === "complete") run();
    else window.addEventListener("load", run, { once: true });
    window.addEventListener("beforeprint", fitAll);
    return () => window.removeEventListener("beforeprint", fitAll);
  }, []);
  return null;
}
