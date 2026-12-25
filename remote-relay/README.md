# Remote relay

The public address behind a shared remote link, `remote.lumenlive.app`. It serves the phone page, and it is where a volunteer's phone and the church's Lumen meet when they aren't on the same network. One Cloudflare Worker (`src/index.js`), one object for each station (`src/station.js`), and one that counts TURN passwords for everybody (`src/turn.js`).

It is a package of its own. The app never imports from here, and nothing here ships with the app. It shares `../shared/remote-link.js` with both ends: the link format, the proof of the station's key, and the numbered frames.

## What it can see, and what it can't

- Messages are encrypted between the phone and the station. The relay passes them on and can't read them. It doesn't know the link's secret, who somebody is, or what they do.
- It sees internet addresses while someone is connected, how much is sent and when, and which phones belong to which station.
- **That holds as long as the page it serves is ours.** Whoever can deploy here could serve a page that reads links. Look after the sign-in as you would after the links themselves.
- It keeps one mark for each station that ever proved itself, the TURN passwords it still has to take back, and two daily counts. Its log says only where something failed and what kind of error it was.

## Who gets in

| | Needs |
| --- | --- |
| Station, `/v1/station/<route>` | A pass from Lumen's cloud for this very route, good for six hours, in the `Authorization` header. Then a signature with the key the route was made from. Never a web page: any `Origin` is refused. |
| Phone, `/v1/phone/<route>` | Our own page as `Origin`. Who may control Lumen is decided by the station, inside the encrypted connection. |

`GET /v1/health` says that this is the relay. `POST /v1/ticket` turns what the page sealed for itself into a cookie, because phones forget what a page stores. Nothing is kept here.

## What is said

```text
station → relay   {"t":"proof","publicKey","signature","boot"}   boot is new for each start of Lumen
                  {"t":"in","phone"}                             this phone is no stranger any more
                  {"t":"pass","pass"}                            the next pass, before the old one runs out
                  {"t":"ice","for"}   {"t":"ice-end","for"}      a TURN password for one page on a phone, and its end
relay → station   {"t":"challenge","nonce"}   {"t":"ready","stun","turn","until"}   {"t":"ice","for","stun","turn","until"}
both ways         binary frames with a phone's number: open, data, close (RelayFrame in ../shared/remote-link.js)
relay → phone     {"t":"station","on"}                           at once, and when it changes
both ways         binary, exactly as the other end sent it
everyone          ping, answered with pong. Stations every 10 s, pages every 5 to 20 s.
```

One computer has a station's place at a time. The same start of Lumen takes its place back at once. Any other gets it only when the older connection doesn't answer a `ping` within three seconds, so a station has to answer the text `ping` with `pong`.

## Limits, and what they protect

| Limit | Protects |
| --- | --- |
| 120 new connections a minute from one address to one route | The church, from someone with an old link, and the station, from another computer that got a pass for its route. Whoever goes on uses up only their own. 40 phones behind a church's one address can all come back three times in a minute. |
| 300 a minute from one address, and 300 to one route from everywhere | The bill, and the station. A station with a good pass is never judged by its address alone. Cloudflare counts in each of its locations by itself, and not exactly. |
| 3 unproven station connections, 10 s and 20 messages each | A station's place, from someone who knows its route |
| 24 strangers, the oldest makes room; 20 messages and 16 KB each | The team's places, from someone who knows the address |
| 40 phones that are in, 600 messages in 10 s each | The station's computer |
| 64 KB a message from a phone, 128 KB from a station, and none compressed | Memory. 32 KB that were compressed could unpack to 32 MB before anything here sees the size. |
| A station silent for 25 s, a phone silent for 90 s | People from controlling something that is gone |
| `TURN_DAILY` passwords a station and `TURN_TOTAL` for everybody, each day | The bill. After that, only live pictures over the internet can be missing. A try that failed counts too. |

What no limit can do: a Worker can't cut one connection off, only ask the other end to close it. Every browser does. A program can ignore that and go on sending. Nothing of it reaches the station, but it is paid for, and everyone else has to wait behind it. So after 10,000 such messages in ten seconds the relay drops every connection of this one station, the flood with them, and everybody else is back within seconds. At an address that nobody has, 20 are enough. What is still on its way from a station that proved its key doesn't count. A Worker also sees a message only when all of it has come, and that can be 32 MB. Someone who knows a station's address and starts again each time can still keep that one station from working for as long as they go on. The relay could only stop this by remembering where it came from, and it keeps nothing about people. It can't count a flood of `ping` either, because Cloudflare answers those itself.

Why a connection ended:

| Code | Reason | Meaning |
| --- | --- | --- |
| 1001 | `silent` | Nothing was heard for too long |
| 1011 | `error` | Something failed here |
| 4001 | `left`, `unknown` | The station went away, or nobody ever proved to be it |
| 4002 | `ended` | The station ended this phone's connection |
| 4003 | `proof`, `expired` | The signature was wrong or late, or the pass ran out |
| 4004 | `newer` | A newer connection of the same station took over |
| 4005 | `other` | Another computer with this key is connected |
| 4008 | `fast`, `text` | Too many messages, or text from a phone |
| 4009 | `big` | Too much |
| 4010 | `full` | No place left |

## Run it on this computer

```sh
npm ci
npm run build -- http://127.0.0.1:8787 <folder with the built phone page>
npx wrangler dev --port 8787 --var PASS_KEYS:<public key>
```

The folder is `../frontend/dist/phone` when you leave it out. The page may only load its own files, so a build with scripts or styles written into the page itself is refused: browsers would block them. Don't add `--tunnel` to the last command. It puts this on the internet.

## Test it

```sh
npm test         # the real Worker in Cloudflare's own runtime, about half a minute
npm run check    # types, syntax, and what each environment would deploy
```

Nothing leaves the computer: TURN is a fake Cloudflare inside the tests, and `check` only makes dry runs. A test also fails when the relay logs anything it shouldn't, or when an error gets out. Not covered here: how Cloudflare itself puts objects to sleep, delays between countries, Cloudflare's own checks in front of the Worker, that nothing is compressed (wrangler's own proxy hides that, so only the setting is tested), and real TURN.

## Put it online

Only when the owner has said yes to this deploy, and never while churches are live: not on a Sunday, and not on a service evening. A station takes the new version in its first quiet moment and stays connected. One that has no quiet moment for four hours is cut off, and comes back by itself within seconds.

So a new version finds connections and storage that the one before it wrote. Whoever changes what `src/station.js` writes there has to keep reading the old form.

**Once**

1. The account **Lumen Live** needs the Workers Paid plan before churches use this. The Free plan is enough to try staging. Set a spending limit and an email alert there for Workers and for Durable Objects.
2. The owner signs in with a profile of its own: `npx wrangler auth create lumen-live`, and chooses only the account Lumen Live. These permissions are enough for everything here: account:read, user:read, workers:write, workers_scripts:write, workers_kv:write, workers_routes:write, workers_tail:read and zone:read. The guard uses only this profile and only this account.
3. In the settings of `lumenlive.app`: a rate limiting rule for paths that start with `/v1/` that blocks an address after 200 requests in 10 seconds, Bot Fight Mode off, and no automatic Web Analytics. The last two add scripts to pages. Don't make the rule stricter: when a church's internet comes back, its 40 phones and its station all come back at once from one address, most of them more than once, and they would be blocked together. On the Free plan of a domain such a rule can only look at the path, so it counts for every name under `lumenlive.app`.

**Each time**

1. Lumen's cloud function `lumen-remote` has to be live. Its address with `/key` at the end shows the `publicKeys`. Copy them into `PASS_KEYS` in `wrangler.jsonc`, for this environment, with commas between them. They aren't secret.
   To change the key, in this order: rename the Vault secret `lumen_remote_pass_ed25519_v1`, deploy the function again, because running copies keep the old key, and open its `/key` again, which makes the new one. Put that beside the old one in `PASS_KEYS` and deploy the relay. Until then no computer can connect anew, so never do this near a service. Take the old one out after 6 hours, when the last pass it signed has run out. If the old key leaked, take it out at once. A computer whose pass is turned down gets a new one by itself.
2. `npm test`, then `npm run check`.
3. Build the phone page, then `npm run build -- https://lumen-remote-relay-staging.<your subdomain>.workers.dev`.
4. `node scripts/deploy.mjs staging --check` says what is missing without asking anyone. Then `npm run deploy:staging`, and try it with a real phone on mobile data.
5. The same with `npm run build -- https://remote.lumenlive.app` and `npm run deploy:production`. The relay has to be online before the app that uses it.

`scripts/deploy.mjs` refuses any extra word, any other sign-in or account, a page built for another address, missing keys, `lumenlive.app` and `www` themselves, and a name that already belongs to something else. Outside a terminal wrangler would take that name over and say nothing.

**TURN**, for live pictures where phone and station can't reach each other: deploy once without it, make a key in the dashboard under Realtime, add it with `npx wrangler secret put TURN_KEY_ID --env production --profile lumen-live` and the same for `TURN_KEY_API_TOKEN` (the dashboard calls them Turn Token ID and API Token, and shows the second only once), set `TURN` to `"on"` and deploy. `"off"` and another deploy stop new passwords, usually within a minute. The ones already given out last up to six hours, and deleting the key in the dashboard isn't instant either.

**Back**: `npx wrangler rollback --env production --profile lumen-live`.

## Costs

Workers Paid is $5 a month, and about $6 with 300 churches every week. TURN is $0.05 a GB after the first 1,000 GB a month.
The Free plan has a daily limit that all churches share, so it would run out for everyone at once on a Sunday morning.

A phone that needs TURN takes about 0.25 GB an hour. But whoever has a TURN password can send anything through it for up to six hours, and Cloudflare has no limit on that. So `TURN_TOTAL`, the passwords for everyone in a day, stays at 48 in production until the owner is told when a lot of TURN is used. A test holds it there. Cloudflare reports the bytes of each key in its GraphQL analytics (`callsTurnUsageAdaptiveGroups`, with a token that may only read account analytics), and a budget alert on the account needs a plan that is paid by use.
