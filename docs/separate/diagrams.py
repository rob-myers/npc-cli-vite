"""Writes the separate diagrams, seen from above at 100px a metre, and its response flow, to the folder it is run from."""
import sys
from html import escape
from pathlib import Path

BG, TEXT, MUTED, DIM = "#1b1d22", "#e6e6e6", "#9aa0a6", "#7a8290"
BLUE, GREEN, AMBER, RED, PURPLE, GREY = "#39f", "#3c6", "#f90", "#f33", "#a5f", "#8a8f98"
W = 760
R = 20  # a body's radius, 0.2m


def svg(name, title, height, body, legend):
    y = height
    rows = []
    for color, line in legend:
        rows.append(f'<circle cx="34" cy="{y - 5}" r="6" fill="{color}"/>')
        rows.append(f'<text x="48" y="{y}" fill="{TEXT}">{escape(line)}</text>')
        y += 22
    total = y + 4
    markers = "".join(
        f'<marker id="{k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" '
        f'orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{c}"/></marker>'
        for k, c in [("blue", BLUE), ("green", GREEN), ("amber", AMBER), ("dim", MUTED), ("white", TEXT), ("grey", GREY)]
    )
    out = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {total}" width="{W}" height="{total}" '
        f"font-family=\"system-ui, -apple-system, 'Segoe UI', sans-serif\" font-size=\"13\">\n"
        f"<defs>{markers}</defs>\n"
        f'<rect width="{W}" height="{total}" rx="10" fill="{BG}"/>\n'
        f'<text x="24" y="30" fill="{TEXT}" font-size="15" font-weight="600">{escape(title)}</text>\n'
        + "\n".join(body + scale(40, 70) + rows)
        + "\n</svg>\n"
    )
    open(f"{name}.svg", "w").write(out)


def scale(x, y):
    return [
        f'<line x1="{x}" y1="{y}" x2="{x + 100}" y2="{y}" stroke="{MUTED}" stroke-width="2"/>',
        f'<line x1="{x}" y1="{y - 6}" x2="{x}" y2="{y + 6}" stroke="{MUTED}" stroke-width="2"/>',
        f'<line x1="{x + 100}" y1="{y - 6}" x2="{x + 100}" y2="{y + 6}" stroke="{MUTED}" stroke-width="2"/>',
        f'<text x="{x + 50}" y="{y - 10}" fill="{MUTED}" text-anchor="middle">1m</text>',
    ]


def npc(x, y, label, color):
    return [
        f'<circle cx="{x}" cy="{y}" r="{R}" fill="{color}"/>',
        f'<text x="{x}" y="{y + 5}" fill="#10131a" font-weight="700" text-anchor="middle">{label}</text>',
    ]


def text(x, y, s, color=MUTED, anchor="start"):
    return [f'<text x="{x}" y="{y}" fill="{color}" text-anchor="{anchor}">{escape(s)}</text>']


def arrow(points, color, marker, width=2, dash=None):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    pts = " ".join(f"{x},{y}" for x, y in points)
    return [f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="{width}"{d} marker-end="url(#{marker})"/>']


def wants(x, y, dx, dy):
    """A dashed arrow up to their body from behind, the way they want to go."""
    n = (dx * dx + dy * dy) ** 0.5
    dx, dy = dx / n, dy / n
    return arrow([(x - dx * 70, y - dy * 70), (x - dx * 24, y - dy * 24)], TEXT, "white", 2, "5 4")


def ring(x, y, r, color, width=2.5):
    return [f'<circle cx="{x}" cy="{y}" r="{r}" fill="none" stroke="{color}" stroke-width="{width}"/>']


def sofa(x, y, w, h):
    return [
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="#2b3038" stroke="#3a404a"/>',
        *text(x + w / 2, y + h / 2 + 5, "sofa", DIM, "middle"),
    ]


svg(
    "head-on",
    "head-on: two walkers about to meet, coming at each other",
    470,
    [
        *sofa(320, 170, 140, 130),
        *arrow([(280, 290), (300, 148), (620, 148)], BLUE, "blue", 3),
        *arrow([(500, 290), (480, 122), (160, 122)], GREEN, "green", 3),
        *[f'<circle cx="{x}" cy="{y}" r="4" fill="{c}"/>' for x, y, c in [(300, 148, BLUE), (480, 122, GREEN)]],
        *text(232, 170, "corner", BLUE),
        *text(492, 170, "corner", GREEN),
        *ring(390, 135, 35, AMBER),
        *text(390, 92, "nearest, 0.6s on", AMBER, "middle"),
        *npc(280, 290, "A", BLUE),
        *npc(500, 290, "B", GREEN),
        *text(280, 334, "A yields: further to go", MUTED, "middle"),
        *[f'<line x1="300" y1="380" x2="480" y2="380" stroke="{MUTED}" marker-start="url(#dim)" marker-end="url(#dim)"/>'],
        *text(390, 400, "within 2.5m of each other (range)", MUTED, "middle"),
    ],
    [
        (BLUE, "Each one's route: where they stand, then their corners, walked on at their speed"),
        (AMBER, "Where they come nearest within 2s. Inside the ring, they would touch"),
        (AMBER, "Head-on: nearest later than now, bodies under 0.3m apart, going over 120° apart"),
    ],
)

svg(
    "too-close",
    "too close: a follower less than 1m behind a leader going their way",
    430,
    [
        f'<polyline points="160,220 560,220 640,140" fill="none" stroke="{BLUE}" stroke-opacity="0.13" '
        f'stroke-width="140" stroke-linecap="round" stroke-linejoin="round"/>',
        *arrow([(160, 220), (560, 220), (640, 140)], BLUE, "blue", 2.5),
        *text(560, 310, "F's route ± both radii + 0.3m", BLUE, "end"),
        *arrow([(160, 220), (268, 228)], AMBER, "amber", 2.5, "8 6"),
        *npc(160, 220, "F", BLUE),
        *npc(290, 230, "L", GREEN),
        *arrow([(312, 230), (372, 230)], GREEN, "green", 2.5),
        *[f'<line x1="182" y1="262" x2="268" y2="262" stroke="{MUTED}" marker-start="url(#dim)" marker-end="url(#dim)"/>'],
        *text(225, 282, "gap 0.9m", MUTED, "middle"),
        *npc(470, 205, "P", GREY),
        *arrow([(448, 205), (400, 205)], GREY, "grey", 2.5),
        *text(470, 175, "the other way", GREY, "middle"),
        *npc(300, 360, "Q", GREY),
        *text(330, 365, "off the route", GREY),
    ],
    [
        (AMBER, "The arrow, follower to leader: L is on F's route ahead, going within 60° of its way, under 1m off F"),
        (GREY, "P is on F's route but coming at them: a head-on, if anything. Q is off it"),
        (BLUE, "Each follower has one leader at most: the nearest"),
    ],
)

svg(
    "jam",
    "jam: two walkers touching, each still steering into the other",
    400,
    [
        *ring(362.5, 210, 35, RED),
        *wants(340, 210, 1, -0.2),
        *wants(385, 210, -1, 0.2),
        *npc(340, 210, "A", BLUE),
        *npc(385, 210, "B", GREEN),
        *arrow([(340, 238), (340, 290)], GREY, "grey", 2),
        *arrow([(385, 238), (385, 290)], GREY, "grey", 2),
        *text(362.5, 160, "jam", RED, "middle"),
        *text(362.5, 316, "sliding along together", GREY, "middle"),
        *wants(570, 210, 0.45, -0.9),
        *wants(615, 210, -0.45, 0.9),
        *npc(570, 210, "C", BLUE),
        *npc(615, 210, "D", GREEN),
        *text(592.5, 316, "touching, passing: no jam", GREY, "middle"),
    ],
    [
        (TEXT, "Dashed, behind each: the way they want to go (desired velocity), before the crowd pushes them"),
        (RED, "Jam: centres within both radii + 0.1m, each wanting to go within 60° of the other"),
        (GREY, "Solid: where the crowd moves them. A brush shows a moment, a long one is trouble"),
    ],
)

busy = [(250, 230), (370, 200), (480, 250), (400, 330)]
mx, my = sum(x for x, _ in busy) / 4, sum(y for _, y in busy) / 4
svg(
    "busy",
    "busy: three or more walkers, each within 1.5m of another",
    480,
    [
        *ring(mx, my, 150, PURPLE),
        *[f'<line x1="{a[0]}" y1="{a[1]}" x2="{b[0]}" y2="{b[1]}" stroke="{MUTED}" stroke-dasharray="4 4"/>'
          for a, b in [(busy[0], busy[1]), (busy[1], busy[2]), (busy[2], busy[3])]],
        *text(300, 200, "≤ 1.5m"),
        *[part for i, (x, y) in enumerate(busy) for part in npc(x, y, f"{i + 1}", PURPLE)],
        *npc(680, 200, "5", GREY),
        *text(680, 240, "over 1.5m from all", GREY, "middle"),
        *text(mx, my + 172, "ring: 1.5m round their mean", PURPLE, "middle"),
    ],
    [
        (PURPLE, "1 to 4 chain: each within 1.5m of another, centre to centre, so one cluster"),
        (GREY, "5 is over 1.5m from all of them, so it is not in it"),
    ],
)


# The head-on response as a flow, drawn by sidestep's `flow`, so it looks like sidestep's
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "sidestep"))
from diagrams import flow  # noqa: E402  sidestep's, first on the path

flow(
    "headon-response",
    "a head-on: how separate responds, each look (act, redirectHeadOns, endPause)",
    [
        {"title": "head-on seen", "style": "blue",
         "lines": ["their legs come within both radii and margin, within", "lookSecs, headings over 120° apart (facing)"]},
        {"title": "redirect: one about to stop?", "lines": ["redirect is corner, one's route left under stillWithin,",
                                                          "the other not by wasd, meeting at least soonest off"],
         "fail": ("no: on to the act", "yellow")},
        {"title": "redirect: a clear corner?", "lines": ["cornerPast within detour, the rest of the route clear,",
                                                       "then the fast worker's detour op. Found: they bend, done"],
         "fail": ("refused: on to the act", "yellow")},
        {"title": "act: yield?", "lines": ["act is yield. who yields: further, closer or key.", "Never a wasd walker, nor to one about to stop"],
         "fail": ("none: nothing", "yellow")},
        {"title": "within?", "lines": ["the meeting is within `within` (1s), and this pair", "was not yielded within twice maxSecs"],
         "fail": ("not yet: next look", "yellow")},
        {"title": "pause", "lines": ["w.e.pauseMove: idle, their move still pending,", "their route, pace and destination kept"]},
        {"title": "step aside", "lines": ["step now: once the other's corners reach them, else", "near: sidestep's own timing. side: own or any"],
         "fail": ("refused: retried each look", "yellow")},
        {"title": "route refreshed", "lines": ["stepped off where their route began: the fast", "worker's corners op, a bounded search to Paused.dst"]},
        {"title": "walk on", "style": "green",
         "lines": ["once walking on would meet no walker (slack), or", "after maxSecs unless a meeting is within `within`"]},
    ],
    notes=[
        "back: home first shoves them back to where they paused, then walks them on (w.e.resumeMove, retried whilst refused).",
        "Paused, they are no walker, so separate keeps them itself (s.paused). separate off walks on whoever it paused.",
        "--debug says each: head-on rob/kate, rob bends past kate, rob yields to kate, rob walks on, clear.",
    ],
    brackets=[(1, 2, "redirect"), (3, 8, "yield")],
)
