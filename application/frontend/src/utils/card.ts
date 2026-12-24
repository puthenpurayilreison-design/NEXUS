/** Which graphics card draws this window, asked once: the driver tells it to a picture that is never shown. */
let known: { name: string; byProcessor: boolean } | null = null;
export function cardOf(): { name: string; byProcessor: boolean } {
  if (known) return known;
  let name = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl');
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    /* it stays unknown */
  }
  // "ANGLE (NVIDIA, NVIDIA GeForce RTX 5050 Laptop GPU (0x00002D58) Direct3D11 vs_5_0 ps_5_0, D3D11)" holds the name in the middle.
  const inside = /^ANGLE \([^,]+, (.+?)(?: \(0x[0-9A-Fa-f]+\))?(?: Direct3D.*| OpenGL.*| Vulkan.*)?, [^,]+\)$/.exec(name)?.[1] ?? name;
  return (known = { name: inside, byProcessor: /swiftshader|llvmpipe|software|basic render/i.test(name) });
}
