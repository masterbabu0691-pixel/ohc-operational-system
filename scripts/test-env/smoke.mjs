import fs from "fs";
const [root, credsFile] = process.argv.slice(2);
const m = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const id = Object.entries(m.node).find(([, v]) => Object.values(v.workers)[0].exportedName === "loginUser")[0];
const B = "http://localhost:3100";
const pages = ["/admin", "/admin/users", "/clients", "/camps", "/reception", "/nurse", "/phlebotomy", "/lab", "/diagnostics", "/doctor", "/doctor/field", "/doctor/office", "/mrd", "/coordinator", "/exit"];
let bad = 0;
for (const [email, { role, password }] of Object.entries(creds)) {
  if (email.startsWith("noreg")) continue;
  const r = await fetch(B + "/login", { method: "POST", headers: { "Next-Action": id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: B }, body: JSON.stringify([email, password]) });
  const cookie = r.headers.get("set-cookie")?.match(/ohc_session=[^;]+/)?.[0];
  const row = [];
  for (const p of pages) {
    const g = await fetch(B + p, { redirect: "manual", headers: { Cookie: cookie } });
    if (g.status >= 500) bad++;
    row.push(g.status === 200 ? "200" : g.status >= 300 && g.status < 400 ? "→" : String(g.status));
  }
  console.log(role.padEnd(22), row.join(" "));
}
console.log("pages:".padEnd(22), pages.map((p) => p.split("/").pop() || "/").join(" "));
console.log(bad ? `${bad} SERVER ERRORS` : "no server errors (200 = opens, → = redirected to own landing page)");
