"""Runs the real dagpipy 1.1.1 package against the API. Usage: python py_dagpipy.py <key file>"""
import os, sys
from dagpipy import client
from dagpipy.client import Client
from dagpipy.enums import ImageOptions, Games
client.URL = client.URL.replace("https://api.dagpi.xyz", os.environ.get("DAGPI_BASE", "https://api.dagpi.xyz"))
key = open(sys.argv[1]).read().strip() if len(sys.argv) > 1 else "any-old-token"
c, bad, ok = Client(key), [], 0
P, Q = "https://cdn.discordapp.com/embed/avatars/0.png", "https://cdn.discordapp.com/embed/avatars/3.png"
RETIRED = {"hitler", "communism", "obama", "whyareyougay", "5g1g", "elmo", "tweet", "yt", "discord"}
X = dict(url2=Q, text="hello", username="pi", top_text="a", bottom_text="b", flag="gay")
for o in ImageOptions:
    n = str(o).strip("/")
    try:
        b = c.get_image(o, P, **({k: v for k, v in X.items()} if n in RETIRED | {"slap", "retromeme", "modernmeme", "motiv", "captcha", "thoughtimage", "pride"} else {})).read()
        good = b[:4] in (b"\x89PNG", b"GIF8")
        if n in RETIRED or not good: bad.append((n, b[:60]))
        else: ok += 1
    except Exception as e:
        if n in RETIRED: ok += 1
        else: bad.append((n, type(e).__name__, str(e)[:100]))
for g in Games:
    n = str(g)
    try: r = c.get_game(g); ok += 1 if n not in ("logo", "waifu", "headline") else 0; bad += [(n, "should be refused")] if n in ("logo", "waifu", "headline") else []
    except Exception as e:
        if n in ("logo", "waifu", "headline"): ok += 1
        else: bad.append((n, type(e).__name__, str(e)[:100]))
print("dagpipy", len(list(ImageOptions)), "images", len(list(Games)), "games, ok", ok, "| failed", bad); sys.exit(bool(bad))
