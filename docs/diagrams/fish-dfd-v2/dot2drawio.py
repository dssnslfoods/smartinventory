import json, subprocess, sys, html, uuid
FONT, WIDEN = "Tahoma", 1.12
def lab(raw):
    t = raw.replace("\\l", "\n").replace("\\r", "\n").replace("\\n", "\n").rstrip("\n")
    return "<br>".join(html.escape(x) for x in t.split("\n"))
def node_style(o):
    st = o.get("style", "")
    s = (f"whiteSpace=wrap;html=1;fontFamily={FONT};fontSize=13;fontColor={o.get('fontcolor', '#1F2A30')};"
         f"fillColor={o.get('fillcolor', '#FFFFFF')};strokeColor={o.get('color', '#333333')};strokeWidth={o.get('penwidth', '1')};")
    s += "rounded=1;arcSize=25;" if "rounded" in st else "rounded=0;"
    return s + ("dashed=1;dashPattern=6 4;" if "dashed" in st else "")
def node_value(o):
    raw = o.get("label", o["name"])
    if o.get("shape") == "record" and raw.startswith("{"):
        code, text = raw.strip("{}").split("|", 1)
        return f'<b>{html.escape(code)}</b><hr style="border:none;border-top:1px solid {o.get("color")};margin:3px -4px;">{lab(text)}'
    return lab(o["name"] if raw == "\\N" else raw)
def mid(p0, p1, p2, p3):
    return tuple(0.125*a + 0.375*b + 0.375*c + 0.125*d for a, b, c, d in zip(p0, p1, p2, p3))
def page(name, dot):
    g = json.loads(subprocess.run(["dot", "-Tjson", dot], capture_output=True, text=True, check=True).stdout)
    W, H = map(float, g["bb"].split(",")[2:])
    fy = lambda y: H - y
    q = lambda s: html.escape(s, quote=True)
    cells, ids = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'], {}
    if g.get("label"):
        ly = float(g["lp"].split(",")[1])
        cells.append(f'<mxCell id="title" value="{q(lab(g["label"]))}" style="text;html=1;fillColor=none;strokeColor=none;fontColor=#1F2A30;align=center;fontFamily={FONT};fontSize=20;fontStyle=1;" vertex="1" parent="1"><mxGeometry x="0" y="{fy(ly)-15:.1f}" width="{W:.1f}" height="30" as="geometry"/></mxCell>')
    for o in g.get("objects", []):
        if "pos" not in o: continue
        cx, cy = map(float, o["pos"].split(",")); w = float(o["width"])*72*WIDEN; h = float(o["height"])*72
        cid = ids[o["_gvid"]] = f"n{o['_gvid']}"
        cells.append(f'<mxCell id="{cid}" value="{q(node_value(o))}" style="{node_style(o)}" vertex="1" parent="1"><mxGeometry x="{cx-w/2:.1f}" y="{fy(cy)-h/2:.1f}" width="{w:.1f}" height="{h:.1f}" as="geometry"/></mxCell>')
    for i, e in enumerate(g.get("edges", [])):
        pts = [(float(x), fy(float(y))) for x, y in (t.split(",") for t in e["pos"].split() if not t.startswith(("e,", "s,")))]
        wps = [mid(*pts[k:k+4]) for k in range(0, len(pts)-3, 3)]
        wps = "" if len(wps) < 2 else '<Array as="points">' + "".join(f'<mxPoint x="{x:.1f}" y="{y:.1f}"/>' for x, y in wps) + "</Array>"
        st = f"edgeStyle=none;curved=1;html=1;endArrow=block;endFill=1;endSize=6;strokeColor={e.get('color', '#555555')};fontFamily={FONT};fontSize=11;fontColor=#333333;labelBackgroundColor=#FFFFFF;"
        cells.append(f'<mxCell id="e{i}" value="{q(lab(e.get("label", "")))}" style="{st}" edge="1" parent="1" source="{ids[e["tail"]]}" target="{ids[e["head"]]}"><mxGeometry relative="1" as="geometry">{wps}</mxGeometry></mxCell>')
    return f'<diagram name="{q(name)}" id="{uuid.uuid4().hex[:20]}"><mxGraphModel grid="1" gridSize="10" guides="1" connect="1" arrows="1" page="0"><root>{"".join(cells)}</root></mxGraphModel></diagram>'
out, specs = sys.argv[1], sys.argv[2:]
open(out, "w", encoding="utf-8").write('<mxfile host="app.diagrams.net">' + "".join(page(*s.split("=", 1)) for s in specs) + "</mxfile>")
