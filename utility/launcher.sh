#!/bin/sh
# zesignal launcher, installed as ~/.local/bin/zesignal (utility/install.sh, rj_zesignal_install.sh).
#
# The Ze Family's commands are answered here, at once, without starting Signal:
#   zesignal sharing [--json]     Zeshare contract: takes any file or text, to send ("send")
#   zesignal events [--json]      Zeevent contract: nothing due, no periodic job
#   zesignal receive --package P --accept send --gui
#                                 opens Signal's Forward dialog with the package (app/zeshare.node.ts):
#                                 the person picks who gets it; nothing is sent without them
#   zesignal open <conversationId>   the conversation (ze://zesignal/<id>)
#
# A command line, through the MCP server of the running ZeSignal (127.0.0.1, token in
# <profile>/mcp.json). Signal's keys and database stay in its window: a second process
# would break its sessions, so without the window open these say so and exit 3.
#   zesignal list [--unread] [--archived] [--limit N]
#   zesignal read <conversation> [--limit N] [--before MESSAGE_ID]
#   zesignal search <words> [--in <conversation>] [--limit N]
#   zesignal send <conversation> <text>                 the person confirms in a dialog
#   zesignal send-file <conversation> <file> [--caption TEXT]   confirmed too
#   zesignal download <messageId> [--index N]          to Downloads/zesignal (ZESIGNAL_DOWNLOAD_DIR)
#   zesignal tools                                     the MCP tools
# <conversation> is an id, or a part of its name when only one matches. --json prints raw JSON.
# Anything else starts Signal (MCP server on, as before).

APP_DIR="${ZESIGNAL_APP:-${XDG_DATA_HOME:-$HOME/.local/share}/zesignal}"
export ZESIGNAL_MCP=1 ZESIGNAL_MCP_PORT="${ZESIGNAL_MCP_PORT:-7643}"

json=0
for a in "$@"; do [ "$a" = --json ] && json=1; done

case "${1:-}" in
  sharing)
    if [ $json = 1 ]; then
      printf '%s\n' '{"share":1,"app":"zesignal","title":"ZeSignal","open":true,"accepts":[{"id":"send","types":["*/*"],"verb":"Send with Signal"}],"provides":[],"text":"accepts send « Send with Signal »: */*"}'
    else
      echo 'accepts send « Send with Signal »: */* (Signal'"'"'s Forward dialog: you choose who gets it)'
    fi
    exit 0 ;;
  events)
    if [ $json = 1 ]; then
      printf '%s\n' '{"events":1,"app":"zesignal","due":[],"jobs":[],"text":"nothing due; no periodic job"}'
    else
      echo 'nothing due; no periodic job'
    fi
    exit 0 ;;
  receive)
    shift
    package="" accept="send" gui=0
    while [ $# -gt 0 ]; do
      case "$1" in
        --package) package="${2:-}"; shift 2 ;;
        --package=*) package="${1#--package=}"; shift ;;
        --accept) accept="${2:-}"; shift 2 ;;
        --accept=*) accept="${1#--accept=}"; shift ;;
        --gui) gui=1; shift ;;
        *) shift ;;
      esac
    done
    [ "$accept" = send ] || { echo "zesignal takes a package as send — not ${accept:-nothing}" >&2; exit 2; }
    [ -f "$package" ] || { echo "zesignal: no package at ${package:-?}" >&2; exit 2; }
    [ $gui = 1 ] || { echo "zesignal sends nothing on its own: the person chooses who gets it, in its window (use --gui)" >&2; exit 1; }
    exec "$APP_DIR/signal-desktop" "--zeshare-package=$package" ;;
  list|read|search|send|send-file|download|tools)
    exec python3 -I - "$@" <<'PY'
import json, os, sys, urllib.request, urllib.error

PORT = int(os.environ.get("ZESIGNAL_MCP_PORT", "7643"))
PROFILE = os.environ.get("ZESIGNAL_PROFILE") or os.path.join(
    os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "Signal-zesignal")
args = sys.argv[1:]
cmd = args.pop(0)
as_json = "--json" in args
args = [a for a in args if a != "--json"]

def die(msg, code=1):
    print(f"zesignal {cmd}: {msg}", file=sys.stderr)
    sys.exit(code)

def opt(name, default=None, flag=False):
    if name not in args:
        return default
    i = args.index(name)
    if flag:
        args.pop(i)
        return True
    if i + 1 >= len(args):
        die(f"{name} needs a value", 2)
    value = args[i + 1]
    del args[i:i + 2]
    return value

def rpc(method, params):
    try:
        token = json.load(open(os.path.join(PROFILE, "mcp.json")))["token"]
    except (OSError, ValueError, KeyError):
        die(f"no MCP token in {PROFILE}/mcp.json: start ZeSignal once", 3)
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/mcp", data=body, headers={
        "Content-Type": "application/json", "Accept": "application/json, text/event-stream",
        "Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=600) as r:
            reply = json.load(r)
    except urllib.error.HTTPError as e:
        die(f"the MCP server said HTTP {e.code}" + (" (old token? restart ZeSignal)" if e.code == 401 else ""), 3)
    except (urllib.error.URLError, ConnectionError):
        die("ZeSignal is not running (or its MCP server is off): start it with `zesignal`", 3)
    if "error" in reply:
        die(reply["error"].get("message", "error"))
    return reply["result"]

def call(tool, arguments):
    res = rpc("tools/call", {"name": tool, "arguments": arguments})
    text = res.get("content", [{}])[0].get("text", "")
    if res.get("isError"):
        die(text)
    return json.loads(text) if text else None

def conversation(ref):
    convs = call("list_conversations", {"limit": 200, "includeArchived": True})
    if any(c["id"] == ref for c in convs):
        return ref
    hits = [c for c in convs if ref.lower() in c["title"].lower()]
    exact = [c for c in hits if c["title"].lower() == ref.lower()]
    if len(exact) == 1 or len(hits) == 1:
        return (exact or hits)[0]["id"]
    if not hits:
        die(f"no conversation named like '{ref}' (see `zesignal list`)", 2)
    die(f"'{ref}' matches several conversations: " + ", ".join(c["title"] for c in hits[:8]), 2)

def show_messages(msgs):
    for m in msgs:
        when = m["sentAt"][:16].replace("T", " ")
        print(f"[{when}] {m['from'] or '?'}: {m['body']}")
        for a in m.get("attachments", []):
            name = a.get("fileName") or a.get("contentType")
            state = "" if a.get("downloaded") else ", not downloaded"
            print(f"    📎 {name} ({a.get('size', 0)} B{state}) → zesignal download {m['id']} --index {a.get('index', 0)}")
        if m.get("snippet"):
            print(f"    … {m['snippet']}")
        print(f"    id {m['id']}" + ("" if "snippet" not in m else f" · conversation {m['conversationId']}"))

def limit():
    v = opt("--limit")
    return {} if v is None else {"limit": int(v)}

if cmd == "tools":
    out = rpc("tools/list", {})["tools"]
    if as_json:
        print(json.dumps(out, indent=2, ensure_ascii=False))
    else:
        for t in out:
            print(f"{t['name']:22} {t['description']}")
    sys.exit(0)

if cmd == "list":
    data = call("list_conversations", {"unreadOnly": bool(opt("--unread", flag=True)),
                                       "includeArchived": bool(opt("--archived", flag=True)), **limit()})
    if not as_json:
        for c in data:
            unread = f" ({c['unreadCount']} unread)" if c["unreadCount"] else ""
            print(f"{c['id']}  {c['title']}{unread}")
elif cmd == "read":
    before = opt("--before")
    extra = limit()
    if not args:
        die("usage: zesignal read <conversation> [--limit N] [--before MESSAGE_ID]", 2)
    data = call("read_messages", {"conversationId": conversation(args[0]), **extra,
                                  **({"beforeMessageId": before} if before else {})})
    if not as_json:
        show_messages(data)
elif cmd == "search":
    where = opt("--in")
    extra = limit()
    if not args:
        die("usage: zesignal search <words> [--in <conversation>] [--limit N]", 2)
    data = call("search_messages", {"query": " ".join(args), **extra,
                                    **({"conversationId": conversation(where)} if where else {})})
    if not as_json:
        show_messages(data)
elif cmd == "send":
    if len(args) < 2:
        die("usage: zesignal send <conversation> <text>", 2)
    print("Confirm in the ZeSignal window…", file=sys.stderr)
    data = call("send_message", {"conversationId": conversation(args[0]), "text": " ".join(args[1:])})
    if not as_json:
        print(f"queued: {data['id']}")
elif cmd == "send-file":
    caption = opt("--caption", "")
    if len(args) != 2:
        die("usage: zesignal send-file <conversation> <file> [--caption TEXT]", 2)
    conv = conversation(args[0])
    print("Confirm in the ZeSignal window…", file=sys.stderr)
    data = call("send_attachment", {"conversationId": conv, "path": os.path.abspath(args[1]),
                                    "caption": caption})
    if not as_json:
        print(f"queued: {data['file']} ({data['id']})")
elif cmd == "download":
    index = int(opt("--index", "0"))
    if len(args) != 1:
        die("usage: zesignal download <messageId> [--index N]", 2)
    data = call("download_attachment", {"messageId": args[0], "index": index})
    if not as_json:
        print(data["path"])
if as_json:
    print(json.dumps(data, indent=2, ensure_ascii=False))
PY
    ;;
  open)
    id="${2:-}"; id="${id#ze://zesignal/}"
    case "$id" in ''|*[!A-Za-z0-9._-]*) echo "zesignal open: not a conversation id" >&2; exit 2 ;; esac
    exec "$APP_DIR/signal-desktop" "--ze-open=$id" ;;
esac
exec "$APP_DIR/signal-desktop" "$@"
