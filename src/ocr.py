"""'Snap the monitor': read vital signs from a photo of a bedside monitor with Tesseract OCR.

Needs the Tesseract program (macOS: brew install tesseract). The nurse always checks the values before saving.
"""
import io
import re
import shutil
import subprocess
import tempfile

from PIL import Image, ImageOps

LABELS = {
    "hr": re.compile(r"^(HR|PR|PULSE)$", re.I),
    "spo2": re.compile(r"^(SPO2|SP02|SPO₂|SAT)$", re.I),
    "sbp": re.compile(r"^(NIBP|BP|ABP|NBP)$", re.I),
    "rr": re.compile(r"^(RR|RESP|AWRR)$", re.I),
    "temp": re.compile(r"^(TEMP|T1|T)$", re.I),
}
UNITS = {  # unit words sit top-right of a tile: the value is below-left of them
    "hr": re.compile(r"^(bpm|/min\(HR\))$", re.I),
    "spo2": re.compile(r"^%$"),
    "sbp": re.compile(r"^mmHg$", re.I),
    "rr": re.compile(r"^(/min|rpm|br/min)$", re.I),
    "temp": re.compile(r"^(°?C|°)$", re.I),
}
RANGES = {"hr": (20, 250), "spo2": (50, 100), "sbp": (40, 260), "rr": (4, 60), "temp": (30.0, 43.0)}
NUM = re.compile(r"^(\d{1,3}(?:[.,]\d)?)(?:/(\d{1,3}))?$")


def available() -> bool:
    return shutil.which("tesseract") is not None


def _words(img: Image.Image):
    """Run Tesseract and return words with their bounding boxes."""
    g = ImageOps.grayscale(img)
    if sum(g.resize((1, 1)).getdata()) < 128:  # dark monitor screen -> invert to dark text on light
        g = ImageOps.invert(g)
    scale = max(1, 1600 // max(g.size))
    if scale > 1:
        g = g.resize((g.width * scale, g.height * scale))
    with tempfile.NamedTemporaryFile(suffix=".png") as f:
        g.save(f.name)
        out = subprocess.run(["tesseract", f.name, "-", "--psm", "11", "tsv"], capture_output=True, text=True, timeout=30).stdout
    words = []
    for line in out.splitlines()[1:]:
        p = line.split("\t")
        if len(p) == 12 and p[11].strip() and float(p[10]) > 0:
            words.append({"text": p[11].strip(), "x": int(p[6]), "y": int(p[7]), "w": int(p[8]), "h": int(p[9])})
    return words


def read_vitals(image_bytes: bytes) -> dict:
    img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    words = _words(img)
    labels = [(k, w) for w in words for k, rx in LABELS.items() if rx.match(w["text"])]
    numbers = [(m, w) for w in words if (m := NUM.match(w["text"].replace("O", "0")))]
    units = [(k, w) for w in words for k, rx in UNITS.items() if rx.match(w["text"])]
    found, used = {}, set()

    def pick(key, cond):
        best = None
        for i, (m, w) in enumerate(numbers):
            if i in used or not cond(w):
                continue
            val = float(m.group(1).replace(",", "."))
            lo, hi = RANGES[key]
            if not lo <= val <= hi:
                continue
            if best is None or cond(w) < best[0]:
                best = (cond(w), i, val)
        if best:
            found[key] = best[2]
            used.add(best[1])

    for key, lab in labels:  # 1) number below a label such as "HR"
        if key not in found:
            pick(key, lambda w, lab=lab: (w["y"] - lab["y"]) + abs(w["x"] - lab["x"]) * 0.5 + 1
                 if 0 <= w["y"] - lab["y"] <= lab["h"] * 6 and -lab["w"] <= w["x"] - lab["x"] <= lab["w"] * 6 else 0)
    for key, u in units:  # 2) number below-left of a unit such as "bpm"
        if key not in found:
            pick(key, lambda w, u=u: (u["x"] - w["x"]) + 1
                 if w["y"] + w["h"] / 2 > u["y"] + u["h"] / 2 and 0 <= u["x"] - w["x"] <= 480
                 and w["y"] - u["y"] <= u["h"] * 6 else 0)
    return {"vitals": found, "words_read": len(words),
            "missing": [k for k in RANGES if k not in found]}
