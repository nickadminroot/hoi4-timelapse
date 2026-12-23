#version 300 es
precision highp float;
uniform highp sampler2D frame;
out vec4 bytes;

// Limited-range BT.709. Each RGBA pixel packs four consecutive NV12 bytes.
const vec3 weights = vec3(0.2126, 0.7152, 0.0722);
float luma(ivec2 p) {
  return dot(texelFetch(frame, p, 0).rgb, weights);
}
vec2 chroma(ivec2 p) {
  // Linear sampling at the centre averages one 2 × 2 source block.
  vec3 rgb = texture(frame, vec2(p + 1) / vec2(textureSize(frame, 0))).rgb;
  return (rgb.br - dot(rgb, weights)) / vec2(1.8556, 1.5748);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  p.x *= 4;
  int h = textureSize(frame, 0).y;
  if (p.y < h) {
    vec4 y = vec4(luma(p), luma(p + ivec2(1, 0)), luma(p + ivec2(2, 0)), luma(p + ivec2(3, 0)));
    bytes = (16.0 + 219.0 * y) / 255.0;
  } else {
    p.y = (p.y - h) * 2;
    bytes = (128.0 + 224.0 * vec4(chroma(p), chroma(p + ivec2(2, 0)))) / 255.0;
  }
}
