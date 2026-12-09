# Vyora zero-internet camp – complete guide

From getting the package onto the laptop → running the camp without internet → sending everything to the
main system → finishing the camp.

```
Phones / tablets ──Wi-Fi──> Router (or hotspot for testing) ──> Camp laptop = CAMP SERVER
                                                                   │ whenever internet is there
                                                                   ▼ (automatic, every minute)
                                                             MAIN online system
```

**Who works where on camp day**

| On the camp server (no internet needed) | On the main online system (needs internet) |
|---|---|
| Reception (check-in, UHID, walk-ins), Nurse / vitals, Phlebotomy, Field doctor, Diagnostics (X-ray, ECG, PFT, eye, audio …) | Pathology lab, Office doctor review, Specialist, Reports / Excel / cards |

While the camp is on the camp server, the main system shows that camp **view-only** for the camp-day desks.

---

## Part 1 – What you need

* **Camp laptop:** Windows 10/11, 16 GB RAM, SSD, good battery (turn on **BitLocker** – disk encryption).
* **Wi-Fi router** with a battery / small UPS. (A phone hotspot is fine for **testing only** – it restarts and
  drops every device when mobile data is switched on/off.)
* **Internet once** on the laptop for the installation, and once before the camp (to download the camp).
* A **Coordinator or Super Admin** login of the main system.

---

## Part 2 – Make the package (on the office PC, any time the system is updated)

1. In the project folder run: `npm run camp:package`
2. This makes **`D:\Vyora-Camp-Server.zip`** (about 1–2 MB). It contains only the program – **no passwords and
   no patient data**.
3. Copy the ZIP to the laptop (pen drive, Google Drive, email to yourself …).

---

## Part 3 – Install on the laptop (one time, needs internet, about 15 minutes)

1. **Install Node.js:** open **nodejs.org** → download **"LTS"** (Windows Installer) → run it → Next, Next,
   Finish (keep all default ticks).
2. **Unzip the package** to **`C:\Vyora`** (right-click the ZIP → Extract All → type `C:\Vyora`).
   Do not put it in Downloads, Desktop or OneDrive.
3. Open the folder `C:\Vyora`, click in the **address bar** at the top, type **`cmd`** and press **Enter**.
   A black window opens in that folder.
4. Type **`npm install`** and press **Enter**. Wait until it finishes (3–5 minutes). Yellow "warn" lines are
   normal. Close the black window.
5. **Double-click `Start Camp Server.cmd`**. The first time it:
   * sets up the camp database,
   * prepares the system for this laptop (3–5 minutes),
   * creates the database tables,
   * and then shows **READY** and the address for phones, e.g.
     `Phones / tablets on the camp Wi-Fi:  https://192.168.1.10:3444`
6. If **Windows Firewall** asks: tick **Private networks** → **Allow access**.

Installation is done. From now on step 5 takes only a few seconds.

---

## Part 4 – Network setup (one time per router)

1. Connect the laptop to the router's Wi-Fi.
2. In the router settings give the laptop a **fixed address** ("DHCP reservation" / "static lease"),
   e.g. `192.168.1.10` – then the phone address is always the same.
3. On the laptop: Settings → Network → the router's Wi-Fi → **Private network**. Turn **off**
   "Connect automatically" for other Wi-Fi networks (Windows must not jump away when there is no internet).
4. To find the laptop's address any time: it is printed in the Start Camp Server window, or open `cmd` →
   type `ipconfig` → **IPv4 Address**.

---

## Part 5 – Before the camp: download the camp (needs internet once)

1. Double-click **`Start Camp Server.cmd`** and wait for **READY**.
2. On the laptop open **`http://localhost:3200`** → the **Camp server** screen opens.
3. Fill in:
   * **Main system address** – the live site address (e.g. `https://…vercel.app`).
     *For testing on the office PC: `http://<office PC address>:3000`.*
   * Your main-system **email** and **password** (Coordinator / Super Admin).
4. Press **Show camps** → tick the camp → **Download this camp to the camp server**.
5. The screen shows the camp name and the **reserved UHID numbers** (e.g. `2138–2187`). The block is
   pre-registered people + 30 % + 20 (at least 50). The laptop issues UHIDs only from this block.
6. In the main system this camp now shows **"running on the camp server"**.

A camp marked **"already on a camp server"** cannot be chosen – finish it on that camp server first
(or, if that laptop is lost, see Part 10).

---

## Part 6 – Camp day (no internet needed)

1. Laptop on, plugged in, connected to the router. Double-click **`Start Camp Server.cmd`** → **READY**.
   **Keep this window open all day.** Do not let the laptop sleep (lid open, power plan "never sleep").
2. Staff connect their **phones / tablets** to the router's Wi-Fi and open the address from the window,
   e.g. **`https://192.168.1.10:3444`**.
   * First time: "Your connection is not private / not secure" → **Advanced** → **Continue / Proceed**.
3. Everyone signs in with **their usual login** and chooses the camp. Work exactly as normal:
   * **Reception** – Check In & Measure, On-Site Walk-In → UHID comes from the reserved block.
   * **Nurse, Phlebotomy, Field doctor, Diagnostics** – as usual.
4. The camera (barcode / photo) works because the address is **https**.
5. **Pen drive copy (do this first, every camp – added 09-12-2026):** plug a pen drive into the laptop, open
   **`/camp-server`** as the Coordinator → **Pen drive copy** → type the drive letter (e.g. **`E:\`**) →
   **Save & copy now**. The box turns **green** with the time of the last copy. From then on the laptop copies the
   whole camp to the drive **every 5 minutes**, with zero internet. **Red** = the drive is missing or full – plug it
   back in; it tries again every minute. Keep the pen drive with the Coordinator (it holds patient data).

---

## Part 7 – Sending to the main system (automatic)

* Whenever the laptop has internet (even a phone hotspot for 2 minutes) it **sends new work automatically
  every minute** – only what changed, safe to repeat, nothing is lost if the internet drops halfway.
* To check: open **`https://<laptop address>:3444/camp-server`** and sign in as the **Coordinator**.
  * Each item shows **"N waiting"** or **"sent"**.
  * **Send now** sends immediately.
  * "No internet / main system not reachable" = just no internet – the work stays safely on the laptop.
* After sending, the people, vitals, samples and diagnostics appear on the main system, so the lab and
  office doctor can work online during the camp.
* **HELD items (red list, added 09-12-2026):** if the main system refuses one record (for example a kit barcode
  that is already used by another person online), only that record is held – everything else is still sent.
  The list says who and why. Fix it (e.g. correct the kit at Phlebotomy / Coordinator), then press **Send now**.
  **Camp finished** is not allowed while anything is held, so nothing is ever wiped before it is sent.

---

## Part 8 – After the camp: Camp finished (needs internet)

1. Give the laptop internet.
2. Open **`/camp-server`** as the Coordinator. Wait until everything shows **sent** (or press **Send now**).
3. Type **`FINISHED`** in the box and press **Camp finished**. This:
   * sends the last data,
   * **unlocks** the camp in the main system (all desks work online again),
   * **returns unused UHIDs** (they are issued first from now on – no gaps are wasted),
   * **wipes** the camp from the laptop.
4. Check on the main system that the camp's people are there.
5. Close the Start Camp Server window with **Ctrl+C** (answer **Y**) – this stops everything cleanly.

---

## Part 9 – Everyday use

| To … | Do |
|---|---|
| Start | Double-click `Start Camp Server.cmd`, wait for READY |
| Stop | In that window press **Ctrl+C**, then **Y** |
| Window closed by mistake / power cut | Double-click `Start Camp Server.cmd` again – all data is kept |
| Update to a new version | Make a new package (Part 2), unzip it **over** `C:\Vyora` (keep the `camp-data` folder and the `.env.camp` file), run `npm install`, delete the `.next` folder, start again. Do this only when **no camp is on the laptop**. |

---

## Part 10 – Problems

| You see | Meaning / what to do |
|---|---|
| Phone: page does not open | Phone on the same Wi-Fi as the laptop? Address = **laptop's** address (not the phone's) with `https://` and `:3444`. Is the window showing READY? Firewall allowed (Part 3.6)? |
| "not secure" warning | Normal for the camp server – Advanced → Continue |
| "No internet / main system not reachable" | Nothing lost – it is sent automatically later |
| "UHID block used up" | Connect internet, Send now, then ask the Super Admin (rare: the block has +30 % spare) |
| Download: "already on a camp server" | Finish the camp on that laptop first |
| Laptop lost / broken during a camp | Super Admin opens the camp in the main system → **Force unlock** (reason required). Work that was not yet sent from that laptop cannot arrive any more. |
| "Camp database could not start" | Restart the laptop and start again. Still failing: send `C:\Vyora\camp-data\postgres.log` to IT |

---

## Part 11 – Test drill (office PC = main system, laptop = camp server, phone = staff)

Use this to practise the whole day before a real camp.

1. Office PC: main system (demo) running → address `http://<PC address>:3000`.
2. Laptop: Parts 3 and 5 (main system address = `http://<PC address>:3000`). Pick a camp that is
   **not** on another camp server.
3. Phone + laptop + PC on the same Wi-Fi. Phone opens `https://<laptop address>:3444`.
4. **Simulate "no main system":** disconnect **the office PC** from Wi-Fi (in this drill the PC is the main
   system). On the phone: check in a pre-registered person (UHID from the block), add a walk-in, save vitals.
   `/camp-server` shows **waiting** items and "main system not reachable".
5. Reconnect the office PC → within a minute everything is **sent**; the people appear on the main system
   with **the same UHIDs**.
6. Part 8: **Camp finished** → camp unlocked, unused UHIDs returned.
