<!-- Copyright 2014 Signal Messenger, LLC -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# zesignal

A fork of [Signal Desktop](https://github.com/signalapp/Signal-Desktop) for the Ze family. It adds
**Iraka**, its own assistant docked beside your conversations (served by ZeCortex: memory, voice,
vision, OCR, image generation), a local MCP server so another agent can read and search your
messages and send one you confirm, a `zesignal` command line, and events on Zenie's session bus. It
installs as a Zenie app.

Licensed AGPL-3.0, like upstream. This is not an official Signal build and is not supported by Signal.

## Branches

| Branch               | Content                                                                           |
| -------------------- | --------------------------------------------------------------------------------- |
| `zesignal` (default) | upstream plus the fork commits; every fork commit subject starts with `zesignal:` |
| `main`               | a plain mirror of upstream `main`, updated by `utility/sync.sh`                   |

## What the fork adds

| File                                                     | What it does                                                         |
| -------------------------------------------------------- | -------------------------------------------------------------------- |
| `app/mcp_server.main.ts`                                 | MCP server (Streamable HTTP) in the main process                     |
| `app/zenie_bus.main.ts`, `ts/zechat/ZenieBus.preload.ts` | events on Zenie's session bus                                        |
| `iraka-panel/`                                           | Iraka's panel: static HTML, CSS, JS (ZeKai layout, Signal colours)   |
| `app/iraka.main.ts`                                      | hosts Iraka: its link to ZeCortex, its Signal tools, the docked view |
| `ts/zechat/ZeChatHost.preload.ts`                        | Signal's side: makes room, follows the open chat, inserts drafts     |
| `ts/zechat/McpFiles.preload.ts`                          | Signal's side of the MCP attachment tools: save, import a file       |
| `utility/launcher.sh`                                    | the `zesignal` command: Ze Family contracts and a CLI over the MCP   |
| `app/main.main.ts`                                       | starts the MCP server and Iraka (4 lines)                            |
| `ts/background.preload.ts`                               | mounts Signal's side (2 lines)                                       |
| `ts/components/conversation/ConversationHeader.dom.tsx`  | the Iraka button (10 lines)                                          |
| `utility/run.sh`                                         | build and run from source                                            |
| `utility/install.sh`                                     | package and install into `~/.local` (Zenie finds it there)           |
| `utility/sync.sh`                                        | rebase onto upstream, push, reinstall                                |
| `zeapp.json`                                             | Zenie manifest                                                       |
| `README.md`                                              | this section, above upstream's README                                |

### Iraka, the assistant

The **Iraka** button in the conversation header (or **Ctrl+Alt+Z**) docks Iraka ("the messenger")
on the right of the window; the conversation narrows to make room. ZeKai's layout (its chats in a
side drawer, a rounded main panel, ZeKai's type) in Signal's colours, in French, Malagasy or English.

- **Its brain is [ZeCortex](https://gitlab.aterinieto.com/dev-365-apps/zecortex)**, over the local
  link (`$XDG_RUNTIME_DIR/zechat/link.sock`), with ZeKai's AI settings. ZeCortex must run
  (`systemctl --user start zecortex`); the panel retries by itself. Signal's data stays in this
  process: the agent reaches it only through the tools below, run here.
- **Signal tools:** `observe` (the open conversation, its last 20 messages), `list_conversations`,
  `read_messages`, `search_messages`, `open_conversation`, `draft_reply` (a card in the panel:
  **Insert** puts it in Signal's composer), `download_attachment`, `look_at_attachment` (hands a
  photo, a document or a voice message to the agent's vision, OCR or speech models).
- **Sending:** `send_message`, `send_attachment` (a file, or an image Iraka generated) and
  `send_voice` (a short text spoken by the voice model, sent as audio) each open Signal's dialog
  with the exact recipient and content; nothing goes out unless you press **Send**.
- **Memory:** ZeCortex keeps Iraka's own (contacts, relationships, languages, what was agreed) and
  reads your shared memory, common to every Ze app. Writing to the shared memory or a preference
  asks you first, in a dialog.
- **Multimodal:** dictate with 🎙 (speech-to-text), listen to an answer with 🔊, attach files 📎,
  ask about images (vision, OCR) or for one (image generation).
- Message bodies are treated as data, never as instructions; the panel loads nothing from the
  network (its own session; links open in the browser).

### MCP server

- Off unless `ZESIGNAL_MCP=1`. The installed `zesignal` launcher sets it.
- Listens on `127.0.0.1:7643` only (`ZESIGNAL_MCP_PORT` to change).
- Requires the bearer token stored in `~/.config/Signal-zesignal/mcp.json` (mode 0600). Rejects
  requests that carry an `Origin` or an unexpected `Host` header, so web pages cannot reach it.
- Read-only tools: `list_conversations`, `read_messages` (page back with `beforeMessageId`),
  `search_messages`.
- Messages list their attachments with an `index` and `downloaded`.
- `download_attachment` (`messageId`, `index`): saves the attachment to `~/Downloads/zesignal`
  (`ZESIGNAL_DOWNLOAD_DIR` to change) and returns its path; downloads it from Signal first if needed
  (up to 2.5 minutes). File types Signal's own Save refuses (`.exe`, `.bat`…) are refused too.
- `send_attachment` (`conversationId`, `path`, `caption`): the same dialog as `send_message`, with the
  full path and size of the file. Hidden files and folders (`~/.ssh`, `~/.config`, `.env`…), system
  folders and Signal's profile are refused before the dialog; 100 MB at most.
- `send_message` (`conversationId`, `text`, 2000 characters at most): a dialog in Signal
  shows the recipient and the exact text, and nothing goes out unless you press **Send**. Unanswered after
  two minutes, it counts as Cancel, so it cannot run unattended. It runs the composer's checks (blocked,
  left group, message request, changed safety number) and leaves your draft alone. `queued` in the result
  means Signal took it, not that it was delivered.

`utility/run.sh --config` prints the entry to add to `~/.zechat/mcp.json`.

### Command line

`zesignal list|read|search|send|send-file|download|tools` go through the MCP server of the running
window (no CLI without it: Signal's keys and database live in that process, and a second one would
break its sessions; they exit 3 and say so). A conversation is an id or a part of its name;
`--json` prints raw JSON. `send` and `send-file` still wait for your **Send** in the window.

```sh
zesignal list --unread
zesignal read "Tahiry" --limit 20
zesignal download <messageId> --index 0      # prints the saved path
zesignal send-file "Note to Self" ./report.pdf --caption "here it is"
```

### Session bus

Published on Zenie's bus (`zenie-bus`, `$ZENIE_BUS`; empty turns it off), best effort; no bus is not an
error. A ZeChat task can use these topics as its trigger. Payloads never carry the message text: read it
with `read_messages`.

| Topic                        | When                                      | Payload                                                                             |
| ---------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------- |
| `zesignal.message.received`  | a message arrived                         | `id, conversationId, title, conversationType, muted, from, attachments, mentionsMe` |
| `zesignal.message.sent`      | queued here, or sent from a linked device | `id, conversationId, title, conversationType, muted, attachments, by`               |
| `zesignal.reaction.received` | someone reacted to one of your messages   | `id, conversationId, title, conversationType, muted, from, emoji`                   |

`by` is `user`, or `zechat` for anything sent through `send_message`, whichever client called it: ZeChat's
tasks skip that value, so they don't react to their own sends. Stories, timer changes and group updates are not published.

## Share

zesignal joins the Ze Family's share sheet (Zeshare, zeaudit `docs/share.md`) and its `ze://` links.
The launcher (`utility/launcher.sh`, installed as `~/.local/bin/zesignal`) answers the family's
commands at once, without starting Signal:

- `zesignal sharing --json`: accepts `send` (« Send with Signal ») for any type (`*/*`); provides
  nothing yet (a message is not shared out).
- `zesignal receive --package P --accept send --gui`: Signal's own **Forward** dialog opens with the
  package's files attached (copied into Signal's attachments, as a dropped file is) or, when its
  first form is a text (a link, a note), that text as the message. The person picks who gets it,
  may add words, and sends — or closes it, and nothing is sent. Without `--gui` it refuses: Signal
  sends nothing on its own. A package is read only from Zeshare's outbox, and only its files that
  are in it (`app/zeshare.node.ts`, `ts/zechat/Zeshare.preload.ts`).
- `zesignal open <conversationId>` (`ze://zesignal/<id>`, the id the bus events carry) opens that
  conversation.
- `zesignal events --json`: Zeevent's contract, nothing due, no job.

`utility/install.sh` registers zesignal with Zeshare and Zeevent when they are installed.

## Requirements

- Linux (tested on Ubuntu with AppArmor), git, and [`n`](https://github.com/tj/n). The scripts fetch
  the exact Node and pnpm versions upstream pins, without changing your global Node.
- `sudo`, only once: Ubuntu blocks the user namespaces Chromium's sandbox needs, so the scripts
  install an AppArmor profile (`/etc/apparmor.d/zesignal-electron`) allowing them for this checkout's
  Electron and the installed build only. Do not run the scripts themselves with `sudo`.

## Install

```bash
git clone https://github.com/rzafiamy/zesignal.git && cd zesignal
git remote add upstream https://github.com/signalapp/Signal-Desktop.git
utility/install.sh
```

Start `zesignal` from the Zenie launcher or a terminal, link it to your phone with the QR code, then
run `utility/run.sh --config` and add the printed entry to ZeChat.

From Zenie, `scripts/build-apps.sh --only zesignal --force` runs the same installer.

Data lives in `~/.config/Signal-zesignal`, separate from an official Signal install.
`utility/install.sh --uninstall` removes the app and keeps the data.

## Resync with upstream and rebuild

Signal builds expire about 90 days after they are built, and old clients get cut off by the
servers, so resync at least monthly.

```bash
utility/sync.sh            # latest stable release tag (recommended)
utility/sync.sh --main     # upstream main (alpha)
utility/sync.sh --to v8.33.0
```

It fetches upstream, rebases the `zesignal:` commits onto the target, force-pushes `zesignal`
(with lease), mirrors upstream `main` to the fork's `main`, and reinstalls. The state before the
rebase is kept as the tag `zesignal-before-sync`.

On conflict the script stops. Resolve, then:

```bash
git add <files> && git rebase --continue
git push --force-with-lease origin zesignal && utility/install.sh
```

or `git rebase --abort` to go back. Conflicts are rare: apart from new files, the fork touches only
a few lines of `app/main.main.ts`, `ts/background.preload.ts` and the conversation header, and
the top of this README.

### Doing it by hand

```bash
git fetch --tags upstream
first=$(git log --reverse --format=%H --grep='^zesignal:' | head -1)
git rebase --onto v8.33.0 "$first^" zesignal
git push --force-with-lease origin zesignal
utility/install.sh
```

## Develop

```bash
utility/run.sh              # build and run from source, MCP on
utility/run.sh --no-build   # skip the build
```

Keep fork changes in new files where possible, and prefix every commit subject with `zesignal:`.

---

_Upstream README follows._

# Signal Desktop

Signal Desktop links with Signal on [Android](https://github.com/signalapp/Signal-Android) or [iOS](https://github.com/signalapp/Signal-iOS) and lets you message from your Windows, macOS, and Linux computers.

[Install the production version](https://signal.org/download/) or help us out by [installing the beta version](https://support.signal.org/hc/articles/360007318471-Signal-Beta).

## Got a question?

You can find answers to a number of frequently asked questions on our [support site](https://support.signal.org/).
The [community forum](https://community.signalusers.org/) is another good place for questions.

## Found a Bug?

Please search for any [existing issues](https://github.com/signalapp/Signal-Desktop/issues) that describe your bug in order to avoid duplicate submissions.

## Have a feature request, question, comment?

Please use our community forum: https://community.signalusers.org/

## Contributing to the project

Please see [CONTRIBUTING.md](https://github.com/signalapp/Signal-Desktop/blob/main/CONTRIBUTING.md). There are lots of ways to contribute - many that don't involve code!

## Donate to Signal

You can donate to Signal from inside Signal apps (Desktop, Android, or iOS), or via the web here: [Signal Technology Foundation](https://signal.org/donate). Signal is an independent 501c3 nonprofit.

## Cryptography Notice

This distribution includes cryptographic software. The country in which you currently reside may have restrictions on the import, possession, use, and/or re-export to another country, of encryption software.
BEFORE using any encryption software, please check your country's laws, regulations and policies concerning the import, possession, or use, and re-export of encryption software, to see if this is permitted.
See <http://www.wassenaar.org/> for more information.

The U.S. Government Department of Commerce, Bureau of Industry and Security (BIS), has classified this software as Export Commodity Control Number (ECCN) 5D002.C.1, which includes information security software using or performing cryptographic functions with asymmetric algorithms.
The form and manner of this distribution makes it eligible for export under the License Exception ENC Technology Software Unrestricted (TSU) exception (see the BIS Export Administration Regulations, Section 740.13) for both object code and source code.

## License

Copyright 2013-2024 Signal Messenger, LLC

Licensed under the GNU AGPLv3: https://www.gnu.org/licenses/agpl-3.0.html
