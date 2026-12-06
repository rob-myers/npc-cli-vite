"""Writes the combat diagrams as SVGs, styled as docs/camera's. Run from this folder."""
from html import escape

BG, BOX, EDGE, TEXT, MUTED = "#1b1d22", "#262a31", "#3a404a", "#e6e6e6", "#9aa0a6"
BLUE, GREEN, AMBER, RED, GREY = "#5aa0f0", "#4ec98a", "#e0b050", "#e06c6c", "#7a8290"
W = 760
FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif"
MARKERS = "".join(
    f'<marker id="{k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" '
    f'orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{c}"/></marker>'
    for k, c in [("down", GREY), ("blue", BLUE), ("green", GREEN), ("amber", AMBER), ("red", RED), ("muted", MUTED)]
)
#: Each clip a phaser draws in to: its colour, its fill and what it looks like
CLIPS = {
    "flip": (AMBER, "#3a3220", "phaser_aim_avoid: the gun up by the shoulder, its muzzle skywards"),
    "tuck": (BLUE, "#1f2d42", "phaser_aim_tuck: tight at the waist, muzzle ahead, body bladed, left hand on it"),
    "hip": (GREEN, "#1f3a2c", "phaser_aim_draw_in: as far as needed, at most to the hip (arm back 45°, torso 20°). Still fires"),
}


def write(name, title, height, body):
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {height}" width="{W}" height="{height}" '
        f'font-family="{FONT}" font-size="13">\n<defs>{MARKERS}</defs>\n'
        f'<rect width="{W}" height="{height}" rx="10" fill="{BG}"/>\n'
        f'<text x="24" y="32" fill="{TEXT}" font-size="15" font-weight="600">{escape(title)}</text>\n'
        + "\n".join(body)
        + "\n</svg>\n"
    )
    open(f"{name}.svg", "w").write(svg)


def text(x, y, s, fill=TEXT, size=13, anchor="start", weight=None):
    w = f' font-weight="{weight}"' if weight else ""
    return f'<text x="{x}" y="{y}" fill="{fill}" font-size="{size}" text-anchor="{anchor}"{w}>{escape(s)}</text>'


def line(x1, y1, x2, y2, stroke=GREY, width=1.5, marker=None, dash=None, cap=None, opacity=None):
    m = f' marker-end="url(#{marker})"' if marker else ""
    d = f' stroke-dasharray="{dash}"' if dash else ""
    c = f' stroke-linecap="{cap}"' if cap else ""
    o = f' opacity="{opacity}"' if opacity else ""
    return f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{stroke}" stroke-width="{width}"{m}{d}{c}{o}/>'


def circle(x, y, r, fill="none", stroke=None, opacity=None, dash=None):
    s = f' stroke="{stroke}" stroke-width="1.5"' if stroke else ""
    o = f' opacity="{opacity}"' if opacity else ""
    d = f' stroke-dasharray="{dash}"' if dash else ""
    return f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" fill="{fill}"{s}{o}{d}/>'


def rect(x, y, w, h, fill, stroke=None, rx=6, opacity=None):
    s = f' stroke="{stroke}"' if stroke else ""
    o = f' opacity="{opacity}"' if opacity else ""
    return f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" fill="{fill}"{s}{o}/>'


def band(x1, y1, x2, y2, half, fill, opacity=0.25):
    """A segment widened by `half` px either side, rounded at its ends"""
    return line(x1, y1, x2, y2, fill, 2 * half, cap="round", opacity=opacity)


# 1. which clip a phaser draws in to
rows = [
    ("raised: a wall or door", None),
    ("  muzzleAvoid flip, the default", ["flip", "flip", "flip"]),
    ("  muzzleAvoid tuck", ["hip", "hip", "hip"]),
    ("raised: an obstacle, shield, or a target unseen", None),
    ("  muzzleAvoid flip, the default", ["flip", "flip", "flip"]),
    ("  muzzleAvoid tuck", ["tuck", "tuck", "flip"]),
    ("raised: someone close", None),
    ("  muzzleAvoid flip, the default", ["flip", "flip", "flip"]),
    ("  muzzleAvoid tuck", ["hip", "hip", "hip"]),
    ("  tuck, yet the hip line meets them", ["flip", "flip", "flip"]),
    ("lowered: crouched, running, rising, or", None),
    ("  swinging past an obstacle stood", ["flip", "flip", "flip"]),
]
cols, CW, x0, y = [330, 470, 610], 120, 24, 70
body = [text(c + CW / 2, y, h, MUTED, 12, "middle", "600") for c, h in zip(cols, ["stood", "half crouch", "full crouch"])]
y += 14
for label, cells in rows:
    if cells is None:
        y += 8
        body.append(text(x0, y + 18, label, TEXT, 13, weight="600"))
        y += 26
        continue
    body.append(text(x0 + 12, y + 18, label.strip(), MUTED, 12))
    for c, kind in zip(cols, cells):
        stroke, fill, _ = CLIPS[kind]
        body.append(rect(c, y + 2, CW - 8, 24, fill, stroke, 5))
        body.append(text(c + (CW - 8) / 2, y + 19, kind, stroke, 12, "middle", "600"))
    y += 30
y += 14
body.append(line(x0, y, W - 24, y, EDGE, 1))
y += 22
for kind, (stroke, fill, what) in CLIPS.items():
    body.append(rect(x0, y - 15, 52, 22, fill, stroke, 5))
    body.append(text(x0 + 26, y + 1, kind, stroke, 12, "middle", "600"))
    body.append(text(x0 + 66, y + 1, what, TEXT, 12))
    y += 28
body.append(text(x0, y + 4, "Only flip and tuck are drawn in: no shot leaves them. Lowered and at rest, no clip plays.", MUTED, 12))
body.append(text(x0, y + 20, "jsh point draws in to its own clip, point_avoid, whatever the skin.", MUTED, 12))
write("which-clip", "which clip a phaser draws in to, by the skin's muzzleAvoid", y + 36, body)

# 2. what draws an arm in, from above
S = 200  # px per metre
body = []
# left: a raised phaser
hx, hy = 90, 440
px = lambda right, ahead: (hx + right * S, hy - ahead * S)  # noqa: E731
body.append(text(24, 62, "a raised phaser, stood", TEXT, 13, weight="600"))
body.append(circle(hx, hy, 0.2 * S, "#2a2f38", EDGE))
body.append(line(hx, hy, hx, hy - 0.3 * S, MUTED, 1.5, "muted"))
body.append(text(hx, hy + 0.2 * S + 16, "holder", MUTED, 12, "middle"))
g1, g2 = px(0.19, 0.32), px(0.19, 0.75)
body.append(band(*g1, *g2, 0.1 * S, AMBER, 0.22))
body.append(line(*g1, *g2, AMBER, 4, cap="round"))
body.append(text(g1[0] + 26, g1[1] - 34, "gun: 0.32m to 0.75m ahead,", AMBER, 12))
body.append(text(g1[0] + 26, g1[1] - 18, "0.19m right", AMBER, 12))
h1, h2 = px(0.19, 0), px(0.19, 0.3)
body.append(line(*h1, *h2, GREEN, 3, dash="5 4", cap="round"))
body.append(text(h1[0] + 26, h1[1] - 22, "hip line: 0m to 0.3m", GREEN, 12))
# a still body: its shoulders' line
sx, sy = px(0.05, 1.2)
body.append(band(sx - 0.2 * S, sy, sx + 0.2 * S, sy, 0.1 * S, BLUE, 0.25))
body.append(line(sx - 0.2 * S, sy, sx + 0.2 * S, sy, BLUE, 4, cap="round"))
body.append(text(24, sy - 56, "stood still: their shoulders' line,", BLUE, 12))
body.append(text(24, sy - 40, "torsoDepth 0.1m deep,", BLUE, 12))
body.append(text(24, sy - 24, "kept gunWidth 0.04m off", BLUE, 12))
# a moving body: a disc, tested along its path towards the gun
mx, my = px(0.95, 1.25)
r = (0.15 + 0.2) * S
body.append(circle(mx, my, r, RED, None, 0.1))
body.append(circle(mx, my, r, "none", RED, None, "4 3"))
dx, dy = g2[0] - mx, g2[1] - my
k = (0.1 * S) / (dx * dx + dy * dy) ** 0.5
path = [(mx + i * dx * k, my + i * dy * k) for i in range(6)]
body.append(line(*path[0], *path[-1], RED, 1.5, "red", dash="3 3"))
for i, (x, y) in enumerate(path):
    body.append(circle(x, y, 3.5, RED if i == 0 else "none", RED))
body.append(text(mx - r + 20, my + r + 18, "moving or turning: a disc,", RED, 12))
body.append(text(mx - r + 20, my + r + 34, "bodyRadius + shoulder spread,", RED, 12))
body.append(text(mx - r + 20, my + r + 50, "kept armWidth 0.1m off (band),", RED, 12))
body.append(text(mx - r + 20, my + r + 66, "tested along its path to them", RED, 12))
body.append(text(24, 524, "Anyone further than the gun's reach plus their own", MUTED, 12))
body.append(text(24, 540, "is skipped by |dx| and |dz| first: no bones are read.", MUTED, 12))
# right: a pointing arm
body.append(line(392, 52, 392, 548, EDGE, 1))
ax, ay = 470, 440
body.append(text(408, 62, "a pointing arm (jsh point)", TEXT, 13, weight="600"))
body.append(circle(ax, ay, 0.2 * S, "#2a2f38", EDGE))
shoulder = (ax + 0.13 * S, ay - 0.1 * S)
fist = (shoulder[0], shoulder[1] - 0.6 * S)
tip = (shoulder[0], fist[1] - 0.18 * S)
body.append(band(*shoulder, *tip, 0.3 * S, BLUE, 0.12))
body.append(line(*shoulder, *fist, BLUE, 4, cap="round"))
body.append(line(*fist, *tip, BLUE, 3, dash="5 4", cap="round"))
body.append(circle(*shoulder, 4, BLUE))
lx = shoulder[0] + 0.3 * S + 10
body.append(text(lx, shoulder[1] + 4, "shoulder bone, as drawn", BLUE, 12))
body.append(text(lx, (shoulder[1] + fist[1]) / 2, "reach 0.6m", BLUE, 12))
body.append(text(lx, tip[1] + 4, "+ gunNear 0.18m,", BLUE, 12))
body.append(text(lx, tip[1] + 20, "holding a gun", BLUE, 12))
body.append(text(shoulder[0], tip[1] - 0.3 * S - 12, "within bodyNear 0.3m: drawn in", BLUE, 12, "middle"))
# someone crouched ahead: their middle out of the band, their head in it
cx, cy = shoulder[0] - 0.38 * S, fist[1] + 0.25 * S
hd = (cx + 0.25 * S, cy - 0.05 * S)
body.append(circle(cx, cy, 6, MUTED))
body.append(line(cx, cy, *hd, MUTED, 1.5, dash="3 3"))
body.append(circle(*hd, 7, RED))
body.append(text(cx, cy + 22, "a crouched npc's middle", MUTED, 12, "middle"))
body.append(text(hd[0] + 12, hd[1] - 12, "their head, leant out", RED, 12))
body.append(text(408, 508, "Others in their room, or near a door they", MUTED, 12))
body.append(text(408, 524, "are near (atDoors), every 0.1s. A wall:", MUTED, 12))
body.append(text(408, 540, "a navmesh ray along it, wallNear 0.4m.", MUTED, 12))
write("what-meets", "what draws an arm in, from above (to scale, 1m = 200px)", 560, body)

# 3. heights, from the side: each pose's joints in metres (x ahead of the feet)
G, V = 330, 200  # ground y, px per metre
body = [line(24, G, W - 24, G, EDGE, 2)]
poses = [
    ("stood", 80, 1.18, [(0, 0), (0.02, 0.45), (0, 0.85), (0, 1.18)], (-0.08, 0)),
    ("half crouch", 320, 0.91, [(0.1, 0), (0.25, 0.35), (-0.02, 0.6), (0.12, 0.91)], (-0.2, 0)),
    ("full crouch", 550, 0.73, [(0.05, 0), (0.25, 0.32), (-0.08, 0.3), (0.04, 0.73)], (-0.12, 0)),
]
table = 0.75
for name, x, head, joints, back_foot in poses:
    gun, under = head - 0.07, head - 0.19
    pts = [(x + a * V, G - b * V) for a, b in joints]
    body.append(line(x + back_foot[0] * V, G, *pts[2], GREY, 3))
    for p, q in zip(pts, pts[1:]):
        body.append(line(*p, *q, GREY, 3))
    hx_, hy_ = pts[-1]
    body.append(circle(hx_, hy_ - 16, 16, "#2a2f38", GREY))
    body.append(circle(hx_, hy_, 4, TEXT))
    gx = hx_ + 0.12 * V
    body.append(line(gx, G - gun * V, gx + 0.5 * V, G - gun * V, AMBER, 4, cap="round"))
    body.append(line(gx, G - under * V, gx + 0.5 * V, G - under * V, AMBER, 1, dash="4 3"))
    blocks = table > under - 0.05
    col = RED if blocks else GREEN
    tx = gx + 0.15 * V
    body.append(rect(tx, G - table * V, 0.4 * V, table * V, col, None, 2, 0.16))
    body.append(line(tx, G - table * V, tx + 0.4 * V, G - table * V, col, 2))
    body.append(text(x + 20, G + 22, name, TEXT, 13, "middle", "600"))
    body.append(text(hx_ - 22, hy_ + 4, f"{head:.2f}", TEXT, 12, "end"))
    body.append(text(gx + 0.5 * V + 6, G - gun * V + 4, f"{gun:.2f}", AMBER, 12))
    body.append(text(gx + 0.5 * V + 6, G - under * V + 4, f"{under:.2f}", AMBER, 11))
    body.append(text(tx + 0.2 * V, G - 12, "blocks" if blocks else "clear", col, 12, "middle", "600"))
y = G + 50
body.append(circle(38, y - 4, 4, TEXT))
body.append(text(62, y, "The head's height.", TEXT, 12))
y += 20
body.append(line(24, y - 4, 52, y - 4, AMBER, 4, cap="round"))
body.append(text(62, y, "The raised gun, 0.07m below the head.", TEXT, 12))
y += 20
body.append(line(24, y - 4, 52, y - 4, AMBER, 1, dash="4 3"))
body.append(text(62, y, "The gun's underside. The hand and the gun's body hang 0.12m below it.", TEXT, 12))
y += 20
body.append(rect(24, y - 12, 28, 12, RED, None, 2, 0.3))
body.append(text(62, y, f"A {table}m table within reach. It blocks the gun unless its top is 0.05m below the underside.", TEXT, 12))
y += 26
for s in [
    "So this table blocks only a crouched npc's gun.",
    "The head moves to a new pose's height as the pose fades in, so a raised gun rises with the body.",
]:
    body.append(text(24, y, s, MUTED, 12))
    y += 18
write("heights", "heights, from the side (metres above the feet)", y + 8, body)

# 4. crouch states
body = []
BY, BW, BH = 160, 140, 72
boxes = {"stood": (40, "stood", "level 0"), "half": (310, "half crouch", "crouch_half, 1"), "full": (580, "full crouch", "crouch_cover, 2")}
for x, title, sub in boxes.values():
    body.append(rect(x, BY, BW, BH, BOX, EDGE, 8))
    body.append(text(x + BW / 2, BY + 31, title, TEXT, 14, "middle", "600"))
    body.append(text(x + BW / 2, BY + 51, sub, MUTED, 12, "middle"))


def arrow(x1, x2, y, label, colour, marker, below=False):
    return [line(x1, y, x2, y, colour, 1.8, marker), text((x1 + x2) / 2, y + (18 if below else -8), label, colour, 12, "middle")]


s_r, h_l, h_r, f_l = 40 + BW, 310, 310 + BW, 580
body += arrow(s_r + 4, h_l - 4, BY + 22, "c pressed", BLUE, "blue")
body += arrow(h_l - 4, s_r + 4, BY + 50, "c tapped", BLUE, "blue", True)
body += arrow(h_r + 4, f_l - 4, BY + 22, "c held", BLUE, "blue")
body += arrow(f_l - 4, h_r + 4, BY + 50, "c held", BLUE, "blue", True)
fx = f_l + BW / 2
body.append(f'<path d="M{fx},{BY + BH} C{fx},{BY + BH + 90} {40 + BW / 2},{BY + BH + 90} {40 + BW / 2},{BY + BH + 4}" '
            f'fill="none" stroke="{BLUE}" stroke-width="1.8" marker-end="url(#blue)"/>')
body.append(text(W / 2, BY + BH + 84, "c tapped", BLUE, 12, "middle"))
hc = h_l + BW / 2
body.append(f'<path d="M{hc + 20},{BY} C{hc + 40},{BY - 50} {fx - 40},{BY - 50} {fx - 20},{BY - 4}" '
            f'fill="none" stroke="{AMBER}" stroke-width="1.8" marker-end="url(#amber)"/>')
body.append(text((hc + fx) / 2, BY - 44, "someone or a wall ahead", AMBER, 12, "middle"))
body.append(f'<path d="M{fx + 20},{BY} C{fx + 20},{BY - 100} {hc - 20},{BY - 100} {hc - 20},{BY - 4}" '
            f'fill="none" stroke="{GREEN}" stroke-width="1.8" marker-end="url(#green)" stroke-dasharray="5 4"/>')
body.append(text((hc + fx) / 2, BY - 82, "clear for 1.5s", GREEN, 12, "middle"))
y = BY + BH + 124
key = [
    ("blue", BLUE, "The player's c key. Held means held until it repeats."),
    ("amber", AMBER, "Someone just in front, coming at them or walked into. Or a wall right ahead."),
    ("green", GREEN, "Nobody and no wall in front for 1.5s: they rise back to a half crouch."),
]
for name, colour, s in key:
    body.append(line(24, y - 4, 52, y - 4, colour, 2.5, dash="5 4" if name == "green" else None))
    body.append(text(62, y, s, TEXT, 12))
    y += 20
y += 6
for s in [
    "Held down by someone or a wall, c held keeps them in a full crouch.",
    "Crouched, they never run. Half crouched, they stride.",
    "Standing takes 0.18s from a half crouch, and 0.6s from a full one.",
]:
    body.append(text(24, y, s, MUTED, 12))
    y += 18
write("crouch-states", "crouching: the c key, and dropping for whoever is ahead", y + 8, body)
