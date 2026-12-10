# FP2 Development Chat Log (Claude Code)

_The original conversation was mostly in Korean. This is a full English translation, not a summary. For each turn it includes Claude's final reply, plus any reply Claude sent after a background check finished. Replies Claude originally wrote in English are kept as they were._

## 🙋 Me

https://www.figma.com/design/HanLu6KUhIIqNX8IlMQzSl/HCDE_FP?node-id=0-1&p=f&t=H7X7yaDrgFsdXA77-0
This ERD and the full PaperPet data structure summary
1. Basic principles
All data is stored under users/{uid}. The security rule only needs one line: "only the signed-in user can read and write their own data."
PDF files live in Firebase Storage, and Firestore only stores the path (pdfPath).
Paper info and citation relationships come from the Semantic Scholar API.
2. Collections
Collection	Role
users/{uid}	User (Firebase Auth)
papers/{paperId}	Paper node in the graph. ID = Semantic Scholar paperId, so there are no duplicates. If hasPdf is false, it's a dashed node.
↳ axes (embedded map)	Six-axis card: novelty, significance, gap, approach, results, data
citations/{id}	Paper ↔ paper citation line
annotations/{id}	Highlight/memo node. Gets six-axis tags, and memos can also be attached to a whole paper without a highlight.
links/{id}	Interpretive links I make. The starting point is always an annotation.
pet/state	Pet level, xp, stage
petMessages/{id}	Conversation with the pet. Requests like adding a paper also happen here.
activities/{id}	Records of adding, reading, and memoing papers. The source of the pet's xp.
3. Three kinds of connections
Kind	Meaning	Stored in	Shown in graph
Automatic citation	B is in A's references (API)	citations, source: "api"	Solid gray line
Manually marked citation	A citation the API missed (KCI papers, theses, papers with only bibliographic info, etc.)	citations, source: "user"	Dashed gray line
Interpretive link	"This sentence connects to that paper" (with evidence)	annotations + links	Dashed yellow line
Citations are facts; links are my interpretation. I made sure interpretations always come with evidence (highlight, memo, six-axis tag).
When reloading citations, only source == "api" is refreshed, so manually marked citations aren't deleted.
4. How it becomes a graph (react-force-graph)
nodes = papers + annotations
links = citations (api / user)   → solid / dashed gray
      + links                    → dashed yellow
      + annotation.paperId       → attaches the memo node to its paper


Build it based on this. I'll use Firebase for the database. Tell me if you need anything.

## 🤖 Claude

I built the app in the [paperpet/](paperpet/) folder following the Figma ERD and the data structure summary. The stack is React, Vite, TypeScript, Firebase, react-force-graph-2d, and react-pdf. The build finished without errors. I also confirmed that the graph, paper panel, memo panel, and pet chat render correctly with temporary sample data. However, **I haven't connected it to a real Firebase project yet.** There are no config values, so login, saving, and PDF upload are untested.

**How your structure went into the code**
- **Where data lives:** All data is under `users/{uid}`. [firestore.rules](paperpet/firestore.rules) is the single line "only the signed-in user can read and write their own data." I put the same rule in Storage.
- **Three kinds of connections:** They look like this in the graph.
  - Automatic citation: solid gray line
  - Manually marked citation: dashed gray line
  - Interpretive link: dashed yellow line. The starting point is always a memo.
- **Reloading citations:** Only citations with `source == "api"` are deleted and rewritten. So manually marked citations stay.
- **Node shapes:**
  - Papers without a PDF have a dashed border.
  - Highlight memos are diamonds, and whole-paper memos are squares.
  - Memo nodes are attached to their paper.
- **Adding papers:** Search Semantic Scholar by title, DOI, or arXiv link. KCI papers and theses can be entered manually, and their ID becomes `manual_*`.
- **Reading PDFs:** Dragging over text saves a highlight. You can attach a memo and six-axis tags with it.
- **Pet:** It gets +10 xp for adding a paper, +15 for finishing one, and +3 for a memo. When it levels up, it grows from egg → baby → adult. In the chat you can say "add the ○○ paper," paste a DOI, or say "find the PDF." The pet only answers by fixed rules. I didn't attach an AI model.

Two parts that were hard to build exactly as in the ERD, and what I decided:
- To hold a list of candidates when the pet suggests papers, I added one field, `candidates`, to `petMessages`. It's not in the ERD.
- I picked the xp values and level thresholds myself (1 level per 100 xp, baby from level 2, adult from level 5). You can change them in [db.ts](paperpet/src/lib/db.ts).

**What you need to prepare to run it** (detailed steps are in [README.md](paperpet/README.md))
1. Create a Firebase project and turn on three things: Google sign-in, Firestore, and Storage. Storage may require the Blaze plan.
2. Put the web app config values in `.env`. The template is in [.env.example](paperpet/.env.example).
3. Apply [cors.json](paperpet/cors.json) to the Storage bucket. Without it, uploaded PDFs won't open in the reader.
4. A Semantic Scholar API key is optional, but I recommend getting one. When I checked, requests sent without a key were immediately blocked with 429 (rate limit exceeded).

Once I have the config values, I'll put them in `.env` and actually run everything from login to adding papers to connecting citations.

```bash
cd paperpet && npm run dev
```

---

## 🙋 Me

I did 1 and 2. What's 3?

## 🤖 Claude

First, I fixed one thing in step 2. The JS code from the Firebase console had been pasted into `.env` as is, so the app couldn't read the config values. I changed it to the `VITE_FIREBASE_API_KEY=...` format the app reads. I backed up the original to `/private/tmp/claude-501/s/242047351202/scratchpad/env.backup`.

##### Step 3: What is the Storage CORS setting?

CORS is a browser security rule. It stops a web page from freely reading files at a different address (domain). The app runs on `localhost` and the PDFs are in the `firebasestorage.app` bucket, so the addresses differ.

- **Upload:** The Firebase SDK handles it, so it works without this setting.
- **Reading PDFs:** When the PDF reader downloads a file to draw it on screen, the browser blocks it. So you need to set a one-time permission on the bucket saying "these files may be read."

This setting doesn't weaken security. It only allows downloads (GET), and who can read is still decided by the Storage security rules (only you).

###### How to do it

This Mac doesn't have `gcloud`. So the simplest way is Google Cloud Shell in the browser.

1. Go to https://console.cloud.google.com and choose **hcde-fp** in the project picker at the top.
2. Click the terminal icon at the top right (**Activate Cloud Shell**).
3. Paste the two lines below into the terminal that opens.

```bash
echo '[{"origin":["*"],"method":["GET"],"maxAgeSeconds":3600}]' > cors.json
```

```bash
gcloud storage buckets update gs://hcde-fp.firebasestorage.app --cors-file=cors.json
```

4. To check, run the command below. If you see `cors_config` and `GET` in the result, you're done.

```bash
gcloud storage buckets describe gs://hcde-fp.firebasestorage.app --format="default(cors_config)"
```

###### One more: deploying the security rules

This step is in the README, but I left it out of the last list. The `firebase` CLI is already installed on this Mac. Doing the following uploads the "only you can read and write" rules.

```bash
cd /Users/<user>/Desktop/HCDE_FP/paperpet && firebase login && firebase use hcde-fp && firebase deploy --only firestore:rules,storage
```

If you skip this step, one of two things happens. Either reads and writes are blocked by the default rules, or, if you created it in test mode, anyone can access the data for 30 days.

Once that's done, run it with `npm run dev` and try Google sign-in first. Tell me if anything doesn't work.

---

## 🙋 Me

> (pasted)

```text
<user>@cloudshell:~ (hcde-fp)$ gcloud storage buckets update gs://hcde-fp.firebasestorage.app --cors-file=cors.json
Updating gs://hcde-fp.firebasestorage.app/...                                              
ERROR: gs://hcde-fp.firebasestorage.app not found: 404.
  Completed 0
```

I'm getting this?

## 🤖 Claude

404 means **a bucket with that name doesn't exist yet**. There are usually two possible causes.

**1. Storage hasn't been started yet (most common)**
The `storageBucket` address in `.env` is a name Firebase reserves in advance. The actual bucket is only created when you start Storage in the Firebase console.

**2. The bucket has a different name**
Projects created the old way use names like `hcde-fp.appspot.com`.

###### Check this first

Run the command below in the same Cloud Shell.

```bash
gcloud storage buckets list --format="value(name)"
```

**If nothing comes up → you need to start Storage**
1. Open the **hcde-fp** project at https://console.firebase.google.com.
2. In the left menu, click **Build → Storage → Get started**.
   - If it asks you to upgrade your plan (Blaze), you need to go ahead. New projects can only use Storage on the Blaze plan. You register a payment card, but the free usage is generous, so for a personal assignment it's usually $0.
   - I recommend `asia-northeast3` (Seoul) for the location.
   - Pick any security rules. We'll overwrite them with ours later.
3. When it's done, you'll see an address like `gs://hcde-fp.firebasestorage.app` at the top of the Storage screen.
4. Go back to Cloud Shell and run the command again. `cors.json` has already been created.

```bash
gcloud storage buckets update gs://hcde-fp.firebasestorage.app --cors-file=cors.json
```

**If a name comes up → run it with that name**
For example, if `hcde-fp.appspot.com` came up:

```bash
gcloud storage buckets update gs://hcde-fp.appspot.com --cors-file=cors.json
```

In that case the app config needs to match too. Tell me the name, and I'll change `VITE_FIREBASE_STORAGE_BUCKET` in `.env` to it.

---

## 🙋 Me

How do I get Blaze and the $300 free credit?

## 🤖 Claude

You have to enter the payment info yourself, so I can't do it for you. I'll walk you through the steps. In short: **when you start a free trial on your first billing account, the $300 credit is attached, and when you link that billing account to the Firebase project, it becomes Blaze.**

##### Option A: Directly from the Firebase console (simplest)

1. Open **hcde-fp** at https://console.firebase.google.com.
2. Click **Upgrade** next to **Spark (free)** at the bottom left, or follow the upgrade prompt from Storage → Get started.
3. Choose **Create a Cloud Billing account**.
   - If this is your first time using Google Cloud with this Google account, you'll be offered the **$300 free trial credit** during this process.
   - Enter your country and card info. It's for identity verification, so a small authorization may be placed and then canceled.
4. Once linked, the project changes to **Blaze**.

##### Option B: Get the credit first, then link

1. Click **Get started for free** at https://console.cloud.google.com/freetrial. This creates a billing account with the $300 credit attached.
2. When you upgrade in the Firebase console, choose **Select an existing billing account** and pick the account you just made.

##### Good to know

- **Conditions:** The $300 is only for **new Google Cloud customers**. You usually have to use it within 90 days. If you've used a trial with the same account before, you may not get it. The exact conditions can change, so follow what the sign-up screen says.
- **Actual cost:** At a personal scale like this app, almost everything fits within the Firestore and Storage free usage. Even without credit, it's usually $0.
- **Budget alert recommended:** Just in case, create a budget of $1 or $5 in the Google Cloud console → **Billing → Budgets & alerts**. You'll get an email if you go over. It only sends alerts; it doesn't stop anything automatically.
- **Student credit:** If this is an SNU class assignment, ask your professor or TA whether there's a **Google Cloud education credit (coupon)**. Sometimes they're handed out per class, and sometimes they can be used without registering a card.

Once it switches to Blaze, go through Storage → Get started again. Then run the earlier CORS command again in Cloud Shell.

---

## 🙋 Me

Is this right? I got the $300.

_(1 screenshot attached)_

## 🤖 Claude

Yes, just click **Continue** as is. Glad you got the $300 credit.

- **Free location + US-EAST1 is right.** Last time I recommended Seoul, but on this screen a free location is better. Seoul is under "All locations," so the free usage doesn't apply. US-EAST1 gets 5 GB of free usage. Since it's a US server, PDFs may open a little slower, but for personal use you'll hardly notice.
- The location can't be changed later. Still, a free location is the right choice for this app.
- The bucket name is `gs://hcde-fp.firebasestorage.app`, the same as the value in `.env`. So the app config doesn't need changing.

On the **step 2 security rules** screen, choose **Production mode**. Everything starts out blocked, and once we deploy our rules later, it changes to "only you can read and write."

Once the bucket is created, run the CORS command that failed earlier again in Cloud Shell.

```bash
gcloud storage buckets update gs://hcde-fp.firebasestorage.app --cors-file=cors.json
```

Then deploy the security rules from this Mac's terminal.

```bash
cd /Users/<user>/Desktop/HCDE_FP/paperpet && firebase login && firebase use hcde-fp && firebase deploy --only firestore:rules,storage
```

---

## 🙋 Me

<user>@cloudshell:~ (hcde-fp)$ gcloud storage buckets update gs://hcde-fp.firebasestorage.app --cors-file=cors.json
Updating gs://hcde-fp.firebasestorage.app/...                                                             
  Completed 1      

So this means it worked?

## 🤖 Claude

Yes, it worked. "Completed 1" means the CORS setting was applied to 1 bucket. If you want to check, run the command below in Cloud Shell. If you see `GET` and `*` in the result, it's confirmed.

```bash
gcloud storage buckets describe gs://hcde-fp.firebasestorage.app --format="default(cors_config)"
```

Two things are left.

**1. Deploy the security rules** (in this Mac's terminal)

```bash
cd /Users/<user>/Desktop/HCDE_FP/paperpet && firebase login && firebase use hcde-fp && firebase deploy --only firestore:rules,storage
```

`firebase login` opens a browser. Sign in with the Google account you used to create the Firebase project. When `Deploy complete!` appears at the end, you're done.

**2. Run it**

```bash
cd /Users/<user>/Desktop/HCDE_FP/paperpet && npm run dev
```

Open `http://localhost:5173` and sign in with Google. Then try it in this order:
1. Add a paper
2. Upload a PDF
3. Open the PDF and drag over text to highlight

If an error shows up along the way, paste the message on screen exactly as it is.

---

## 🙋 Me

When I try to log in I get Failed to load resource: the server responded with a status of 404 (Not Found)

## 🤖 Claude

I found the cause. **Google sign-in isn't turned on in Firebase yet.** When I checked through the API, it said "identity provider configuration is not found." That means the Google sign-in configuration doesn't exist at all. The login window couldn't find this configuration, which is why you got a 404.

###### How to turn it on

1. Open **hcde-fp** at https://console.firebase.google.com.
2. In the left menu, click **Build → Authentication**. If it's your first time, click **Get started**.
3. In the **Sign-in method** tab, choose **Google**.
4. Turn on **Enable**. Choose your email for **Project support email** and click **Save**.

`localhost` is in the authorized domains by default, so there's nothing else to do.

###### Also check the address

Two servers are running on this Mac right now.
- `http://localhost:5173` → a different project ("Class To-Do List")
- `http://localhost:5174` → **PaperPet**

Go to **5174** and click **Sign in with Google** again. If it still doesn't work, tell me the red error message under the login button exactly as it is.

Once you turn on Google sign-in, I can check again the same way that it's set up.

---

## 🙋 Me

Oh, it works. Is the basic setup all done now?

## 🤖 Claude

Almost. Only one thing is left: **deploying the security rules**.

| Item | Status |
|---|---|
| Firebase project / `.env` | ✅ |
| Google sign-in | ✅ |
| Firestore | ✅ |
| Storage bucket + CORS | ✅ |
| Security rules deployment | ❌ Not yet |

There's no `.firebaserc` in this folder. So it looks like `firebase use hcde-fp` and `deploy` haven't been run yet. Right now, the default rules you chose when creating Firestore and Storage are still in effect.
- **If you created them in production mode:** All access is blocked. Adding papers or uploading PDFs will fail with permission errors.
- **If you created them in test mode:** For 30 days anyone who knows the link can read and write the data, and after 30 days it gets blocked.

Deploying our rules (only the signed-in user can read and write under `users/{uid}`) fixes both problems. The Firebase CLI on this Mac is already signed in, so if you want, I can deploy right away. If you'd rather do it yourself, here's the command.

```bash
cd /Users/<user>/Desktop/HCDE_FP/paperpet && firebase use hcde-fp && firebase deploy --only firestore:rules,storage
```

Once it's deployed, try one full round in this order:
1. Add 2–3 papers. If they cite each other, a gray line appears.
2. Upload a PDF
3. Open the PDF and make a highlight
4. Link that memo to another paper. A dashed yellow line appears.

You haven't put in a Semantic Scholar key yet. If "Semantic Scholar error (429)" shows up often in paper search, get a key, put it in `VITE_S2_API_KEY` in `.env`, and restart the server.

---

## 🙋 Me

Semantic Scholar has a 1,000-request limit, right?

## 🤖 Claude

No, the 1,000 isn't a daily limit. It's a **per-second** limit, and the rules differ depending on whether you have a key. Below is the Semantic Scholar policy as I know it. It may have changed, so check the exact numbers on the [official API page](https://www.semanticscholar.org/product/api).

| | Limit | What it feels like |
|---|---|---|
| **No key** | 1,000 per second **shared by all** users without a key | You share it with people around the world, so at busy times you get a 429 right away. When I first tested, my very first request was a 429. |
| **With key** | 1 per second **just for you** (they sometimes raise it if you ask) | Slow but stable. There's no daily total limit. |

###### This could be a problem for this app

With a key it's 1 per second, but the current code sends requests faster than that in some places.
- **Loading citations for one paper:** It sends 2 requests **at the same time**: "papers this paper cites" and "papers that cite this paper."
- **Refreshing all citations:** It only pauses 0.4 seconds between papers. With 2 requests per paper, that's 4–5 per second.

Right now, on a 429 it waits 1.5 seconds, then 3 seconds, and retries, so most requests eventually succeed. But as the number of papers grows, some papers may fail during a refresh.

**How to fix it:** Change it so all Semantic Scholar requests line up in a single queue and are sent **one at a time, 1.1 seconds apart**. Then you'll hardly ever get a 429, with or without a key. The trade-off is that refreshing 10 papers takes about 20 seconds. If you want, I'll make the change.

---

## 🙋 Me

What should I write here?

_(1 screenshot attached)_

## 🤖 Claude

Paste the following into the three fields as is. I wrote it to match the endpoints and fields the actual code calls.

**How do you plan to use Semantic Scholar API in your project?**

```
PaperPet is a personal research-reading web app built for a university HCI/HCDE course project. Users build a personal library of academic papers, read and annotate PDFs, and see their library as a citation graph (papers as nodes, citations as edges). A virtual pet grows as the user adds and reads papers.

We use the Semantic Scholar API to (1) let users find a paper by title, DOI, or arXiv ID and add it to their library, storing the S2 paperId as the document ID to avoid duplicates; (2) fetch each paper's references and citing papers, so we can draw citation edges between papers that are already in the user's library; and (3) look up an open-access PDF link when a paper has no PDF yet.

Requested fields are kept minimal: paperId, externalIds, title, authors, year, venue, abstract for metadata; paperId, title, year, authors for references; paperId only for citations; openAccessPdf for PDF lookup. Metadata is stored in Firebase Firestore after the first fetch, so each paper is requested once rather than on every page load. Citation data is refreshed only when the user adds a paper or explicitly clicks "refresh citations". Requests are sent sequentially and throttled to stay under 1 request per second, with backoff on 429 responses.

Expected usage is small: a handful of student users (under 20) during the course period.
```

**Which endpoints do you plan to use?**

```
/graph/v1/paper/search, /graph/v1/paper/{paper_id}, /graph/v1/paper/{paper_id}/references, /graph/v1/paper/{paper_id}/citations
```

**How many requests per day do you anticipate using?**

```
Around 300–500 requests per day (peaks under 1,000), well within 1 request per second.
```

###### Please check

- The **"Requests are sent sequentially and throttled… 1 request per second"** part isn't true yet. As I mentioned last time, the current code sends 2 requests at once, and refreshing uses a 0.4-second gap, so it sends faster than that. Since the application says this, I recommend actually changing it to send one request at a time, 1.1 seconds apart. Once you get a key, the 1-per-second limit applies right away.
- The **"under 20" user count** is my estimate. If it's just you or your team members, you can lower the number.

---

## 🙋 Me

Thank you for your request. We have received your information. Please note that we are currently working on a backlog of requests and we appreciate your patience! It says this, so I just wait?

## 🤖 Claude

Yes, now you just wait. The application was received normally. The key usually comes to the email you applied with. They said there's a backlog of requests, so it could take anywhere from a few days to a few weeks. Check your spam folder now and then too.

**You can keep using the app while you wait.** Semantic Scholar can be called without a key. But at busy times you may get 429 errors. The current code waits 1.5 seconds, then 3 seconds, and retries on a 429, and if that still fails, it shows "Semantic Scholar error (429)." When that happens, clicking again a little later usually works.

**When the key arrives:**
1. Paste the key after `VITE_S2_API_KEY=` in `.env`.
2. Stop the dev server and start it again (`npm run dev`).

Before that, it'd be good to finish two things.
1. **Deploy the security rules:** If it isn't done yet, adding papers may be blocked by permission errors, or the data may be open to anyone.
2. **Change requests to go out one at a time, 1.1 seconds apart:** This makes the app match what you wrote in the application. Once you get a key, the 1-per-second limit applies right away, so it's good to do it in advance.

I can do both right now. Shall I go ahead?

---

## 🙋 Me

Go for it.

## 🤖 Claude

Both are done.

**1. Security rules deployed**
`firebase deploy` finished with `Deploy complete!`. The deploy log said "already up to date," so it looks like you had already deployed once before. Now in both Firestore and Storage, only the signed-in user can read and write under `users/{uid}`. This folder is now also linked to the `hcde-fp` project.

**2. Semantic Scholar request pacing** ([s2.ts](paperpet/src/lib/s2.ts))
- All requests line up and go out **one at a time, 1.1 seconds apart**.
- On a 429, it waits 2, 4, then 6 seconds and retries up to 3 times. If it still fails, it says "Requests are piling up, please try again in a moment."
- I also switched the places that sent 2 requests at once when loading citations, and the 0.4-second wait, to this approach ([db.ts](paperpet/src/lib/db.ts)).

**What I tested:** Instead of the real Semantic Scholar, I sent 3 requests at once against fake responses. The requests went out about 1.1 seconds apart, and when I deliberately returned a 429 for the second request, it retried and succeeded. The build also passed. I couldn't check real Semantic Scholar calls, because external requests are blocked in my browser window. You'll be able to confirm it right away by searching for a paper in the app.

There's one difference you'll notice now. Refreshing citations takes about 2 seconds per paper. For example, 10 papers take about 20 seconds.

---

## 🙋 Me

Is this how it's supposed to look?

_(1 screenshot attached)_

## 🤖 Claude

Yes, it's showing the right meaning.
- **Dashed border:** This paper doesn't have a PDF yet. Once you upload a PDF, it becomes a solid line.
- **Thick, dark border:** This is the currently selected paper.
- **White fill:** An unread paper. It turns light blue while you're reading and light green when you've finished.

But you're right that the shape looked odd. With only one paper, fitting the view to that node zoomed in too far, and the border and dashes got bigger too, so it looked blunt. I fixed it like this ([GraphView.tsx](paperpet/src/components/GraphView.tsx)).
- When fitting to the screen, it only zooms in up to 2.5×.
- Border width and dash spacing stay the same on screen even when zoomed in.
- When you add or remove a paper, the view refits so everything is visible.

I checked with a single node with the same title, and it showed as a thin, clean dashed circle. If the dev server is running, just refresh the browser to see the change.

---

## 🙋 Me

The six axes aren't filled in automatically?

## 🤖 Claude

No, they aren't filled in automatically right now. The six-axis card is a field you fill in yourself, and the only thing the app does automatically is show a count like "N memos" next to an axis when you tag memos with it.

It can be made to fill in automatically. The approach is to have an AI model (Claude) read the paper and write a six-axis draft.

###### How it would work
1. Put an **"Fill six-axis draft with AI"** button in the paper panel.
2. When clicked, a **Firebase Cloud Function** (server) sends the paper to Claude. If the API key were in the browser code, anyone could see it, so it has to be hidden on the server. You're on the Blaze plan, so you can use Cloud Functions.
3. Claude returns the six fields (novelty / significance / gap / approach / results / data) in a fixed format.
4. It fills **only the empty fields** and doesn't overwrite what you've already written.

###### Cost and quality depend on what it reads
These are rough estimates based on the default model, Claude Opus 5.5 ($4 per million input tokens, $20 output).

| Input | Cost per paper | Quality |
|---|---|---|
| **Abstract only** (already fetched from Semantic Scholar) | About $0.01 | Fast and cheap. But data and results often aren't in the abstract, so they may be thin. |
| **Full PDF** (Claude can read PDFs directly) | About $0.15–0.30 (for 20 pages) | Fills all six fields with evidence. |

It's also possible to use the PDF when there is one, and the abstract when there isn't.

###### Good to know in advance
- **You need a separate Anthropic API key.** You have to get it at https://console.anthropic.com and register payment. The Google Cloud $300 credit can't be used for it.
- **One thing from the course's perspective:** If the six-axis card is meant to support "my own process of reading and organizing," having AI fill it in first skips that process. So it's worth considering showing it only as a "draft," or writing it yourself first and then comparing it with the AI version.

Before I build it, decide two things.
1. Use **abstract only**, or the **full PDF** (abstract if there's none)
2. **Fill the fields** directly, or **show it as a draft to accept**

Once you decide, I'll build it, including the Cloud Function.

---

## 🙋 Me

Fixes

1. Show the PDF view when a node is double-clicked
2. After viewing a highlight memo's details in the right column, there's no button to go back to the full six-axis view. Clicking the paper title above the column works, but it isn't intuitive
3. When I move one node, don't let the other nodes move. 
4. I'd like users to be able to adjust the width of the right column. 


From the API request

> (pasted)

```text
Thank you for your interest in a Semantic Scholar API key! We have received your request. Please note that we prioritize requests for academic and research institutions, nonprofit organizations, and government entities. We review all other requests on a case-by-case basis in accordance with applicable laws and regulations. Thank you for your patience!

 

In the interim, most endpoints are available to you as an unauthenticated user, with a lower rate limit. We encourage you to review our [tutorial](<link hidden>) to familiarize yourself with Semantic Scholar API.
```

I got this reply

## 🤖 Claude

All four are done. Refresh the browser to apply them.

**1. Double-click a node → PDF view**
- **Paper node:** Double-clicking opens the PDF reader.
- **Memo node:** Goes straight to the page that memo is on.
- **Paper without a PDF:** A notice appears: "There's no PDF yet. Please upload one in the right panel."

**2. A button to go back from memo details**
I added a **"← Back to paper (six-axis card · memo list)"** button at the top of the memo panel. Clicking it returns to that paper's full panel.

**3. Moving only one node**
Once the initial layout finishes, all nodes are pinned in place. So dragging one node doesn't move the others, and the node you drop stays where you dropped it. Only newly added papers find an empty spot.
- The pinning is released when you refresh, and the layout runs automatically again. To keep remembering moved positions, they'd need to be saved to Firestore.
- For the 1–2 seconds the layout runs right after the page opens, dragging moves other nodes too.

**4. Adjusting the right panel's width**
When you hover over the panel's left edge, a blue line appears. Drag it to change the width. The minimum is 300px and the maximum is 70% of the screen, and the width you set is saved in the browser so it stays next time.

**What I checked:** With sample data, I confirmed in the browser that other nodes stay put when one is dragged, that double-click opening works, and that the back button switches to the paper panel. The build also passed. **I couldn't check panel width adjustment or an actual PDF opening.** Both require signing in, so please try them yourself.

**Semantic Scholar's reply:** There's nothing for you to do. It's a notice that key requests from academic and research institutions get priority, so individual requests take longer to review. It says you can use the API without a key in the meantime. The app sends requests 1.1 seconds apart and retries on 429, so it works without a key. When the key comes, put it in `VITE_S2_API_KEY` in `.env` and restart the server.

---

## 🙋 Me

When a node moves, I'd like its citations to follow it...

## 🤖 Claude

Changed. Now when you drag a paper, the **nodes directly connected to it by a line** (papers it cites, papers that cite it, and interpretive link partners) and **those papers' memo nodes** follow along. Nodes that aren't connected stay put.

I checked with sample data. When I dragged paper A, B and C (connected to A) and A's memo followed, while D (not directly connected to A) and E (on its own) didn't move.

It's good to know how it works.
- Following nodes are pulled along as if tied by a string, and when you let go they're pinned in place again.
- Only **direct neighbors** follow. If a neighbor is also connected to another pinned node, it stops somewhere between the two. That's what happened when C stopped between A and D in the test.
- Dragging a paper with many neighbors pulls that many along.

While fixing this, I also found and fixed an existing problem. The graph library turns on a "center the view" force by default, and it pushed the other nodes in the opposite direction whenever you moved one. I'm already fitting the view another way, so I turned this force off ([GraphView.tsx](paperpet/src/components/GraphView.tsx)).

Moved positions still disappear on refresh and go back to the automatic layout. Keeping positions would need separate work to save them to Firestore.

---

## 🙋 Me

Put in the API key

## 🤖 Claude

The key went in correctly, and Semantic Scholar recognizes it as valid.

| Test | Result |
|---|---|
| Fake key | 403 (rejected) |
| The key you put in | **200 (success)** |
| Same request without a key | 429 |

**You need to restart the dev server for the key to apply.** Vite only reads `.env` when the server starts. Stop it with `Ctrl+C` in the terminal running `npm run dev`, and run it again.

```bash
cd /Users/<user>/Desktop/HCDE_FP/paperpet && npm run dev
```

One thing to note. While testing, some requests sent 3 seconds apart still got 429, and after a 20-second pause I got 200. Since the key is newly issued, the limit may still be tight, or it may have shared the limit with requests the app sent in the meantime.

The app sends requests 1.1 seconds apart and on a 429 waits 2, 4, then 6 seconds and retries. So most requests just get a little slower and eventually succeed. If "Requests are piling up (429)" still shows up often after restarting, let me know.

---

## 🙋 Me

When I searched Access to fetch at 'https://api.semanticscholar.org/graph/v1/paper/search?query=plave&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract' from origin 'http://localhost:5174' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.
api.semanticscholar.org/graph/v1/paper/search?query=plave&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract:1  Failed to load resource: net::ERR_FAILED

I get this error

## 🤖 Claude

The error message said CORS, but the real cause was **exceeding the rate limit (429)**. I've fixed it.

**Cause:** Semantic Scholar attaches CORS headers to normal responses (200), but not to rate-limit responses (429). So the browser showed "rate limit exceeded" as "CORS blocked." The app also didn't recognize it as a 429, so it failed immediately without retrying. I sent requests directly with curl and confirmed that 200 responses have the CORS header and 429 responses don't.

**What I fixed** ([s2.ts](paperpet/src/lib/s2.ts))
- Failures that look like CORS errors are now treated as rate-limit errors and retried. It waits 1.5, 3, 5, then 8 seconds, up to 4 times.
- When one request hits the limit, the other queued requests pause too before sending.
- If all 4 attempts fail, it says "Requests are piling up, please try again in a moment."

**Results of testing with the real API:** I also confirmed the key is applied correctly on the server that's running now. I sent 4 searches at once.
- "plave," "attention is all you need," and "bert" succeeded. For plave, a fan-studies paper about the VTuber group PLAVE came up.
- The 4th used up all its retries and failed, and the whole thing took about 40 seconds.

**Remaining problem:** Even with a key, the limit is pretty tight. Even 2 seconds apart, I sometimes got 429. But my test and the app tab you have open may have been using **the same key at the same time**. So when you're using it alone, it should be better than this. If you search one at a time as usual, most searches should work within a few seconds. If "Requests are piling up" still shows up often, let me know. We can reduce the number of requests itself by saving search results and reusing them.

Refresh the browser and try searching again.

---

## 🙋 Me

> (pasted)

```text
<user>@<my-mac> HCDE_FP % npm install
npm error code ENOENT
npm error syscall open
npm error path /Users/<user>/Desktop/HCDE_FP/package.json
npm error errno -2
npm error enoent Could not read package.json: Error: ENOENT: no such file or directory, open '/Users/<user>/Desktop/HCDE_FP/package.json'
npm error enoent This is related to npm not being able to find a file.
npm error enoent
npm error A complete log of this run can be found in: /Users/<user>/.npm/_logs/2026-12-06T23_16_57_693Z-debug-0.log
<user>@<my-mac> HCDE_FP %
```

Why does it say this when I try to start it again>

## 🤖 Claude

It's because `package.json` isn't in the `HCDE_FP` folder but in the **`paperpet`** folder inside it. Right now you're running it from one folder up.

Go into the `paperpet` folder and run it there.

```bash
cd paperpet
```

```bash
npm install
```

```bash
npm run dev
```

It's already installed, so you can skip `npm install` and just run `npm run dev`. Once it's running, the terminal shows the address. Port 5173 may be in use by another project, so it usually opens at `http://localhost:5174`.

---

## 🙋 Me

Right now

> (pasted)

```text
React Components
This is a solo project, so I am responsible for every component.
Component	Parent	What it does
App	—	Top-level component. It holds the signed-in user and the selected paper, loads the user's Firestore data, and switches between the graph view and the PDF reader.
LoginPage	App	Shows a sign-in button that uses Firebase Authentication.
NavBar	App	Top bar with the app title, an Add Paper button, a view switch, and sign-out.
GraphView	App	Lays out the main screen: filters on the left, the graph in the center, and the paper panel on the right.
AxisFilterPanel	GraphView	Checkboxes that filter the graph by the six axes and by edge type (API citations, my citations, my links).
GraphLegend	AxisFilterPanel	Explains node and edge styles (solid vs. dashed papers, gray vs. yellow edges).
PaperGraph	GraphView	Wraps react-force-graph. It turns papers, annotations, citations, and links into nodes and edges, and reports node clicks.
PaperDetailPanel	GraphView	Shows the selected paper's metadata, with buttons to expand citations, add a citation, upload a PDF, or open the reader.
AxisCard	PaperDetailPanel	Six editable fields (what's new, why it matters, gap, how it filled the gap, results, data) saved to the paper's axes map.
AddPaperDialog	App	Takes a DOI or title, fetches metadata from Semantic Scholar, previews it, and saves a bibliography-only paper.
AddCitationDialog	PaperDetailPanel	Lets me mark a citation the API missed by choosing the cited paper; saves it with source "user".
PdfUploader	PaperDetailPanel	Uploads a PDF to Firebase Storage and updates the paper's pdfPath and hasPdf fields.
PdfReader	App	Renders the PDF with react-pdf and react-pdf-highlighter and shows existing highlights.
AnnotationEditor	PdfReader	Pop-up shown after highlighting text; I add a note and an optional axis tag.
AnnotationList	PdfReader	Lists the paper's annotations in a sidebar; clicking one scrolls to it.
LinkDialog	AnnotationList	Connects an annotation to another paper or annotation and saves the link with a short label.
Pet	GraphView	The animated pet (lottie-react) that walks across the graph and shows short comments.
PetWindow	App	Pops the pet into an always-on-top window with the Document Picture-in-Picture API, or an in-page panel as a fallback.
GrowthBar	PetWindow	Shows the pet's level and progress to the next level.
PetChat	PetWindow	Chat with the pet. It sends messages to the LLM server function and can add a suggested paper to the graph.
APIs, Packages, and Services
I am responsible for every item (solo project).
Item	What it does
Firebase Authentication	Signs users in so each person's graph is private.
Cloud Firestore	Stores papers, citations, annotations, links, and pet data under users/{uid}.
Firebase Storage	Stores uploaded PDF files; Firestore keeps only the file path.
Serverless function (Firebase Cloud Functions or similar)	Calls the LLM API from a server so the API key stays private.
Semantic Scholar Academic Graph API	Provides paper metadata (title, authors, year, abstract) and citation lists from a DOI or title.
react-force-graph	Draws the interactive force-directed graph of papers and annotations.
react-pdf	Renders PDF pages inside the app.
react-pdf-highlighter	Lets me highlight PDF text and stores each highlight's position so it can become an annotation.
lottie-react	Plays the pet's walking and reaction animations.
Document Picture-in-Picture API	Opens the pet in an always-on-top browser window (Chromium browsers only).
LLM API (Claude or OpenAI)	Powers the pet's conversation and turns requests like "find papers on X" into paper suggestions.
```

Are you using these components and APIs?

## 🤖 Claude

**No, only partly.** Most of the features are in, but the way the components are split differs from the document. Four of the APIs and packages listed in the document aren't in use yet.

##### APIs and packages

| Document item | Current code |
|---|---|
| Firebase Auth, Firestore, Storage | ✅ In use |
| Semantic Scholar API | ✅ In use ([s2.ts](src/lib/s2.ts)) |
| react-force-graph | ✅ In use (`react-force-graph-2d`) |
| react-pdf | ✅ In use |
| react-pdf-highlighter | ❌ Not used. I built highlighting myself on top of react-pdf (it saves the selection as relative coordinates). |
| lottie-react | ❌ Not used. The pet is an SVG with CSS animation. |
| Document Picture-in-Picture | ❌ Not used. The pet is a widget you drag around inside the page. |
| Cloud Functions + LLM API | ❌ Not used. The pet chat is rule-based ([pet.ts](src/lib/pet.ts)). |

##### Components

| Document | Current code |
|---|---|
| App | ✅ [App.tsx](src/App.tsx) |
| LoginPage, NavBar | The `Login` function and `<header>` inside App.tsx. There are no separate files. |
| GraphView + PaperGraph | The two are combined into one [GraphView.tsx](src/components/GraphView.tsx). App handles the screen layout. |
| AxisFilterPanel | ❌ Not there. There's only the "memo nodes" on/off toggle at the top, and no filter by six axes or edge type. |
| GraphLegend | The `Legend` function inside App.tsx. It's in the top bar. |
| PaperDetailPanel, AxisCard, AddCitationDialog, PdfUploader | All four are in one [PaperPanel.tsx](src/components/PaperPanel.tsx). |
| AddPaperDialog | ✅ [AddPaperDialog.tsx](src/components/AddPaperDialog.tsx) |
| PdfReader, AnnotationEditor | It's inside PdfReader as a memo popover. |
| AnnotationList | It's the memo list in the right panel (PaperPanel), not next to the PDF. |
| LinkDialog | The link form inside [AnnotationPanel.tsx](src/components/AnnotationPanel.tsx). |
| Pet, PetWindow, GrowthBar, PetChat | All four are in one [PetWidget.tsx](src/components/PetWidget.tsx). |
| (Not in the document) | [AxisPicker.tsx](src/components/AxisPicker.tsx), which exists only in the code, is a group of buttons for choosing six-axis tags. |

##### There are two ways to align them

1. **Align the document to the code:** Rewrite the table to match the current structure. The 4 missing items can be moved to "future extensions."
2. **Align the code to the document:** It needs three pieces of work.
   - Split the combined components into separate files
   - Build AxisFilterPanel
   - Add lottie, PiP, react-pdf-highlighter, and the LLM function

   The LLM function in the last item is the biggest job. It would use the same server function as the six-axis auto-fill you asked about earlier.

If this is a document you're submitting for the assignment, I recommend cleaning it up with option 1 for the deadline, and picking only what you need from option 2 to add.

---

## 🙋 Me

> (pasted)

```text
Overview
For this assignment, you need to submit a PDF file that includes 

* At least one image that expresses how you envision your project
   * These images should include UI mockups or wireframes (using any tool to draw these is fine, you can also sketch it out on a piece of paper and take a picture - just make sure that it is legible). You can, of course, include more than one mockup.
   * You can also add storyboards, if you feel that it will help better communicate your project idea, but it is not needed.
* A 350-400 word (approx) description and plan that includes (not necessarily in this order)
   * An overview of the project (what does it do? what are the key parts of it?)
   * A description of who it is for and how it may be used by people other than you
   * Stretch goals (if everything goes smoothly, what else would you like to do?)
   * Key pieces of technology you would use. What JavaScript packages would you use? Are there web APIs (e.g., weather data) that you need to use? It's okay if it is not comprehensive.
      * Apart from the ones that we are using in class (React, Firebase, etc.), please link to a page for the JavaScript package.
   * A development plan or a timeline that explains how you will complete the project in 4 weeks (it is okay if this is not fully formed, we want you to at least get started thinking about a timeline). If you want, you can use the steps in [Thinking in React](https://react.dev/learn/thinking-in-react) as milestones in your timeline.
   * If you are planning to do a collaborative project (max team size is 2), an additional section (beyond the 350-400 words) that describes
      1. what each team member will do, and
      2. how the project is approximately double the amount of work compared to an individual project.
For (2), you may want to talk about the number of components that you are developing, or the number of APIs that you are connecting to. Also see the section on collaboration in the "Details" section below. 
   * If you use any AI help to develop this document (e.g., for brainstorming, or for polishing the write up), make sure to acknowledge how you used AI help.

Things to know

* Don't worry too much about feasiblity at this stage. You can talk to us about your idea if you are not feeling so sure, and also, we will let you know in our feedback if we have feasibility concerns (no points will be deducted for this, but we may ask you to resubmit your proposal). A major aim of this assignment is to make sure that everyone is starting to work on a project that is feasible with the resources and time that is available.
* The entire project process is designed to be flexible to accommodate unforeseen situations - if you encounter an unanticipated technical problem, we will help you figure out alternatives, and it will be okay to deviate from your proposal based on the conversation that we have.
* We will also let you know if we feel that your proposed project is too "simple" and may ask you to resubmit a revised proposal.
* There are some key techniques that we haven't yet covered in class. One that is possibly going to be relevant for many of you is a place to store and retrieve user data, aka the "backend". We will start working with one such technology next week. We will also cover techniques that let you access (after asking for permission) the user's location (latitude/longitude), camera, and microphone.
* We will have a mid-point project check-in in mid May

Details
Where to start?
What is a web app that you wish existed, but does not? It is okay for you to start by thinking about yourself as the user, but then you also need to build on that to think about how your need may also be one that is experienced by others. Let's say that you really want an app that lets you create to-visit lists on a map (see the example proposal below). Who else may want to use it? Are there specific groups or communities for whom this may be especially relevant?
It is also okay to start by thinking about the communities that you belong to and care about. For example, what is an app that will be helpful to your fellow students? What about students who live off-campus? 
Projects that are a little playful are fine. Not everything needs to be about solving a problem. [OpenGuessr](https://openguessr.netlify.app/), which is inspired by [GeoGuessr](https://en.wikipedia.org/wiki/GeoGuessr), is one of my favorite examples that is not exactly about problem solving.
What are the possibilities?
Sometimes its hard to know what the possibilities are, especially when you are just getting started learning a technology. I often find browsing through modules/libraries, such as this [curated list of React components](https://github.com/brillout/awesome-react-components) will give me ideas. I encourage you to try this strategy out. 
Is there an example?
[Yes.](https://canvas.uw.edu/courses/1919008/files/153099209?wrap=1)
[Also, see class projects from 2024](https://docs.google.com/document/d/15ovsgSnkC1LAjnxo6jdSiJeQ9XrXgxTzvFn_clv9yAk/edit?usp=sharing).
What are the project requirements?

* Your project should be a web application, written using the React framework. You are encouraged to use third party JavaScript packages including React components in the project.
* You project should be responsive. It is okay if the application is primarily designed for either desktop or mobile users, but you should still have responsive layouts.
* Your project should be interactive. It should respond to user input and/or interaction in some form.
* Your project should work with data in some form. This data should come from at least one API (e.g., data from a weather API) and from users (e.g., notes written by a user).
* You should use a database to make sure data is persistent whenever needed - i.e., if you have a note-taking app, the notes should not disappear when the browser window is closed). This means that it may need to be saved in a database, and you may need a user management system that allows users to have accounts and log in, which we will cover soon.
* No note-taking app, as we are making one already. If you have a really creative take on a note-taking app, talk to us first. Similarly, no to-visit lists, or geoguessing games. Essentially, nothing similar to what we have covered in class.
* The previous point being said, your project does not need to be a ground-breaking, innovative tool. It is okay if similar tools exist, but acknowledge them in your project proposal.

Beyond these requirement above, since the 1.x series of assignments is about building a note taking app, we discourage proposed projects that also look and work similarly to a note taking app. Try to be as creative as possible at this stage. If your app looks like something that we are already doing in class or have done in class, we may ask you to explain in the [next project milestone](https://canvas.uw.edu/courses/1919008/assignments/11725140) what makes your project different from what we have already done.
Is collaboration (group projects) allowed?
Collaboration (max team size: 2) is allowed, but you should keep the following in mind:

* For collaborative projects, what is not allowed is splitting up responsibilities in ways where each member works on a specific set of techniques. E.g., it is not okay to have person 1 develop all the React components and person 2 write all the CSS and the backend API code. Each person should do a bit of everything. The plan for doing this needs to be described in the project proposal.
* We expect increased complexity of some kind from a group project beyond the basic requirements (e.g., additional API use, more complex user interactions, more types of data to be stored/retrieved, etc.)
* We expect that collaborative project should be about double the work. For example, what may be stretch goals in an individual project may be non-stretch goals in a collaborative project.
* For submissions, one person should submit, and the other person should put in a comment that says "See <other person's name>'s submission".
* Collaboration often requires additional time for coordination. Make sure to take that into account when signing up for a collaborative project. 
* For this assignment, each team should submit two project ideas, with one team member submitting. You should make it clear who the other group member is in your writeup.
```

## 🤖 Claude

I checked the current PaperPet against this assignment. It meets 4 of the 6 requirements, and **responsive layout is missing.** It could also run into the no-note-taking-app rule, so it needs an explanation.

| Requirement | Current status |
|---|---|
| React web app | ✅ Met |
| Interactive | ✅ Graph dragging, double-click, PDF highlights, pet chat |
| API data and user data | ✅ Semantic Scholar API, plus the memos, six axes, and links the user writes |
| Database and login | ✅ Firestore and Storage, Google sign-in |
| **Responsive** | ❌ There isn't a single `@media` in the CSS. On narrow screens, the right panel covers the graph. |
| **No note-taking apps** | ⚠️ Highlights and memos are core features, so it could look like a note-taking app. You need to write about what sets it apart. The graph showing citations between papers, the interpretive links that connect papers through memos, and the pet you raise could be the differentiators. |

For the submission, you need at least 1 image (UI mockup) and a 350–400 word description. The description needs an overview, who it's for, stretch goals, technology (with links for packages like react-force-graph and react-pdf), a 4-week plan, and an AI use acknowledgment. For the mockup, you can capture the current app screen or use the Figma ERD.

There are already `FP1_suanchoi.docx` and `FP2.docx` in the `HCDE_FP` folder. So you may have already submitted this proposal. I haven't opened the files yet.

Tell me what you'd like help with.
1. **Add responsiveness:** On narrow screens, turn the right panel into a bottom sheet or overlay. This is coding work.
2. **Proposal writing:** Write a new 350–400 word English draft, or revise the FP1/FP2 files to match the current app.
3. **Both**

---

## 🙋 Me

No, that was the requirements for the 1st assignment, and that assignment's submission is FP1_suanchoi.docx, and now I'm doing FP2. Are the API usage requirements and such met??

## 🤖 Claude

**Yes, the assignment requirements are met.** The requirement is "at least 1 API's data + user data + saved in a DB," and the app already does all three.
- **API:** Semantic Scholar API (paper info and citation lists)
- **User data:** Six-axis cards, highlight memos, links, manually marked citations
- **DB and login:** Firestore, Storage, Google sign-in

Not having react-pdf-highlighter, lottie, PiP, or an LLM yet, as written in FP1, doesn't mean falling short of the requirements. The assignment instructions also say it's fine for plans to change as you go.

But **the FP2 document is out of line with the current code in a few places.** It's good to fix these before submitting.

1. **The concerns list in Progress So Far is out of date.**
   - "Cloud Functions need Blaze, so I may have to use a different host" → You've now switched to Blaze ($300 credit), so you can use Cloud Functions as is.
   - "react-pdf-highlighter may cause version conflicts" → I didn't actually use that package; I built highlighting directly on top of react-pdf. It's better to rewrite this as "I solved it this way" rather than as a concern.
   - "Semantic Scholar rate limit" → You actually ran into 429 errors and solved them with a queue and retries. That's a good example of progress.
   - The `[Update before submitting: ...]` and `[Insert a screenshot ...]` placeholders are still there. You're much further along than the static version now. The graph, PDF highlights, pet, and citation loading already work.

2. **The component table is the planned structure.** The actual code is merged into 7 files. If FP2 asks for "the structure going forward," you can leave it. If it asks for "the current state," it should match the actual structure.

3. **APIs table:**
   - react-pdf-highlighter → Change it to "custom-built highlight layer" or remove it.
   - lottie-react, PiP, LLM → It's accurate to mark them as still planned.

If you also paste the FP2 assignment instructions (required items), I'll write a revised FP2 that reflects the above, according to those criteria.

---

## 🙋 Me

> (pasted)

```text
This assignment is designed to make sure that everyone is in a good place to finish the project by the deadline. There is a presentation component and a written component for this assignment. Please read the instructions that are provided below.
What to present
You will be making a short (around 3 minutes) presentation to us (the teaching team) about the technical design of your app and show us your in-progress app. Please practice your presentation before class to make sure that you are within the time limit. The video below shows an example of we expect for the technical design presentation, although yours would be slightly shorter:

You should come to class on 12/7, and present the technical design to us using your own device (laptop or tablet) and show us your in-progress work with your react app. You should have any diagrams that you intend to show us ready before you present. You can use any software that you are familiar with to draw and/present the diagram.
You are not expected to present to the entire class, though your classmates are likely to be present in the room. For group projects, you are expected to present jointly. If you are unable to come to class for any reason on the day of presentations, please get in touch with us before class so that we can figure out alternative arrangements.
We may give you short feedback on the technical details of your presentation, and you will be graded on a CR/NC basis for this presentation. In most cases, making a good-faith effort and presenting the technical design should be enough for getting full credit for this part. Out of the total 25 points allocated to this assignment, 10 points are for the presentation, and 15 points are for the written part, described in detail below.
We plan to spend the entire allocated class time on 12/7 on the presentations, so once your presentation is done, you can leave, or work on your projects/assignments in class.
What to submit
Submit a single PDF document with the following information:

* [Required] A short description (approximately 200-250 words) of your progress so far, including any challenges that you have faced or are concerned about facing.
* [Required] A screenshot of your project's latest state. It is okay if the project is not working yet, and not all the components are in place. However, the screenshot cannot show a completely blank page, or a page that is generated by default when you first create a React project.
* [Optional] If your project scope changed since you submitted the proposal, add a short explanation (an addition 100-200 words) that explains (1) what changed and (2) the reasons behind the change. If we asked you to resubmit your proposal in the feedback comments for FP.1, you do not need to add this.
* [Required] A list of React components that you will be creating (including the top-level `App` component). Each component should be accompanied by a brief (at most a sentence or two) description of what it does. For collaborative projects, you should indicate which team member is responsible for the component. If you are having a hard time coming up with this list, as suggested in FP.1, you can consider the steps suggested in the Thinking in React slides. 
* [Optional] If you are using React Router, include a list of Routes that you are planning to implement.
* [Required] Apart from React, list any other APIs/JavaScript packages/services you may be using. This includes any of the Firebase services (e.g., Cloud Firestore, Authentication). For each item in your list, include a very short description of what it does (maximum of 1-2 sentences). For collaborative projects, you should indicate which team member is primarily responsible for the item (it is okay if both members are responsible for a given item for this particular requirement).
* [Required, but only if we have asked you in the FP.1 comments] For some of you, as a part of our FP.1 feedback, we have asked you to describe how your project is different from one of the examples we are developing in class (either as in-class code, or as assignments). If you are one of those students, add a section (maximum of approximately 200 words) that describe the difference. Focus on any additional technique that you may be using (e.g., a new JavaScript package, or an API that has not been covered in class, components that are not similar to things we done in class/assignments)
* [Optional] Any asks that you may have from us (the teaching team). For example, if you want to know more about a specific React library or technique, you can mention it here.
* [Required] If you use any AI help to develop this document (e.g., for brainstorming, or for polishing the write up), make sure to acknowledge how you used AI help.
```

These are what goes into FP2

## 🤖 Claude

I wrote a revised version following the FP2 assignment items: [FP2_revised.md](FP2_revised.md). I didn't touch the existing FP2.docx. Paste the content into the docx and export it as a PDF.

**What I changed from the existing FP2.docx**
- **Progress (about 240 words):** Instead of the static-version stage, I wrote about the features that actually work now: the graph, PDF highlights, the pet, and citation loading. I also included two problems you ran into (S2 429 errors, and the whole graph shifting when you dragged) and how they were solved. The remaining concerns are responsive layout and LLM key security.
- **Scope changes (optional, but added):** I wrote why highlighting was built in-house instead of react-pdf-highlighter, that the pet chat is still rule-based, that lottie and PiP were pushed back, and that there's no filter yet.
- **Component table:** I changed it to the actual code names and marked each Done/Planned. Since the assignment asks for "a list of components you will be creating," I kept the planned AxisFilterPanel, PetChat, and PetWindow.
- **API table:** I removed react-pdf-highlighter. I added links for packages and APIs not covered in class, and marked those not yet in use as planned or stretch.
- **Asks for the teaching team (optional):** I added a sentence asking for advice on a responsive mobile layout.
- **AI use acknowledgment:** I added that Claude was used for writing code and debugging.

**What you need to do yourself**
1. **Screenshot:** Take one of the graph screen with the right panel open and put it in. It's a required item.
2. **Check your FP1 feedback:** If your FP1 feedback asked you to explain "how this differs from the class example (the note-taking app)," you'll also need that section (about 200 words). If you got that request, tell me and I'll write it.
3. **Presentation:** Tomorrow (12/7), about 3 minutes. Put the Figma ERD up and explain the data structure, then move on to the app demo. A natural demo order is: add a paper → graph → double-click to open the PDF → tag a highlight with an axis and link it → pet XP. Before presenting, start the app with `npm run dev` in advance and sign in.

---

## 🙋 Me

Isn't citation loading broken right now?

## 🤖 Claude

You're right, citations weren't loading. There were two reasons.

1. **Nothing showed on screen when it failed.** When you add a paper, citation lookup runs in the background, but on failure it was only logged to the console, and the screen just showed "Searching…" briefly before it disappeared.
2. **There were too many requests.** Each paper sent 2 requests (references + papers citing this paper), so it hit the limit (429) quickly. On top of that, for highly cited papers, the "papers citing this paper" list was cut off at 1,000, so papers in your library could be missed.

**What I changed**
- **Saving references:** Each paper's reference list is fetched only once and saved as `refIds` in the paper's Firestore document. Citation lines are computed in both directions from the `refIds` of the papers in your library. So adding a new paper needs only **1** S2 request. The truncated "papers citing this paper" list is no longer used. The files I changed are [s2.ts](paperpet/src/lib/s2.ts) and [db.ts](paperpet/src/lib/db.ts).
- **Result notifications:** When you add a paper, a toast shows "Connected N citations" or "Couldn't load citations: …".
- Manually marked citations stay as they are.

**Please do this once at first:** Papers you've already added don't have `refIds` yet. Click **↻ Refresh citations** at the top once. It takes about 1 second per paper.

**What I checked and what I couldn't**
- Checked: The build passed. When I fetched BERT's references from S2, the Attention paper was in them, so I confirmed citation lines appear with this approach.
- Couldn't: It requires signing in, so I couldn't click through it in the app.
- Note: During testing, S2 often returned 429 with or without a key. S2 seems congested right now. If "Requests are piling up" appears during a refresh, click again a little later. I recommend refreshing once ahead of tomorrow's presentation so you bring it with all the citation lines drawn.

---

## 🙋 Me

Let's change it so the cited papers aren't made into nodes, but listed in the right panel (with links), and if I've registered one of them, connect it in the graph.

## 🤖 Claude

I added a reference list to the right panel. The graph still only draws nodes and lines **between papers registered in your library**, as before. References you haven't registered don't get nodes.

**What changed in the right panel** ([PaperPanel.tsx](paperpet/src/components/PaperPanel.tsx))
- **References (N) · In library M:** Shows every paper this paper cites.
  - Papers in your library are shown at the top with a green background and ✓. Clicking one selects that node in the graph.
  - For the rest, the title is a Semantic Scholar link (new tab). Works not in S2 open via a DOI link.
  - Clicking the **+** button on the right registers it in your library right away and connects it in the graph with a gray line.
  - With more than 10, a title search box appears, and the list goes inside a scroll area.
- **Citations within library:** I organized the existing list into two parts: "Cites this paper from your library" and "Manually marked citations." The manual citation form is still there.

**Data:** The reference list (title, year, DOI, S2 ID) is saved in the `refs` field of the paper document. The list is fetched only once the first time, and after that the saved one is used, so S2 requests don't increase. The `refIds` field I added earlier is automatically removed when you refresh.

**What you need to do**
- For papers you've already registered, click **Load references** in the panel, or click **↻ Refresh citations** at the top once.
- The build passed, but I haven't clicked through it on the actual signed-in screen yet. Check it and let me know if anything feels off.
- Paper documents now have a new `refs` field. If you're showing the ERD in your presentation, it's accurate to add this field to Paper.

---

## 🙋 Me

Let's remove the "citations within library" section

## 🤖 Claude

I removed the "citations within library" section from the right panel. The panel is now in this order: paper info → PDF → six-axis card → references → memos. The build passed.

But **the "Mark a citation the API missed" form that was inside that section was removed too.** So right now you can't create new manual citations (dashed gray). Manual citations you've already made stay in the graph. But the ✕ button for deleting them in the panel was also in that section, so right now you can't delete them.

The FP2 document presents manual citations (`source: "user"`) as a core design. So I think it's better to keep this feature somewhere else, even if small.

---

## 🙋 Me

Put it under the references

## 🤖 Claude

I added a **Manually marked citations (N)** section right below the references. The build passed, but I haven't clicked through it on the signed-in screen yet.

- **List:** Shows the manual citations on this paper in both directions.
  - "→ cites" is a paper this paper cites, and "← cited by" is a paper that cites this paper.
  - Clicking a title selects that paper, and clicking ✕ deletes it.
- **Add form:** Choose the direction (this paper cites → / ← cites this paper) and a paper from your library, then click **Mark**, and it's connected in the graph with a dashed gray line.
- This section also shows for papers you added manually (papers not in S2). The references section only shows for S2 papers.

The files I changed are [PaperPanel.tsx](paperpet/src/components/PaperPanel.tsx) and [index.css](paperpet/src/index.css).

---

## 🙋 Me

> (pasted)

```text
Download the React DevTools for a better development experience: https://react.dev/link/react-devtools
contentScript.js:1 [moonlight] 잔디를 받지 못해 위젯을 띄우지 않습니다 (2026): Unauthorized
(index):1 Access to fetch at 'https://api.semanticscholar.org/graph/v1/paper/search?query=minding%20the%20source&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract' from origin 'http://localhost:5173' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.
api.semanticscholar.org/graph/v1/paper/search?query=minding%20the%20source&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract:1  Failed to load resource: net::ERR_FAILED
(index):1 Access to fetch at 'https://api.semanticscholar.org/graph/v1/paper/search?query=minding%20the%20source&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract' from origin 'http://localhost:5173' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.
api.semanticscholar.org/graph/v1/paper/search?query=minding%20the%20source&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract:1  Failed to load resource: net::ERR_FAILED
(index):1 Access to fetch at 'https://api.semanticscholar.org/graph/v1/paper/search?query=minding%20the%20source&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract' from origin 'http://localhost:5173' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.
s2.ts:47  GET https://api.semanticscholar.org/graph/v1/paper/search?query=minding%20the%20source&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract net::ERR_FAILED 429 (Too Many Requests)
(index):1 Access to fetch at 'https://api.semanticscholar.org/graph/v1/paper/search?query=minding%20the%20source&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract' from origin 'http://localhost:5173' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.
s2.ts:47  GET https://api.semanticscholar.org/graph/v1/paper/search?query=minding%20the%20source&limit=8&fields=paperId,externalIds,title,authors,year,venue,abstract net::ERR_FAILED 429 (Too Many Requests)
```

Using the API when adding papers still doesn't work

## 🤖 Claude

The reason adding papers didn't work wasn't the code; **the Semantic Scholar server kept blocking requests (429)**. So I added a search to use instead when S2 is blocked.

**What I checked**
- The API key is fine. Putting in a deliberately wrong key gives 403, and with this key I sometimes get 200.
- But even 4 seconds apart, 429 comes often. S2 search seems very congested right now.
- Another academic API, OpenAlex, couldn't be used either, because its daily free limit was already used up on this network.
- The error that shows as "CORS" in the console is how the browser displays a 429.

**What I changed** ([crossref.ts](paperpet/src/lib/crossref.ts) new file, [AddPaperDialog.tsx](paperpet/src/components/AddPaperDialog.tsx), [s2.ts](paperpet/src/lib/s2.ts))
1. Search goes to S2 first. On a 429 it retries only twice, then switches to **Crossref** within about 5 seconds. Crossref doesn't need a key and can be used directly from the browser. I also searched "minding the source" myself and confirmed results come back well.
2. When you **add** a Crossref result, it looks up the S2 paper again by that DOI and registers it. So the reference list and citation lines still connect.
3. If S2 is still blocked, it saves it as a **manually added paper** using the Crossref info (title, authors, year, journal, DOI). In this case no reference list is created, and citations have to be connected as "manually marked citations."
4. If a paper with the same DOI is already in your library, it shows "Already added." I also renamed the tab to "Paper search."

**What's still left**
- The build passed, but I haven't searched on the signed-in screen. Refresh and try a search.
- The pet chat's "find it" and the + button in the reference list still use only S2. If S2 is blocked, those two can still fail.
- I recommend adding the papers you'll demo tomorrow ahead of time today. That way you can show the graph regardless of S2's state.

---

## 🙋 Me

It works now. What changed?

## 🤖 Claude

Great, it works! What changed is that **search no longer relies only on Semantic Scholar**.

**Before**
- Search only went to Semantic Scholar (S2).
- When S2 blocked it with "too many requests" (429), it retried up to 4 times and then just failed.
- The browser showed this as a "CORS error."
- The S2 key was fine, but the S2 server was congested, so it was often blocked even with a key.

**Now**
1. It searches S2 first. If that works, it's the same as before.
2. If S2 is blocked, it retries only twice, and after about 5 seconds it switches to **Crossref**. Crossref is the public API of the organization that manages DOIs, so no key is needed. A notice appears above the results: "Semantic Scholar is busy, so I'm showing Crossref results."
3. When you click **Add** on a Crossref result, it looks up S2 once more by that paper's DOI.
   - If found, it's registered as an S2 paper. The reference list and citation lines are created too.
   - If it's still blocked, it saves it as a "manually added" paper with the Crossref info. In this case citations have to be marked manually.

**How to check which way it just worked**
- If the Crossref notice was above the search results, it came from the fallback search; if not, S2 answered directly.
- If the added paper's panel has a **References** section, it was registered as an S2 paper. If not, it was added manually from the Crossref info.

This is useful for FP2 or the presentation. You can present it as a technical solution: "when an external API hits its limit, it looks things up through another API instead." In that case, add the Crossref REST API to the API list too.

---

## 🙋 Me

Can't the app load PDFs automatically, and create the six-axis cards automatically?

## 🤖 Claude

Both can be built. But both need a **server function (Firebase Cloud Functions)**. You've already switched to the Blaze plan, so it's available.

**1. Loading PDFs automatically**
- **Current state:** S2 provides PDF links for open-access papers (arXiv, etc.). Telling the pet "find the pdf" already shows this link.
- **Why it can't be done directly in the browser:** arXiv and publisher servers block other sites from downloading PDFs (CORS). So the app can't download them itself and upload them to Storage.
- **How:** Have a Cloud Function download the PDF on the server and save it to Storage. Servers have no CORS restriction.
- **Limitation:** Only open-access papers work. Paywalled journal papers have to be downloaded and uploaded yourself.

**2. Writing six-axis cards automatically**
- **How:** A Cloud Function calls the Claude API to fill in a draft of the six fields. The API key is kept only on the server, so it's not exposed to the browser.
- **Two things to decide first:**
  1. **What it reads:**
     - Abstract only: fast, cheap, and works without a PDF. But the "data" and "results" fields may be shallow with only the abstract.
     - PDF body: much more accurate. But it needs a PDF and costs more.
  2. **How it's put in:**
     - Fill directly
     - Show as a draft and save after I check it

  My recommendation is to **read "the body if there's a PDF, otherwise the abstract," and save after checking the draft**. The six-axis card is a tool for organizing your own thinking, so if AI fills it in directly, that meaning weakens.
- **What you need:** An Anthropic API key. You get it at console.anthropic.com and register a payment method. You'd put the key into Firebase's secret settings yourself.

**Timing**
- It's risky to add before tomorrow's presentation. It requires deploying functions, setting the key, and testing, so the app could become unstable right before you present.
- In the presentation, I recommend introducing it as "Next steps: auto-saving open-access PDFs and Claude six-axis drafts with Cloud Functions." Both match the FP1 stretch goal (AI-drafted 6-axis cards).
- It's better to start implementing after the presentation.

When we start, just tell me two things: whether to go with the recommended approach above for the six-axis cards, and which of the two to build first.

---

## 🙋 Me

Wait, do I also have to demo the app tomorrow?

## 🤖 Claude

Yes, you do. The assignment instructions say this.

> "present the technical design to us … and show us your in-progress work with your react app"

But it's not a big burden.
- You show **an in-progress app**, not a finished one.
- The presentation is **about 3 minutes in front of the teaching team**, not the whole class.
- It's graded CR/NC (credit/no credit), and almost everyone passes with a good-faith effort.
- You use your own laptop.

**Sample 3-minute outline**
1. **Technical design (about 1 min 30 sec)**
   - Show the Figma ERD and start by explaining that data lives under users/{uid}.
   - Explain why citations (facts, from the API or marked manually) are separated from links (interpretation, always starting from a memo).
   - Also go over the APIs and packages used: S2 with the Crossref fallback, react-force-graph, react-pdf, Firebase.
2. **App demo (about 1 min 30 sec)**: Show it in this order: add a paper → citation lines in the graph → six-axis card and references in the right panel → double-click to open the PDF → highlight and tag an axis → link to another paper → pet XP.
3. **Remaining plan**: One sentence is enough. For example, "Next are Claude six-axis drafts and automatic PDF saving with Cloud Functions, plus responsiveness."

**Good to do in advance today**
- **Add 3–5 papers** to demo ahead of time, upload a PDF to one of them, and make a few highlights. If you pick papers that cite each other, lines will show in the graph.
- S2 may be blocked during the demo. So it's safer to only show that the Crossref fallback works for "add paper," and show the graph you've already built.
- Before presenting, start `npm run dev` and sign in. The Google sign-in popup may be slow on school Wi-Fi.
- Open the Figma ERD tab ahead of time too.

If you want, I'll also write a 3-minute presentation script (in Korean or English).

---

## 🙋 Me

Let's have users put in PDFs themselves -> if there is one, AI summarizes it. For the API, isn't there the thing where Google gives college students $300 free?

## 🤖 Claude

I hooked it up on the Google side. It calls Gemini through **Firebase AI Logic**. With this approach Firebase manages the API key, so there's no need to build a separate Cloud Function.

**About the $300 credit**
- The $300 you got last time is the Google Cloud free trial credit. The Firebase Blaze plan is linked to this billing account.
- The **Gemini Developer API used here has its own free usage**, so summarizing a few papers is likely within the free tier.
- If you go over the free limit, it's billed to the linked billing account. I couldn't confirm for sure whether that amount is deducted from the $300 credit. Please check the billing screen in the console.
- On the free tier, what you send may be used to improve Google's services. For public paper PDFs, that shouldn't be much of a problem.

**What I built**
- **Location:** A **✨ AI draft from PDF** button appears next to the six-axis card title. It only shows on papers with a PDF, and without one, a notice says "Upload a PDF to get an AI draft."
- **How it works:** When clicked, Gemini (`gemini-3.6-flash`) reads the PDF directly from Storage and writes 1–3 sentences in Korean for each of the six fields. I told it to write "Not found in the paper" for anything that isn't in the paper.
- **It doesn't save right away.** A purple draft box appears under each field, and you choose after checking.
  - **Apply** (**Overwrite** if the field is already filled) or **✕**, per field
  - **Apply all to empty fields**: Leaves filled fields as they are and fills only the empty ones.
  - **Discard draft**
- The files are [ai.ts](paperpet/src/lib/ai.ts) (new file) and [PaperPanel.tsx](paperpet/src/components/PaperPanel.tsx).

**What you need to do yourself (just once)**
1. In the [Firebase console](https://console.firebase.google.com/project/hcde-fp/ailogic), go to **AI Logic** for the hcde-fp project and click **Get started**.
2. Choose and turn on the **Gemini Developer API**. Not Vertex AI. An API key is created automatically along the way, but you don't need to put that key in the code.
3. Refresh the app and click the button on a paper with a PDF.

**What I haven't been able to check yet**
- The build passed.
- I couldn't test actual draft generation, since AI Logic isn't turned on yet.
- I used the model name given in the docs for the currently installed Firebase SDK. If you get a "model not found" error, tell me and I'll change it right away.

**For the presentation**
- If you're going to show it in tomorrow's demo, run it once today in advance to check that the draft comes out well.
- Even if it doesn't work, you can present it as a "next step."
- In the API table of the FP2 document, change "LLM API (Claude)" to **Firebase AI Logic (Gemini)**.

---

## 🙋 Me

Is this it?

_(1 screenshot attached)_

## 🤖 Claude

Yes, that's right. Choose the **Gemini Developer API** (Get started for free) option. If there's a Vertex AI Gemini API card next to it, don't choose that one.

Then continue like this.
1. Click **Get started** (or "Get started with this API") under the card.
2. If a notice says it will enable the needed APIs and create a key, click **Continue** or **Enable**. Firebase manages the key itself, so there's no need to copy it.
3. Even if the next screen tells you to add code to your app (SDK setup), it's already in the code, so click **Skip or Continue**.
4. When it's done, refresh the app and click **✨ AI draft from PDF** on the six-axis card of a paper that has a PDF.

If an error appears, send me the message or the console output.

---

## 🙋 Me

I just turned it on, and it's telling me to register App Check?

## 🤖 Claude

**You can skip it for now.** App Check is recommended, not required. AI Logic works without registering it.

**What App Check does:** It stops places other than our app (other sites or scripts) from taking the Firebase config values and secretly using Gemini. It's a security measure against that kind of unauthorized use.

**Why skip it now**
- To register, you'd have to create a reCAPTCHA site key.
- To use it on localhost, you'd also have to set up a debug token separately.
- And after registering, **if you turn on "Enforce,"** all of the app's AI requests get blocked if even one setting is missing. That's risky to touch before tomorrow's presentation.

**So for now**
- Move on with a button like "Later," "Skip," or "Close."
- **Don't turn on Enforce.**
- Refresh the app and click **✨ AI draft from PDF**.

**For later:** Add App Check when you actually deploy the app for other people to use. I'll help with the reCAPTCHA setup and wiring the code then. It'd also be good to add a line to the concerns list in the FP2 document: "Block unauthorized AI use with App Check before deployment."

---

## 🙋 Me

So this should do it for now, right?

_(1 screenshot attached)_

## 🤖 Claude

Yes, the setup is done. This screen shows AI Logic turned on with the web app "fp" connected.

- **App Check "Not registered":** That's expected since we skipped it earlier. Enforce isn't on, so it doesn't block requests. You don't need to worry about it for now.
- **Add SDK:** The code is already in. No need to click it.

Now refresh the app, select a paper with a PDF uploaded, and click **✨ AI draft from PDF** next to the six-axis card. It can take about 10–30 seconds depending on the PDF's length. If an error appears, send me the message exactly as it is.

---

## 🙋 Me

I'm getting Failed to load resource: the server responded with a status of 401 ()

## 🤖 Claude

I found the cause. I sent a request directly to the Gemini server and checked the actual error message.

```
401 "Firebase App Check token is invalid."
```

When AI Logic was turned on, **App Check enforcement was turned on automatically**. Since App Check isn't registered, all AI requests are being blocked right now. It's not a code or model problem.

**Fix: turn off enforcement (1 minute)**
1. Go to [Firebase console → App Check](https://console.firebase.google.com/project/hcde-fp/appcheck).
2. Click **APIs** in the tabs at the top. Not the Apps tab.
3. Find **Firebase AI Logic** (or Vertex AI in Firebase / Gemini) in the list.
4. If its status is **Enforced**, click **Unenforce** in the menu to change it to **Unenforced**.
5. It may take a few minutes to take effect. Then refresh the app and click **✨ AI draft from PDF** again.

Tell me once you've changed it, and I'll send a request directly to the server to check right away whether it's unblocked.

**Note:** Turning off enforcement creates a theoretical risk that someone else could use Gemini with our Firebase config values. For now it's fine, since we're in development using it locally. When you deploy later, register App Check properly and turn it back on.

---

## 🙋 Me

This one?

_(1 screenshot attached)_

## 🤖 Claude

Yes, that's right. Leave **Unenforced (monitoring only)** selected as is, click **Continue**, and go through step 2 (replay protection) and step 3 (confirm) with the defaults to the end.

The warning means "even if you unenforce it, it will be enforced automatically starting January 21, 2027." That's no problem for the presentation and development now. You just need to register App Check properly before then, and I'll help with it at that point.

Tell me 1–2 minutes after saving. I'll send a request directly to the server to check whether it's unblocked.

---

## 🙋 Me

Paused?

_(1 screenshot attached)_

## 🤖 Claude

Yes, leave it **Paused** and click **Continue**. Replay protection is an extra security feature that stops already-used tokens from being reused. It isn't needed for now.

Finish through saving on the step 3 confirmation screen, and tell me 1–2 minutes later. I'll check right away whether it's unblocked.

---

## 🙋 Me

Did it

## 🤖 Claude

The App Check problem is solved. But when I actually called Gemini, a different error came up.

```
429 Your prepayment credits are depleted.
```

**Why:** When the project is linked to Blaze (paid), the Gemini Developer API is billed against **AI Studio prepaid credit**, not the free tier. That balance is 0, so it's blocked. The $300 you got is **Google Cloud credit**, so it can't be used as AI Studio prepaid credit.

**Fix:** Calling the same Gemini through the **Vertex AI path** bills the Google Cloud billing account. Then the **$300 credit** gets used. I've already switched the code to the Vertex AI path ([ai.ts](paperpet/src/lib/ai.ts)). Now you just need to turn on that API.

1. In [Firebase console → AI Logic](https://console.firebase.google.com/project/hcde-fp/ailogic), go to the **Settings** tab at the top.
2. Click **Enable** (or Get started) on the **Vertex AI Gemini API** item. If a billing account confirmation window appears, continue with the currently linked $300 credit account selected.
3. If an App Check screen comes up again along the way, set it to **Unenforced** and **Paused** like before.

Tell me once it's on, and I'll call Gemini directly from the browser to check that it works.

---

## 🙋 Me

There's no Vertex AI Gemini API item?

## 🤖 Claude

It's been renamed. It now shows as **"Agent Platform Gemini API."** The old name was Vertex AI Gemini API. I also confirmed this rename in the installed Firebase SDK docs.

In the **AI Logic → Settings** tab, find the **Agent Platform Gemini API** (or Gemini Enterprise Agent Platform) item and **Enable** it.

**If that item isn't there either, turn it on like this**
1. Go to the [Vertex AI API page in the Google Cloud console](https://console.cloud.google.com/apis/library/aiplatform.googleapis.com?project=hcde-fp). It may show as the Agent Platform API.
2. Check that the project at the top is **hcde-fp** and click **Enable**.

Tell me 1–2 minutes after turning it on. I'll call Gemini directly from the browser to check.

---

## 🙋 Me

Is this it?

_(1 screenshot attached)_

## 🤖 Claude

Yes, that's exactly it. Click **Enable API**.

- Item 1 (Blaze plan) is already checked, so leave it as is.
- Item 4 "Add SDK" is already in the code, so skip it or click Continue.

Tell me 1–2 minutes after it's all on, and I'll check whether Gemini actually responds.

---

## 🙋 Me

Should I just continue?

_(1 screenshot attached)_

## 🤖 Claude

The API is on, but **it's still blocked because of a billing account condition.**

**What I checked**
- I changed the model name to `gemini-3.5-flash`. `gemini-3.6-flash` couldn't be found on this path.
- Right after the API was turned on, it succeeded a few times. A request like "the core of Attention Is All You Need in one sentence" came back fine as a Korean answer in JSON format.
- After that, this error comes every time.

  ```
  403 Access requires an eligible paid billing account in a supported region
  ```

**Cause:** Your billing account is currently in **Free Trial status**. Google restricts the latest Gemini models to "paid billing accounts" only.

**Fix: activate the billing account as a full account**
1. Go to [Google Cloud console → Billing](https://console.cloud.google.com/billing).
2. Click **"Activate full account"** or **"Upgrade"** in the banner at the top.

Even after doing this, **the $300 credit stays and is used first.** But once the credit is used up or expires, actual charges are billed to the registered card from then on. A few dozen paper summaries will almost never use up $300, but if you're worried, it's safe to set an alert at around $5 in **Budgets & alerts** in the billing menu.

Activating is a billing decision, so you have to do it yourself. Tell me once you have, and I'll right away test it through to a six-axis draft from a PDF. Even if you put it off until after the presentation, the app's other features aren't affected. Clicking the button will just show an error message like "Gemini unavailable."

---

## 🙋 Me

I activated it

## 🤖 Claude

Gemini is still returning the same 403. It usually takes a few minutes, and sometimes up to tens of minutes, for a billing account change to reach Gemini.

I'm now sending a request to Gemini every 30 seconds to check. I'll check for up to 15 minutes, and when it responds, I'll right away test it through to a six-axis draft with a real PDF.

While you wait, please check two things on the [Google Cloud billing page](https://console.cloud.google.com/billing).
- Whether the free trial banner at the top is gone and the account has changed to a "paid account" or "full account"
- Whether the billing account is linked to the **hcde-fp** project

---

## 🙋 Me

I'm getting this

_(1 screenshot attached)_

## 🤖 Claude

The billing account itself looks **active**. Two things can't be confirmed from this screen alone, so please check them one at a time.

1. **Project link:** In the **Projects** tab on the same screen, check whether `hcde-fp` is linked to "My billing account." If it isn't, click **Change billing** in the ⋮ menu next to the project and choose "My billing account."
2. **Free trial status:** Click **My billing account** to go to the overview screen. Check whether the "Free trial credit ₩/$… remaining" banner at the very top still shows an **Upgrade** or **Activate full account** button. If the button shows, it isn't activated yet; if there's only the banner and no button, it's activated.

Meanwhile I'm still checking Gemini's response every 30 seconds. I'll tell you as soon as it's unblocked.

---

## 🙋 Me

_(2 screenshots attached)_

## 🤖 Claude

I can see the cause. It's still a **free trial account**. The banner at the top still says "Free trial status: $300.00 credit and 88 days remaining" with an **Upgrade** button, and the label next to Overview also says "Free trial account." What you did earlier seems to have been a different step, and the actual upgrade hasn't happened yet.

The project link is fine. `hcde-fp` is properly attached to "My billing account."

**What to do:** Click the blue **Upgrade** button in the banner at the top and confirm.

As the banner says, **the remaining $300 credit is used up first**, and only after that are you billed for what you use. If you're worried, after upgrading, create a $5 budget alert under **Budgets & limits** in the left menu.

Once you upgrade, since I'm still checking Gemini's response, I'll test it through to a six-axis draft with a real PDF as soon as it's unblocked.

---

## 🙋 Me

Do I click "Get started"?

_(1 screenshot attached)_

## 🤖 Claude

Click **Later**. The upgrade is already done. "Get started" is a wizard for setting up a foundation like a company organization, permissions (IAM), and security policies, so this project doesn't need it.

Once the upgrade reaches Gemini, the check I left running will catch it right away. Then I'll test it through to a six-axis draft with a real PDF and let you know.

---

## 🙋 Me

Done

## 🤖 Claude

The upgrade went through, but Gemini is still returning the same 403. It usually takes a few minutes, and sometimes up to tens of minutes, for a billing status change to reach Gemini.

The check that runs every 30 seconds is still going. As soon as it's unblocked, I'll test a six-axis draft with a real PDF and tell you the result.

While you wait, you can do other work (presentation prep, adding papers for the demo). The app's other features work normally regardless of this setting.

Gemini did respond once, but the upgrade is still spreading across all the servers, so depending on the request it sometimes works and sometimes gives 403. I'm resending the real paper PDF ("Attention Is All You Need") with the app's exact prompt every 30 seconds. When it succeeds, I'll show you the six-axis draft that comes out.

It works now. This is the draft I got by sending the "Attention Is All You Need" PDF to Gemini with exactly the same prompt as the app.

| Axis | AI draft (summary) |
|---|---|
| **Novelty** | It proposed the "Transformer," the first transduction model built only on self-attention, without RNNs or CNNs. |
| **Significance** | It greatly parallelized training, sharply cutting the training time of translation models that used to take days to weeks. |
| **Gap** | Existing recurrent models were hard to parallelize and costly. Convolutional models struggled to learn relationships between distant words. |
| **Approach** | It stacks an encoder-decoder with multi-head self-attention, position-wise feed-forward networks, and positional encoding. |
| **Results** | On English-German translation it reached 28.4 BLEU, more than 2 points above the previous best, and on English-French it reached 41.8 BLEU. It also performed well on constituency parsing. |
| **Data** | It used WMT 2014 English-German (about 4.5 million sentence pairs) and English-French (about 36 million sentences), plus Penn Treebank WSJ data for parsing. |

Even the numbers match the paper.

**To sum up**
- **Path:** Firebase AI Logic's Agent Platform (formerly Vertex AI) path, with location `global` and model `gemini-3.5-flash`. Costs are deducted from the $300 credit. The settings are in [ai.ts](paperpet/src/lib/ai.ts).
- **Three things that were blocking it:**
  1. App Check enforcement → unenforced
  2. Insufficient prepaid credit for the Gemini Developer API → switched to the Agent Platform path
  3. Free trial account restriction → upgraded to a paid account

**What's left**
- The upgrade is still spreading across all the servers, so for a while you may occasionally get a 403. If so, click the button again a few minutes later.
- I haven't clicked the **✨ AI draft from PDF** button on the signed-in app screen myself yet. Please click it once on a paper with a PDF. It takes about 10–20 seconds, and when the draft comes out, it appears in purple boxes under each field.
- If you'll use it in the presentation demo, run it once before presenting to confirm the result comes out. In the API table of the FP2 document, change the LLM item to "Firebase AI Logic (Gemini 3.5 Flash)."

---

## 🙋 Me

I want to rename PaperPet. Could you change it to PlzReadPaper? Make the letter spacing a bit tighter

## 🤖 Claude

I changed the name to **PlzReadPaper**. I confirmed the change on the login screen.

- **What changed:** The top bar logo, the login screen title (including 🥚), the loading screen, the setup guide screen, the browser tab title ([index.html](paperpet/index.html)), and the [README](paperpet/README.md) title
- **Letter spacing:** I tightened it by adding `letter-spacing: -0.05em` to the logo and titles ([index.css](paperpet/src/index.css)). The description sentences inside the login card keep their original spacing.
- **What I left as is:** I didn't change the folder name (`paperpet`), the Firebase project name, or the storage key that remembers the panel width. Changing them would reset existing settings or break paths.

If you want the spacing tighter or wider, just tell me the number. For example, -0.03em is a little less tight, and -0.07em is tighter. Don't forget to change the app name in the FP2 document and presentation materials too.

---

## 🙋 Me

Like in Figma, I want to put frames behind nodes or attach notes. Could you add this feature too?

## 🤖 Claude

Yes, it can be added. react-force-graph lets you draw directly on the canvas before drawing the nodes, so it's possible to lay frames **behind** nodes or float notes **on top**.

**There's one prerequisite: saving node positions**
Right now the graph layout is recalculated on every refresh, so node positions change. Then a paper you "put in this frame" yesterday would end up outside the frame the next day. So the first step is **saving a node's position to Firestore when you move it**. This is a good feature to have even without frames.

**What can be built**
1. **Frames:** Like in Figma, rectangles with a name and color laid behind nodes. For example, groups like "Prior work," "Method comparison," or "For chapter 2."
   - Draw by dragging on the background, or add with a button.
   - Dragging the border resizes it, and moving a frame can move **the nodes inside it too**.
2. **Sticky notes:** Post-its you stick anywhere on the canvas, unrelated to any paper. For example, notes like "these two lines of work conflict here" or "ask the professor about this."
   - The existing "memos (annotations)" are evidence attached to a specific sentence in a paper, so I'll keep sticky notes as separate data.

**Data structure:** Add one `canvas` collection under `users/{uid}`. Its types are frame and sticky, and it stores position, size, color, and text. Node positions go into a `pos` field on paper and memo documents.

**Just decide two things**
1. **When moving a frame, should the nodes inside move too?** If they move together, it feels like a group, as in Figma. If they move separately, the frame is just a background drawing.
2. **When should we do it?**
   - Building all three at once (position saving + frames + sticky notes) is a fairly big job. Doing it before tomorrow's presentation could make the graph you're demoing unstable.
   - So I recommend **starting after the presentation**. In the presentation, it'd be good to introduce it as "Next step: a Figma-like canvas for grouping and organizing papers with frames and sticky notes."
   - If you want it right now, I can build position saving + frames first.

---

## 🙋 Me

1: Yes
2: Just making frames for now

## 🤖 Claude

I added frames. On a temporary demo screen, I confirmed that frames are drawn behind nodes and that dragging the title bar moves the nodes inside too. I deleted the demo screen after checking.

**How to use**
- **Add:** Click **▭ Add frame** at the top left of the graph, and a frame appears in the middle of the view you're looking at.
- **Move:** Drag the **title** on top of the frame, and the frame and **the nodes inside it** move together.
- **Size:** Drag the corner handle at the bottom right.
- **Name:** Double-click the title to change it and press Enter.
- **Color and delete:** Hovering over the title shows a color dot (cycles through 6 colors each time you click) and an ✕. Deleting leaves the nodes inside as they are.
- Dragging an empty spot inside the frame moves the view as before. Clicking and dragging nodes also works as before.

**Saving node positions**
- When you move a node or the layout stops, only the changed positions are saved to `pos` on the paper and memo documents.
- After a refresh, nodes start pinned at their saved positions. So a paper you put inside a frame stays inside it next time.
- On first open, all node positions are saved once.

**Data**
- A new `users/{uid}/frames` collection was created. It stores title, color, x, y, w, h.
- The existing `users/{uid}/**` security rule applies as is.

**What I couldn't check:** I haven't yet confirmed in the real signed-in app that it's saved to Firestore and persists after a refresh. Make a frame, move it around, and refresh to see whether it stays.

**Presentation prep:** If you'll use it for the presentation, grouping papers into frames by topic will make the graph look much more organized in the demo. In the ERD, add the Frame collection and the `pos` field on Paper/Annotation.

---

## 🙋 Me

Right now only the bottom right can be resized; let the user click from the starting point and set the size. Like Figma

## 🤖 Claude

Now you **draw frames by dragging**, like in Figma. I confirmed it on a demo screen and deleted the demo screen after checking.

**Making one**
1. Click the **▭ Frame (F)** button at the top left or press **F** on the keyboard. The button turns blue and the mouse cursor changes to a crosshair (+).
2. On the graph, **press at the starting point and drag**, and a dashed blue box follows; release, and a frame of that size is created. You can drag in any direction.
3. After making one, drawing mode turns off automatically. Pressing **Esc** cancels without drawing.
4. Clicking without dragging creates a default-size frame at that spot.

**Resizing:** There are now small handles on **all four corners**. Only the corner you grab moves, and the opposite corner stays fixed. In the demo, I confirmed that dragging the top-left handle left the bottom-right in place.

I made the F shortcut not work in text input fields like memos, six-axis cards, and search boxes.

**What I couldn't check:** I haven't confirmed yet whether it's saved to Firestore in the real signed-in app. The demo runs without signing in, so I couldn't test the saving step. Draw one in the app and see whether it remains after a refresh.

---

## 🙋 Me

When I'm not moving or resizing a frame, make the white squares on the corners disappear please

## 🤖 Claude

The white square handles on the corners now only show when needed. The build passed, but I didn't check it on screen myself. Please refresh and check.

- **Normally:** The handles are hidden, and only the frame's border and title show.
- **When you hover over a frame:** Handles appear only on that frame's four corners. It detects the title bar, just outside the border, and inside the frame.
- **While moving or resizing:** The handles stay visible, and they disappear again once you release the mouse and leave the frame.
- If frames overlap, the handles of the one made later (on top) show.

The file I changed is [GraphView.tsx](paperpet/src/components/GraphView.tsx).

---

## 🙋 Me

Instead of changing the color by clicking, could you make the options show?

## 🤖 Claude

Now clicking the color dot **opens a color palette.** The build passed, but I didn't check it on screen myself. Please refresh and check.

- Clicking the color dot that appears when you hover over the frame title opens 6 colors (blue, green, red, purple, orange, gray) as circles right below it.
- The current color has a dark border marker.
- Clicking a color changes it immediately and closes the palette.
- Clicking outside the palette or clicking the color dot again just closes it.

The files I changed are [GraphView.tsx](paperpet/src/components/GraphView.tsx) and [index.css](paperpet/src/index.css). If you want more or different colors, tell me which ones.

---

## 🙋 Me

It stays saved after refresh

## 🤖 Claude

Great. If it remains after a refresh, then saving to Firestore (the frames collection) and saving node positions (pos) work properly in the real app. That's the part I couldn't confirm in the demo earlier.

Here's what works on the frame side now.
- Draw by dragging (F key, Esc to cancel)
- Drag the title to move, and the nodes inside move too
- Resize from the four corners, handles only shown on hover
- Rename by double-clicking the title, choose a color from the palette, delete
- Frames and node layout persist after a refresh

Add the `frames` collection and the `pos` field on Paper/Annotation to your presentation materials and ERD. Sticky notes can be built after the presentation.

---

## 🙋 Me

First, update the content that needs to go into the PDF I have to submit

> (pasted)

```text
* [Required] A short description (approximately 200-250 words) of your progress so far, including any challenges that you have faced or are concerned about facing.
* [Required] A screenshot of your project's latest state. It is okay if the project is not working yet, and not all the components are in place. However, the screenshot cannot show a completely blank page, or a page that is generated by default when you first create a React project.
* [Optional] If your project scope changed since you submitted the proposal, add a short explanation (an addition 100-200 words) that explains (1) what changed and (2) the reasons behind the change. If we asked you to resubmit your proposal in the feedback comments for FP.1, you do not need to add this.
* [Required] A list of React components that you will be creating (including the top-level `App` component). Each component should be accompanied by a brief (at most a sentence or two) description of what it does. For collaborative projects, you should indicate which team member is responsible for the component. If you are having a hard time coming up with this list, as suggested in FP.1, you can consider the steps suggested in the Thinking in React slides. 
* [Optional] If you are using React Router, include a list of Routes that you are planning to implement.
* [Required] Apart from React, list any other APIs/JavaScript packages/services you may be using. This includes any of the Firebase services (e.g., Cloud Firestore, Authentication). For each item in your list, include a very short description of what it does (maximum of 1-2 sentences). For collaborative projects, you should indicate which team member is primarily responsible for the item (it is okay if both members are responsible for a given item for this particular requirement).
* [Required, but only if we have asked you in the FP.1 comments] For some of you, as a part of our FP.1 feedback, we have asked you to describe how your project is different from one of the examples we are developing in class (either as in-class code, or as assignments). If you are one of those students, add a section (maximum of approximately 200 words) that describe the difference. Focus on any additional technique that you may be using (e.g., a new JavaScript package, or an API that has not been covered in class, components that are not similar to things we done in class/assignments)
* [Optional] Any asks that you may have from us (the teaching team). For example, if you want to know more about a specific React library or technique, you can mention it here.
* [Required] If you use any AI help to develop this document (e.g., for brainstorming, or for polishing the write up), make sure to acknowledge how you used AI help.
```

## 🤖 Claude

I rewrote [FP2_revised.md](FP2_revised.md) to match the current state of the app. It follows the assignment's required and optional items in order.

**What changed in each item**
- **Progress So Far (about 255 words, target 200–250):**
  - It reflects the new name, PlzReadPaper.
  - I added the new features: Crossref fallback search, the reference list with links, saved node positions, Figma-style frames, and Gemini six-axis drafts.
  - I wrote two challenges. One is the S2 rate-limit problem, and the other is how Gemini was blocked three times by App Check, prepaid credit, and the free trial account before being solved through the Vertex AI path.
  - The remaining concerns are responsive layout and App Check before deployment.
- **Scope Changes (about 156 words, target 100–200):**
  - Why highlighting was built in-house
  - Why Gemini and Firebase AI Logic are used instead of Claude and a Cloud Function
  - Why references are shown as a list rather than as nodes
  - The added frame feature
  - Pushing lottie, PiP, and filters back
- **React Components:** I added FrameLayer and RefList to match the actual structure. What's still to be built is StickyNote, AxisFilterPanel, and PetChat (LLM), and PetWindow is marked as a stretch goal.
- **APIs:**
  - I added Firebase AI Logic (Gemini 3.5 Flash) and the Crossref REST API.
  - I added links to all packages and APIs not covered in class.
  - I removed the Claude and Cloud Functions items.
- **Asks for the teaching team:** On top of advice on responsive mobile layout, I added a question asking "whether it's okay to call an LLM from the client through Firebase AI Logic."
- **AI use acknowledgment:** I included keeping references as a list and adding frames as decisions you made yourself. I also wrote that Gemini drafts content inside the app and that you review it yourself before saving.

**What to do yourself before submitting**
1. **Screenshot:** Put it in the `[Insert a screenshot…]` spot. It's a required item. A graph grouped into 1–2 frames with the right panel (six-axis card or references) open shows the most.
2. **FP1 feedback:** If your FP1 feedback asked you to explain "how this differs from the class examples," you need that section. Tell me and I'll write it.
3. **PDF conversion:** Paste it into FP2.docx or Google Docs and export it as a PDF.
4. **Align presentation materials:** Update the presentation materials and ERD with the new name, the `frames` collection, and the `pos` and `refs` fields too.

---

## 🙋 Me

> (pasted, translated from Korean)

```text
On December 6, 2026 at 5:01 PM PST, the monthly spend cap for the "HCDE-FP" project on billing account "My billing account" reached 100% of the US$0.00 spend cap.

Because the spend cap was applied, the designated services are paused. You can resume the services by [removing the spend cap](<link hidden>).

If you remove it, the paused services resume, and the spend cap is automatically reset for the next budget period starting 2027-01-01.

Note: Projects and services not included in this spend cap are not affected.

Budget name
Generated spend cap (Firebase Console)

Billing account ID
<billing account ID hidden>

Project
HCDE-FP

Services
services/C7E2-9256-1C43
```

What's this?

## 🤖 Claude

It's a **"spend cap" alert** that the Firebase console created automatically. It's not phishing; it's a real setting.

**What it means**
- The budget name is "Generated spend cap (Firebase Console)." While turning on Gemini (AI Logic) and upgrading the account, Firebase automatically set a **monthly spend cap of $0**.
- But the Gemini testing earlier (a few greetings, a few summaries of the Attention paper PDF) generated a few cents of usage. So it reached 100% of the $0 cap.
- Usage is deducted from the $300 credit, so **no money was actually charged.** But the cap is calculated on usage before credits are subtracted, which is why it was hit.
- **Result:** The designated service (`C7E2-9256-1C43`, which looks like the Vertex AI side that calls Gemini) has been **paused**. So **✨ AI draft from PDF** won't work right now. The other features (Firestore, Storage, sign-in, S2/Crossref search) aren't affected.

**What you can choose**
1. **Raise the cap a little (recommended):** For example, raising it to $5 a month makes the AI draft work again. Costs still come out of the $300 credit first, and even if you use a lot, it stops at $5. You can use it while keeping the safety net.
2. **Remove it:** Use it without a cap for this month. The $0 cap is applied again automatically on the 1st of next month.
3. **Leave it as is:** Turn the AI draft back on after the presentation. In the presentation, show results you've already made or introduce it as a next step.

**How to change it:** It's safer to go into the console directly rather than using the link in the email. In [Google Cloud console → Billing → Budgets & limits](https://console.cloud.google.com/billing/budgets), open "Generated spend cap (Firebase Console)" and change the cap amount or remove it. You can also change it in the Firebase console's **Usage and billing** menu.

It's a money-related setting, so please decide and change it yourself. Tell me after you change it, and I'll check whether Gemini responds again.

---

## 🙋 Me

Even if I raise it, it stays within the $300, right?

## 🤖 Claude

Yes. Here's the order.

1. Gemini usage charges are generated. Summarizing one paper usually costs around 1 cent.
2. That amount **comes out of the $300 credit first** and isn't charged to your card.
3. The spend cap counts "usage before credits" and stops the service when it reaches the amount you set (e.g., $5).

So if you raise the cap to $5, you'll use at most about $5 worth a month, and that also comes out of the credit. Actual card charges only happen **after the $300 credit is used up or expires (about 88 days left)**.

**Two things to know**
- **The cap doesn't stop things instantly.** Usage tallies can be reflected a few hours late, so it may stop after going slightly over the cap. Even so, the amount is at the level of a few cents.
- **Check the credit deduction yourself.** Most Google Cloud services are covered by credits, but it's surest to check once on the Billing → **Credits** screen that it's actually being deducted. If "credits used" has gone up a little after a few days, that's normal.

For reference, this calculation is about Google Cloud-side costs like Gemini. At your current usage, Firestore, Storage, and sign-in are within Firebase's free tier, so they cost almost nothing separately.

---

## 🙋 Me

> (pasted)

```text
You should come to class on 12/7, and present the technical design to us using your own device (laptop or tablet) and show us your in-progress work with your react app. You should have any diagrams that you intend to show us ready before you present. You can use any software that you are familiar with to draw and/present the diagram.

You are not expected to present to the entire class, though your classmates are likely to be present in the room. For group projects, you are expected to present jointly. If you are unable to come to class for any reason on the day of presentations, please get in touch with us before class so that we can figure out alternative arrangements.

We may give you short feedback on the technical details of your presentation, and you will be graded on a CR/NC basis for this presentation. In most cases, making a good-faith effort and presenting the technical design should be enough for getting full credit for this part. Out of the total 25 points allocated to this assignment, 10 points are for the presentation, and 15 points are for the written part, described in detail below.

We plan to spend the entire allocated class time on 12/7 on the presentations, so once your presentation is done, you can leave, or work on your projects/assignments in class.
```

What do I have to present?

## 🤖 Claude

You show **your technical design and in-progress app** for about 3 minutes. It's a presentation to the teaching team on your own laptop, graded CR/NC (credit/no credit). Almost everyone passes with a good-faith effort.

##### What to prepare: 2–3 diagrams

It says to "have any diagrams that you intend to show us ready." A technical design presentation usually shows these three.

1. **Data model (ERD):** It's already in Figma. But you need to add the new parts: the `frames` collection, `refs` and `pos` on Paper, and `pos` on Annotation.
2. **Component diagram:** A tree like App → Workspace → GraphView, PaperPanel, PdfReader, PetWidget. It's the same content as the table in the FP2 document.
3. **System architecture diagram:** A picture showing which services the browser (React) connects to.
   - Firebase: Auth, Firestore, Storage, AI Logic (Gemini)
   - External APIs: Semantic Scholar, plus Crossref used when it's blocked

##### Sample 3-minute outline

| Time | Content |
|---|---|
| 0:00–0:20 | **One-line intro:** "PlzReadPaper turns my literature review into a citation graph I can annotate, with a pet that grows as I read." |
| 0:20–1:30 | **Technical design:** Show the ERD and point out three things. All data is under users/{uid}. Citations (facts, api/user) are separated from links (interpretation, always starting from a memo). The six-axis card is embedded in the paper document. Then use the system diagram to show where the S2 → Crossref fallback and the Gemini PDF draft run. |
| 1:30–2:40 | **App demo:** Graph and frames → click a node for the six-axis card and reference list → double-click for the PDF, highlights, and axis tags → (if possible) ✨ AI draft → pet XP |
| 2:40–3:00 | **Challenges and next plans:** Talk about solving the S2 rate limit and the Gemini billing setup problems, and wrap up by saying next are sticky notes, filters, and responsiveness. |

##### Checklist for tonight
- [ ] Add 3–5 papers for the demo and group them in frames
- [ ] Upload a PDF to one of them and make 2–3 highlights
- [ ] If you'll show the AI draft, raise the spend cap and run it once in advance
- [ ] Update the ERD and draw the diagrams
- [ ] Right before presenting, start `npm run dev`, sign in, and open the diagram tab
- [ ] In case S2 is blocked on school Wi-Fi, show adding papers via Crossref or demo with a graph you've added in advance

If you want, I'll draw the system architecture or component diagram, or write a 3-minute English presentation script. I can also update the Figma ERD.

---

## 🙋 Me

https://www.figma.com/design/HanLu6KUhIIqNX8IlMQzSl/HCDE_FP?node-id=0-1&p=f&t=XWWJ9LSezaDPUwRW-0

Update the Figma ERD, and draw a system architecture or component diagram

## 🤖 Claude

I updated the ERD in the Figma file and added two new diagrams next to it. I checked all three with screenshots.

**1. ERD** (the existing frame, now named "PlzReadPaper — Firestore ERD")
- The title and subtitle now say PlzReadPaper. The subtitle also mentions the Crossref fallback and the Gemini drafts.
- **Paper** has two new fields, highlighted in light blue:
  - `refs`: the cached list of Semantic Scholar references.
  - `pos`: the node's pinned position in the graph.
- **Annotation** has the same new `pos` field.
- **New "Reference (embedded)" box** (paperId, title, year, doi), linked to Paper with a dashed line. A note under it explains that automatic citations come from matching each paper's `refs` against your library.
- **New "Frame" collection** at `users/{uid}/frames/{frameId}`, with frameId, title, color, x, y, w, h and createdAt. Its note says there is no foreign key: a frame contains whatever nodes sit inside its box.
- I added a "frames" line to the "How Firestore → react-force-graph" box.

**2. System Architecture** (new frame to the right)
- Three areas: the browser app, your Firebase project, and the outside paper APIs.
- The app's code files are each connected to the service they call:
  - sign-in and Google login
  - saving data and live updates from Firestore
  - PDF upload to Storage
  - reading the PDF and asking Gemini for the six-axis draft
  - paper search on Semantic Scholar, with Crossref as the fallback when it's busy

**3. React Component Tree** (new frame below the architecture diagram)
- App splits into Setup, Login and Workspace. Workspace holds the 8 main components plus the planned AxisFilterPanel.
- Sub-parts are listed under GraphView (FrameLayer), PaperPanel (AxisPicker, AI draft, RefList, manual citations), AnnotationPanel and PetWidget.
- Planned features have dashed borders: StickyNote, AxisFilterPanel, PetChat (LLM) and PetWindow (PiP).
- Colors follow the ERD: blue for the graph and reading views, purple for paper data, orange for annotations, green for the pet.

For the FP2 PDF, you can export each frame from Figma (Export → PNG) and paste it in.

---

## 🙋 Me

Write the script. Put the Korean under each English sentence too

## 🤖 Claude

I wrote a 3-minute presentation script in [FP2_script.md](../FP2_script.md). Every English sentence has its Korean translation right below it, and the actions to do on screen are marked like `[노드 더블클릭 → PDF 열기]` (double-click node → open PDF).

It has six parts:
1. **Intro (20 sec):** what the app is and the problem it solves: papers get saved but never read.
2. **Demo, adding papers and citations (50 sec):** search, then the Crossref fallback, then the reference list and the automatic connections.
3. **Demo, frames (25 sec):** grouping papers with Figma-style frames.
4. **Demo, PDF reading and the AI draft (45 sec):** highlights and axis tags, then the Gemini draft that you review before saving, then the pet growing.
5. **Architecture and challenges (25 sec):** the system diagram from Figma and how you handled the Semantic Scholar rate limit.
6. **Next steps and closing (15 sec):** what you'll add next and a request for feedback on mobile.

The sentences are short and easy to say out loud. At the bottom there's a checklist for before the demo, plus a fallback line in case the AI draft is blocked by the spending cap. In that case, show a card you made earlier.

---

## 🙋 Me

1. Why is one side yellow and the other gray?

2.For interpretive links, instead of an arrow like ->, I'd like options with just <> or -- too

_(1 screenshot attached)_

## 🤖 Claude

**1. Why one line is yellow and the other gray**

They are two different kinds of lines:
- **Gray thin line (◆ → Mitigating Trauma):** this shows which paper the note belongs to. The diamond is a note you wrote while reading "Mitigating Trauma…", so it is drawn attached to that paper.
- **Yellow dashed line (◆ → No Grammar…):** this is an interpretive link you made from that note to another paper.

So the picture reads: "this note from the Mitigating Trauma paper is connected to the No Grammar paper."

**2. Link direction options**

I added the direction choice. The typecheck passes, but the browser pane isn't signed in, so I haven't seen it in the app. Please refresh and try it.
- **When creating a link:** in the "해석적 연결" (interpretive link) form in the note panel, choose `→ 한쪽` (one-way), `↔ 양방향` (two-way) or `— 방향 없음` (no arrow).
- **On existing links:** click the `→` button to the left of a link in the list to cycle through → ↔ —. The graph updates right away.
- **On the graph:**
  - → draws an arrow at the target end, as before.
  - ↔ draws arrows at both ends.
  - — draws a yellow dashed line with no arrow.

Links you already made count as →.

I changed [types.ts](src/types.ts), [db.ts](src/lib/db.ts), [graph.ts](src/lib/graph.ts), [GraphView.tsx](src/components/GraphView.tsx) and [AnnotationPanel.tsx](src/components/AnnotationPanel.tsx).

---

## 🙋 Me

Choosing the type works, but the issue where only one side shows yellow isn't fixed

## 🤖 Claude

I fixed it so the line is yellow from end to end. The typecheck passes, but I haven't looked at it on screen, so please refresh and check.

**Why it looked half gray:** the gray part was the line from the "Mitigating Trauma" paper to the note (◆) you wrote on it. Only the note-to-"No Grammar" part was drawn as the yellow link. So the two halves had different styles.

**What changed:** if a note has an interpretive link, the line from its paper to the note is now yellow and dashed too. On the graph, "Mitigating Trauma → ◆ → No Grammar" reads as one yellow connection.

Notes without any links keep the thin gray line, as before. The change is in [graph.ts](src/lib/graph.ts) and [GraphView.tsx](src/components/GraphView.tsx).

---

## 🙋 Me

Right now on the dashboard, Mitigating Trauma in Qualitative Research Infrastructure: Roles for Machine Assistance and Trauma-Informed Design and 
No Grammar to Rule Them All: A Survey of JSON-style DSLs for Visualization aren't getting citations automatically

## 🤖 Claude

I fixed the reference loading for these two papers. Crossref now returns 87 references for Mitigating Trauma and 81 for No Grammar. The typecheck passes, but I haven't checked it in the app.

**Why it happened:** Semantic Scholar often hides reference lists for ACM and IEEE papers because the publishers ask it to. The app only used Semantic Scholar, so it got an empty list for both:
- Mitigating Trauma is an ACM paper.
- No Grammar is an IEEE TVCG paper.

**What changed:**
- **Crossref fallback:** when Semantic Scholar gives no references, or is too busy, the app asks Crossref for the paper's reference list by DOI. Crossref has the publisher's full list.
- **Matching by DOI:** references from Crossref have a DOI but no Semantic Scholar ID, so papers in your library are now also matched by DOI. That's how the citation lines in the graph get connected.
- **`+` button:** it now also appears on references that only have a DOI.
- **Papers you added by hand:** if they have a DOI, they can load their references from Crossref too.
- **Empty saved lists:** if a paper already has an empty reference list saved, the app tries to load it again.

**What to do:** refresh the page, select each paper, and click "↻ 다시 불러오기" (reload) in the references section.

A citation line only appears if one of these papers cites a paper that's already in your library. Otherwise you'll see the list in the side panel but no new lines in the graph.

The changes are in [crossref.ts](src/lib/crossref.ts), [db.ts](src/lib/db.ts) and [PaperPanel.tsx](src/components/PaperPanel.tsx).

---

## 🙋 Me

no grammar's load references worked, but mitigating doesn't even show load references

## 🤖 Claude

I fixed it: Mitigating Trauma will now show the "참고문헌 불러오기" (load references) button. I tested the title lookup and it found the right DOI for Mitigating Trauma (10.1145/3711035). The typecheck passes, but I haven't clicked through it in the app.

**Why it happened:** Mitigating Trauma was most likely registered as a paper added by hand, and it has no DOI saved. Earlier the panel hid the references section for hand-added papers without a DOI, which is why the button didn't show.

**What changed:**
- The references section now shows for every paper.
- When you click the button on a paper with no DOI, the app searches Crossref by the paper's title. It only accepts a result whose title matches almost exactly, then saves that DOI to the paper.
- With the DOI found, it loads the references from Crossref. For this paper that should be the 87 references from the earlier Crossref check.

**What to do:** refresh the page, select Mitigating Trauma, and click "참고문헌 불러오기" (load references).

The changes are in [crossref.ts](src/lib/crossref.ts), [db.ts](src/lib/db.ts) and [PaperPanel.tsx](src/components/PaperPanel.tsx).

---

## 🙋 Me

That works. I revised the script in Korean in FP2_script; write the English above it

## 🤖 Claude

I added an English sentence above each of the 6 Korean lines you wrote or changed in [FP2_script.md](FP2_script.md). Lines that already had both English and Korean are unchanged.

1. **Intro:** "This project started from my own struggle with reading and organizing papers. To solve it, I borrowed the idea of graph-based tools like Obsidian and designed a service that I think can really help."
2. **Manual entry:** "I can also skip the search and type in the paper's details myself."
3. **PDF and AI summary:** "I can upload a PDF myself, and based on that PDF, AI summarizes the paper along six axes: Novelty, Significance, Gap, Approach, Results, and Data."
4. **References:** "The paper's references are organized automatically, and if a reference is already in my library, it's connected in the graph automatically."
5. **Notes:** "I can also write notes on a paper."
6. **PDF reading:** "I can open the PDF and take notes while I read."

The PDF and AI summary now come in section 2, but section 3's heading still says "PDF 읽기 + AI 초안" (PDF reading + AI draft). You may want to rename it to just "PDF 읽기" (PDF reading). Section 6 also no longer has a closing line, so consider adding "Thank you!" at the end.

---

## 🙋 Me

But do challenges really have to be in the presentation script?

## 🤖 Claude

Not necessarily. Your FP2 write-up already covers the challenges in the "Progress So Far" section, so they're on record even if you skip them in the talk.

I don't know the exact rules for the presentation itself, though. If the assignment says what to cover in the presentation, check that it doesn't list challenges.

I'd still keep one short sentence of about 10 seconds, for two reasons:
- In a progress presentation, "what got stuck and how I solved it" shows you actually built the thing.
- It's also an easy lead-in to asking the class for feedback.

For example, you could drop section 5 and keep only this:

> One challenge was that Semantic Scholar often blocked my requests, so I added Crossref as a backup.
> 어려웠던 점은 Semantic Scholar가 요청을 자주 막아서, Crossref를 예비 경로로 추가한 거예요. (Korean version of the same sentence)

If you're short on time, cutting it entirely is fine too.

---

## 🙋 Me

Is there a prompt that goes in right now when summarizing into the six axes?

## 🤖 Claude

Yes, there's a prompt. It's at [src/lib/ai.ts:44](src/lib/ai.ts:44), and the app sends this prompt to Gemini 3.5 Flash along with the PDF.

```
첨부한 논문 PDF를 읽고, 문헌 정리용 6축 카드 초안을 한국어로 써 주세요.
각 칸은 1~3문장으로, 논문에 실제로 쓰인 내용만 근거로 하세요. 논문에서 찾을 수 없으면 "논문에서 찾지 못함"이라고 쓰세요.
- novelty: 이 논문이 새롭게 제시한 것
- significance: 왜 중요한지
- gap: 기존 연구의 어떤 빈틈(문헌 갭)을 짚었는지
- approach: 그 빈틈을 어떤 방법으로 메웠는지
- results: 무엇을 밝혀냈는지(주요 결과)
- data: 어떤 데이터·참여자·자료를 썼는지
```

(English translation of the prompt above:)

```
Read the attached paper PDF and write a draft of the six-axis card for literature review, in Korean.
Write 1–3 sentences per field, based only on what is actually written in the paper. If it can't be found in the paper, write "Not found in the paper."
- novelty: what this paper newly proposes
- significance: why it matters
- gap: what gap in prior research (literature gap) it addresses
- approach: how it filled that gap
- results: what it found (main results)
- data: what data, participants, or materials it used
```

Besides this prompt, there's one more rule for the response format ([src/lib/ai.ts:24](src/lib/ai.ts:24)):
- The response always comes back as JSON.
- The JSON has each of the six axes as a string field.
- Each field has a short English description attached (e.g., "What's new," "Literature gap"). These descriptions come from `AXIS_META` in [src/types.ts:8](src/types.ts:8).

So it comes back in a form that can go straight into the card on screen, and it also includes an instruction not to make up anything that isn't in the paper.

If you want to explain it briefly in the presentation, you can say:

> I give Gemini the PDF with a short prompt that asks for one to three sentences per axis, based only on the paper.
> Gemini에 PDF와 짧은 프롬프트를 같이 보내는데, 축마다 1~3문장으로, 논문 내용만 근거로 쓰라고 해요. (Korean version of the same sentence)

---

## 🙋 Me

Is the graph using a library right now?

## 🤖 Claude

Yes, it uses a library: **react-force-graph-2d**. The graph screen is in [src/components/GraphView.tsx](src/components/GraphView.tsx).

**What the library handles**
- The physics that decides node positions. Nodes push each other away, and nodes connected by a line pull together. It uses d3-force internally.
- Drawing on the canvas, zooming and panning, and node dragging and clicking are also handled by the library.
- The basic arrows are a library feature too (`linkDirectionalArrowLength`).

**What I built myself**
- The code that builds the graph data ([src/lib/graph.ts](src/lib/graph.ts)):
  - It turns papers, notes, and citation relationships into nodes and lines.
  - It sets the color, dashes, and width for each line type (citation, note membership, interpretive link).
- I also set the line color rules myself. When a note is connected to another node, the paper→note line turns yellow.
- Two-way (↔) arrows are drawn separately. The library's arrow only attaches to one end, so the arrow at the other end is drawn directly on the canvas.
- Line distances differ by node type. Notes are kept close to their own paper.

If you're asked in the presentation, you can answer like this:

> The graph uses react-force-graph for layout and rendering, and I built the data model, edge styles, and two-way arrows on top of it.
> 그래프 배치와 그리기는 react-force-graph를 쓰고, 데이터 구조와 선 스타일, 양방향 화살표는 그 위에 제가 직접 만들었어요. (Korean version of the same sentence)

---

## 🙋 Me

> (pasted)

```text
AI Use Acknowledgment
I made the design decisions myself: separating citations from my own links, routing every link through an annotation, adding manual citations, the six-axis card, keeping references as a list instead of nodes, and adding frames.
I used Claude to discuss and review the data model, to draw the ERD in Figma, to help write and debug the code, and to draft this write-up. The app itself uses Gemini to draft six-axis cards, and I review each draft before saving it. I reviewed and edited all of the content in this document.
```

Could you rewrite this to reflect the AI use a bit more? 
But reflect the things I did myself too: the idea, the data structure I made, the design, the detailed planning, the DB design, and so on

## 🤖 Claude

Here's a revised version. It gives more detail on what Claude did and separates out what you designed yourself.

> **AI Use Acknowledgment**
>
> **What I did myself.** The idea and the design decisions are mine. I came up with PlzReadPaper as a citation graph for organizing my own literature review. I planned the features and the user flow: adding papers, reading PDFs, writing notes, and linking ideas. I designed the data structure and the Firestore database, including users, papers, annotations, links, and frames. I also made these design choices:
> - separating automatic citations from my own interpretive links
> - routing every link through an annotation
> - allowing manual citations
> - the six-axis card (Novelty, Significance, Gap, Approach, Results, Data)
> - keeping references as a list instead of graph nodes
> - adding frames
> - letting links be one-way, two-way, or undirected
> - the visual rules for nodes and edges
>
> **How I used Claude (Claude Code).**
> - **Code:** I used Claude as a coding partner throughout the project. Claude wrote much of the React, TypeScript, and Firebase code from my specifications. I tested each feature in the app and asked for changes when it didn't behave the way I intended.
> - **Debugging:** Claude helped diagnose problems. For example, Semantic Scholar was rate-limiting my requests and returned no references for some ACM and IEEE papers. Claude proposed Crossref as a fallback, and I decided to adopt it.
> - **Design review:** I used Claude to discuss and review my data model, and to draw the ERD in Figma from that model.
> - **Writing:** Claude helped draft this write-up and the presentation script, including the English–Korean versions. I rewrote the script structure myself and edited the final wording.
>
> **AI inside the app.** PlzReadPaper uses Gemini (through Firebase AI Logic) to draft six-axis cards from a paper's PDF. I wrote the prompt so that Gemini uses only what is in the paper and says so when something is missing. The user reviews and edits every draft before saving it.
>
> I reviewed and edited all of the content in this document, and I am responsible for the final design and the code.

Before you submit, check two things:
- **"I wrote the prompt"**: If I drafted the Gemini prompt and you only approved it, change this to "I specified what the prompt should ask for."
- **"Claude wrote much of the code"**: This is an honest description of how we worked. If your course has a stricter AI policy, use "Claude generated most of the code" to be even clearer.

---

## 🙋 Me

Prose, not bullets, go

## 🤖 Claude

> **AI Use Acknowledgment**
>
> The idea and the design decisions in this project are my own. I came up with PlzReadPaper as a citation graph for organizing my own literature review, and I planned the features and the user flow from adding papers and reading PDFs to writing notes and linking ideas. I designed the data structure and the Firestore database, including users, papers, annotations, links, and frames. I also made the core design choices: separating automatic citations from my own interpretive links, routing every link through an annotation, allowing manual citations, using a six-axis card (Novelty, Significance, Gap, Approach, Results, Data), keeping references as a list instead of graph nodes, adding frames, letting links be one-way, two-way, or undirected, and setting the visual rules for nodes and edges.
>
> I used Claude (Claude Code) as a coding partner throughout the project. Claude wrote much of the React, TypeScript, and Firebase code from my specifications, and I tested each feature in the app and asked for changes when it didn't behave the way I intended. Claude also helped me debug problems. For example, when Semantic Scholar rate-limited my requests and returned no references for some ACM and IEEE papers, Claude proposed Crossref as a fallback, and I decided to adopt it. I used Claude to discuss and review my data model and to draw the ERD in Figma from that model. Claude also helped draft this write-up and the presentation script, including the English and Korean versions. I restructured the script myself and edited the final wording.
>
> Inside the app, PlzReadPaper uses Gemini through Firebase AI Logic to draft six-axis cards from a paper's PDF. The prompt tells Gemini to use only what is in the paper and to say so when something is missing. The user reviews and edits every draft before saving it. I reviewed and edited all of the content in this document, and I take responsibility for the final design and the code.

---

## 🙋 Me

1. After highlighting a paper, when linking from a memo to another paper, [연결하기] (Link) only becomes active if I write a note; make it active even without one.
2. Right now there's no button to close the right panel. Even when I go to the graph view, the right panel stays open, and it only closes when I double-click the graph canvas. I'd like a button to close the panel
3. Memo nodes that connect papers don't move even when the paper nodes move as a frame moves. Place the memo node in the middle of the shortest line connecting the two. A little flexibility is fine

## 🤖 Claude

I made all three changes, and the code typechecks. The app loaded in the browser pane with no console errors, but the graph needs your Google login, so I couldn't test the changes there. Please refresh and try each one yourself.

1. **Linking without a note** ([AnnotationPanel.tsx](plzReadPaper/src/components/AnnotationPanel.tsx)): **[연결하기]** (Link) turns on as soon as you pick a target. The "왜 이어지나요?" (Why are they connected?) field is now marked optional. Links with no note show as "(설명 없음)" (no note) in both the outgoing and incoming lists.

2. **Close button for the right panel** ([App.tsx](plzReadPaper/src/App.tsx), [index.css](plzReadPaper/src/index.css)): there's now an **✕** in the panel's top-right corner. It closes the panel the same way double-clicking the empty graph does.

3. **Memo node stays in the middle** ([GraphView.tsx](plzReadPaper/src/components/GraphView.tsx)):
   - A memo that links to another paper is placed halfway between its own paper and the target, recalculated on every frame. It follows when you drag a paper or move a frame.
   - If the target is another memo, I used that memo's paper as the end point. Two memos anchored to each other would keep chasing each other's position.
   - If a memo has several targets, it sits halfway between its own paper and the average position of the targets.
   - **The slack you asked for:** you can drag the memo up to about 28px off the midpoint, and it keeps that offset. Drag it further and it snaps back to the 28px limit.
   - I also lengthened the lines attached to these memos, from 18 to 60. At 18, the two papers would get pulled too close together.

I added `.claude/launch.json` to the HCDE_FP folder. It only points the browser pane at your running server on 5173.

---

## 🙋 Me

What should I do next now?

## 🤖 Claude

There are three main things left right now.

**1. Check the three fixes yourself** (they require signing in, so I couldn't check them)
- Whether [연결하기] (Link) can be clicked with the note left empty on a highlight memo
- Whether clicking the ✕ button on the right panel closes the panel
- Whether the linked memo node follows the midpoint between the two papers when you move a frame

If anything looks odd, take a screenshot and send it to me.

**2. To-dos left from before**
- Refresh the app and reload the references for the "Mitigating Trauma" paper
- To use the AI draft, raise the spend cap in Firebase/Google Cloud (it's a billing setting, so you have to do it yourself)
- Put a graph screenshot in the FP2 document and export it as a PDF

**3. For finishing touches (if you want)**
- Add a sentence to the script capturing the project's core motivation, and add a "Thank you!" slide at the end
- Put the AI Use Acknowledgment into FP2_revised.md

If the presentation was on 12/7 and it's already over, all that's left is the screenshot and PDF submission in item 2. If what remains is a final submission (FP3, etc.), tell me the requirements. I'll reorganize the to-dos based on them.

---

## 🙋 Me

Based on the original plan, what isn't finished yet?

## 🤖 Claude

I compared the [FP1 plan](../FP1_suanchoi.docx) with the current code. Here's what's missing.

**❌ Core features not done yet**

| Plan | Current state |
|---|---|
| **Filtering the graph by the six axes** (left filter panel) | There are six-axis cards and axis tags on memos, but no way to filter the graph by axis. |
| **The pet walks around the screen** | The pet only wobbles in place and can only be moved by dragging. It doesn't wander over the graph. |
| **Popping the pet out into an always-on-top window** (Document Picture-in-Picture) | Not there yet. |
| **The pet speaks up first when the situation calls for it** (e.g., "Want me to find PDFs for papers that don't have one?") | It only answers when the user talks to it. The pet doesn't speak first. |
| **Responsive polish** (Week 4) | There isn't a single `@media` rule in the CSS, so narrow screens aren't handled. |

**🔄 Implemented differently from the plan** (explain "why it changed" in the presentation or document)
- **PDF highlights:** Instead of react-pdf-highlighter, I built highlighting directly on top of react-pdf.
- **Pet animation:** SVG and CSS animation instead of lottie-react.
- **LLM:** Firebase AI Logic (Gemini) instead of calling Claude/OpenAI from a server function. The key is managed on the Firebase side.
- **Pet chat:** It figures out intent by rules, not an LLM. It only handles adding papers and finding PDFs.
- **Citation data:** Instead of using only Semantic Scholar, Crossref was added as a backup.

**✅ Stretch goals**
- AI writes six-axis card drafts → Implemented. But instead of the abstract as planned, it reads the full PDF.
- The pet suggests links between related memos → Not there.
- Desktop pet widget sync → Not there.
- Sharing the graph with lab colleagues → Not there.

**✅ Done beyond the plan:** Frames, link direction (one-way, two-way, no direction), manually marked citations, saved node positions, xp log.

Measured against the plan, the most noticeable missing piece is the **six-axis filter**. It's in the wireframes, and it ties directly to grouping related work in "Who It Is For." Next come the **pet pop-out window** and the **walking pet**.

---

## 🙋 Me

Leave the six axes alone, and go with the pet first

## 🤖 Claude

I added all three pet features from the plan. Typecheck passes and the page loads with no errors, but the pet only shows up after login, so I didn't get to see any of it working. Please log in and try it.

**1. Walking**
- When nothing else is going on, the pet walks left and right along the bottom of the graph. It turns to face the way it's going and bounces as it walks.
- It stops while the chat is open, while you drag it, or while your mouse is over it.
- If the OS has "reduce motion" turned on, it doesn't walk.
- After you drag it somewhere, it starts walking again from that spot.

**2. Always-on-top window**
- When the chat is open, a **⧉** button appears next to ✕. Click it and the pet and chat move into a small window that stays on top of other apps, such as a PDF viewer.
- Adding papers, finding PDFs, and the xp log all work in that window too.
- While the pet is out there, the app shows a "바깥 창에 있어요 · 불러오기" (It's in the outside window · Bring back) button. That button, **↩ 돌아가기** (Go back) in the window, or just closing the window brings the pet back.
- This only works in Chromium browsers (Chrome, Edge). In others, the ⧉ button doesn't appear.

**3. Speaking up on its own**
About 12 seconds after you log in, and then every 45 seconds or so, the pet picks one of these and shows it in a speech bubble:

| What it notices | Button |
|---|---|
| A paper with no PDF | **찾아줘** (Find it): opens the chat and searches for a free PDF |
| A paper with a PDF but an empty 6-axis card | **열기** (Open) |
| A paper marked "reading" | **이어 읽기** (Keep reading) |
| 3 or more memos that aren't linked to anything | **하나 보기** (See one) |
| Fewer than 3 papers in your library | **대화하기** (Chat) |
| Level up | Congratulations message |

- The bubble disappears after 12 seconds. If your mouse is over the pet, it stays.
- It doesn't repeat the same message twice in a row.
- These bubbles aren't saved to the chat history in Firestore, so they won't fill up the chat.

The changes are in [PetWidget.tsx](plzReadPaper/src/components/PetWidget.tsx), plus [App.tsx](plzReadPaper/src/App.tsx), which now passes memos and links to the pet, and the pet styles in [index.css](plzReadPaper/src/index.css).

---

## 🙋 Me

I'd rather the pet didn't wander around

## 🤖 Claude

The pet no longer wanders around. Now it stays where you drag and drop it, as before. Typecheck and lint pass, but I haven't checked it on the signed-in app screen yet.

I deleted all the code and CSS used for walking (the walking animation and turning around). I kept the basic animation of bouncing slightly in place. The speech bubbles where it speaks up first and the ⧉ outside window are also still there.

---

## 🙋 Me

I think xp can go

## 🤖 Claude

I removed all xp from the UI. Typecheck passes, and I haven't checked it on the signed-in app screen yet.

**What I removed**
- The xp bar and the "n/100xp" number next to the pet
- The "xp log" tab in the chat: the pet window now only has the conversation. I also removed from App the activity-log subscription that only this tab used.
- xp labels on buttons and notifications: "Add memo (+3xp)," "Done reading (+15xp)," "Added the paper (+10xp)"
- "n xp to the next level," which appeared when you asked the pet for its "status"
- The bubble for a paper being read: I changed "You'll get xp when you finish!" to "When you finish, click 'Done reading'!"

**What I kept**
- I kept the **Lv.** label next to the pet's name and the egg → baby → adult growth. Internally it's still calculated with xp and recorded in Firestore. It just isn't shown on screen.

Tell me if you want to remove the level display too.

---

## 🙋 Me

Why do semantic Scholar requests pile up so often,,? I only started using it today

## 🤖 Claude

"I only started using it today" has nothing to do with it. The Semantic Scholar limit isn't daily usage but **requests per second**. The API key is in `.env` (I didn't look at its value), and the key's default limit is **1 per second**. If requests bunch up in a short moment, even the first one can be blocked.

Looking at the code, there are a few reasons.

**1. Our app is inflating its own requests (this looks like the biggest cause)**
At [db.ts:247](plzReadPaper/src/lib/db.ts:247), every time you add a paper, it reloads **every paper whose reference list is empty**. S2 doesn't provide references for ACM and IEEE papers, so they're empty every time, and so every time you add a paper, requests for those papers go out again. The bigger your library gets, the more requests go out when you add one paper.

**2. Each tab has its own request queue**
[s2.ts](plzReadPaper/src/lib/s2.ts) queues requests 1.1 seconds apart, but that queue only applies within one browser tab. If you have the app open in two tabs, more than 2 per second go out on one key.

**3. Failures that aren't rate limits also show as "piling up"**
S2 doesn't attach CORS headers to 429 responses, so in the browser they just look like network errors. So the code treats **every network error** as a rate limit. Even failures caused by an ad-blocking extension or briefly dropped Wi-Fi show the same message.

**4. Responses are sometimes slow**
The free S2 API sometimes slows down or refuses when the server is busy, even with a key. That's not something we can fix.

Fixing #1 has the biggest effect. Mark papers that were checked once and came back empty, and only reload them when that paper itself is refreshed. Then the requests that go out when adding a paper drop to 1–2 for the new paper.

---

## 🙋 Me

Yes, fix it

## 🤖 Claude

Now when you add a paper, reference requests go out **only for the new paper**. Typecheck passes, but I haven't confirmed in the signed-in app that the actual number of requests went down.

**What changed**
- Paper documents get a new `refsChecked` flag. Once references have been loaded, it becomes `true` even if the list is empty.
- When adding another paper, papers that were already checked and came back empty (ACM, IEEE, etc.) are no longer requested again.
- Papers added manually without a DOI work the same way. Before, every time a paper was added, it searched Crossref by title again; now it does it only once.
- If loading fails, the flag isn't set, so it tries again next time.

**When it reloads**
- **↻ Refresh citations** at the top: reloads all papers, as now.
- When you refresh that paper's citations in the paper panel
- Existing papers whose list is empty but don't have the flag yet: tries once more next time, then skips them after that.

The files I changed are [db.ts](plzReadPaper/src/lib/db.ts:247) and [types.ts](plzReadPaper/src/types.ts).

The problem of requests overlapping when several tabs are open, and other network errors also showing as "piling up," remain as they are. If you use the app in just one tab, it shouldn't be much of a problem.

---

## 🙋 Me

The chat window overlaps like this right now. Make it not overlap
Is the chatbot using the Gemini API right now?

_(1 screenshot attached)_

## 🤖 Claude

**Overlap fix**
The bubbles overlapped because of the message list's layout. When messages piled up and the list filled, instead of scrolling, the bubbles got squeezed vertically, so the text looked like it overlapped. Now the bubbles don't shrink, and the list scrolls ([index.css:206](plzReadPaper/src/index.css:206)). The same applies to the outside window (⧉). I haven't checked it in the signed-in app yet, so please refresh and look.

**The chatbot isn't Gemini**
The pet chat works **rule-based**, without an LLM ([pet.ts](plzReadPaper/src/lib/pet.ts)).
- Pasting a DOI or arXiv link adds that paper.
- For messages containing "pdf," it looks for an open-access PDF.
- Asking about "status" or "level" tells you the pet's status.
- If it contains "add," "find," or "search," it searches Semantic Scholar by title.

So the error in the screenshot also came from Semantic Scholar search being blocked, not from Gemini. Gemini is only used for **AI drafts of the six-axis card**.

The FP1 plan said the pet chat would use an LLM, so in the presentation or document you can explain that "it was changed to rule-based." If you want, Gemini can be added to the pet chat too. For example, Gemini could understand what the user said and choose an action like adding a paper or finding a PDF. The trade-off is that every message sent uses Gemini.

---

## 🙋 Me

The bubbles still overlap

## 🤖 Claude

I found the real cause and fixed it. Last time's fix pointed at the wrong cause.

The pet's bubbles had the class `bubble pet`, but `.pet` was also the class of the pet widget itself. The widget has to float on top of the screen, so it has `position: absolute`, and that was applied to the pet bubbles as is. So only the pet bubbles dropped out of the list's flow and were drawn on top of other bubbles.

I renamed the bubble classes to `from-pet` and `from-user` so they don't mix with the pet widget's styles ([PetWidget.tsx](plzReadPaper/src/components/PetWidget.tsx), [index.css:207](plzReadPaper/src/index.css:207)). The `flex-shrink` rule I added last time wasn't the cause, so I removed it.

Typecheck passes, and I haven't checked it on the signed-in screen yet. Please refresh and check. If you had the outside window (⧉) open, it copies the styles when the window opens, so you need to close and reopen that window for the changed styles to apply.

---

## 🙋 Me

1. Make the pet's chat input grow taller to a certain degree depending on the input/
2. It still says " Couldn't find the paper on Semantic Scholar."

_(1 screenshot attached)_

## 🤖 Claude

Both are fixed. Typecheck and lint pass, but I haven't checked it in the signed-in app yet.

**1. The pet chat input grows**
- I changed the input from a one-line input to a textarea. As the text gets longer, it grows up to about 5 lines (110px), and beyond that it scrolls inside the input.
- **Enter** sends, and **Shift+Enter** adds a line break. Pressing Enter while composing Korean characters doesn't send.

**2. Cause of "Couldn't find the paper on Semantic Scholar"**
The DOI you pasted (`10.18653/v1/2025.n…`) is an ACL Anthology (NAACL 2025) paper. Two things were logged in the console.
- The several CORS errors at the top are rate limits (429). S2 doesn't attach CORS headers to 429 responses, so they look like this.
- The very last line is a 404, which means **that DOI isn't registered in S2**. When I checked, 2024 NAACL papers can be found by DOI, but 2025 papers don't seem to be linked to their DOIs yet.

Before, it only switched to Crossref when S2 was busy, and on a 404 it just showed an error. Now it handles it like this.
- **ACL DOIs are looked up once more by ACL id** ([s2.ts](plzReadPaper/src/lib/s2.ts)). For example, `10.18653/v1/X` is looked up again as `ACL:X`. But my test requests hit the S2 limit for this part, so I couldn't confirm it actually works.
- **If it's still not found, it searches Crossref.** Both the pet chat ([pet.ts](plzReadPaper/src/lib/pet.ts)) and the add-paper dialog ([AddPaperDialog.tsx](plzReadPaper/src/components/AddPaperDialog.tsx)) changed this way. The pet shows the candidate saying "It's not on Semantic Scholar, so I found it on Crossref."
- When you **[Add]** that candidate, it's added as an S2 paper if it's in S2, and otherwise added manually with the Crossref bibliographic info. Manually added papers also get their references from Crossref, so citation lines connect. Both places use the same function, `addPaperByDoi` ([db.ts](plzReadPaper/src/lib/db.ts)).
- When you ask the pet to search by title and S2 is busy, it also switches to Crossref search.
- Before, nothing happened when [Add] failed; now the pet tells you it failed.

Refresh and try pasting the same DOI again.

---

## 🙋 Me

It'd be nice if I could see my papers as a list too

## 🤖 Claude

I made it so you can see papers as a list too. Typecheck and lint pass, but I haven't checked it on the signed-in app screen yet. Please refresh and take a look.

**How to use it**
- There's a new **Graph | List** toggle in the top bar. The last view you chose stays after a refresh.
- In the list, the graph-only "memo nodes" checkbox and the legend are hidden.

**The list screen** ([PaperList.tsx](plzReadPaper/src/components/PaperList.tsx))

| Column | Content |
|---|---|
| Title | Up to 3 authors appear under the title |
| Year / Venue | |
| Reading | Can be changed right away with a dropdown (Unread / Reading / Done) |
| PDF | ✓ if there is one |
| Six axes | Shown as 6 dots. Filled fields are colored with that axis's color |
| Memos / Citation lines | That paper's memo count and the number of citation lines connected within your library |

- **Search:** You can search by title, author, venue, year, or DOI. If you enter several words, only papers containing all of them appear.
- **Filter:** All / Unread / Reading / Done
- **Sort:** Clicking a column header sorts by it, and clicking again reverses the order. The default is most recently added first.
- **Clicking** opens that paper in the right panel, and **double-clicking** opens the PDF. Same as in the graph.
- I left plenty of space at the bottom of the list so the pet doesn't cover the bottom left.

---

## 🙋 Me

Right now the Graph/List buttons get squashed when I shrink the window, and I don't think the header needs the citation-type explanation either. Make an i button and show these explanations on hover.

_(1 screenshot attached)_

## 🤖 Claude

Both are fixed. Typecheck passes, but I haven't checked it on the signed-in screen yet. Refresh and narrow the window to check.

**1. The legend moved to an ⓘ button**
- I removed the citation-type explanations lined up in the header. Instead, there's a small **i** button next to the "memo nodes" checkbox.
- Hovering over the button or focusing it with Tab shows an explanation box. It only appears in the graph view.
- Besides the original content, I added a few more things to the explanation box.
  - **Lines:** Citation / Manually marked citation / Interpretive link
  - **Paper nodes:** With or without a PDF (solid or dashed), color by reading status (unread white, reading light blue, done light green)
  - **Memo nodes:** Highlight memo (diamond), whole-paper memo (square)

**2. Buttons don't get squashed when the window shrinks**
- Top bar items no longer get squeezed. When space runs short, they wrap to a second line.
- When the window is narrower than 760px, the "n papers · n memos · n links" count on the right is hidden to save space.

The files I changed are `Legend` in [App.tsx](plzReadPaper/src/App.tsx) and [index.css](plzReadPaper/src/index.css).

---

## 🙋 Me

Make an eng and kor toggle

## 🤖 Claude

I made a **KOR / ENG** toggle. I clicked it myself on the login screen, and it switched between Korean and English both ways with no console errors. The screens after signing in only passed the typecheck, and I didn't check them visually.

**Where the buttons are**
- To the left of the sign-out button in the top bar
- Next to the title on the login screen

The chosen language persists after a refresh.

**What switches**
- The whole UI: the top bar, the graph and legend (ⓘ), the list, the paper and memo panels, the add-paper dialog, the PDF reader, frames, pet speech bubbles and chat
- Confirmation dialogs, notifications (toasts), and error messages (Semantic Scholar, Crossref, Gemini)
- **Gemini six-axis drafts**: written in the currently chosen language. I added a new English prompt.
- **Pet chat**: answers in the chosen language. It understands commands in both Korean and English. For example, you can say things like "add Attention is all you need," "find pdf," or "status."

**What doesn't switch**
- Pet chat history that's already saved: it stays in the language it was written in.
- The pet's name "페이퍼" (Paper), and the six-axis names that were already in English (Novelty, Significance, etc.)

**How it's implemented** ([i18n.ts](plzReadPaper/src/lib/i18n.ts))
- Each string is written with both languages side by side, like `tr('한국어', 'English')`.
- When you switch languages, App re-renders and the whole UI changes.
- New text can be added the same way.

---

# FP3 Development Chat Log (Claude Code)

_The original conversation was in Korean. This is an English translation._

## 🙋 Me

> (pasted)

```text
I want to pass what I'm currently looking at to PetWidget.


I tried writing this code
<PetWidget
  ...
  focus={{
    openPaperId: reader && readerPaper?.hasPdf ? reader.paperId : null,
    selection,               // { kind: "paper" | "annotation", id } or null
  }}
/>

In PetWidget.tsx, take it as a prop: add focus?: { openPaperId: string | null; selection: Selection } to interface Props, then pass focus along in the two places that call handleUserMessage (ask, send).

pet.ts: add focus? to the ctx type and pass it with petAgent(t, { ..., focus: ctx.focus }). petAgent.ts: couldn't we just put the current screen info into the prompt?

const open = ctx.focus?.openPaperId
  ? ctx.papers.find((p) => p.paperId === ctx.focus!.openPaperId) : null
const sel = ctx.focus?.selection
const selPaper = sel?.kind === "paper" ? ctx.papers.find((p) => p.paperId === sel.id) : null


`${open ? `\nThe user is currently reading the PDF of "${open.title}" (paperId: ${open.paperId}). "This paper" or "이 논문" means this one. Use get_paper for details.` : ""}
${!open && selPaper ? `\nThe user has selected "${selPaper.title}" (paperId: ${selPaper.paperId}) in the graph.` : ""}`
Like this.
```

## 🤖 Claude

The pet now knows what's on your screen. I used your code almost as written, and the type check (`tsc`) passes. I haven't yet tested asking the pet about "this paper" in the app.

- **[App.tsx](src/App.tsx)**: Passes `focus={{ openPaperId, selection }}` to PetWidget, exactly as you wrote it.
- **[PetWidget.tsx](src/components/PetWidget.tsx)**: Added `focus?` to `Props`, and both `ask` and `send` now pass `focus` to `handleUserMessage`.
- **[pet.ts](src/lib/pet.ts)**: Added `focus?` to `ctx` and passes it with `petAgent(t, { ..., focus: ctx.focus })`.
- **[petAgent.ts](src/lib/petAgent.ts)**: Moved your logic into a function called `focusPrompt(ctx)` and appended it right after "The library has N papers." in the system prompt.

I did two things differently from your code.

1. **Where the type lives:** Instead of importing the `Selection` type from `GraphView`, I made a separate `PetFocus` type in `petAgent.ts`, so that `lib` doesn't import from `components`. It has the same shape, so App passes it in unchanged.
2. **Memo selection:** It also handles the case where a memo (annotation) is selected. It finds the paper the memo belongs to and tells the pet "the user is looking at a memo on this paper."

As you planned, an open PDF takes priority. The graph selection is used only when no PDF is open.

---

## 🙋 Me

If I'm looking at a paper called A, it might be nice for the pet to say something like "Oh, you're looking at A!" so it feels like it's following along with me.

## 🤖 Claude

Now when you open a paper's PDF, the pet notices and says something in a speech bubble. The type check passes and the app loads without errors. But I got stuck at the Google login screen, so I haven't seen the bubble actually appear.

**What the pet says** depends on the paper's reading status:

- Unread: "You're reading “A”! 👀 Ask me anything about it."
- Reading: "Back to “A”! I'll read along with you 👀"
- Read: "Oh, back to “A”? 👀 Tell me what stands out this time."

The bubble has a **"Summarize" button**. Clicking it asks "Briefly summarize the key points of this paper" for you. Since the pet already understands "this paper" as the open one, it will answer about that paper right away.

**How it behaves:**

- It appears about 0.8 seconds after the PDF opens. It uses the existing nudge system, so it disappears after 12 seconds and stays while your mouse is over it.
- Reopening the same paper doesn't trigger another greeting. If you view a different paper and come back, it greets you again.
- It doesn't show the bubble while the chat window is open.

The code is in [PetWidget.tsx](src/components/PetWidget.tsx).

---

## 🙋 Me

I wrote code for answering about the open PDF's content. Check it and fix the errors.

## 🤖 Claude

I fixed the errors. The type check and production build pass. But I got stuck at the Google login, so I couldn't actually ask a PDF a question.

**What I fixed:**

1. **`ask_pdf` never ran (the cause of the error):** You declared the `ask_pdf` tool to the model and wrote the `askPdf` method, but the `switch` in `run()`, which dispatches tool calls, had no `case "ask_pdf"`. So when the model called `ask_pdf`, it only got an `Unknown tool` error, and since the method was never used, you got a TS6133 error. I added that case. [petAgent.ts](src/lib/petAgent.ts)
2. **Prompt guidance:** When a PDF was open or a paper was selected in the graph, the prompt only said "use get_paper," so even for questions like "What are this paper's limitations?" the pet would likely answer from the card alone. Now it says to use `get_paper` for the card and memos, and `ask_pdf` for what the paper itself says.
3. **Answers could be cut off:** `maxOutputTokens` for PDF questions was 800. Gemini counts thinking tokens toward this limit too, so answers could be cut off midway. I raised it to 1500. [ai.ts](src/lib/ai.ts)

**What I left as is (it's fine):**

- The limit of 2 PDF reads per turn, the 20-per-day limit, and the cache of the 3 most recent PDFs are all fine.
- It's correct that `ask_pdf` doesn't set `relatedPaperId`. Setting it would show a "Find PDF" button in the bubble.

**Worth knowing (not fixed):** Sending a PDF as base64 makes it about 33% larger. So PDFs near the 18 MB limit can exceed Gemini's request size limit (about 20 MB) and fail. The AI draft feature works the same way. If large PDFs become a problem, you can switch to passing the Storage path instead.

---

## 🙋 Me

Sending a PDF as base64 makes it about 33% larger, so PDFs near the 18 MB limit can exceed Gemini's request size limit (about 20 MB) and fail. The AI draft feature works the same way. Improve it by switching to passing the Storage path.

## 🤖 Claude

Now both the AI draft and PDF questions pass only the Storage path (`gs://…`) to Gemini instead of sending the PDF as base64. The type check and build pass, but I haven't made a real Gemini call yet.

**What changed:**

- **Size limit:** Raised from 18 MB to **50 MB**. Gemini reads the PDF directly from Storage, so the request size limit (about 20 MB) no longer applies.
- **Speed:** The browser no longer downloads the PDF and converts it to base64, so larger PDFs get faster.
- **Security:** Storage security rules still apply. Under the current rules, only your own `users/{uid}/…` files can be read.

**Structure:** I made a shared function, `withPdf()`, in [ai.ts](src/lib/ai.ts), and both `draftAxesFromPdf` and `askPdf` use it. It works in this order:

1. It checks only the file size first with `getMetadata`. If it's over 50 MB, it errors right away without downloading.
2. It calls Gemini with the `gs://` path.
3. If that fails and the PDF is 14 MB or smaller, it resends it as base64 like before. It doesn't resend on usage-limit (429) errors. The existing cache (3 most recent) is used only on this path.

**What to check for real:** In dev mode, the fallback in step 3 logs `[ai] gs:// PDF failed, sending inline` to the console. If you see this warning with a small PDF, you'll still get a result, but it means the `gs://` path is blocked by a project setting. In that case, large PDFs still won't be read. So the surest way to test is with a PDF larger than 15 MB.

---

## 🙋 Me

Right now when I open a PDF, the pet mentions it. When I click that, I want a new chat to be created so we can keep talking about this PDF.

_(screenshot attached)_

## 🤖 Claude

Now clicking the PDF bubble opens a new chat about that paper. The type check and build pass, but the built-in browser is still on the Google login screen, so I couldn't click it myself.

**When you click the bubble's text ("Oh, back to …"):**

1. A new chat is created and the chat window opens.
2. The chat is named `📄 Paper title`, so you can find it right away in the list of past chats.
3. The bubble's greeting becomes the pet's first message. Reply to it to keep talking about the paper, and the pet understands the open PDF as "this paper."

**When you click the "Summarize" button:** It opens a new chat the same way and immediately asks "Briefly summarize the key points of this paper." Before, this got mixed into whatever chat you were in.

When you hover over the text, the cursor turns into a pointer and an underline appears, so it's clear you can click it.

The changes are in [PetWidget.tsx](src/components/PetWidget.tsx) (added `startPaperChat`, and `ask` can now be told which chat to use) and [index.css](src/index.css).
