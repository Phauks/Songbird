"""Test only. Jam-ALT lines (parentheses = background vocals) as LRC, moved by -7.3 s, exact and rough."""
import json, os, sys
W = "/w"; names = open(W + "/src/spike/songs.txt", encoding="utf-8").read().split("\n")
os.makedirs(W + "/lrc", exist_ok=True)
for l in open(W + "/jamalt.jsonl", encoding="utf-8"):
    r = json.loads(l); n = r["name"]
    if n not in names: continue
    for kind, jit in (("exact", 0.0), ("rough", 0.3)):
        with open(f"{W}/lrc/{n}.{kind}.lrc", "w", encoding="utf-8") as o:
            for i, x in enumerate(r["lines"]):
                t = max(0.0, x["start"] - 7.3 + ((i * 7919 % 61) - 30) / 30 * jit)
                o.write("[%02d:%05.2f]%s\n" % (int(t // 60), t % 60, x["text"].strip()))
    open(f"{W}/lrc/{n}.plain.txt", "w", encoding="utf-8").write("\n".join(x["text"].strip() for x in r["lines"]))
    open(f"{W}/lrc/{n}.lang", "w").write(r["language"])
