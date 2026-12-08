"""Draw synthetic bedside-monitor screenshots for the "snap the monitor" demo (no real patient data).

Run:  python scripts/make_monitor_samples.py   -> web/samples/monitor_*.png
"""
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
SC = json.loads((ROOT / "web" / "scenarios.json").read_text())


def font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except OSError:
        return ImageFont.load_default(size)


def draw(bed, v, out):
    rr, hr, sbp, temp, spo2 = v[:5]
    dbp = round(sbp * 0.6)
    im = Image.new("RGB", (960, 600), (8, 10, 14))
    d = ImageDraw.Draw(im)
    d.text((24, 16), f"BED {bed}   ADULT   SYNTHETIC DEMO", font=font(26), fill=(180, 190, 200))
    tiles = [("HR", f"{hr}", "bpm", (60, 230, 90)), ("SpO2", f"{spo2}", "%", (80, 200, 255)),
             ("NIBP", f"{sbp}/{dbp}", "mmHg", (255, 255, 255)), ("RR", f"{rr}", "/min", (255, 230, 80)),
             ("TEMP", f"{temp:.1f}", "C", (255, 140, 200))]
    pos = [(24, 70), (500, 70), (24, 250), (500, 250), (24, 430)]
    for (lab, val, unit, col), (x, y) in zip(tiles, pos):
        d.rectangle([x, y, x + 440, y + 160], outline=(50, 60, 70), width=2)
        d.text((x + 16, y + 10), lab, font=font(34), fill=col)
        d.text((x + 16, y + 56), val, font=font(84), fill=col)
        d.text((x + 330, y + 18), unit, font=font(28), fill=col)
    im.save(out)


for p in SC["patients"]:
    for h, v in enumerate(p["v"]):
        if v and h in (3, 5):
            draw(p["bed"], v, ROOT / "web" / "samples" / f"monitor_{p['bed']}_{SC['hours'][h].replace(':', '')}.png")
print("done")
