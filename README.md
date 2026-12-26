# SpicySpace backend

The Node.js API for SpicySpace: PG, hotel and apartment management. The app itself is in the separate `spicyspace-frontend` project.

The data is kept in **Cloud Firestore** (Firebase).

## 1. Set up Firebase

1. In the [Firebase console](https://console.firebase.google.com), create a **new project** for SpicySpace. Do not use one that already has data in Firestore, because the collection names could clash.
2. Open **Firestore Database** and create a database in **production mode**. For India, choose the location `asia-south1` (Mumbai). It cannot be changed later.
3. Open **Project settings > Service accounts** and press **Generate new private key**. A JSON file downloads.

Leave the security rules as they are (everything blocked). Only this backend uses the database, and its key is not affected by those rules.

## 2. Start it on your computer

You need Node.js 22 or newer.

```
npm install
cp .env.example .env        (Windows: copy .env.example .env)
```

Open `.env` and fill in three values from the JSON file:

| In `.env` | In the JSON file |
|---|---|
| `FIREBASE_PROJECT_ID` | `project_id` |
| `FIREBASE_CLIENT_EMAIL` | `client_email` |
| `FIREBASE_PRIVATE_KEY` | `private_key` |

Copy the private key with its double quotes and every `\n`, all on one line:

```
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----\n"
```

Set your own super admin login in the same file:

```
SUPER_ADMIN_EMAIL=you@yourcompany.com
SUPER_ADMIN_PASSWORD='at least 8 characters'
```

Then:

```
npm run seed
npm run dev
```

The API runs at http://localhost:4000/api. `npm run seed` adds sample properties to an empty database. Skip it to start empty.

**Keep the key private.** It opens the whole database. Never put it in the app, on GitHub or in a chat. If it gets out, delete it in the Google Cloud console under Service accounts and make a new one.

### Super admin login

- The account is created in Firestore when the server starts. Only a bcrypt hash of the password is stored, so nobody can read the password there.
- To change the email or password, change `.env` and restart. A new password signs out every device.
- If the password is reset with "Forgot password" in the app, that one stays until you write a different one in `.env`.
- `SUPER_ADMIN_PHONE` is optional and adds OTP sign-in.
- It takes over the sample super admin, so `super@example.com` stops working.

### Sample logins

The email logins all use the password `demo1234`. For a mobile login, the OTP is printed in the terminal where the backend runs.

| Role | Mobile | Email |
|---|---|---|
| Super admin (only if none is set in `.env`) | 12345 00000 | super@example.com |
| PG admin | 12345 00001 | joseph.mathew@example.com |
| Hotel admin | 12345 00002 | prakash.singh@example.com |
| Apartment admin | 12345 00003 | sanjay.bhat@example.com |
| PG resident | 12345 10004 | |

To start again, stop the backend, delete the data in the Firebase console and run `npm run seed`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Runs the API and restarts when a file changes |
| `npm start` | Runs the API |
| `npm test` | Runs the tests in memory; your Firebase project is not touched |
| `npm run seed` | Adds sample data to an empty database |

## Going live

1. **Database.** Use a separate Firebase project for the live app, so test data never mixes with real data. Put its three values in the settings of your hosting service.
2. **Secret.** Set `NODE_ENV=production` and a random `JWT_SECRET` (`.env.example` shows how to make one).
3. **SMS and WhatsApp.** Set `MESSAGE_PROVIDER=webhook` and `MESSAGE_WEBHOOK_URL`. Each message is sent there as JSON: `{ channel, to, message, kind }`. If your SMS company needs another format, change `sendMessage` in `src/services/messaging.js`; it is the only place that sends messages. In India, SMS needs a DLT-registered sender and templates, and WhatsApp needs approved templates, so the OTP and reminder texts must match the ones you register.
4. **Email.** Set `SMTP_URL` for password reset codes.
5. **HTTPS.** Put the API behind HTTPS (for example nginx) and set `TRUST_PROXY=1`. Phones refuse plain http in release builds.
6. **Web address.** Add the address of your website to `CORS_ORIGINS`.
7. **Backups.** Turn on scheduled backups for Firestore (this needs the paid Blaze plan) and back up the `uploads` folder. Complaint photos are kept there, on the server's disk, not in Firebase.

With `NODE_ENV=production` the server will not start while the secret, messages or email are still on their development settings.

## Rules built in

- Rent is charged per calendar month, in full, on the due day the admin chose. Someone who joins after the due day pays on the joining date.
- A hotel bill is the nightly price times the nights, due at check-out.
- Payments clear the oldest bill first. Deposits are recorded but not counted as income.
- The app fee is due on the 10th. A new account has 7 days for its first payment.
- The super admin can block and release any account. While it is blocked, its admin and residents cannot sign in and its public form is closed. Nothing is deleted.
- With automatic blocking on (the default), an account with an unpaid app fee from an earlier month is blocked when the next month starts. It is released when those months are paid. An account released by hand stays open until the next month starts. An account blocked by hand opens only when it is released by hand.
- A blocked account still owes what was due, and new fees stop from the month after.
- One mobile number or email can have many accounts. After OTP, the person chooses from all of them. With a password, only the accounts that have that password open; if that is one, it opens straight away.
- To give an owner a second property, add it with the same mobile number (and the same email, if you enter one). Leave the password empty to keep their password, or type a different one to keep that property separate.
- "Forgot password" changes the password of every account with that email.
- When adding a resident, the number may already be in use anywhere. The same name and number at the same property counts as the same person with one more place. A different name is a different person, and the public link then asks which of them it is.
- Government proof photos are optional and kept as base64 in Firestore, in `stays/{stay}/files/proof`, at most 700 KB each. Only that property's admin and the super admin can open them. They stay until the admin deletes them.
- The public link asks for a mobile number and finds only someone staying at that property now. It shows their first name and room. The number is not checked with an OTP, so anyone who has the link and knows a resident's number can see that, send a complaint, change a meal or set a leaving date for them. After 15 numbers that are not found, that internet address must wait 15 minutes.
- Someone whose number is not registered can still send a complaint with their name.
- Leaving date (PGs and apartments): a resident can choose the notice period (30 days to begin with, the admin can change it) or any date within a year. It shows on their bed or flat. Nothing else happens by itself: the admin marks the place vacant, and rent is charged until then.
- Food (PGs only): residents choose morning, afternoon and night for today and tomorrow, until the closing time the admin sets (7 am, 11 am and 6 pm to begin with). Records of earlier days are deleted just after midnight, or when the server next starts.
- When a bed, room or flat is marked vacant, that person can no longer sign in. An unpaid balance stays in the payment list.
- Reminders go out at the time each property chose, once a day at most per person. The server must be running at that time or later that day.

Fees, categories and starting room types are in `src/catalog.js`.

## Folders

```
src/routes       auth, super, admin, user and public form addresses
src/services     money, blocking, reminders, complaints, food, notice, proof photos, OTP codes, messages
src/middleware   sign-in and permission checks
src/db.js        connection to Firestore and the list of collections
scripts          seed
test             API tests
```

## Good to know about Firestore

- No indexes need to be created by hand.
- Firestore counts every document read and written, and the free plan has a daily limit. The dashboard uses saved monthly totals instead of reading every payment, and a room map reads all rooms as one document. If the daily limit is reached, the app says so and works again when the limit resets.
- Do not edit amounts by hand in the Firebase console. The monthly totals and balances are saved separately and would no longer match.
- A property can have up to 1000 rooms.

To run the tests on Google's Firestore emulator instead of in memory, start it and set `FIRESTORE_EMULATOR_HOST`. **The tests delete everything in the emulator.**
