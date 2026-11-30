"""Bundle the demo into ONE self-contained HTML file (weights, classes, emoji and the worker all inlined).

  python tools/build_single.py   ->  dist/quickdraw.html   (open it by double-click, or put it on any static host)
"""
import base64, json, os

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
here = os.path.join(root, "site")
read = lambda f: open(os.path.join(here, f), encoding="utf-8").read()
meta = json.load(open(os.path.join(here, "model", "meta.json")))
w64 = base64.b64encode(open(os.path.join(here, "model", "weights.bin"), "rb").read()).decode()
worker_src = "self.QD_META=" + json.dumps(meta) + ";\nself.QD_W=" + json.dumps(w64) + ";\n" + read("model.js")
boot = ("<script>\nwindow.QD_EMOJI = " + read("emoji.json") + ";\n"
        "window.QD_WORKER = () => new Worker(URL.createObjectURL(new Blob([" + json.dumps(worker_src) + "], {type: 'text/javascript'})));\n"
        "</script>\n")
html = read("index.html").replace("<script>\nconst $ = id", boot + "<script>\nconst $ = id", 1)
assert "QD_WORKER = ()" in html
os.makedirs(os.path.join(root, "dist"), exist_ok=True)
out = os.path.normpath(os.path.join(root, "dist", "quickdraw.html"))
open(out, "w", encoding="utf-8").write(html)
print(out, f"{os.path.getsize(out)/1e6:.1f} MB")
