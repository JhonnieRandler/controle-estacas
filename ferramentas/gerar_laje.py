"""Contorno da laje por segmento e área do cais existente, para a planta das estacas (js/dados/fundo.js: laje e cais).

O contorno é o das peças pré-moldadas (premoldados/js/dados/planta.js). No lado da margem ele vai até a linha interna do
enrocamento, para cobrir os blocos das estacas raiz, que ficam fora da laje.
Uso: python ferramentas/gerar_laje.py   (de novo quando a planta de pré-moldados mudar). Precisa de shapely.
"""
import json, math, os, re
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

AQUI = os.path.dirname(os.path.abspath(__file__))
FUNDO = os.path.join(AQUI, "..", "js", "dados", "fundo.js")
ler = lambda f: open(f, encoding="utf-8", newline="").read()
t = ler(os.path.join(AQUI, "..", "..", "premoldados", "js", "dados", "planta.js"))
P = json.loads(t[t.index("window.PLANTA = ") + 16:].strip().rstrip(";"))
fundo = ler(FUNDO)
E0, N0 = (float(re.search(k + r": (\d+)", fundo)[1]) for k in ("E0", "N0"))
c, s = math.cos(P["ang"]), math.sin(P["ang"])


def rel(x, y):
    """planta de pré-moldados (m) -> UTM relativo a E0/N0, com 2 casas"""
    return round(x * c + y * s + P["origem"][0] - E0, 2), round(x * s - y * c + P["origem"][1] - N0, 2)


# as folgas entre peças fecham com 30 cm; sobra só o contorno de fora
u = unary_union([Polygon(p["pts"]).buffer(0) for p in P["pecas"] + P["moldado"]]).buffer(.3, join_style=2).buffer(-.3, join_style=2)
laje = Polygon(max(getattr(u, "geoms", [u]), key=lambda g: g.area).exterior).simplify(.3)
# linha interna da margem, no fundo: dois pontos dela na planta; topo na borda do cais e base na da laje
margem = lambda y: -8.16 + (y - 6.25) * (24.27 + 8.16) / (84.73 - 6.25)
topo, base = 6.82, laje.bounds[3]
laje = laje.union(Polygon([(margem(topo), topo), (5, topo), (25, base), (margem(base), base)])).simplify(.05)
# divisas: juntas entre as peças de cada segmento, menos a do 01A/01B, que cai em cima das estacas do eixo 3 e vai para o
# meio do vão entre os eixos 2 e 3; a da expansão (04) passa entre os blocos B6 e B7 e sai na quina da laje
exp = Polygon([(-20, 45.18), (margem(45.18), 45.18), (96.43, 44.67), (96.43, 80), (-20, 80)])
X = {"01A": (-20, 25.65), "01B": (25.65, 204.1), "02": (204.1, 396.7), "03": (396.7, 460)}
seg = {k: laje.difference(exp).intersection(box(a, -20, b, 80)) for k, (a, b) in X.items()}
seg["04"] = laje.intersection(exp)
seg = {k: max(getattr(g, "geoms", [g]), key=lambda q: q.area) for k, g in seg.items()}
cais = unary_union([Polygon(r).buffer(0) for r in P["existente"]]).difference(laje)
aneis = lambda g: [list(q.exterior.coords)[:-1] for q in getattr(g, "geoms", [g]) if q.area > 1]
d = "".join("M" + "L".join("%g %g" % rel(*q) for q in r) + "z" for r in aneis(cais))
novo = ('\n  // gerados por ferramentas/gerar_laje.py: área do cais existente e contorno da laje por segmento (com a faixa dos blocos na margem)\n  cais: "'
        + d + '",\n  laje: ' + json.dumps({k: list(dict.fromkeys(rel(*q) for q in g.exterior.coords)) for k, g in seg.items()}) + "};\n")
i = fundo.find("\n  // área do cais existente"); i = i if i >= 0 else fundo.find("\n  // gerados por"); i = i if i >= 0 else fundo.rindex("}")
corpo = fundo[:i].rstrip().rstrip(",")
open(FUNDO, "w", encoding="utf-8", newline="").write(corpo + "," + novo)
print({k: (round(g.area), len(g.exterior.coords) - 1) for k, g in seg.items()}, "cais", round(cais.area), "m²")
