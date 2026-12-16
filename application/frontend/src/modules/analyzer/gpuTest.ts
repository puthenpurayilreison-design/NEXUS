import type { GpuBenchmarkResult } from '../../types/nexus';

const SIZE = 1024;
const VERTEX = `#version 300 es
in vec2 p;
out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
uniform float seed;
out vec4 color;
void main() {
  vec2 c = (uv - 0.5) * 2.6 + vec2(-0.45, seed * 0.001);
  vec2 z = c;
  float acc = 0.0;
  for (int i = 0; i < 96; i++) {
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c * 0.35;
    acc += sin(z.x + float(i) * 0.05) * cos(z.y);
  }
  color = vec4(fract(acc * 0.13), fract(z.x), fract(z.y), 1.0);
}`;

const nothing = (note: string): GpuBenchmarkResult => ({
  supported: false,
  renderer: null,
  vendor: null,
  is_software_rasterizer: false,
  shader_mpixels_per_sec: null,
  duration_ms: null,
  note,
});

/**
 * How many pixels the graphics card works out in a second. The number of
 * pictures doubles until a round takes a quarter of a second, so that a fast
 * card is not measured by how long it takes to ask it: the old test drew the
 * same few pictures for every card.
 */
export async function measureGpu(): Promise<GpuBenchmarkResult> {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) return nothing('This window cannot ask the graphics card.');
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    const vendor = String(gl.getParameter(info ? info.UNMASKED_VENDOR_WEBGL : gl.VENDOR) || '');
    const software = /swiftshader|llvmpipe|software|basic render/i.test(renderer);
    const program = gl.createProgram();
    if (!program) return nothing('The graphics driver refused the test.');
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(kind);
      if (!shader) return nothing('The graphics driver refused the test.');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return nothing('The graphics driver refused the test.');
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const place = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, SIZE, SIZE);
    const seed = gl.getUniformLocation(program, 'seed');
    const pixel = new Uint8Array(4);
    let drawn = 0;
    const round = (count: number): number => {
      const start = performance.now();
      for (let i = 0; i < count; i += 1) {
        drawn += 1;
        gl.uniform1f(seed, drawn);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      // Asking for a pixel waits until everything is drawn.
      gl.readPixels(SIZE >> 1, SIZE >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return performance.now() - start;
    };
    round(1);
    let count = 1;
    let took = round(count);
    while (took < 250 && count < 16384) {
      // The page gets a moment, so that the window does not freeze.
      await new Promise((r) => window.setTimeout(r, 0));
      count *= took < 30 ? 4 : 2;
      took = round(count);
    }
    return {
      supported: true,
      renderer: renderer || null,
      vendor: vendor || null,
      is_software_rasterizer: software,
      shader_mpixels_per_sec: Math.round(((count * SIZE * SIZE) / 1e6 / (took / 1000)) * 10) / 10,
      duration_ms: Math.round(took),
      note: software ? 'The processor drew these pictures. No graphics card helps this window.' : '',
    };
  } catch {
    return nothing('The graphics driver stopped the test.');
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.width = 0;
    canvas.height = 0;
  }
}
