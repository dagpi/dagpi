import { clamp } from '../core/pixels.js';

const QUARTER = Math.PI / 2, YAW = 0.56, PITCH = 0.5, NEAR = 5.2; // the resting view
const LIGHT = [-0.42, 0.78, 0.46];

// A quarter turn to the left and a quarter roll away from the viewer bring the cube back to the
// same view. The upright direction of every face is chosen so that the six pictures match too.
const FACES = [
  { n: [0, 0, 1], up: [0, 1, 0] }, { n: [-1, 0, 0], up: [0, 0, -1] }, { n: [0, -1, 0], up: [1, 0, 0] },
  { n: [1, 0, 0], up: [0, 1, 0] }, { n: [0, 1, 0], up: [0, 0, -1] }, { n: [0, 0, -1], up: [1, 0, 0] },
];

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Slow, but with weight: leans back a little, swings over, settles.
function swing(t) {
  t = clamp(t);
  const k = t * t * t * (t * (6 * t - 15) + 10);
  return k + 0.05 * Math.sin(Math.PI * 2 * t) * (t < 0.5 ? -0.6 : -1);
}

export default {
  name: 'cube', title: 'Cube', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 1.8,
  params: [],
  draw({ stage, a, t }) {
    const s = stage.w, turn = -QUARTER * swing(t / 0.58), roll = -QUARTER * swing((t - 0.42) / 0.58);
    const c1 = Math.cos(turn), s1 = Math.sin(turn), c2 = Math.cos(roll), s2 = Math.sin(roll);
    const c3 = Math.cos(-YAW), s3 = Math.sin(-YAW), c4 = Math.cos(PITCH), s4 = Math.sin(PITCH);
    const spin = ([x, y, z]) => {
      [x, z] = [x * c1 + z * s1, z * c1 - x * s1]; // around the upright axis
      [y, z] = [y * c2 - z * s2, z * c2 + y * s2]; // over the back edge
      return [x, y, z];
    };
    const see = ([x, y, z]) => {
      [x, z] = [x * c3 + z * s3, z * c3 - x * s3];
      [y, z] = [y * c4 - z * s4, z * c4 + y * s4];
      return [x, y, z];
    };
    const size = s * 0.272, lift = s * 0.035 * Math.sin(Math.PI * clamp((t - 0.42) / 0.58));
    for (const f of FACES) {
      const n = spin(f.n), up = spin(f.up), right = cross(up, n), q = [];
      const seen = see(n);
      for (const [i, j] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
        const [x, y, z] = see([n[0] + right[0] * i + up[0] * j, n[1] + right[1] * i + up[1] * j, n[2] + right[2] * i + up[2] * j]);
        const k = size * NEAR / (NEAR - z);
        q.push(s / 2 + x * k, s * 0.497 - lift - y * k);
      }
      // Seen from the front only if the corners still run clockwise.
      const area = (q[2] - q[0]) * (q[5] - q[1]) - (q[3] - q[1]) * (q[4] - q[0]);
      if (area <= s * s * 0.0004 || seen[2] < -0.5) continue;
      const light = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
      const shade = clamp(0.36 - 0.44 * light, 0, 0.6);
      stage.poly(q, { fill: [191 * (1 - shade), 227 * (1 - shade), 243 * (1 - shade)] });
      stage.quad(a, q, { shade });
      stage.poly(q, { stroke: 0x1e2328, width: s * 0.02 });
    }
  },
};
