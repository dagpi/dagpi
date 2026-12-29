// The white strip with words that sits above a picture, shared by modernmeme and caption.

const drawn = new WeakMap(); // parameters of a run -> strip, so a clip of many frames sets its type once

function type(a, p, size, measure, align) {
  // Narrow pictures get a relatively larger letter, or nobody could read it.
  const letter = Math.max(a.w * 0.075, Math.min(size * 0.045, a.w * 0.11)), side = letter * 0.6, edge = letter * 0.5;
  const opts = { font: 'sans', size: letter, w: a.w - side * 2, maxLines: 16, align };
  const { h } = measure(p.text, opts);
  return { opts, side, edge, h: Math.round(h + edge * 2) };
}

export const stripShape = align => ({ a, p, size, measure }) => ({ w: a.w, h: a.h + type(a, p, size, measure, align).h });

export const stripDraw = align => ({ stage, a, p }) => {
  let strip = drawn.get(p);
  if (!strip) {
    const h = stage.h - a.h;
    strip = stage.layer(a.w, h).clear(0xffffff);
    const t = type(a, p, Math.max(a.w, a.h), (s, o) => stage.measure(s, o), align);
    strip.text(p.text, { ...t.opts, x: t.side, y: 0, h, valign: 'middle', colour: 0x15181b });
    drawn.set(p, strip);
  }
  // White under the picture too: cut-out pictures stay one card on a dark chat.
  stage.clear(0xffffff).image(strip).image(a, { y: strip.h });
};
