"""Bundle web/ into one HTML file that works offline by double-click:  python tools/build_single.py -> dist/quickdraw.html"""
import base64, json
from pathlib import Path

root = Path(__file__).resolve().parent.parent
web = root / "web"

worker = f"self.QD_META = {(web / 'model/meta.json').read_text()};\n" \
         f"self.QD_W = '{base64.b64encode((web / 'model/weights.bin').read_bytes()).decode()}';\n" \
         + (web / "model.js").read_text()
inline = f"window.QD = {{ emoji: {(web / 'emoji.json').read_text()}, " \
         f"worker: () => new Worker(URL.createObjectURL(new Blob([{json.dumps(worker)}]))) }};\n" \
         + (web / "app.js").read_text()

page = (web / "index.html").read_text()
tag = '<script src="app.js"></script>'
assert tag in page
out = root / "dist/quickdraw.html"
out.parent.mkdir(exist_ok=True)
out.write_text(page.replace(tag, f"<script>\n{inline}</script>"))
print(out, f"{out.stat().st_size / 1e6:.1f} MB")
