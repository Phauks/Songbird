"""Test only. Sends word starts back as short log lines. usage: send.py TAG"""
import sys, os, json, lzma, base64, glob, hashlib
tag = sys.argv[1]; out = {}
for f in sorted(glob.glob("/w/out/*.json")):
    d = json.load(open(f, encoding="utf-8"))
    out[os.path.basename(f)[:-5]] = [[int(w["start"] * 100) for w in l["words"]] for l in d["lines"]]
blob = base64.b64encode(lzma.compress(json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode(), preset=9)).decode()
C = 400; n = (len(blob) + C - 1) // C
for i in range(n): print(f"SBDATA {tag} {i+1}/{n} {blob[i*C:(i+1)*C]}", flush=True)
print(f"SBDATA END {tag} parts {n} keys {len(out)} sha {hashlib.sha256(blob.encode()).hexdigest()[:12]}", flush=True)
