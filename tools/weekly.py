#!/usr/bin/env python3
"""Helper for the weekly update. Uses the gh CLI login.

  weekly.py pull                  print what needs attention, plus ratings, as JSON
  weekly.py reply NOTE_ID "text"  mark a message as handled, with a short reply shown in the app

The only thing this script ever changes in state.json is the reply on a note.
"""
import base64, json, subprocess, sys

URL = "repos/omrstny-source/meal-picker/contents/state.json"


def gh(*args, body=None):
    r = subprocess.run(["gh", "api", *args], input=json.dumps(body) if body else None, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr.strip())
    return json.loads(r.stdout)


def load():
    f = gh(f"{URL}?ref=data")
    return json.loads(base64.b64decode(f["content"])), f["sha"]


if sys.argv[1:] == ["pull"]:
    s, _ = load()
    done = {l.split("|")[0] for l in open("data/recipes.txt", encoding="utf-8") if "|" in l}
    print(json.dumps(dict(messages=[n for n in s["notes"] if not n.get("reply")],
                          own_to_complete=[o for o in s["own"] if o["id"] not in done],
                          cooked=s["cooks"], hidden=s["hidden"], cost_corrections=s["costs"]), ensure_ascii=False, indent=1))
elif len(sys.argv) == 4 and sys.argv[1] == "reply":
    for attempt in range(4):
        s, sha = load()
        note = next((n for n in s["notes"] if n["id"] == sys.argv[2]), None)
        if not note:
            sys.exit("no such note")
        note["reply"] = sys.argv[3]
        body = dict(message="Reply to a message", branch="data", sha=sha,
                    content=base64.b64encode(json.dumps(s, ensure_ascii=False, indent=1).encode()).decode())
        try:
            gh("-X", "PUT", URL, "--input", "-", body=body)
            print("replied"); break
        except RuntimeError as e:  # a phone saved in between: read again
            if attempt == 3 or "409" not in str(e): sys.exit(str(e))
else:
    sys.exit(__doc__)
