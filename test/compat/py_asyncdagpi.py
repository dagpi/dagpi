"""Runs the real asyncdagpi 4.1.5 package against the API. Usage: python py_asyncdagpi.py <key file>"""
import asyncio, inspect, os, sys
from asyncdagpi import Client, ImageFeatures, errors
P = "https://cdn.discordapp.com/embed/avatars/0.png"
Q = "https://cdn.discordapp.com/embed/avatars/3.png"
RETIRED = {"communism", "hitler", "obama", "why_are_you_gay", "five_guys_one_girl", "elmo", "tweet", "youtube", "discord",
           "tv", "glitch_static"}  # the package sends both to /image/elmo/
EXTRA = {"slap": dict(url2=Q), "retro_meme": dict(top_text="old bots", bottom_text="work again"), "modern_meme": dict(text="same code, new server"),
         "motiv": dict(top_text="Patience", bottom_text="It came back"), "captcha": dict(text="dogs"), "thought_image": dict(text="hmm"), "pride": dict(flag="genderfluid"),
         "tweet": dict(text="a", username="b"), "youtube": dict(text="a", username="b"), "discord": dict(text="a", username="b", dark=True), "five_guys_one_girl": dict(url2=Q), "why_are_you_gay": dict(url2=Q)}
async def main():
    key = open(sys.argv[1]).read().strip() if len(sys.argv) > 1 else "any-old-token"
    c = Client(key); c.http.base_url = os.environ.get("DAGPI_BASE", c.http.base_url)
    names = [n for n, m in inspect.getmembers(ImageFeatures) if inspect.ismethod(m) and n not in ("from_path", "from_string")]
    sem, bad, ok, slow = asyncio.Semaphore(3), [], 0, []
    async def one(n):
        nonlocal ok
        async with sem:
            await asyncio.sleep(0.4)
            try:
                img = await c.image_process(getattr(ImageFeatures, n)(), P, **EXTRA.get(n, {}))
                if n in RETIRED: bad.append((n, "should be refused")); return
                assert img.format in ("png", "gif") and len(img.image.getvalue()) > 200, (img.format, len(img.image.getvalue()))
                ok += 1; slow.append((round(float(img.process_time), 3), n))
            except Exception as e:
                if n in RETIRED and isinstance(e, (errors.ParameterError, errors.ApiError, errors.ImageUnaccesible)): ok += 1
                else: bad.append((n, type(e).__name__, str(e)[:120]))
    await asyncio.gather(*(one(n) for n in names))
    for m in ("wtp", "roast", "yomama", "joke", "fact", "eight_ball", "pickup_line", "captcha", "typeracer", "data_ping", "image_ping"):
        try: r = await getattr(c, m)(); assert r is not None; ok += 1
        except Exception as e: bad.append((m, type(e).__name__, str(e)[:120]))
    await c.close()
    print("asyncdagpi", len(names), "image features + 11 data calls, ok", ok, "| slowest", sorted(slow)[-3:], "| failed", bad)
    return bool(bad)
sys.exit(asyncio.run(main()))
