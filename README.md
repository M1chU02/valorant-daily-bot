# Valorant Daily Bot

Version 0.8.0. A small Discord bot built with Node.js, discord.js, and SQLite. It supports multiple Discord servers with separate channel settings, linked accounts and rankings. Demo mode is enabled by default so that you can test the bot without using real player data.

## Features and commands

| Command                             | Description                                                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --- |
| `/setup channel:#valorant`          | Server managers select or change the automatic report channel.                                                                                         |
| `/setup disable:True`               | Disable automatic reports for this server.                                                                                                             |
| `/setup`                            | View the current automatic report settings.                                                                                                            |
| `/register nickname:M1chU tag:#EUW` | Link your own Riot ID to the current Discord server and confirm your consent.                                                                          |
| `/stats`                            | Show today's match summary in the current channel.                                                                                                     |
| `/stats period:Today`               | Same as `/stats` without an option.                                                                                                                    |
| `/stats period:Yesterday`           | Show results from the previous calendar day.                                                                                                           |
| `/stats period:Last 7 days`         | Show the combined results for today and the previous six calendar days, including a daily breakdown.                                                   | w   |
| `/rank`                             | Current competitive rank and RR, peak tier, last change, today's RR and recent rating changes.                                                         |
| `/matches limit:5/10/20`            | Latest completed matches, with map, agent, score, K/D/A and available RR. Default: 5.                                                                  |
| `/performance period:Last 7 days`   | K/D/A totals, K/D, ACS, ADR, hit distribution and rounds played.                                                                                       |
| `/agents period:Last 7 days`        | Agent-specific match counts, records, win rates, K/D and ACS.                                                                                          |
| `/maps period:Last 7 days`          | Map-specific results and performance, including best and lowest win-rate maps.                                                                         |
| `/leaderboard type:Current rank`    | Server ranking of explicitly opted-in players, by rank, weekly wins, weekly RR or weekly K/D.                                                          |
| `/profile period:Last 7 days`       | Account level, region, platform, rank, results, performance and most played agent/best map.                                                            |
| `/privacy share:True`               | Let other members of this server request your individual player reports. Use False to turn sharing off, or omit the option to see the current setting. |
| `/unregister`                       | Unlink your Riot ID and withdraw consent.                                                                                                              |

The `period` option is optional. It defaults to today for `/stats` and the last seven days for `/performance`, `/agents`, `/maps` and `/profile`. Discord displays three choices; their internal values are `today`, `yesterday`, and `7d`. Both ends of the date range are inclusive. Dates use the `TZ_NAME` time zone (default: `Europe/Warsaw`). For example, on December 18, the last seven days cover December 12–18.

If a server manager configures `/setup channel`, the bot automatically publishes each player linked on that server's previous-day summary between 00:30 and 00:59 local time. Reports are disabled by default on new servers. Published report dates are stored in SQLite to avoid routine duplicates. Match dates are based on the time a match starts. Matches that start before midnight but finish after the automatic report is published may be missing from that report.

By default, the bot counts competitive matches (`MATCH_MODE=competitive`). Set `MATCH_MODE=all` to include matches with a clear two-team outcome. Deathmatch and unfinished matches without an outcome are not counted as wins or losses. Draws are reported separately. Win rate = total wins / (wins + losses + draws), not the average of daily percentages.

## Player lookup update in v0.8.0

All individual report commands now accept an optional `player` string containing a full Riot ID in the format `Name#Tag`. Nicknames containing spaces are supported. Lookup is case-insensitive, uses the Riot ID saved during account linking and is restricted to the current Discord server and configured data source. If a player changes their Riot ID, they should register again with their new ID.

| Example                                        | Result                                                |
| ---------------------------------------------- | ----------------------------------------------------- |
| `/stats player:Example#EUW period:Yesterday`   | Yesterday's results for the selected player.          |
| `/profile player:Example#EUW`                  | The selected player's profile and seven-day overview. |
| `/matches player:Example#EUW limit:10`         | Their ten latest completed matching games.            |
| `/rank player:Example#EUW`                     | Their current competitive rank and RR.                |
| `/performance player:Example#EUW period:Today` | Their performance today.                              |
| `/agents player:Example#EUW`                   | Their agent statistics.                               |
| `/maps player:Example#EUW`                     | Their map statistics.                                 |

Omitting `player` preserves the old behavior: the bot shows the caller's own linked profile. The leaderboard and automatic daily reports are unchanged. Report messages are public in the invoking channel.

To respect the original account-owner consent model, the bot does not query arbitrary third-party Riot IDs. The target must have registered their own account on the same server and enabled sharing by running `/privacy share:True`. The caller does not need to register to look up an opted-in target. Sharing is disabled by default, including for previously registered users. It is independent of leaderboard participation, and no new consent is needed to continue using one's own reports.

The account owner can run `/privacy` to see the current setting or `/privacy share:False` to withdraw third-party lookup permission. The bot checks current consent and Discord membership before retrieving and again before publishing the report. Earlier Discord messages remain visible. Re-registering the same account preserves the setting; changing the Riot account or the data source resets it. Sharing does not change automatic reports or the leaderboard.

### Upgrade from v0.7.0

Back up the existing SQLite database with the bot stopped. Replace only the code files, preserving `.env` and the database directory. The bot adds a sharing column without changing existing linked accounts, report channels, leaderboard participation or sent-report records. No new environment variables or API keys are needed.

Run:

```bash
npm ci
npm test
npm run commands
```

Deploy the updated code and restart the bot on the existing host. Registering the new global command definitions is required so Discord offers the new `player` option and `/privacy` command.

## Multi-server update in v0.7.0

A single process and a single SQLite database serve multiple Discord servers. The standard Discord invite selects the server, not the desired destination for automatic reports. After installation, a member with **Manage Server** permission runs `/setup channel:#valorant` and chooses a text or announcement channel through Discord's channel picker. If the server has an accessible system channel, the bot posts a welcome message with setup instructions when it joins. No report channel is chosen automatically.

- Run `/setup` to view the current configuration, `/setup channel:#another-channel` to change it, or `/setup disable:True` to disable posting without removing accounts.
- The selected channel must belong to the same server and the bot must have View Channel, Send Messages and Embed Links permissions there. Invalid channels are rejected.
- Accounts, leaderboard participation, report settings and delivered-report records are all scoped by Discord server ID. The same Discord and Riot account can be linked on multiple servers independently. Users must consent on each server, and unlinking affects only the current server. Removing the bot from a server while it is online removes that server's settings and linked records.
- Automatic reports use the selected channel on each server; manually requested reports still appear in the channel in which a command is invoked. The time zone, match mode, platform, API key and API request queue are shared across the bot. All server reports use the global 00:30 schedule in `TZ_NAME`. The amount of work is constrained by API rate limits.
- All slash commands are registered globally for guild installations, not in DMs. The bot uses the same token and application ID on every server. No extra bot instance is necessary.
- The HenrikDev integration remains for authorized private testing only. Multi-server support does not authorize public distribution or replace Riot Sign On.

### Upgrade from v0.6.0

1. Stop the bot on the host. Download a backup of the existing SQLite database (and any associated journal files). Do not replace `data/` or the database location configured in `DB_PATH`.
2. Leave the existing `DISCORD_GUILD_ID` and `STATS_CHANNEL_ID` in the host's .env for this upgrade: they identify which server owns the existing profiles and report channel. **Do not remove or change the old server ID before migration.** For a legacy database containing profiles, startup refuses to migrate without that ID instead of dropping or misassigning records.
3. Replace only the code files and run `npm ci`, `npm test` and `npm run commands` with the existing Discord application credentials. The command script registers global commands and then removes the old guild-specific copies for the original server.
4. Start the new bot on the host. Its transactional database migration preserves existing player links, consent scope, leaderboard opt-in, report delivery records and the existing report channel for the original server. New servers have no configured report channel until setup.
5. Check `/stats` and `/setup` on your original server. If successful, the legacy ID variables are no longer required. Channel settings are saved in SQLite, so an administrator's later choices are not overwritten on restart.
6. Invite the same application to another authorized server and use `/setup channel:#valorant` there. Each participant uses `/register` on that server. Global commands may take some time to become visible in Discord.

Keep the database on persistent hosting storage and out of Git. A deployment that deletes the database directory will still lose local data; back up before updates.

## Analytics update in v0.6.0

All seven analytics commands are implemented alongside the expanded `/stats` and automatic daily reports. Responses use native Discord embeds, with result-aware colors, optional rank icons and public agent/map artwork. `/matches` shows up to 20 results across up to four embeds and is not restricted to the last seven calendar days.

- `/rank` shows current RR, the peak tier reported by the provider, the latest rating change and up to five recent rating changes. Only ordinary competitive tiers use a 100-RR progress bar; Immortal and Radiant have different thresholds.
- Performance is calculated from confirmed matches in the selected mode and period. K/D, ACS, ADR and hit percentages use aggregate totals and their corresponding denominators. Missing data is shown as unavailable, not estimated. Agent and map groups are sorted by match count (up to 20 displayed). Best and lowest win-rate maps require at least two matches.
- Individual analytics reuse a bounded 90-second in-memory cache of the linked player's normalized match pages, account and rating data. Public artwork has a separate cache. Only the consenting player's data is retained in the match cache. Unlinking or changing the linked account clears its cached data.
- The leaderboard is always competitive, even when the individual match mode is set to all. It ranks by current tier and RR, wins over the last seven calendar days, exact RR change over those days, or aggregate K/D. Ties share a position. Only players who explicitly choose **Link + join leaderboard** in the registration confirmation are included. Users can opt out by registering again and choosing **Link account**, or unlink using `/unregister`. Existing profiles migrate with leaderboard participation disabled. Current server membership and consent are checked before retrieving and publishing results. Incomplete or unavailable metrics are excluded from rankings. To limit API work, a request processes at most 20 opted-in accounts and stops starting new accounts after two minutes; when that limits coverage, the embed labels the ranking as partial.
- The bot continues to limit HenrikDev requests and to mark incomplete match history. Data can be delayed by API availability or the cache. Features depending on optional account level, rating history or artwork degrade gracefully if those resources are unavailable.

### Upgrade from v0.5.0

1. Stop the running bot and back up the SQLite database configured in `DB_PATH`.
2. Replace the source files with this release. Keep your existing `.env` and persistent database directory. No new environment variables, API keys, or npm dependencies are required.
3. Run the following in a terminal in the project directory (with your existing Discord credentials configured):

   ```bash
   npm ci
   npm test
   npm run commands
   ```

   The last command is required after changes to slash command definitions. In v0.7.0 it registers the full command set globally.

4. Start the updated bot with `npm start`, or deploy the updated files through your existing GitHub-connected host and restart the service. Ensure only one instance of the bot runs and the persistent SQLite directory survives deployments.
5. The migration preserves linked accounts, prior consent scopes and sent-report records. Users who already consented to detailed statistics in v0.5.0 can use the new individual commands immediately. Older basic-only registrations can still use basic `/stats`; register again to enable detailed reporting. To join the leaderboard, each participant must choose the optional leaderboard consent.

Never overwrite a populated `.env` with `.env.example`. Never commit secrets, local databases, or `node_modules`.

## Performance update in v0.5.0

The existing `/stats` command now supports a detailed report for today's matches, yesterday and the last seven calendar days. Automatic daily reports use the same presentation for players who have agreed to the expanded data scope.

- Current rank and RR are taken from the platform-specific v3 MMR endpoint. The rank shown is current, not the historical rank on the selected date.
- Period RR change is the sum of rating changes matched by match UUID using the v2 MMR history endpoint. Only competitive matches are included in this sum, even in all-modes reports. If a rating update is missing, the report displays unavailable with the matched/expected count; it does not estimate a rating change or confuse zero with unavailable.
- K/D = total kills divided by total deaths; ACS = total combat score divided by total completed rounds; HS% = total head hits divided by total head, body and leg hits. Missing inputs or a zero denominator display an em dash. Rates are calculated across the selected period, not as averages of individual match rates.
- Recent matches: the latest three confirmed matches inside the selected period, with map, agent, team score, K/D/A and available per-match RR. The weekly report keeps its seven-day breakdown.
- Rank artwork comes from the public [Valorant-API competitive tiers endpoint](https://valorant-api.com/). Only the public tier metadata is requested; the HenrikDev key and player identifiers are never sent to that service. Icons are cached and optional. A failure to fetch MMR, RR history or artwork does not prevent the original match statistics from being reported.
- Match history is limited to the configured existing retrieval cap. The MMR history endpoint may not cover every match in a weekly report. A newly finished match may not yet have a rating update. No live credentials are bundled; API integration is covered with mocked responses and should be tested on the authorized private server.

### Upgrade from v0.4.0

Back up `DB_PATH` with the bot stopped, then replace the code, preserving `.env` and the existing database. The bot applies a small migration to add the consent scope while keeping all existing accounts and sent-report records. An existing user runs `/register` once more to consent to sharing detailed performance and current rank/RR. Until then, their basic report continues to work. Newly registered users receive the detailed report immediately.

No slash command definitions or npm dependencies changed. With a GitHub-connected host, commit only the source and lockfile changes and push to the deployed branch. Ensure the SQLite data directory is durable across deployments before replacing the running instance. Never commit `.env`, the database, or `node_modules`.

```bash
npm ci
npm test
npm start
```

## Visual update in v0.4.0

Daily, weekly and automatic reports now use branded Discord embeds, result-aware colors, a signed win/loss balance, a win-rate bar, and a compact weekly table. Registration, confirmation and error messages also use consistent embeds. The bot uses its own Discord avatar in embed headers.

The original profile artwork is included at `assets/bot-avatar.png`. To change the bot avatar, select your application in the Discord Developer Portal, open the **Bot** settings, upload the PNG as the bot's icon, and save. No additional permission or API key is required. Discord's native embed renderer controls fonts and layout.

### Updating an existing installation

1. Stop the bot (Ctrl+C).
2. Extract the new archive and replace the project source files. Keep your existing `.env` and your entire `data/` directory, or the database location configured in `DB_PATH`.
3. Run `npm ci` if dependencies are not already installed, then `npm test` and `npm start`.
4. Upload the included avatar separately using the Developer Portal.

No command definitions or database schema changed in the v0.4.0 visual-only release. See the v0.5.0 upgrade instructions for expanded consent.

## 1. Set up your Discord application

### Create the application

1. Open the [Discord Developer Portal](https://discord.com/developers/applications).
2. Select **New Application**, enter a name such as **Valorant Daily Bot**, and create the application.
3. In **General Information**, copy the **Application ID**. This is your `DISCORD_CLIENT_ID`.
4. In **Bot**, select **Reset Token** to generate your bot token and copy it immediately. Put it in `DISCORD_TOKEN` in your local `.env` file.
5. The bot uses only the standard Guilds Gateway intent. Leave the privileged Gateway intents disabled. The bot does not require Administrator permissions.
6. Leave **Interactions Endpoint URL** empty. This project uses the Discord Gateway, not an HTTP interactions endpoint. A public key, client secret, public URL, and ngrok are not needed.

### Install the bot on your server

1. Open **Installation**.
2. Enable **Guild Install**. User Install is not needed for this project.
3. Set **Install Link** to **Discord Provided Link**.
4. Under **Default Install Settings → Guild Install**, add the scopes `bot` and `applications.commands`.
5. Grant **View Channels**, **Send Messages**, and **Embed Links**.
6. Save the settings and open the generated installation link. Choose your test server and authorize the application. You must have permission to manage the selected server.
7. Make sure the bot is allowed to view and send messages in the intended channel. Channel-specific permission overrides can affect the bot's access.
8. The same bot can be installed on additional servers with the same link. Discord's **Public Bot** setting controls whether other authorized server managers can invite it; keep distribution restricted to permitted testing until the official data integration is ready. Registering global commands does not require making the bot public.

See the [Discord first bot tutorial](https://docs.discord.com/developers/quick-start/getting-started) for the appearance of these settings. The example in that tutorial uses HTTP interactions; this project uses the Gateway instead.

### Legacy server and channel IDs (upgrades only)

1. In the Discord desktop app, go to **User Settings → Advanced** and enable **Developer Mode**.
2. For upgrades from a single-server release, right-click the original server icon, choose **Copy Server ID**, and ensure that ID stays in `DISCORD_GUILD_ID` until migration completes.
3. Keep the existing `STATS_CHANNEL_ID` for the one-time channel migration. Fresh installations do not need either ID. Use `/setup channel` on each server instead.

The IDs are not API secrets. Your bot token and API key are secrets. Never commit or share the `.env` file.

## 2. Run locally in VS Code

Required: Node.js 22.13 or newer. Node.js 24 LTS is recommended.

Extract the ZIP archive, open the project folder in VS Code, and run:

```bash
npm ci
npm test
```

Create your local settings file from the template.

PowerShell:

```powershell
Copy-Item .env.example .env
```

Linux / macOS:

```bash
cp .env.example .env
```

Fill in your credentials in `.env`:

```env
DISCORD_TOKEN=YOUR_DISCORD_BOT_TOKEN
DISCORD_CLIENT_ID=YOUR_APPLICATION_ID
DISCORD_GUILD_ID=

DATA_SOURCE=demo
HENRIK_API_KEY=

MATCH_MODE=competitive
PLATFORM=pc
TZ_NAME=Europe/Warsaw

STATS_CHANNEL_ID=
DB_PATH=./data/bot.sqlite
```

Replace the placeholder values and keep `DATA_SOURCE=demo` initially. Demo results are explicitly marked as samples. No HenrikDev or Riot API key is required to test the Discord commands in demo mode.

Register the commands and start the bot:

```bash
npm run commands
npm start
```

Expected console output:

```text
Global slash commands registered. They will be available on every installed server.
Bot online: Valorant Daily Bot (demo)
```

Use `/setup channel:#valorant` as a server manager to configure automatic reports. Use `/register` in your Discord test server, confirm the account-linking message, and try `/stats` with each of the available period options.

The command registration script replaces this application's global command list. If the legacy guild ID is configured, it removes the old guild-specific copies after successful global registration. Run it again whenever command definitions change. Leave the Node.js process running to keep the bot online. Press Ctrl+C to stop it.

## 3. Match data provider and player privacy

Tracker Network does not permit scraping its Valorant pages ([official forum response](https://feedback.tracker.gg/t/web-scraping-with-selenium-not-working/50356)). This project does not scrape Tracker or bypass its protections.

The official Riot Valorant API requires an approved production application and Riot Sign On (RSO). A regular developer or personal key does not grant access to the Valorant match API. See the [Valorant developer policies](https://developer.riotgames.com/docs/valorant) and the [Riot developer FAQ](https://developer.riotgames.com/docs/faqs). Register your product with Riot before using player data, obtain the appropriate authorization, and complete RSO integration for official access. The current bot is a demo-first prototype and does not implement RSO.

### Experimental HenrikDev API adapter

HenrikDev is an unofficial third-party API. Its Basic tier allows 30 requests per minute and is intended, among other uses, for private Discord bots. HenrikDev requires players' consent. The current consent button is a declaration, not an RSO identity verification mechanism. This adapter does not meet the full requirements of the official Riot integration.

Do not deploy the experimental integration publicly. Only use real player data if the intended use is authorized and actual account owners have agreed to it. Otherwise, remain in demo mode while you prepare the official integration.

To obtain a HenrikDev key for authorized testing:

1. Review the [HenrikDev API repository](https://github.com/Henrik-3/unofficial-valorant-api) and its terms.
2. Visit the [API dashboard](https://api.henrikdev.xyz/dashboard/) and sign in. Join the HenrikDev support Discord as required for key creation.
3. In the key management section, generate a **Basic Key** and describe your actual use case. Example: "A private Discord bot that shows daily and weekly match summaries for consenting players."
4. Copy the generated key into `HENRIK_API_KEY` in your local `.env`.
5. Once you have the necessary authorization for real data, change `DATA_SOURCE` to `henrik` and restart the bot.

```env
DATA_SOURCE=henrik
HENRIK_API_KEY=YOUR_AUTHORIZED_HENRIKDEV_API_KEY
```

Users must run `/register` again when switching from demo mode to HenrikDev. Demo registration does not grant consent to retrieve real player data.

Provider documentation: [HenrikDev API docs](https://docs.henrikdev.xyz/).

### How match history works

The adapter retrieves the account through `/valorant/v2/account/{name}/{tag}` and looks up matches by PUUID through `/valorant/v4/by-puuid/matches/{region}/{platform}/{puuid}`. PUUID is the stable player identifier. Choose `pc` or `console` in the `PLATFORM` setting.

Requests are queued with a minimum 2.2-second interval and HTTP 429 responses are handled. The bot retrieves up to twelve pages of ten matches, verifies dates, and removes duplicates. The weekly summary uses one traversal of match history instead of seven separate daily queries.

If history is incomplete, pages repeat, the pagination limit is reached, or an API request fails partway through retrieval, the bot displays a warning. A day without confirmed results in an incomplete report is labeled "no confirmed data" instead of being presented as 0:0.

Pagination and match parsing are covered by mock response tests. The visual update has been tested locally, not against a live Discord server. Actual API behavior must be verified with authorized credentials because the unofficial API may change.

### Stored data

The SQLite database stores server IDs, their selected report channel IDs, the linked Discord ID, PUUID, player name, tag, region, data source, consent timestamp, consent version, leaderboard opt-in, individual-statistics sharing opt-in, and report delivery records, scoped to each server. It does not store full match history or the details of other players.

Unlinking deletes the account association on the current server but does not delete messages already posted on Discord. Keep the database in a directory accessible only to the bot owner or service user. The bot checks current server membership before publishing an automatic report. Official Riot access requires replacing the experimental adapter and the self-declared ownership confirmation with authenticated RSO linking.

## 4. Free hosting

One possible host is [Oracle Cloud Infrastructure Always Free](https://www.oracle.com/cloud/free/). Choose an eligible Ubuntu VM, such as a VM.Standard.A1.Flex instance with 1 OCPU and 2 GB RAM, and an eligible Always Free volume if available in your home region. Do not select paid resources if you want to avoid charges.

A payment card may be required for account verification. Check availability, limits, and the provider's rules for reclaiming idle instances. Keep a database backup. See [Oracle's Always Free resource documentation](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm).

On Ubuntu:

1. Install Node.js 24 LTS from the [official Node.js website](https://nodejs.org/en/download).
2. Transfer the project and the private `.env` over SFTP or SSH. Do not copy `node_modules` or publish secrets in a repository.
3. Run `npm ci`, then `npm run commands` in the project directory.
4. Run `npm start` to test the bot.
5. Stop the foreground process. To restart automatically after a crash or machine reboot, use the example systemd service in `deploy/valorant-daily-bot.service`. Create a dedicated service user; adjust the User, WorkingDirectory, and Node.js executable path. Give this user the necessary permissions to the project and its data directory. Restrict `.env` permissions to 600.
6. Place the configured service file in `/etc/systemd/system/valorant-daily-bot.service` and run:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now valorant-daily-bot
sudo systemctl status valorant-daily-bot
sudo journalctl -u valorant-daily-bot -f
```

Do not run two bot instances for the same database and server; this may duplicate automatic reports. Back up SQLite regularly, preferably with the service stopped. The bot makes outbound connections to Discord and does not need a public HTTP port.

Cloudflare Workers and D1 are another possibility, but they would require a different architecture based on Discord HTTPS interactions and scheduled triggers. The current Node.js bot cannot be deployed directly as a Cloudflare Worker.

## 5. Project structure

```text
valorant-daily-bot/
  assets/
    bot-avatar.png           Original bot profile artwork
  src/
    analysis.js              Grouped metrics and opt-in server ranking
    artwork.js               Optional public agent and map artwork
    bot.js                   Interaction handling, consent and automatic reports
    cache.js                 Bounded player-data cache
    commands.js              Slash command registration
    command-definitions.js   Command and period option definitions
    config.js                Configuration and validation
    daily-reports.js         Per-server automatic report delivery
    db.js                    Guild-scoped settings and account associations in SQLite
    embeds.js                Branded reports and status message formatting
    guild-setup.js           Guild permissions and report channel configuration
    performance.js           Match-level metrics, rank and RR normalization
    player-lookup.js         Server-scoped Riot ID lookup and sharing checks
    provider.js              Demo and experimental HenrikDev data providers
    report-embeds.js         Analytics command message formatting
    report-service.js        Analytics report orchestration
    stats.js                 Match summaries and calendar date helpers
  test/                      Unit tests and mock API response tests
  deploy/                    Example systemd service
  .env.example               Environment variable template
  .gitignore
  package.json
  package-lock.json
  README.md
```

Never share `DISCORD_TOKEN`, `HENRIK_API_KEY`, or your private `.env`. If a secret is exposed, regenerate it in the appropriate provider dashboard and update the local configuration.

## 6. Upgrade from v0.1.0 or v0.2.0

Stop the bot. Keep your existing `.env` and `data/` directory, especially the SQLite database. Replace the project source files with this version. Follow the v0.7.0 upgrade instructions for the database migration; preserve the original server ID and old channel ID until it completes.

In v0.3.0, all project documentation, bot messages, command descriptions, comments, and tests are in English. The slash command options `nick` and `okres` are now `nickname` and `period`. Re-register the commands so Discord displays the updated option names and labels.

```bash
npm ci
npm run commands
npm start
```

If you use systemd, restart the service after updating instead of starting another bot process manually.

## 7. Release status

All 56 local tests pass, including the original match, date, reporting and consent tests, and new command definitions, analytics embeds, rating and account endpoints, cache behavior, coverage warnings, leaderboard ordering, opt-in checks, multi-server isolation, global command definitions, legacy migration, per-server report delivery, player-target resolution and sharing consent checks. This release has been verified using deterministic demo data and mocked API responses. The new features have not been tested with live Discord or HenrikDev credentials and have not been deployed by this release process.
