# KM Beauty Co: website and booking system

This is the real version of the demo: the website, online booking, team availability, policies and receipts, running on Node.js and PostgreSQL. You run it on your own computer and put it online with Cloudflare Tunnel.

Each step says what to do on **Windows**, with the Mac command after it where it's different.

---

## 1. Unzip and open a terminal in the folder

1. Unzip `km-beauty-co.zip` somewhere easy, such as `Documents\km-beauty-co`.
2. Open the folder, right-click an empty space and choose **Open in Terminal**. This opens PowerShell in that folder.
   *Mac: open Terminal, type `cd ` (with a space), drag the folder into the window and press Enter.*
3. Check Node and PostgreSQL are installed:
   ```
   node -v
   npm -v
   ```
   Both should print a version number.

## 2. Create the database

1. Open **SQL Shell (psql)** from the Start menu. It was installed with PostgreSQL.
   Press Enter to accept each default (Server, Database, Port, Username). Then type the password you chose when you installed PostgreSQL.
   *Mac (Postgres.app): click the elephant icon, then "Open psql".*
2. Run these two lines **one at a time**. Pick your own password in place of `ChooseAStrongPassword`:
   ```sql
   CREATE USER kmbeauty WITH PASSWORD 'ChooseAStrongPassword';
   CREATE DATABASE kmbeauty OWNER kmbeauty;
   ```
   Each should reply `CREATE ROLE` and then `CREATE DATABASE`. Type `\q` to leave.
3. So that backups work later, add PostgreSQL's tools to your PATH. In the Start menu, search **Edit the system environment variables**, then go to **Environment Variables** › **Path** › **Edit** › **New**. Add `C:\Program Files\PostgreSQL\17\bin`, using the version number your folder actually has. Close and reopen the terminal afterwards.

## 3. Fill in your settings

1. In the project folder, copy `.env.example` and name the copy `.env`:
   ```
   copy .env.example .env
   ```
   *Mac: `cp .env.example .env`*
2. Open `.env` in Notepad or VS Code and change:
   - `DATABASE_URL`: put the password from step 2 in place of `CHANGE_ME`.
   - `STUDIO_LAT` and `STUDIO_LNG`: in Google Maps, right-click the studio on Malindi Street and click the numbers at the top of the menu to copy them. The first number is LAT and the second is LNG. Distances are measured from here, so get this right.
   - Leave `PAYMENT_MODE=mock` for now, so no real money moves.

**Never share `.env` or upload it anywhere.** It holds your passwords.

## 4. Install and start

Run these in the terminal:
```
npm install
npm run db:setup
npm start
```
You should see `Database ready. Artists: Kaunda, Mambwe` and then `KM Beauty Co is running at http://localhost:3000`.

Open **http://localhost:3000** in your browser. Your site's pages are:
- `/`: home page
- `/book`: online booking
- `/policies`: policies and PDFs
- `/team`: the artists' area (also linked as **Team login** on the home page). See step 4b to create your logins.

### 4b. Create the artist logins
Each artist gets their own login. Run this once for each of you, using the email you want notifications sent to:
```
npm run artist -- Mambwe your-email@gmail.com
npm run artist -- Kaunda kaundas-email@gmail.com
```
It asks you to type a password (at least 8 characters). Run the same command again later to reset a forgotten password.

Once logged in at `/team`, each artist can:
- **Bookings:** see upcoming and past bookings, with who is doing each person, the client's phone (tap to WhatsApp), a map link for house calls, and the balance to collect.
- **My availability:** mark the hours you can't work. You can see the other artist's hours, but only change your own.
- **Clients:** search every client, see how many times they've booked and how much they've spent, their full booking history, and keep private notes (skin type, allergies, favourite looks).
- **Email list:** download clients who opted in to offers.
- **Settings:** choose which emails you get, and change your password.

**Automatic emails:**
- **To the artists:** a **new booking** email when a client pays, **tomorrow's schedule** every evening at `REMINDER_HOUR` (18:00 by default), and a **2-hour reminder** before each client.
- **To clients:** a reminder email the evening before their appointment (and on WhatsApp once a `booking_reminder` template is approved, with 5 variables: name, date and time, place, balance, reference).

These need the email settings in step 7. Until then, they're saved in the `outbox` folder so you can see them.

**Try a test booking.** With `PAYMENT_MODE=mock`, the payment "succeeds" 3 seconds after you tap Pay. WhatsApp and email aren't connected yet, so the receipts are saved as text files in the `outbox` folder. Open them to see exactly what clients will receive.

To stop the site, press `Ctrl + C` in the terminal. To start it again, run `npm start`.

## 5. Put it online with Cloudflare Tunnel

Keep `npm start` running in one terminal and open a **second** terminal for these steps.

### Option A: quick test link (no domain needed)
```
winget install --id Cloudflare.cloudflared
```
*Mac: `brew install cloudflared`*

Close and reopen the terminal, then run:
```
cloudflared tunnel --url http://localhost:3000
```
It prints a link like `https://random-words.trycloudflare.com`. Anyone can open your site with that link, including on their phone.
The link **changes every time** you restart it, and Cloudflare says quick tunnels are for testing only. Use it to try things out, not for clients.

### Option B: your own permanent address (for real clients)
1. Buy a domain, such as `kmbeautyco.com`, and add it to your Cloudflare account. Cloudflare walks you through changing the domain's nameservers.
2. In the Cloudflare dashboard, go to **Zero Trust › Networks › Tunnels**, then **Create a tunnel** › **Cloudflared**. Name it `kmbeauty`.
3. Choose **Windows** (or Mac). The dashboard shows an install command with a long token. Open the terminal **as Administrator** and paste it. It looks like `cloudflared.exe service install eyJ...`. The tunnel then starts by itself whenever the computer turns on.
4. Under **Public hostname**, add a hostname for your domain (for example `kmbeautyco.com` or `book.kmbeautyco.com`). Set the service type to **HTTP** and the URL to `localhost:3000`. Save.
5. Put the address in `.env` as `PUBLIC_URL=https://kmbeautyco.com`, then restart `npm start`.

## 6. Keep it running

- **Stop the computer from sleeping:** Settings › System › Power › Screen and sleep › "When plugged in, put my device to sleep after" › **Never**. Keep the laptop plugged in. A UPS helps with power cuts.
- **Keep the site running:** the site only runs while the `npm start` window is open. To keep it running in the background and restart it if it crashes:
  ```
  npm install -g pm2
  pm2 start server.js --name kmbeauty
  pm2 save
  ```
  Use `pm2 logs kmbeauty` to see what's happening and `pm2 restart kmbeauty` after changing `.env`.
- **Back up your bookings regularly:** `npm run backup` saves a copy into the `backups` folder. Copy that folder to Google Drive or a flash disk now and then.

## 7. Turn on the extra features (one at a time, when you're ready)

**Google Maps** (map on the booking page and road distance)
1. Go to console.cloud.google.com, create a project and add billing. Google gives a monthly free amount.
2. Enable **Maps JavaScript API** and **Distance Matrix API**.
3. Create two API keys:
   - a **browser key**, restricted to your website address, for `GOOGLE_MAPS_BROWSER_KEY`
   - a **server key**, restricted to the Distance Matrix API, for `GOOGLE_MAPS_SERVER_KEY`
4. Restart the site. Until you do this, clients use "Use my current location" and the distance is measured in a straight line.

**WhatsApp receipts** (Meta WhatsApp Cloud API)
1. Create a Meta Business account and a WhatsApp Business app at developers.facebook.com. Then add your number, 076 948 1325.
   **Check first:** a number that's being moved to the API may need to come off the normal WhatsApp Business app.
2. Create two message templates in the **Utility** category, each with a **Document** header:
   - `booking_confirmed`, with 7 body variables in this order: name, date and time, where, services, amount paid, balance, reference. For example:
     `Hi {{1}}, your KM Beauty Co booking is confirmed. 📅 {{2}} 📍 {{3}} 💄 {{4}} 💳 Paid {{5}}, balance {{6}} on the day. Ref {{7}}. Your policies are attached.`
   - `booking_policies`, with no variables. For example: `Here are the KM Beauty Co booking policies. Questions? Reply to this message.`
3. Once Meta approves them, fill in `WHATSAPP_TOKEN` and `WHATSAPP_PHONE_ID`. `PUBLIC_URL` must be set too, because WhatsApp downloads the PDFs from your site.

**Email receipts**
Receipts can be sent from kmbeautyco7@gmail.com:
1. In that Google account, go to **Security** and turn on **2-Step Verification**.
2. Search the account settings for **App passwords**, create one called `KM Beauty site`, and copy the 16-letter password.
3. In `.env`, set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=kmbeautyco7@gmail.com`, `SMTP_PASS=` the app password (no spaces), and `MAIL_FROM="KM Beauty Co <kmbeautyco7@gmail.com>"`. Then restart the site.

Gmail is fine to start with. If you send a lot of email later, switch to an email sending service such as Brevo.

**Real mobile money**
Sign up with a payment provider that supports MTN MoMo, Airtel Money and Zamtel Kwacha in Zambia, and get a merchant account. Then the provider's API gets connected in `src/payments.js`, where the comments say what goes where. Keep `PAYMENT_MODE=mock` until then.

## 8. Changing things

- **Photos:** put your pictures in `public/images/`. In `public/index.html`, replace each pink placeholder box (for example the one that says "Your best client photo") with `<img src="/images/your-photo.jpg" alt="Bridal makeup by KM Beauty Co" style="width:100%;border-radius:24px;object-fit:cover">`.
- **Prices, booking fees or times:** change them in `src/rules.js`, then update the price text in `public/index.html` and `public/policies.html` to match.
- **Policy PDFs:** these are in `public/docs/`. Replace a file with a new one of the same name.

## If something goes wrong

| What you see | What to do |
|---|---|
| `Database setup failed: password authentication failed` | The password in `DATABASE_URL` doesn't match the one in step 2. |
| `ECONNREFUSED ...:5432` | PostgreSQL isn't running. Start it from Services (Windows) or Postgres.app (Mac). |
| `EADDRINUSE` | The site is already running in another window. Close it or use `pm2 restart kmbeauty`. |
| `'cloudflared' is not recognized` | Close and reopen the terminal after installing. |
| Map doesn't show | Normal until you add `GOOGLE_MAPS_BROWSER_KEY`. Clients can still use "Use my current location". |
| No WhatsApp or email arrives | Check the `outbox` folder. Any message that couldn't be sent is saved there, and the terminal shows why. |
