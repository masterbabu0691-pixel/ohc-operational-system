# Vyora zero-internet camp – camp laptop guide

The camp laptop is the camp's **server**. Staff keep working on their **phones and tablets**, connected to the
laptop through a **Wi-Fi router**. No internet is needed during the camp.

```
Phones / tablets ──Wi-Fi──> Router ──> Camp laptop (system + data)
                                          │  whenever internet is there (automatic)
                                          ▼
                                   Main online system
```

## 1. One-time laptop setup (Super Admin / IT)

1. Laptop: Windows 10/11, 16 GB RAM, SSD, good battery. Turn on **BitLocker** (Windows disk encryption).
2. Install **Node.js 22 LTS** (nodejs.org).
3. Copy the Vyora project folder to the laptop (e.g. `C:\Vyora`), open a terminal in it and run `npm install`.
4. Double-click **`Start Camp Server.cmd`**. The first time it sets up the camp database and prepares the system
   (a few minutes). When it says **READY**, the camp server works.
5. Open **Windows Firewall** if Windows asks: allow Node.js on **private** networks.

## 2. Router setup (once)

1. Connect the laptop to the router's Wi-Fi (or cable).
2. In the router settings, give the laptop a **fixed address** ("DHCP reservation" / "static lease"), e.g.
   `192.168.1.10`. Then the phone address never changes: `https://192.168.1.10:3444`.
3. On the laptop: Settings → Network → the router's Wi-Fi → set **Private network**, and turn **off**
   "Connect automatically" for other Wi-Fi networks (so Windows never jumps away when there is no internet).
4. Use a router with a battery / small UPS. A **phone hotspot is not a router**: it restarts when mobile data is
   switched off and drops every device.

## 3. Before the camp (needs internet once)

1. Double-click **`Start Camp Server.cmd`**.
2. On the laptop open `http://localhost:3200` → the **Camp server** screen opens.
3. Main system address, your **Coordinator / Super Admin** email + password → **Show camps** → pick the camp →
   **Download**. The screen shows the reserved UHID numbers.
4. In the main system, that camp now shows "running on the camp server"; its Reception and camp-day desks work
   only on the laptop. Lab, office doctor and reports keep working online.

## 4. During the camp

* Keep the **Start Camp Server** window open.
* Phones / tablets on the router's Wi-Fi open the address the window shows, e.g. `https://192.168.1.10:3444`
  (first time: "not secure" warning → Advanced → Continue). Everyone signs in with their usual login.
* Whenever the laptop finds internet (even a hotspot for 2 minutes) it sends the camp's new work automatically.
  The Coordinator can see what is waiting and press **Send now** on the Camp server screen
  (`/camp-server`, Coordinator login).

## 5. After the camp

1. Give the laptop internet. Open `/camp-server` as the Coordinator, type **FINISHED**, press **Camp finished**.
2. The last data is sent, the camp opens again in the main system, unused UHIDs go back (issued first from now
   on), and the camp is wiped from the laptop.
3. Close the window with **Ctrl+C** (stops everything cleanly).

## If something goes wrong

* **Laptop lost or broken during a camp:** the Super Admin opens the camp in the main system and uses
  **Force unlock** (reason required). Work not yet sent from that laptop cannot arrive any more.
* **"Cannot reach the main system":** no internet – nothing is lost; it is sent later automatically.
* **"UHID block used up":** connect to the internet, send, and download a new block (rare: blocks have +30 % spare).
* **The window was closed by mistake:** double-click `Start Camp Server.cmd` again – the data is kept.
  To stop only the database: `node scripts/camp-server/local-db.mjs stop`.
