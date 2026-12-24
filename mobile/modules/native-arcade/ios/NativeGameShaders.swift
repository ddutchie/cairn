// Metal shaders for NativeGameView (split out for readability).

extension NativeGameView {
    static let shaders = """
    #include <metal_stdlib>
    using namespace metal;

    float3 nativeLinear(float3 rgb) {
        rgb = max(rgb, 0.0);
        return select(rgb / 12.92, pow((rgb + 0.055) / 1.055, float3(2.4)), rgb > 0.04045);
    }
    float3 nativeSRGB(float3 lin) {
        float3 x = max(lin, 0.0);
        return select(x * 12.92, 1.055 * pow(x, float3(1.0 / 2.4)) - 0.055, x > 0.0031308);
    }
    struct WorldOut {
        // Invariant: the cutaway's depth prepass and the shading pass must land on the same depth.
        float4 position [[position, invariant]];
        float3 world;
        float3 normal;
        float4 material;
        float3 flags [[flat]];
        float z;
        // Unjittered clip x, y and view depth now, and last frame (camera and own motion).
        float3 cur;
        float3 prev;
        // 0..1 root-to-tip on grass blades; -1 on all other geometry.
        float grassTip;
        // 0 matte, 1 metal, 2 ice, 3 gloss, 4 crystal, 5 wax, 6 thin (FINISH in raster3d.ts); left out, it is 0.
        float finish [[flat]];
    };
    float3 nativeViewClip(float3 p, float4 eye, float4 right, float4 up, float4 fwd) {
        float3 d = p - eye.xyz;
        return float3(dot(d, right.xyz) * eye.w, dot(d, up.xyz) * right.w, dot(d, fwd.xyz));
    }
    float3 nativeNowClip(float3 p, constant float4* u) { return nativeViewClip(p, u[0], u[1], u[2], u[3]); }
    float3 nativePrevClip(float3 p, constant float4* u) { return nativeViewClip(p, u[68], u[69], u[70], u[71]); }
    // Decode NativeGame.js motionCode(): how far the mover moved since last frame.
    float3 nativeMotion(float code, constant float4* u) {
        if (code < 0.5 || u[72].x < 0.5) return float3(0.0);
        uint c = uint(code) - 1u;
        return float3(c & 255u, (c >> 8) & 255u, (c >> 16) & 255u) * (16.0 / 254.0) - 8.0;
    }
    WorldOut nativeTriangle(uint id, const device float* vertices, constant float4* u, float land) {
        const device float* v = vertices + (id / 3) * 16;
        float3 a = float3(v[0], v[1], v[2]), b = float3(v[3], v[4], v[5]), c = float3(v[6], v[7], v[8]);
        float3 crossNormal = cross(b - a, c - a);
        float3 normal = crossNormal * rsqrt(max(dot(crossNormal, crossNormal), 1e-12));
        float3 p = id % 3 == 0 ? a : id % 3 == 1 ? b : c;
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                p, normal, float4(nativeLinear(float3(v[9], v[10], v[11]) / 255.0), v[12]), float3(v[13], v[14], land), z,
                nativeNowClip(p, u), nativePrevClip(p - (land > 0.5 ? float3(0.0) : nativeMotion(v[15], u)), u), -1.0, max(v[14] - 1.0, 0.0)};
    }
    vertex WorldOut nativeWorldVertex(uint id [[vertex_id]], const device float* vertices [[buffer(0)]],
                                       constant float4* u [[buffer(1)]]) {
        return nativeTriangle(id, vertices, u, 0.0);
    }
    vertex WorldOut nativeLandVertex(uint id [[vertex_id]], const device float* vertices [[buffer(0)]],
                                      constant float4* u [[buffer(1)]]) {
        return nativeTriangle(id, vertices, u, 1.0);
    }
    float3 nativePlace(float3 p, const device float4* transform) {
        float4 h = float4(p, 1.0);
        return float3(dot(h, transform[0]), dot(h, transform[1]), dot(h, transform[2]));
    }
    float3 nativeBentPlace(float3 local, float weight, const device float4* transform) {
        float3 world = nativePlace(local, transform);
        float4 sway = transform[4];
        float height = max(0.0, local.z) * sway.w;
        float w = weight < 0.0 ? height * height : weight;
        world += sway.xyz * w;
        if (sway.z != 0.0 && w > 0.0) world.z = max(transform[2].w + 0.1, world.z);
        return world;
    }
    float4 nativeShadowPosition(float3 p, constant float4* u) {
        float4 clip = float4x4(u[28], u[29], u[30], u[31]) * float4(p, 1.0);
        clip.z = (clip.z + clip.w) * 0.5;
        return clip;
    }
    vertex float4 nativeShadowWorld(uint id [[vertex_id]], const device float* vertices [[buffer(0)]],
                                     constant float4* u [[buffer(1)]]) {
        const device float* v = vertices + (id / 3) * 16;
        if (v[14] < 0.5) return float4(2, 2, 2, 1);
        const device float* p = v + (id % 3) * 3;
        return nativeShadowPosition(float3(p[0], p[1], p[2]), u);
    }
    vertex float4 nativeShadowCaster(uint id [[vertex_id]], const device packed_float3* vertices [[buffer(0)]],
                                      constant float4* u [[buffer(1)]]) {
        return nativeShadowPosition(float3(vertices[id]), u);
    }
    vertex float4 nativeShadowMesh(uint id [[vertex_id]], uint instance [[instance_id]],
                                    const device float* vertices [[buffer(0)]], constant float4* u [[buffer(1)]],
                                    const device float4* instances [[buffer(2)]]) {
        const device float4* transform = instances + instance * 6;
        if (transform[3].w < 0.5) return float4(2, 2, 2, 1);
        const device float* v = vertices + (id / 3) * 20;
        uint i = id % 3;
        const device float* p = v + i * 3;
        return nativeShadowPosition(nativeBentPlace(float3(p[0], p[1], p[2]), v[16 + i], transform), u);
    }
    float4 nativePointLight(constant float4* u) {
        return u[11 + (int(u[27].z) - 1) * 2];
    }
    float3 nativePointFace(float3 v, uint face) {
        switch (face) {
            case 0: return float3(v.y, v.z, v.x);
            case 1: return float3(-v.y, v.z, -v.x);
            case 2: return float3(-v.x, v.z, v.y);
            case 3: return float3(v.x, v.z, -v.y);
            case 4: return float3(v.x, v.y, -v.z);
            default: return float3(v.x, -v.y, v.z);
        }
    }
    struct PointShadowOut { float4 position [[position]]; float3 relative; };
    PointShadowOut nativePointPosition(float3 world, constant float4* u, uint face) {
        float4 light = nativePointLight(u);
        float3 relative = world - light.xyz;
        float3 axis = nativePointFace(relative, face);
        constexpr float nearClip = 3.0;
        return {float4(axis.xy, light.w * (axis.z - nearClip) / (light.w - nearClip), axis.z), relative};
    }
    vertex PointShadowOut nativePointWorld(uint id [[vertex_id]], const device float* vertices [[buffer(0)]],
                                           constant float4* u [[buffer(1)]], constant uint& face [[buffer(3)]]) {
        const device float* v = vertices + (id / 3) * 16;
        if (v[14] < 0.5) return {float4(2, 2, 2, 1), float3(0)};
        const device float* p = v + (id % 3) * 3;
        return nativePointPosition(float3(p[0], p[1], p[2]), u, face);
    }
    vertex PointShadowOut nativePointCaster(uint id [[vertex_id]], const device packed_float3* vertices [[buffer(0)]],
                                            constant float4* u [[buffer(1)]], constant uint& face [[buffer(3)]]) {
        return nativePointPosition(float3(vertices[id]), u, face);
    }
    vertex PointShadowOut nativePointMesh(uint id [[vertex_id]], uint instance [[instance_id]],
                                          const device float* vertices [[buffer(0)]], constant float4* u [[buffer(1)]],
                                          const device float4* instances [[buffer(2)]], constant uint& face [[buffer(3)]]) {
        const device float4* transform = instances + instance * 6;
        if (transform[3].w < 0.5) return {float4(2, 2, 2, 1), float3(0)};
        const device float* v = vertices + (id / 3) * 20;
        uint i = id % 3;
        const device float* p = v + i * 3;
        return nativePointPosition(nativeBentPlace(float3(p[0], p[1], p[2]), v[16 + i], transform), u, face);
    }
    struct PointDepthOut { float value [[depth(any)]]; };
    fragment PointDepthOut nativePointDepth(PointShadowOut in [[stage_in]],
                                            constant float4* u [[buffer(1)]]) {
        // Keep the fire ring from shadowing the whole camp.
        if (length(in.relative.xy) < u[8].w) discard_fragment();
        return {saturate(length(in.relative) / nativePointLight(u).w)};
    }
    vertex WorldOut nativeMeshVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                      const device float* vertices [[buffer(0)]], constant float4* u [[buffer(1)]],
                                      const device float4* instances [[buffer(2)]]) {
        const device float* v = vertices + (id / 3) * 20;
        const device float4* transform = instances + instance * 6;
        float3 a = nativePlace(float3(v[0], v[1], v[2]), transform);
        float3 b = nativePlace(float3(v[3], v[4], v[5]), transform);
        float3 c = nativePlace(float3(v[6], v[7], v[8]), transform);
        float3 originalNormal = cross(b - a, c - a);
        bool backface = dot(originalNormal, u[0].xyz - a) < 0.0;
        if (any(transform[4].xyz != float3(0.0))) {
            a = nativeBentPlace(float3(v[0], v[1], v[2]), v[16], transform);
            b = nativeBentPlace(float3(v[3], v[4], v[5]), v[17], transform);
            c = nativeBentPlace(float3(v[6], v[7], v[8]), v[18], transform);
        }
        float3 p = id % 3 == 0 ? a : id % 3 == 1 ? b : c;
        float3 normal = cross(b - a, c - a);
        normal *= rsqrt(max(dot(normal, normal), 1e-12));
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float nearClip = u[2].w, farClip = u[3].w;
        float4 clip = float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z,
                             farClip * (z - nearClip) / (farClip - nearClip), z);
        if (backface) clip = float4(2.0, 2.0, 2.0, 1.0);
        float4 style = transform[3];
        float emission = style.y < 0.0 ? v[12] : style.y;
        float tint = style.y < 0.0 && emission > 0.0 ? max(style.x, 1.15) : style.x;
        float3 color = nativeLinear(saturate(float3(v[9], v[10], v[11]) * (tint / 255.0)));
        bool waterMesh = transform[5].y > 0.5 && transform[5].y < 1.5 && abs(normal.z) > 0.88;
        return {clip, p, normal, float4(color, waterMesh ? -1.0 : emission), float3(style.zw, 0.0), z,
                nativeNowClip(p, u), nativePrevClip(p - nativeMotion(transform[5].x, u), u), -1.0, v[15]};
    }
    vertex WorldOut nativeRiverVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                       const device float4* cells [[buffer(0)]], constant float4* u [[buffer(1)]]) {
        constexpr float2 corners[6] = {float2(0,0), float2(1,0), float2(1,1),
                                        float2(0,0), float2(1,1), float2(0,1)};
        float4 cell = cells[instance * 2];
        float3 p = float3(cell.xy + corners[id] * cell.z, cell.w);
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                p, float3(0,0,1), float4(cells[instance * 2 + 1].xyz, -cell.z), float3(1.0,1.0,0.0), z,
                nativeNowClip(p, u), nativePrevClip(p, u), -1.0};
    }
    // u[80...87] = wake velocities (two per float4), u[88...90] = spot (pos + on, dir + cos, colour + range).
    float2 fogWakeVelocity(uint i, constant float4* u) {
        float4 pair = u[80 + i / 2];
        return (i & 1) ? pair.zw : pair.xy;
    }
    vertex WorldOut nativeGrassVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                       const device packed_float3* tufts [[buffer(0)]],
                                       constant float4* u [[buffer(1)]], const device float4* blades [[buffer(2)]]) {
        float3 origin = float3(tufts[instance * 2]);
        float3 style = float3(tufts[instance * 2 + 1]);
        float4 lod = u[65];
        float edgeFade = 1.0 - smoothstep(lod.z, lod.w, distance(origin.xy, lod.xy));
        if (edgeFade <= 0.001) return {float4(2,2,2,1), float3(0), float3(0,0,1), float4(0), float3(0), 0, float3(0), float3(0), -1.0};
        float4 blade = blades[id];
        bool reed = style.z > 0.5 && style.z < 1.5;
        bool tall = style.z > 1.5;
        float4 focus = u[32];
        float nearHero = focus.z > 0.0 ? 1.0 - smoothstep(focus.z * 0.35, focus.z, distance(origin.xy, focus.xy)) : 0.0;
        float3 shape = reed ? float3(0.72, 0.72, 1.45) : tall ? float3(1.6, 1.6, mix(2.6, 0.9, nearHero)) : float3(1.0);
        float3 local = blade.xyz * shape * (style.x * edgeFade);
        float c = cos(style.y), s = sin(style.y);
        float3 p = origin + float3(c * local.x - s * local.y, s * local.x + c * local.y, local.z);
        if (blade.w > 0.0) {
            float time = u[5].w;
            float gust = 0.65 + 0.35 * sin(time * 1.9 + dot(origin.xy, float2(0.045, 0.032)));
            float flutter = 0.35 * sin(time * 3.4 + dot(origin.xy, float2(0.11, -0.09)));
            float2 sway = focus.w * float2(gust + flutter, 0.42 * (gust - flutter * 0.5));
            // Wakes (grass.ts): part the blades radially, push them along a mover's velocity,
            // and flatten them underfoot. u[49...64] = wakes, u[80...87] = their velocities.
            float dz = 0.0;
            for (uint w = 0; w < uint(u[48].w); w++) {
                float4 wk = u[49 + w];
                float2 d = origin.xy - wk.xy;
                float d2 = dot(d, d);
                if (d2 >= wk.z * wk.z) continue;
                float dist = sqrt(d2);
                float k = 1.0 - dist / max(wk.z, 1.0);
                float fk = k * k * wk.w;
                float2 dir = dist > 0.1 ? d / dist : float2(1.0, 0.0);
                sway += (dir * 6.8 + fogWakeVelocity(w, u) * 1.6) * fk;
                if (dist < 11.0) dz -= (1.0 - dist / 11.0) * 4.2 * wk.w;
            }
            p.xy += edgeFade * clamp(sway, -9.5, 9.5);
            p.z = max(origin.z + 0.25, p.z + clamp(dz, -5.0, 0.0) * blade.w * blade.w * edgeFade);
        }
        float3 root = reed ? float3(62,82,40) : tall ? float3(58,80,38) : float3(68,92,44);
        float3 tip = reed ? float3(138,146,74) : tall ? float3(156,164,82) : float3(134,168,78);
        float tint = 0.88 + 0.24 * fract(sin(dot(origin.xy, float2(12.9898, 78.233))) * 43758.5453);
        float3 color = mix(root, tip, blade.w) * (tint / 255.0);
        float3 normal = normalize(float3((p.xy - origin.xy) * 0.14, 1.0));
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                p, normal, float4(color, 0.0), float3(1.0,1.0,0.0), z,
                nativeNowClip(p, u), nativePrevClip(p, u), blade.w};
    }
    float nativeSunVisibility(float3 world, float3 normal, constant float4* u, depth2d<float> shadowMap) {
        if (u[27].x < 0.5) return 1.0;
        float3 p = nativeShadowPosition(world + normal * 1.15, u).xyz;
        float2 uv = p.xy * float2(0.5, -0.5) + 0.5;
        float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        if (edge <= 0.01 || p.z <= 0.0 || p.z >= 1.0) return 1.0;
        constexpr sampler depthCompare(filter::linear, address::clamp_to_edge, compare_func::less_equal);
        float2 step = 1.5 / float2(shadowMap.get_width(), shadowMap.get_height());
        float z = p.z - 0.0028;
        float vis = shadowMap.sample_compare(depthCompare, uv, z);
        vis += shadowMap.sample_compare(depthCompare, uv + float2(step.x, 0.0), z);
        vis += shadowMap.sample_compare(depthCompare, uv - float2(step.x, 0.0), z);
        vis += shadowMap.sample_compare(depthCompare, uv + float2(0.0, step.y), z);
        vis += shadowMap.sample_compare(depthCompare, uv - float2(0.0, step.y), z);
        return mix(1.0, vis * 0.2, smoothstep(0.01, 0.10, edge));
    }
    uint nativePointFaceIndex(float3 relative) {
        float3 a = abs(relative);
        if (a.z >= max(a.x, a.y)) return relative.z < 0.0 ? 4 : 5;
        if (a.x >= a.y) return relative.x >= 0.0 ? 0 : 1;
        return relative.y >= 0.0 ? 2 : 3;
    }
    float nativePointVisibility(float3 world, float3 normal, float4 light, depth2d<float> pointMap) {
        float3 relative = world - light.xyz;
        float r = length(relative);
        if (r <= 6.0 || r >= light.w) return 1.0;
        float texel = 1.0 / float(pointMap.get_height());
        // The filter covers more world space farther from the light.
        float footprint = 2.0 * r * texel;
        float3 biased = relative + normal * (0.65 + footprint);
        uint face = nativePointFaceIndex(biased);
        float3 axis = nativePointFace(biased, face);
        float2 uv = axis.xy / axis.z * float2(0.5, -0.5) + 0.5;
        constexpr sampler depthCompare(filter::linear, address::clamp_to_edge, compare_func::less_equal);
        constexpr float2 offsets[5] = {float2(0), float2(1,0), float2(-1,0), float2(0,1), float2(0,-1)};
        float compareDepth = (length(biased) - 1.25 - footprint) / light.w;
        float visibility = 0.0;
        for (uint i = 0; i < 5; i++) {
            float2 tap = clamp(uv + offsets[i] * 1.25 * texel, texel, 1.0 - texel);
            visibility += pointMap.sample_compare(depthCompare, float2((float(face) + tap.x) / 6.0, tap.y), compareDepth);
        }
        return visibility * 0.2;
    }
    // As landShelter (puddle.ts): 1..120 in the puddle map is rain shelter (tree crowns, tent, fires).
    float nativeLandShelter(float2 world, float3 wet, texture2d<float> map) {
        if (wet.y <= 0.0) return 0.0;
        int2 cell = int2(floor((world + wet.z) * (wet.y / (2.0 * wet.z))));
        if (any(cell < 0) || any(cell >= int(wet.y))) return 0.0;
        float v = map.read(uint2(cell)).r;
        return v > 0.0 && v < 0.5 ? saturate(v * (255.0 / 120.0)) : 0.0;
    }
    // As rainRings (puddle.ts): a drop per 7-unit cell now and then, its ring spreading over ~1 s. z is the bright crest.
    // Standing water looks at the four cells round it; wet earth, where a ring barely shows, only at its own.
    float3 nativeRainRings(float2 world, float time, float rain, bool standing) {
        if (rain <= 0.01) return 0.0;
        float2 g = world / 7.0;
        float2 first = floor(standing ? g - 0.5 : g);
        float3 rings = 0.0;
        for (int i = 0; i < (standing ? 4 : 1); i++) {
            float2 c = first + float2(float(i & 1), float(i >> 1));
            float h = fract(sin(dot(c, float2(127.1, 311.7))) * 43758.5453);
            float h2 = fract(sin(dot(c, float2(269.5, 183.3))) * 43758.5453);
            float life = time * 0.6 + h * 7.0;
            float ph = fract(life);
            if (fract(sin(floor(life) * 12.9898 + h2 * 78.233) * 43758.5453) > rain * 0.5) continue;
            float2 d = world - (c + 0.25 + 0.5 * float2(h, h2)) * 7.0;
            float r = length(d);
            float x = (r - 0.3 - ph * 3.8) / 0.5;
            float w = exp(-x * x) * (1.0 - ph) * (1.0 - ph);
            rings += float3((r > 0.001 ? d / r : float2(0.0)) * (w * sin(x * 2.4) * 0.7), w);
        }
        return rings;
    }
    // As skyRainbow (sky.ts), on 0..255 colours.
    float3 nativeRainbow(float3 ray, float3 sunDir, float k) {
        if (k <= 0.0 || ray.z <= 0.0 || sunDir.z <= 0.02) return 0.0;
        float a = acos(clamp(dot(ray, -sunDir), -1.0, 1.0));
        float x = (a - 0.695) / 0.04;
        float3 band = saturate(float3(1.0 - abs(x - 0.85) * 2.2, 1.0 - abs(x - 0.45) * 2.2, 1.0 - abs(x - 0.05) * 2.2));
        float inside = smoothstep(0.0, -1.5, x) * smoothstep(-8.0, -1.5, x) * 0.12;
        float fade = smoothstep(0.0, 0.06, ray.z) * (1.0 - smoothstep(0.35, 0.75, ray.z));
        return (band * float3(255.0, 225.0, 255.0) * 0.32 + inside * 255.0) * fade * k;
    }
    // As glowThrough (enh-port.ts): light let through from behind or within, per light.
    float nativeGlowThrough(float3 n, float3 v, float3 toLight, float d, float finish) {
        bool thin = finish > 5.5, wax = finish > 4.5 && !thin;
        float wrap = wax ? 0.4 : 0.12;
        float back = max(wrap - dot(n, toLight), 0.0) / (1.0 + wrap);
        float along = pow(saturate(dot(v, -normalize(toLight + n * 0.3))), 3.0);
        return (0.45 * back + (thin ? 0.35 : 0.7) * along) * (wax ? 5.0 * exp(-d / 9.0) : 1.0);
    }
    // As wetPatch (puddle.ts).
    float nativeWetPatch(float2 world) {
        float a = sin(world.x * 0.17 + 1.7 * sin(world.y * 0.11)) + sin(world.y * 0.19 + 1.3 * sin(world.x * 0.14));
        return 0.25 + 0.75 * smoothstep(-0.3, 0.8, a);
    }
    // As PUDDLE_GLSL: level is the puddle level (u[109].x), deeper marks fill first.
    float nativePuddleCellFill(float fill, float mark) {
        float depth = saturate((mark - 0.55) / 0.45);
        return saturate((fill - (1.0 - depth) * 0.55) / 0.45);
    }
    float nativePuddleMask(float2 world, float3 wet, float level, texture2d<float> map) {
        if (level <= 0.12) return 0.0;
        float2 grid = (world + wet.z) * (wet.y / (2.0 * wet.z));
        if (any(grid < 0.0) || any(grid >= wet.y)) return 0.0;
        // The second channel: whether a cell that can hold water is in reach. Most ground stops here.
        if (map.read(uint2(grid)).g < 0.5) return 0.0;
        grid += 0.12 * float2(sin(world.y * 0.62 + 1.3 * sin(world.x * 0.37)) + 0.6 * sin(world.y * 1.31), sin(world.x * 0.57 + 1.1 * sin(world.y * 0.41)) + 0.6 * sin(world.x * 1.23));
        float fill = smoothstep(0.12, 0.95, level);
        int2 first = int2(floor(grid - 0.5));
        float closest = -1.0;
        float second = -1.0;
        float strength = 0.0;
        for (int i = 0; i < 4; i++) {
            int2 cell = first + int2(i & 1, i >> 1);
            if (any(cell < 0) || any(cell >= int(wet.y))) continue;
            float mark = map.read(uint2(cell)).r;
            if (mark < 0.5) continue;
            float2 offset = (grid - (float2(cell) + 0.5)) * float2(1.0, 1.10);
            float d = length(offset);
            float cf = nativePuddleCellFill(fill, mark);
            if (cf <= 0.0) continue;
            float radius = mix(0.16, 0.72, cf) * mix(0.84, 1.0, mark);
            float margin = radius - d;
            second = max(second, min(margin, closest));
            closest = max(closest, margin);
            strength = max(strength, mark * sqrt(cf) * (1.0 - smoothstep(0.72, 1.0, d)));
        }
        float blend = 0.52 * fill * fill;
        float overlap = max(blend - (closest - second), 0.0);
        float joined = closest + overlap * overlap / max(4.0 * blend, 0.001);
        return strength * smoothstep(-0.065, 0.0, joined);
    }
    // The game's colour grade, as enh-port.ts: per channel on 0-255 (or 0-511) steps,
    // saturation first, with lit energy above white kept as headroom.
    // The sky as SKY_DOME_GLSL and ENH_SKY_FS (sky.ts), colours 0..255 like the sky uniforms.
    float skyHash(float2 p) {
        p = fract(p * float2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
    }
    float skyNoise(float2 p) {
        float2 i = floor(p), f = fract(p);
        float2 w = f * f * (3.0 - 2.0 * f);
        return mix(mix(skyHash(i), skyHash(i + float2(1.0, 0.0)), w.x),
                   mix(skyHash(i + float2(0.0, 1.0)), skyHash(i + float2(1.0, 1.0)), w.x), w.y);
    }
    float skyFbm(float2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) {
            v += skyNoise(p) * a;
            p = p * 2.03 + float2(17.1, 9.2);
            a *= 0.5;
        }
        return v;
    }
    float3 skyStars(float3 d, float3 top, float time, float cell) {
        float topLuma = dot(top, float3(0.299, 0.587, 0.114));
        if (topLuma >= 58.0 || d.z <= 0.04) return float3(0.0);
        // Chunky pixel stars: one in about eight cells of 8 screen pixels holds a star, placed
        // anywhere in its cell. Most are 2-pixel squares; one in four is a sparkle (a square
        // with a cross whose arms pulse as it twinkles). Water mirrors them as it mirrors the sky.
        float size = cell * 8.0;
        float3 g = d / size;
        float3 c = floor(g);
        float r = fract(sin(dot(c, float3(12.9898, 78.233, 37.719))) * 43758.5453);
        if (r <= 0.88) return float3(0.0);
        // Measure across the two axes the direction is least aligned with, in cell units.
        float3 a = abs(d);
        float3 f = fract(g) - 0.5;
        float2 q = a.z >= a.x && a.z >= a.y ? f.xy : a.x >= a.y ? f.yz : f.xz;
        float2 jit = float2(fract(r * 91.7), fract(r * 37.3)) * 0.4 - 0.2;
        // In pixels from the star's centre, snapped so its edges land on pixels.
        float2 px = floor((q - jit) * 8.0 + 0.5);
        float2 ap = abs(px);
        float tw = 0.55 + 0.45 * sin(time * 2.4 + r * 628.0);
        bool sparkle = r > 0.97;
        float k = 0.0;
        if (max(ap.x, ap.y) <= (sparkle ? 1.0 : 0.0)) k = sparkle ? 1.0 : 0.75;
        else if (sparkle && min(ap.x, ap.y) == 0.0 && max(ap.x, ap.y) <= 1.0 + floor(tw * 2.5)) k = 0.6;
        if (k == 0.0) return float3(0.0);
        float fade = smoothstep(0.04, 0.35, d.z) * clamp((58.0 - topLuma) / 38.0, 0.0, 1.0);
        return float3(195.0, 215.0, 255.0) * (k * (sparkle ? 1.0 : tw) * fade);
    }
    float skyLow(float3 sunDir) {
        return smoothstep(-0.22, 0.0, sunDir.z) * (1.0 - smoothstep(0.08, 0.5, sunDir.z));
    }
    float skyMoonK(float3 sunCol) {
        return clamp((0.3 - dot(sunCol, float3(0.299, 0.587, 0.114))) / 0.2, 0.0, 1.0);
    }
    float3 skyTint(float moonK) { return mix(float3(1.0, 0.42, 0.16), float3(0.55, 0.66, 0.95), moonK); }
    float3 skyScatter(float3 d, float3 sunDir, float3 sunCol) {
        float lum = dot(sunCol, float3(0.299, 0.587, 0.114));
        if (lum < 0.02) return float3(0.0);
        float moonK = skyMoonK(sunCol);
        float low = skyLow(sunDir);
        float3 tint = skyTint(moonK);
        float mu = max(dot(d, sunDir), 0.0);
        float mie = pow(mu, mix(12.0, 4.5, low)) * (0.35 + 0.4 * low) + pow(mu, 96.0) * 0.85;
        float3 glowCol = mix(sunCol, tint * max(lum, 0.12) * 1.5, low * (1.0 - 0.5 * moonK));
        float3 col = glowCol * (mie * 90.0);
        float band = pow(1.0 - clamp(d.z, 0.0, 1.0), 7.0);
        float hl = length(d.xy), sl = length(sunDir.xy);
        float az = hl > 1e-4 && sl > 1e-4 ? dot(d.xy / hl, sunDir.xy / sl) * 0.5 + 0.5 : 0.5;
        col += tint * 255.0 * band * low * (0.12 + 0.55 * az * az) * mix(1.0, 0.3, moonK);
        return col;
    }
    float4 skyClouds(float3 d, float3 top, float3 hor, float3 sunDir, float3 sunCol, float time, float cover) {
        if (cover <= 0.001 || d.z <= 0.02) return float4(0.0);
        float2 p = d.xy / (d.z + 0.08) * 3.2 + float2(time * 0.022, time * 0.009);
        float n = skyFbm(p);
        // Pixel-art clouds: crisper edges than a soft fade, coverage in three steps (wisp, half,
        // solid) and light in three bands (shade, mid, sunlit), so they read as drawn shapes.
        float edge = 1.0 - cover * 0.7;
        float a = smoothstep(edge - 0.03, edge + 0.09, n) * smoothstep(0.02, 0.16, d.z);
        a = floor(a * 3.0 + 0.35) / 3.0;
        if (a <= 0.001) return float4(0.0);
        float lit = clamp((n - skyFbm(p + sunDir.xy * 0.18)) * 4.0 + 0.5, 0.0, 1.0);
        lit = floor(lit * 2.99) / 2.0;
        float day = clamp(dot(top, float3(0.299, 0.587, 0.114)) / 140.0, 0.0, 1.0);
        float3 base = mix(hor, top, 0.25) * mix(0.62, 1.0, day) + float3(70.0) * day;
        float3 sun = sunCol * 255.0 * (0.18 + 0.32 * lit) * mix(0.4, 1.0, day);
        float moonK = skyMoonK(sunCol);
        float low = skyLow(sunDir);
        float toward = max(dot(normalize(d), sunDir), 0.0);
        float3 under = skyTint(moonK) * 255.0 * low * (0.18 + 0.4 * lit) * (0.5 + 0.5 * toward) * mix(1.0, 0.25, moonK);
        float storm = smoothstep(0.55, 1.0, cover);
        // Thick middles darken a step, like a cloud's shaded belly.
        float belly = step(edge + 0.22, n) * 0.12;
        float3 col = (base + sun + under * (1.0 - 0.6 * storm)) * (1.0 - 0.38 * storm) * (1.0 - belly);
        col = mix(col, float3(dot(col, float3(0.333))), 0.35 * storm);
        return float4(col, a * mix(0.85, 0.97, storm));
    }
    // Hardware ray tracing (NativeRayScene.swift): reflections and foam on water and wet ground.
    // u[78] = (on, water foam, 0, 0).
    kernel void nativeExtractPositions(const device float* records [[buffer(0)]], device float* out [[buffer(1)]],
                                       constant uint2& p [[buffer(2)]], uint i [[thread_position_in_grid]]) {
        if (i >= p.y) return;
        const device float* v = records + i * p.x;
        for (uint k = 0; k < 9; k++) out[i * 9 + k] = v[k];
    }
    // A swaying instance's triangles bent as its vertex shader bends them, in world space.
    kernel void nativeExtractBent(const device float* records [[buffer(0)]], device float* out [[buffer(1)]],
                                  constant uint2& p [[buffer(2)]], const device float4* transform [[buffer(3)]],
                                  uint i [[thread_position_in_grid]]) {
        if (i >= p.y) return;
        const device float* v = records + i * p.x;
        for (uint k = 0; k < 3; k++) {
            float3 w = nativeBentPlace(float3(v[k * 3], v[k * 3 + 1], v[k * 3 + 2]), v[16 + k], transform);
            out[i * 9 + k * 3] = w.x; out[i * 9 + k * 3 + 1] = w.y; out[i * 9 + k * 3 + 2] = w.z;
        }
    }
    // Northern lights (u[109].z, snowy nights): two curtains hanging low over the sky. Each
    // has a sharp green hem that wanders round the horizon, fading upward into violet, and is
    // streaked with vertical rays that drift. Sampled on a 3-pixel grid of azimuth and height
    // and lit in four steps, so it reads as pixel art; only on a dark sky.
    float3 nativeAurora(float3 d, float3 top, float time, float k, float cell) {
        if (k <= 0.001 || d.z <= 0.02) return float3(0.0);
        float dark = clamp((70.0 - dot(top, float3(0.299, 0.587, 0.114))) / 40.0, 0.0, 1.0);
        if (dark <= 0.0) return float3(0.0);
        float step3 = cell * 3.0;
        float el = floor(d.z / step3) * step3;
        float az = atan2(d.y, d.x);
        float azStep = step3 / max(length(d.xy), 0.2);
        az = floor(az / azStep) * azStep;
        float3 col = 0.0;
        for (int b = 0; b < 2; b++) {
            float off = float(b) * 2.1;
            float hem = 0.09 + 0.07 * float(b) + 0.05 * sin(az * 2.0 + time * 0.07 + off) + 0.025 * sin(az * 5.0 - time * 0.12 + off);
            float span = pow(0.5 + 0.5 * sin(az * 1.0 + off * 1.7 + time * 0.02), 2.0);
            float above = el - hem;
            float curtain = above >= 0.0 ? exp(-above / 0.16) : exp(-above * above / 0.0003);
            float ray1 = 0.5 + 0.5 * sin(az * 120.0 + skyNoise(float2(az * 9.0 + off, time * 0.25)) * 9.0);
            float ray2 = 0.5 + 0.5 * sin(az * 47.0 - time * 0.4 + off);
            float rays = 0.5 + 0.5 * ray1 * (0.5 + 0.5 * ray2);
            float light = curtain * rays * span * (0.7 + 0.3 * sin(time * 0.5 + az * 3.0 + off));
            light = floor(min(light * 1.3, 1.0) * 4.0 + 0.25) / 4.0;
            float3 tint = mix(float3(80.0, 255.0, 160.0), float3(170.0, 90.0, 255.0), smoothstep(0.04, 0.28, max(above, 0.0)));
            col += tint * light;
        }
        return col * (k * dark * 0.6);
    }
    // Everything in the sky over its base gradient `col` (0..255), seen along `ray`: stars,
    // scattering, the sun or moon disc, clouds and the rainbow. `cell` is the size of one pixel
    // in direction units (the stars' grid and the moon's mottling). The screen sky and every
    // reflection (rtSky) go through this, so water mirrors what is overhead. `glow` is the
    // headroom over white that the bloom picks up.
    float3 nativeSkyDetail(float3 col, float3 ray, float cell, constant float4* u, thread float3& glow) {
        float3 top = u[75].xyz, hor = u[76].xyz;
        float time = u[5].w;
        float3 sunDir = u[7].xyz, sunCol = u[115].xyz;
        float sunLuma = dot(sunCol, float3(0.299, 0.587, 0.114));
        float sd = max(dot(ray, sunDir), 0.0);
        col += skyStars(ray, top, time, cell);
        float3 aurora = nativeAurora(ray, top, time, u[109].z, cell);
        col += aurora;
        glow += aurora * (0.35 / 255.0);
        col += skyScatter(ray, sunDir, sunCol);
        if (sunLuma > 0.08) glow += u[8].xyz * (pow(sd, 48.0) * 0.45);
        // The sun by day, the moon by night.
        float moonK = clamp((0.3 - sunLuma) / 0.2, 0.0, 1.0);
        float cosR = mix(0.99939, 0.99896, moonK);
        if (sd > cosR) {
            float3 disc = mix(float3(255.0, 252.0, 240.0), float3(232.0, 238.0, 248.0), moonK);
            if (moonK > 0.01) {
                // Mottled in 4-pixel blocks across the disc's face.
                float3 t1 = normalize(cross(sunDir, abs(sunDir.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
                float3 t2 = cross(sunDir, t1);
                float2 q = floor(float2(dot(ray, t1), dot(ray, t2)) / (cell * 4.0)) + 7.0;
                if (fract(sin(dot(q, float2(12.9898, 78.233))) * 43758.5453) > 0.55) disc *= 0.86;
            }
            float limbU = clamp((sd - cosR) / max(1.0 - cosR, 0.0001), 0.0, 1.0);
            float limb = limbU * limbU * (3.0 - 2.0 * limbU);
            col = mix(col, disc, limb);
            glow += disc / 255.0 * (limb * (0.9 - moonK * 0.45));
        }
        float4 cloud = skyClouds(ray, top, hor, sunDir, sunCol, time, u[77].x);
        col = mix(col, cloud.rgb, cloud.a);
        glow *= 1.0 - cloud.a;
        col += nativeRainbow(ray, sunDir, u[77].y) * (1.0 - 0.5 * cloud.a);
        return col;
    }
    // The sky a reflection or GI ray sees, linear HDR. With `glow` it gets the full sky, sun and
    // moon included; the GI and sky-light callers use the overload without them, so a ray that
    // happens to hit the sun's disc doesn't light the ground like a lamp.
    float3 rtSky(float3 d, constant float4* u, thread float3& glow) {
        if (u[77].z < 0.5) return u[4].xyz;
        float3 top = u[75].xyz, hor = u[76].xyz;
        float3 col = mix(hor, top, smoothstep(0.0, 0.6, d.z));
        // About the screen's pixel size, so stars and the moon's face read as they do overhead.
        col = nativeSkyDetail(col, d, 2.0 / max(u[0].w * u[9].z * 0.5, 1.0), u, glow);
        return nativeLinear(saturate(col / 255.0));
    }
    float3 rtSky(float3 d, constant float4* u) {
        if (u[77].z < 0.5) return u[4].xyz;
        float3 top = u[75].xyz, hor = u[76].xyz;
        float3 col = mix(hor, top, smoothstep(0.0, 0.6, d.z)) + skyScatter(d, u[7].xyz, u[115].xyz);
        float4 cloud = skyClouds(d, top, hor, u[7].xyz, u[115].xyz, u[5].w, u[77].x);
        return nativeLinear(saturate(mix(col, cloud.rgb, cloud.a) / 255.0));
    }
    // The sky as a thin film of water shows it: its colour and how grey the cloud is, without
    // the clouds' shapes. Most of the screen is wet in rain, and those shapes cost four noise fields a pixel.
    // `scatter` adds the glow round the sun: bounced light averages the sky over many rays, so it
    // needs that and not the shapes.
    float3 rtSkySheen(float3 d, constant float4* u, bool scatter = false) {
        if (u[77].z < 0.5) return u[4].xyz;
        float3 top = u[75].xyz, hor = u[76].xyz;
        float3 col = mix(hor, top, smoothstep(0.0, 0.6, d.z));
        if (scatter) col += skyScatter(d, u[7].xyz, u[115].xyz);
        float day = saturate(dot(top, float3(0.299, 0.587, 0.114)) / 140.0);
        float storm = smoothstep(0.55, 1.0, u[77].x);
        float3 cloud = (mix(hor, top, 0.25) * mix(0.62, 1.0, day) + 70.0 * day) * (1.0 - 0.38 * storm);
        return nativeLinear(saturate(mix(col, cloud, smoothstep(0.25, 0.85, u[77].x) * 0.9) / 255.0));
    }
    inline float4 nativeLightPos(int i, constant float4* u) { return i < 8 ? u[11 + i * 2] : u[92 + (i - 8) * 2]; }
    inline float4 nativeLightCol(int i, constant float4* u) { return i < 8 ? u[12 + i * 2] : u[93 + (i - 8) * 2]; }
    // The lights whose reach takes in this spot, a bit each: u[121] = grid corner xy and cells per unit xy,
    // then 16 × 16 cells of 16 bits. The view fills it each frame (lightGrid); nothing reaches past its edge.
    // A siege lights a dozen fires and lanterns, and any one spot sees two or three of them.
    uint nativeLightMask(float2 world, constant float4* u) {
        float2 g = (world - u[121].xy) * u[121].zw;
        if (any(g < 0.0) || any(g >= 16.0)) return 0u;
        uint cell = uint(g.y) * 16u + uint(g.x);
        return (((constant uint*)(u + 122))[cell >> 1] >> ((cell & 1u) * 16u)) & 0xFFFFu;
    }
    #if NATIVE_RT
    using namespace metal::raytracing;
    struct RTMaterial { float4 rows[3]; const device float* records; uint stride; uint kind; float4 style; };
    struct RTHit { bool hit; float t; float3 p; float3 n; float3 color; float emission; float sunK; bool lit; bool sway; bool back; };
    // Shadow rays: any hit will do, so the traversal stops at the first one and nothing is shaded.
    bool rtOccluded(float3 o, float3 d, float tMax, instance_acceleration_structure scene) {
        ray r(o, d, 0.02, tMax);
        intersector<triangle_data, instancing> isect;
        isect.assume_geometry_type(geometry_type::triangle);
        isect.force_opacity(forced_opacity::opaque);
        isect.accept_any_intersection(true);
        return isect.intersect(r, scene).type == intersection_type::triangle;
    }
    RTHit rtCast(float3 o, float3 d, float tMax, instance_acceleration_structure scene,
                 const device RTMaterial* materials) {
        ray r(o, d, 0.02, tMax);
        intersector<triangle_data, instancing> isect;
        isect.assume_geometry_type(geometry_type::triangle);
        isect.force_opacity(forced_opacity::opaque);
        auto h = isect.intersect(r, scene);
        RTHit out;
        out.hit = h.type == intersection_type::triangle;
        if (!out.hit) return out;
        const device RTMaterial& m = materials[h.instance_id + h.geometry_id];
        const device float* v = m.records + h.primitive_id * m.stride;
        float3 a = float3(dot(float4(v[0], v[1], v[2], 1.0), m.rows[0]), dot(float4(v[0], v[1], v[2], 1.0), m.rows[1]), dot(float4(v[0], v[1], v[2], 1.0), m.rows[2]));
        float3 b = float3(dot(float4(v[3], v[4], v[5], 1.0), m.rows[0]), dot(float4(v[3], v[4], v[5], 1.0), m.rows[1]), dot(float4(v[3], v[4], v[5], 1.0), m.rows[2]));
        float3 c = float3(dot(float4(v[6], v[7], v[8], 1.0), m.rows[0]), dot(float4(v[6], v[7], v[8], 1.0), m.rows[1]), dot(float4(v[6], v[7], v[8], 1.0), m.rows[2]));
        float3 n = cross(b - a, c - a);
        n *= rsqrt(max(dot(n, n), 1e-12));
        out.back = dot(n, d) > 0.0;
        out.n = out.back ? -n : n;
        out.t = h.distance;
        out.p = o + d * h.distance;
        out.sway = m.kind == 2;
        if (m.kind >= 1) {
            float emission = m.style.y < 0.0 ? v[12] : m.style.y;
            float tint = m.style.y < 0.0 && emission > 0.0 ? max(m.style.x, 1.15) : m.style.x;
            out.color = nativeLinear(saturate(float3(v[9], v[10], v[11]) * (tint / 255.0)));
            out.emission = emission;
            out.sunK = m.style.z;
            out.lit = m.style.w > 0.5;
        } else {
            out.color = nativeLinear(float3(v[9], v[10], v[11]) / 255.0);
            out.emission = v[12];
            out.sunK = v[13];
            out.lit = v[14] > 0.5;
        }
        return out;
    }
    // The hit lit as the world shader lights it, without its shadows (rtShade: then fogged by its view depth).
    float3 rtLit(RTHit h, constant float4* u) {
        float3 light = float3(1.0);
        if (h.lit) {
            light = mix(u[6].xyz, u[5].xyz, h.n.z * 0.5 + 0.5);
            light += u[8].xyz * max(dot(h.n, u[7].xyz), 0.0) * h.sunK;
            for (uint mask = nativeLightMask(h.p.xy, u); mask != 0u; mask &= mask - 1u) {
                int i = int(ctz(mask));
                float4 p = nativeLightPos(i, u), c = nativeLightCol(i, u);
                float3 delta = p.xyz - h.p;
                float d = length(delta);
                float reach = saturate(1.0 - d / max(p.w, 0.01));
                float face = 0.45 + 0.55 * max(0.0, dot(delta / max(d, 0.01), h.n));
                light += c.xyz * (c.w * reach * reach * face);
            }
        }
        return h.color * (light + max(0.0, h.emission));
    }
    // Bounce light for traced GI: point lights (fire, lantern, torches) count `pointGain` times, and the
    // surface's colour is pushed further from grey so what it bounces is tinted by what it is.
    // How far round a point light its flame's glowing cubes reach.
    constant float RT_FLAME_R = 3.0;
    bool rtNearLight(float3 q, constant float4* u) {
        for (uint mask = nativeLightMask(q.xy, u); mask != 0u; mask &= mask - 1u) {
            if (distance(nativeLightPos(int(ctz(mask)), u).xyz, q) < RT_FLAME_R + 1.0) return true;
        }
        return false;
    }
    // How likely the light-aimed GI ray picks light i from q: brightness over distance², 0 out of reach.
    float rtLightWeight(int i, float3 q, constant float4* u) {
        float4 lp = nativeLightPos(i, u), c = nativeLightCol(i, u);
        float d2 = max(distance_squared(lp.xyz, q), 1.0);
        if (d2 > lp.w * lp.w) return 0.0;
        return max(0.0, c.w) * dot(c.xyz, float3(0.2126, 0.7152, 0.0722)) / d2;
    }
    float3 rtBounce(RTHit h, constant float4* u, float pointGain, bool skipGlow = false) {
        float3 light = float3(1.0);
        if (h.lit) {
            light = mix(u[6].xyz, u[5].xyz, h.n.z * 0.5 + 0.5);
            light += u[8].xyz * max(dot(h.n, u[7].xyz), 0.0) * h.sunK;
            for (uint mask = nativeLightMask(h.p.xy, u); mask != 0u; mask &= mask - 1u) {
                int i = int(ctz(mask));
                float4 p = nativeLightPos(i, u), c = nativeLightCol(i, u);
                float3 delta = p.xyz - h.p;
                float d = length(delta);
                float reach = saturate(1.0 - d / max(p.w, 0.01));
                float face = 0.45 + 0.55 * max(0.0, dot(delta / max(d, 0.01), h.n));
                light += c.xyz * (c.w * reach * reach * face * pointGain);
            }
        }
        float l = dot(h.color, float3(0.2126, 0.7152, 0.0722));
        float3 tint = max(l + (h.color - l) * 1.25, 0.0);
        // Glowing cubes (flames, embers, lit windows) are far brighter than the walls they light:
        // in GI their glow counts several times over, more in the dark.
        float emit = skipGlow ? 0.0 : max(0.0, h.emission) * (1.0 + 2.0 * pointGain);
        return tint * (light + emit);
    }
    // GI probe grid (a light DDGI): PROBE_N × PROBE_N × PROBE_NZ probes round the hero, each an ambient
    // cube (six directions) of incoming light, kept in a toroidal texture so the grid scrolls without
    // copying. Texel (face + 6·(x mod N), (y mod N) + N·(z mod NZ)); faces 0…2 carry the probe's world
    // cell in alpha (a stale texel is one whose cell differs), face 3's alpha is 0 for a probe in rock.
    // grid[0] = (origin cell x, y, z, spacing), grid[1] = (vertical spacing, frame, on, 0).
    constant int PROBE_N = 24;
    constant int PROBE_NZ = 6;
    uint2 probeTexel(int3 cell, int face) {
        int3 m = int3(((cell.x % PROBE_N) + PROBE_N) % PROBE_N, ((cell.y % PROBE_N) + PROBE_N) % PROBE_N,
                      ((cell.z % PROBE_NZ) + PROBE_NZ) % PROBE_NZ);
        return uint2(face + 6 * m.x, m.y + PROBE_N * m.z);
    }
    float3 probeCellPos(int3 cell, constant float4* grid) {
        return float3(float(cell.x) * grid[0].w, float(cell.y) * grid[0].w, float(cell.z) * grid[1].x);
    }
    bool probeLive(texture2d<float> probes, int3 cell) {
        float4 a = probes.read(probeTexel(cell, 0)), b = probes.read(probeTexel(cell, 1));
        float4 c = probes.read(probeTexel(cell, 2)), d = probes.read(probeTexel(cell, 3));
        return a.a == float(cell.x & 2047) && b.a == float(cell.y & 2047) && c.a == float(cell.z & 2047) && d.a > 0.5;
    }
    float3 probeEval(texture2d<float> probes, int3 cell, float3 n) {
        float3 n2 = n * n;
        return n2.x * probes.read(probeTexel(cell, n.x >= 0.0 ? 0 : 1)).rgb
             + n2.y * probes.read(probeTexel(cell, n.y >= 0.0 ? 2 : 3)).rgb
             + n2.z * probes.read(probeTexel(cell, n.z >= 0.0 ? 4 : 5)).rgb;
    }
    // Light arriving at q (normal n) from the eight probes round it: trilinear, leaning away from
    // probes behind the surface, skipping stale probes and probes in rock. 0 off the grid.
    float3 probeIrradiance(texture2d<float> probes, constant float4* grid, float3 q, float3 n) {
        if (grid[1].z < 0.5) return 0.0;
        float3 g = float3(q.x / grid[0].w, q.y / grid[0].w, q.z / grid[1].x);
        int3 base = int3(floor(g));
        float3 f = g - float3(base);
        int3 lo = int3(grid[0].xyz);
        float3 sum = 0.0;
        float wSum = 0.0;
        for (int i = 0; i < 8; i++) {
            int3 o = int3(i & 1, (i >> 1) & 1, i >> 2);
            int3 cell = base + o;
            int3 local = cell - lo;
            if (any(local < 0) || local.x >= PROBE_N || local.y >= PROBE_N || local.z >= PROBE_NZ) continue;
            if (!probeLive(probes, cell)) continue;
            float3 tri = mix(1.0 - f, f, float3(o));
            float3 dir = normalize(probeCellPos(cell, grid) - q + n * 0.5);
            float wrap = (dot(dir, n) + 1.0) * 0.5;
            float w = tri.x * tri.y * tri.z * (wrap * wrap + 0.05);
            sum += probeEval(probes, cell, n) * w;
            wSum += w;
        }
        return wSum > 1e-4 ? sum / wSum : 0.0;
    }
    // One thread per probe: 12 rays in a spherical Fibonacci spiral, turned a new way each frame; each
    // hit brings its own light plus what the grid held there last frame (so bounces build up without
    // limit), misses bring the sky. Blended into last frame's value for that cell.
    kernel void nativeProbeUpdate(texture2d<float> old [[texture(0)]],
                                  texture2d<float, access::write> next [[texture(1)]],
                                  constant float4* u [[buffer(1)]], constant float4* grid [[buffer(4)]],
                                  instance_acceleration_structure rtScene [[buffer(2)]],
                                  const device RTMaterial* rtMaterials [[buffer(3)]],
                                  uint id [[thread_position_in_grid]]) {
        if (id >= uint(PROBE_N * PROBE_N * PROBE_NZ)) return;
        int3 local = int3(int(id) % PROBE_N, (int(id) / PROBE_N) % PROBE_N, int(id) / (PROBE_N * PROBE_N));
        int3 cell = int3(grid[0].xyz) + local;
        float3 pos = probeCellPos(cell, grid);
        float3 lumW = float3(0.2126, 0.7152, 0.0722);
        float dark = 1.0 - saturate(sqrt(max(dot(u[5].xyz, lumW), 0.0)) * 4.0);
        float skyScale = dot(u[5].xyz, lumW) / max(dot(rtSky(float3(0.0, 0.0, 1.0), u), lumW), 1e-4);
        float spin = fract(grid[1].y * 0.618034) * 6.2831853;
        float cs = cos(spin), sn = sin(spin);
        const int RAYS = 12;
        float3 acc[6];
        float wAcc[6];
        for (int f = 0; f < 6; f++) { acc[f] = float3(0.0); wAcc[f] = 0.0; }
        int backs = 0;
        for (int k = 0; k < RAYS; k++) {
            float zk = 1.0 - (float(k) + 0.5) * 2.0 / float(RAYS);
            float rk = sqrt(max(0.0, 1.0 - zk * zk));
            float ang = float(k) * 2.3999632 + fract(grid[1].y * 0.7548777) * 2.3999632;
            float3 d = float3(rk * cos(ang), rk * sin(ang), zk);
            d = float3(d.x * cs - d.z * sn, d.y, d.x * sn + d.z * cs);
            RTHit h = rtCast(pos, d, mix(64.0, 96.0, dark), rtScene, rtMaterials);
            float3 L;
            if (!h.hit) {
                L = rtSky(d, u) * skyScale * 0.5;
            } else {
                if (h.back) backs++;
                L = h.back ? float3(0.0) : rtBounce(h, u, 1.0 + 1.5 * dark);
                if (!h.back) {
                    float l = dot(h.color, lumW);
                    L += max(l + (h.color - l) * 1.25, 0.0) * probeIrradiance(old, grid, h.p, h.n) * 0.9;
                }
            }
            float3 axes[6] = {float3(1, 0, 0), float3(-1, 0, 0), float3(0, 1, 0), float3(0, -1, 0), float3(0, 0, 1), float3(0, 0, -1)};
            for (int f = 0; f < 6; f++) {
                float w = max(0.0, dot(d, axes[f]));
                acc[f] += L * w;
                wAcc[f] += w;
            }
        }
        // A probe inside rock sees mostly the backs of faces: mark it dead so nothing reads it.
        float alive = backs * 10 > RAYS * 6 ? 0.0 : 1.0;
        bool fresh = grid[1].w > 0.5 || !(old.read(probeTexel(cell, 0)).a == float(cell.x & 2047)
                     && old.read(probeTexel(cell, 1)).a == float(cell.y & 2047)
                     && old.read(probeTexel(cell, 2)).a == float(cell.z & 2047));
        float keep = fresh ? 0.0 : 0.9;
        float tags[6] = {float(cell.x & 2047), float(cell.y & 2047), float(cell.z & 2047), alive, 0.0, 0.0};
        for (int f = 0; f < 6; f++) {
            float3 now = wAcc[f] > 0.0 ? acc[f] / wAcc[f] : 0.0;
            float3 prev = old.read(probeTexel(cell, f)).rgb;
            next.write(float4(mix(now, prev, keep), tags[f]), probeTexel(cell, f));
        }
    }
    // Acoustic echoes: WebGL's ACOUSTICS_FS (shared/arcade/gpu/shaders/acoustics.ts) on the ray tracer.
    // One thread per cell of a 16×16 grid over the view, rows bottom-up as WebGL's G-buffer: find the
    // wall the camera ray lands on, and how strongly a sound from `source` would reflect off it to
    // `listener`, if neither leg is blocked. Writes RGBA8 (strength, delay / 96 ms, pan, confidence).
    // a = (source xyz, units per metre), b = (listener xyz, 0).
    kernel void nativeAcoustics(constant float4* u [[buffer(1)]], constant float4* probe [[buffer(4)]],
                                device uchar4* out [[buffer(5)]],
                                instance_acceleration_structure rtScene [[buffer(2)]],
                                const device RTMaterial* rtMaterials [[buffer(3)]],
                                uint2 gid [[thread_position_in_grid]]) {
        const int GRID = 16;
        const float MAX_ECHO = 96.0;
        if (gid.x >= uint(GRID) || gid.y >= uint(GRID)) return;
        uint index = gid.y * uint(GRID) + gid.x;
        out[index] = uchar4(0);
        float2 uv = (float2(gid) + 0.5) / float(GRID);
        // Bottom-up rows: uv.y = 0 is the bottom of the view.
        float3 dir = normalize(u[3].xyz + u[1].xyz * ((uv.x * 2.0 - 1.0) / u[0].w) + u[2].xyz * ((uv.y * 2.0 - 1.0) / u[1].w));
        RTHit h = rtCast(u[0].xyz, dir, u[3].w, rtScene, rtMaterials);
        if (!h.hit || h.sway) return;
        float3 n = h.n;
        // Prefer walls and rock faces over ground and small props near the hero.
        if (abs(n.z) > 0.72) return;
        float3 src = probe[0].xyz, lis = probe[1].xyz;
        float upm = probe[0].w;
        float3 point = h.p;
        float3 fromSource = point - src, toListener = lis - point;
        float sourceDistance = length(fromSource), listenerDistance = length(toListener);
        if (min(sourceDistance, listenerDistance) < 1.4 * upm) return;
        float pathMeters = (sourceDistance + listenerDistance) / upm;
        float delay = (pathMeters - distance(src, lis) / upm) * (1000.0 / 343.0);
        if (delay < 10.0 || delay > MAX_ECHO) return;
        float confidence = smoothstep(0.83, 0.995, dot(reflect(fromSource / sourceDistance, n), toListener / listenerDistance));
        if (confidence < 0.06) { out[index] = uchar4(0, 0, 0, 1); return; }
        // Each leg is blocked if rock lies between: start past the speaker's own body, stop short of the wall.
        float3 d1 = fromSource / sourceDistance, d2 = -toListener / listenerDistance;
        float skip = 1.2 * upm, stop = 0.6 * upm;
        if (rtOccluded(src + d1 * skip, d1, max(0.05, sourceDistance - skip - stop), rtScene)
            || rtOccluded(lis + d2 * skip, d2, max(0.05, listenerDistance - skip - stop), rtScene)) {
            out[index] = uchar4(0, 0, 0, 1);
            return;
        }
        float strength = confidence / (1.0 + pathMeters * 0.065);
        float pan = dot(-toListener / listenerDistance, u[1].xyz);
        float4 v = saturate(float4(strength, delay / MAX_ECHO, pan * 0.5 + 0.5, confidence));
        out[index] = uchar4(round(v * 255.0));
    }
    // Hearing map (TracedHearing in soundscape.ts), one kernel, 1024 + 64 + 1 threads:
    //   0…1023: a 32 × 32 grid round the hero; 1 where rock lies between the hero's head and a spot
    //           6 units over the ground there (found with a ray straight down).
    //   1024…1087: 64 rays from the head over the sphere; how far each went (-1 if nothing in 160).
    //   1088: 1 if something lies between the camera and the hero's chest (the camera cutaway).
    // h[0] = (head xyz, grid spacing), h[1] = (grid origin x, y, hero feet z, 0).
    kernel void nativeHearing(constant float4* u [[buffer(1)]], constant float4* h [[buffer(4)]],
                              device float* out [[buffer(5)]],
                              instance_acceleration_structure rtScene [[buffer(2)]],
                              const device RTMaterial* rtMaterials [[buffer(3)]],
                              uint id [[thread_position_in_grid]]) {
        float3 head = h[0].xyz;
        if (id < 1024u) {
            float2 xy = h[1].xy + (float2(id % 32u, id / 32u) + 0.5) * h[0].w;
            RTHit g = rtCast(float3(xy, head.z + 80.0), float3(0.0, 0.0, -1.0), 240.0, rtScene, rtMaterials);
            float3 target = float3(xy, g.hit ? g.p.z + 6.0 : h[1].z + 6.0);
            float3 to = target - head;
            float len = length(to);
            out[id] = (len > 6.0 && rtOccluded(head + to / len * 2.0, to / len, len - 4.0, rtScene)) ? 1.0 : 0.0;
        } else if (id < 1088u) {
            float k = float(id - 1024u);
            float zk = 1.0 - (k + 0.5) / 32.0;
            float rk = sqrt(max(0.0, 1.0 - zk * zk));
            float3 d = float3(rk * cos(k * 2.3999632), rk * sin(k * 2.3999632), zk);
            RTHit r = rtCast(head + d * 1.5, d, 160.0, rtScene, rtMaterials);
            out[id] = r.hit ? r.t + 1.5 : -1.0;
        } else if (id == 1088u) {
            float3 chest = float3(head.xy, h[1].z + 7.0);
            float3 to = chest - u[0].xyz;
            float len = length(to);
            // Stop well short of the chest, so the hero's own head and hat don't count as in the way.
            out[id] = (len > 24.0 && rtOccluded(u[0].xyz, to / len, len - 18.0, rtScene)) ? 1.0 : 0.0;
        }
    }
    float3 rtShade(RTHit h, constant float4* u) {
        float3 lit = rtLit(h, u);
        float z = dot(h.p - u[0].xyz, u[3].xyz);
        float fog = clamp((z - u[9].x) / max(1.0, u[9].y - u[9].x), 0.0, 0.85);
        return mix(lit, u[10].xyz, fog);
    }
    #define RT_PARAMS , instance_acceleration_structure rtScene, const device RTMaterial* rtMaterials
    #define RT_ARGS , rtScene, rtMaterials
    #define RT_BIND , instance_acceleration_structure rtScene [[buffer(2)]], const device RTMaterial* rtMaterials [[buffer(3)]]
    #else
    #define RT_PARAMS
    #define RT_ARGS
    #define RT_BIND
    #endif
    float nativeHash12(float2 p) {
        float3 p3 = fract(float3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
    }
    float3 nativeGradeLinear(float3 rgb, constant float4* u, texture2d<float> grade) {
        float4 g = u[73];
        if (g.x < 0.5) return max(rgb, 0.0);
        float3 base = saturate(rgb);
        float3 headroom = max(rgb - 1.0, 0.0);
        float3 c = clamp(floor(nativeSRGB(base) * 255.0 + 0.5), 0.0, g.z);
        float l = dot(c, float3(0.299, 0.587, 0.114));
        c = clamp(floor(l + (c - l) * g.y), 0.0, g.z);
        float3 gradedSrgb = float3(grade.read(uint2(c.r, 0)).r, grade.read(uint2(c.g, 0)).g, grade.read(uint2(c.b, 0)).b);
        return nativeLinear(gradedSrgb) + headroom;
    }
    // The water surface's slope at `wp` (world xy times the water scale): a gentle swell plus three
    // finer ripple layers at turning angles, each about twice as fine and weaker. Wind (u[32].w,
    // the grass sway: 0 calm .. ~10 storm) sets how choppy the small layers are, so calm water
    // reads glassy and a storm reads rough.
    float2 nativeWaterSlope(float2 wp, float time, constant float4* u) {
        float chop = saturate(abs(u[32].w) / 10.0);
        float2 sd = normalize(float2(0.8, 0.6));
        float2 slope = sd * cos(dot(wp, sd) * 0.07 - time * 0.9) * 0.06;
        const float2 dirs[3] = {float2(0.94, 0.34), float2(-0.42, 0.91), float2(0.62, -0.78)};
        const float3 layer[3] = {float3(0.17, 1.7, 0.07), float3(0.33, 2.6, 0.05), float3(0.64, 3.8, 0.035)};
        float gain = mix(0.3, 1.35, chop);
        for (int k = 0; k < 3; k++) {
            float f = dot(wp, dirs[k]) * layer[k].x - time * layer[k].y * mix(0.7, 1.2, chop);
            slope += dirs[k] * cos(f + float(k) * 1.7) * layer[k].z * gain;
        }
        return slope;
    }
    // Wake ripples on water and rain puddles from the shared wake field (u[49...64] + u[80...87]).
    float2 nativeWaterWake(float2 p, float time, constant float4* u, thread float& wakeFoam) {
        uint count = uint(u[48].w);
        if (count == 0u) return float2(0.0);
        float2 slope = float2(0.0);
        // u[66].w: ripple frequency (1 outdoors, finer in the cave); 0 before the game sets it.
        float waterScale = u[66].w > 0.0 ? u[66].w : 1.0;
        for (uint w = 0; w < count; w++) {
            float4 wk = u[49 + w];
            float2 d = p - wk.xy;
            float r = max(wk.z, 1.0);
            float d2 = dot(d, d);
            if (d2 >= r * r) continue;
            float dist = sqrt(d2);
            float uDist = dist / r;
            float env = (1.0 - uDist) * (1.0 - uDist) * wk.w;
            float2 dir = dist > 0.1 ? d / dist : float2(1.0, 0.0);
            float2 vel = fogWakeVelocity(w, u);
            float speed = length(vel);
            float phase = dist * 0.48 * waterScale - time * 5.2;
            float ring = cos(phase) * env * (0.22 + min(speed, 2.5) * 0.12);
            slope += dir * ring;
            if (speed > 0.15) {
                float2 vd = vel / speed;
                float along = dot(dir, vd);
                float perp = abs(dir.x * vd.y - dir.y * vd.x);
                float vWave = sin((perp * 1.4 - along * 0.65) * dist * 0.42 * waterScale - time * 6.0) * env * min(speed, 2.5) * 0.14;
                slope += dir * vWave;
            }
            float crest = max(0.0, sin(phase) * 0.5 + 0.5) * smoothstep(0.06, 0.24, uDist);
            wakeFoam += crest * env * (0.16 + min(speed, 2.5) * 0.28);
        }
        return clamp(slope, -0.45, 0.45);
    }
    float sunFacingView(float3 n, constant float4* u) { return 0.5 + 0.5 * max(dot(n, u[7].xyz), 0.0); }
    // Compiled out of scene pipelines that don't need them (drops register pressure on TBDR GPUs).
    constant bool nativeCutaway [[function_constant(0)]];
    constant bool nativeInlineRTShadows [[function_constant(1)]];
    constant bool nativeWaterRT [[function_constant(2)]];
    // The one kind of surface a pipeline draws: 1 land, 2 grass, 3 river, 4 anything else. Each compiles without
    // the code for the others, which the compiler cannot tell from the vertex data.
    constant int nativeKind [[function_constant(3)]];
    // The picture as played: no debug view, and rays traced whenever the build has them.
    constant bool nativePlain [[function_constant(4)]];
    // Blades aren't in the RT scene. March against the previous depth (which
    // includes grass), using the same history rejection as indirect lighting.
    float nativeContact(float3 start, float3 dir, float reach, float jitter,
                        depth2d<float> depth, constant float4* u) {
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        float3 step = nativeViewClip(dir, float4(0.0, 0.0, 0.0, u[68].w), u[69], u[70], u[71]);
        float nearZ = u[70].w, farZ = u[71].w;
        float2 offset = 0.5 + float2(u[67].z, -u[67].w) * 0.5;
        for (int i = 0; i < 6; i++) {
            float t = (float(i) + jitter + 0.25) / 6.0;
            float3 clip = start + step * (reach * t);
            if (clip.z <= nearZ) break;
            float2 uv = offset + clip.xy / clip.z * float2(0.5, -0.5);
            if (any(uv <= 0.0) || any(uv >= 1.0)) break;
            float z = nearZ * farZ / (farZ - depth.sample(nearest, uv) * (farZ - nearZ));
            float dz = clip.z - z;
            if (dz > 0.25 && dz < 3.5) return saturate(1.0 - t);
        }
        return 0.0;
    }
    // The moving surface of a puddle and of open water: shared by the scene and its reflection pass.
    float3 nativePuddleNormal(float3 n, float2 p, float puddle, float3 rings, constant float4* u) {
        float foam = 0.0;
        float2 ws = nativeWaterWake(p, u[4].w, u, foam) * 0.7 + rings.xy;
        return normalize(n + float3(ws * puddle, 0.0));
    }
    float3 nativeRiverNormal(float2 p, bool surfaceRiver, constant float4* u, thread float3& rings, thread float& wakeFoam) {
        float time = u[4].w;
        float2 wp = p * (u[66].w > 0.0 ? u[66].w : 1.0);
        rings = nativeRainRings(p, time, u[109].y, true);
        float2 ws = nativeWaterWake(p, time, u, wakeFoam) + rings.xy;
        float2 slope = nativeWaterSlope(wp, time, u);
        if (surfaceRiver) {
            // The river's short crossing ripples give way to wind chop in storms.
            float2 ripple = float2(sin(wp.x * 0.28 + u[5].w * 2.1 + wp.y * 0.14),
                                   cos(wp.y * 0.34 - u[5].w * 1.7 + wp.x * 0.11)) * 0.09;
            slope = mix(ripple, slope, smoothstep(2.0, 9.0, abs(u[32].w)));
        }
        return normalize(float3(slope + ws, 1.0));
    }
    half4 nativeWorldShade(WorldOut in, constant float4* u, depth2d<float> shadowMap,
                           depth2d<float> pointMap, texture2d<float> puddleMap,
                           texture2d<float> blueNoise, texture2d<float> giMap, depth2d<float> giDepth,
                           texture2d<float> giRaw, texture2d<float> prevColor, texture2d<half> rtShadowMap, texture2d<float> reflectMap, thread bool& lively RT_PARAMS) {
        // What the vertex shader always writes for this kind, said again where the compiler can use it.
        if (nativeKind == 2) in.grassTip = max(in.grassTip, 0.0);
        else in.grassTip = -1.0;
        in.flags.z = nativeKind == 1 ? 1.0 : 0.0;
        if (nativeKind != 4) in.finish = 0.0;
        if (nativeKind == 3) in.material.w = min(in.material.w, -0.001);
        else if (nativeKind != 4) in.material.w = max(in.material.w, 0.0);
        bool isGrass = in.grassTip >= 0.0;
        float3 n = isGrass ? normalize(in.normal) : in.normal;
        bool traced = NATIVE_RT && (nativePlain || u[78].x > 0.5);
        // Screen-space reflections (u[114].x) only stand in for traced ones.
        bool screenReflect = !traced && u[114].x > 0.5;
        // Pass views (u[79].x): 1 AO, 2 GI (bounce + sky, denoised), 3 GI before denoising, 4 reflections, 5 foam, 6 albedo, 7 normal, 8 light.
        int passView = nativePlain ? 0 : int(u[79].x);
        float contactShadow = 0.0;
        float grassAO = isGrass ? mix(0.50, 0.82, saturate(in.grassTip)) : 1.0;
        float viewAO = grassAO, viewFoam = 0.0, viewReflectK = 0.0, viewSun = 1.0, viewPoint = 1.0, viewSpecOcc = -1.0;
        float3 viewGI = 0.0, viewReflect = 0.0, viewSky = 0.0;
        float3 base = isGrass ? nativeLinear(in.material.xyz) : in.material.xyz;
        // film: the water rain leaves on everything open to the sky.
        float puddle = 0.0, propWet = 0.0, film = 0.0;
        float3 rings = 0.0;
        float wakeFoam = 0.0;
        if (in.flags.z > 0.5) {
            for (int i = 0; i < int(u[33].x); i++) {
                float4 mark = u[34 + i];
                float2 delta = in.world.xy - mark.xy;
                float d2 = dot(delta, delta);
                if (d2 < mark.z * mark.z) base *= 1.0 - mark.w * (1.0 - sqrt(d2) / mark.z);
            }
            float3 wet = u[66].xyz;
            puddle = nativePuddleMask(in.world.xy, wet, u[109].x, puddleMap);
            float shelter = nativeLandShelter(in.world.xy, wet, puddleMap);
            base *= (1.0 - 0.22 * wet.x * (1.0 - 0.85 * shelter)) * (1.0 - 0.16 * puddle);
            film = wet.x * (1.0 - shelter) * nativeWetPatch(in.world.xy) * max(n.z, 0.0);
            base *= 1.0 - 0.2 * film;
            if (film > 0.02 || puddle > 0.02) rings = nativeRainRings(in.world.xy, u[4].w, u[109].y, puddle > 0.02);
            if (puddle > 0.02) n = nativePuddleNormal(n, in.world.xy, puddle, rings, u);
        } else if (in.material.w >= 0.0 && in.material.w < 0.01) {
            // Props and creatures soak in the rain too, their tops most (u[66].x is 0 underground).
            propWet = u[66].x * (0.55 + 0.45 * max(n.z, 0.0));
            // Stone, bark and thatch drink the rain and darken; what is polished only gets a film.
            base *= 1.0 - (in.finish < 0.5 ? 0.28 : 0.1) * propWet;
            film = propWet;
        }
        bool river = in.material.w < 0.0;
        // Resident river cells carry their negative width and authored sRGB colour.
        // Cave meshes use -1 and already have linear material colours.
        bool surfaceRiver = in.material.w < -1.0 && u[7].w > 0.5;
        if (river) {
            float2 p = in.world.xy;
            float time = u[4].w;
            float2 wp = p * (u[66].w > 0.0 ? u[66].w : 1.0);
            float wave = sin(time * 1.15 + dot(wp, float2(0.11, 0.14)));
            n = nativeRiverNormal(p, surfaceRiver, u, rings, wakeFoam);
            float fresnel = 1.0 - saturate(normalize(u[0].xyz - in.world).z);
            if (surfaceRiver) {
                // Reconstruct the four near-water quads from terrain.ts without extra draws.
                float size = -in.material.w * 0.5;
                float2 tile = p / size;
                float2 center = (floor(tile) + 0.5) * size;
                float shade = sin(time * 1.15 + dot(center, float2(0.11, 0.14))) * (7.0 / 255.0);
                if (!traced) base = mix(base, u[76].xyz / 255.0, 0.08 + 0.34 * fresnel * fresnel);
                base += shade * float3(0.5, 1.0, 1.0);
                if (fract(tile.y) > fract(tile.x)) base *= float3(0.94, 0.96, 1.0);
                base = nativeLinear(saturate(base));
            } else {
                if (in.material.w < -1.0) base = nativeLinear(base);
                if (!traced) base = mix(base, u[4].xyz, 0.08 + 0.34 * fresnel * fresnel);
                base = max(base + wave * float3(0.004, 0.009, 0.009), 0.0);
            }
        }
        if (dot(n, u[0].xyz - in.world) < 0.0) n = -n;
        if (!nativePlain && u[27].w > 0.5) {
            float visibility = u[27].z > 0.5 && in.flags.y > 0.5
                ? nativePointVisibility(in.world, n, nativePointLight(u), pointMap) : 1.0;
            return half4(half3(visibility), 1.0);
        }
        float3 light = float3(1.0);
        float3 view = normalize(u[0].xyz - in.world);
        bool metal = in.finish > 0.5 && in.finish < 1.5, dull = in.finish > 4.5, gloss = in.finish > 2.5 && !dull;
        // How worn a metal or gloss is, 0 polished to 1: the finish's fraction (raster3d.ts). Rain fills the scratches.
        float rough = metal ? (in.finish - 1.0) * 2.5 : gloss && in.finish < 3.5 ? (in.finish - 3.0) * 2.5 : 0.0;
        rough *= 1.0 - 0.65 * propWet;
        // Light from behind or within (ice, crystal, wax, thin things), before the material colours it.
        bool clear = (in.finish > 1.5 && in.finish < 2.5) || in.finish > 3.5;
        float3 through = 0.0;
        // Metal colours what it mirrors, ice mirrors white, gloss is half and half.
        float3 glintTint = mix(float3(1.0), base / max(max3(base.r, base.g, base.b), 0.001), metal ? 1.0 : gloss ? 0.5 : 0.0);
        float3 glint = 0.0;
        if (in.flags.y > 0.5) {
            light = mix(u[6].xyz, u[5].xyz, n.z * 0.5 + 0.5);
            bool giApplied = false;
            if (u[78].z > 0.0 && !river && u[79].y > 0.5) {
                // Last frame's GI: denoised traced GI (nativeGITrace → Temporal → Filter) or, without
                // ray tracing, screen-space GI (nativeSSGI → Filter). Read where this surface was
                // then; skipped where something else was there.
                constexpr sampler s(filter::linear, address::clamp_to_edge);
                float2 puv = in.prev.xy / max(in.prev.z, 1e-4) * float2(0.5, -0.5) + 0.5;
                if (in.prev.z > u[70].w && all(puv > 0.0) && all(puv < 1.0)) {
                    float2 duv = puv + float2(u[67].z, -u[67].w) * 0.5;
                    float nz = u[70].w, fz = u[71].w;
                    bool depthOk = false;
                    if (isGrass) {
                        // Thin blades sit on depth discontinuities: check 4 nearby depth texels (as aogi.ts).
                        constexpr sampler ns(filter::nearest, address::clamp_to_edge);
                        float2 dTx = 0.75 / float2(giDepth.get_width(), giDepth.get_height());
                        float miss = 1e9;
                        for (int i = 0; i < 4; i++) {
                            float2 o = float2(i == 1 || i == 3 ? 1.0 : -1.0, i >= 2 ? 1.0 : -1.0) * dTx;
                            float od = giDepth.sample(ns, duv + o);
                            if (od < 1.0) {
                                float oldZ = nz * fz / (fz - od * (fz - nz));
                                miss = min(miss, abs(oldZ - in.prev.z));
                            }
                        }
                        depthOk = miss < max(1.0, in.prev.z * 0.04);
                    } else {
                        float od = giDepth.sample(s, duv);
                        float oldZ = nz * fz / (fz - od * (fz - nz));
                        depthOk = od < 1.0 && abs(oldZ - in.prev.z) < max(0.8, in.prev.z * 0.04);
                    }
                    if (depthOk) {
                        float4 g = giMap.sample(s, puv);
                        viewAO = g.a * grassAO;
                        if (u[7].w > 0.5 && (in.flags.z > 0.5 || isGrass) && passView == 0 && u[27].x > 0.5 && u[114].w > 0.5) {
                            float jitter = fract(blueNoise.read(uint2(in.position.xy) & 63u).r + u[78].w * 0.618034);
                            float3 origin = nativePrevClip(in.world + n * 0.22, u);
                            contactShadow = nativeContact(origin, u[7].xyz, 11.0, jitter, giDepth, u)
                                          * smoothstep(0.05, 0.25, dot(n, u[7].xyz));
                        }
                        viewGI = g.rgb * grassAO;
                        light = light * viewAO * (u[77].z > 0.5 ? 0.5 : 1.0) + viewGI;
                        giApplied = true;
                    }
                }
            }
            if (!giApplied && isGrass) light *= grassAO;
            float sunFacing = max(dot(n, u[7].xyz), 0.0);
            bool tracedShadows = false;
            float2 shadowXi = 0.5;
            #if NATIVE_RT
            tracedShadows = nativeInlineRTShadows && traced && u[79].w > 0.5;
            // One ray per light per pixel, jittered by blue noise stepped each frame (R2): TAA
            // averages them into soft penumbrae.
            if (tracedShadows) shadowXi = fract(blueNoise.read(uint2(in.position.xy) & 63u).gr
                                                + u[78].w * float2(0.7548777, 0.5698403));
            #endif
            // Checkerboard (u[114].y): this pixel traces only when it is the tracer this frame and
            // takes its horizontal neighbour's answer otherwise (quad_shuffle_xor 1). Each shuffle
            // sits outside any per-pixel branch, so the whole quad reaches it.
            bool checker = false, tracer = true;
            #if NATIVE_RT
            checker = nativeInlineRTShadows && tracedShadows && u[114].y > 0.5;
            tracer = !checker || ((uint(in.position.x) ^ uint(in.position.y) ^ uint(u[78].w)) & 1u) == 0u;
            #endif
            float visibility = 1.0;
            bool screenRT = u[114].w > 0.5;
            half3 screenVis = half3(1.0h);
            if (screenRT) {
                constexpr sampler rtS(filter::linear, address::clamp_to_edge);
                float2 suv = in.position.xy / float2(giDepth.get_width(), giDepth.get_height());
                screenVis = rtShadowMap.sample(rtS, suv).rgb;
            }
            if (sunFacing > 0.0 && !tracedShadows) {
                visibility = screenRT ? (u[27].x > 0.5 ? float(screenVis.r) : 1.0) : nativeSunVisibility(in.world, n, u, shadowMap);
            }
            #if NATIVE_RT
            if (nativeInlineRTShadows) {
                float sunHit = 0.0;
                if (tracer && sunFacing > 0.0 && tracedShadows && u[27].x > 0.5) {
                    // The sun as a disc about 1.4° across.
                    float3 sd = u[7].xyz;
                    float3 t1 = normalize(cross(sd, abs(sd.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
                    float3 t2 = cross(sd, t1);
                    float r = 0.012 * sqrt(shadowXi.x), phi = 6.2831853 * shadowXi.y;
                    float3 dir = normalize(sd + t1 * (r * cos(phi)) + t2 * (r * sin(phi)));
                    sunHit = rtOccluded(in.world + n * 0.15, dir, 400.0, rtScene) ? 1.0 : 0.0;
                }
                if (checker) { float other = quad_shuffle_xor(sunHit, 1); if (!tracer) sunHit = other; }
                if (sunFacing > 0.0 && tracedShadows && u[27].x > 0.5) visibility = 1.0 - sunHit;
            }
            #endif
            if (!nativePlain && u[27].y > 0.5) return half4(half3(visibility), 1.0);
            viewSun = sunFacing > 0.0 ? visibility : 0.0;
            float sunTransmission = mix(0.42, 1.0, visibility);
            if (u[7].w > 0.5) sunTransmission *= sunTransmission;
            light += u[8].xyz * sunFacing * in.flags.x * sunTransmission;
            if (clear) through += u[8].xyz * (in.flags.x * (0.5 * pow(saturate(dot(view, -u[7].xyz)), 3.0) + (in.finish > 5.5 ? 0.3 * saturate(-dot(n, u[7].xyz)) : 0.0)));
            // The whole group walks the same lights, so every lane reaches the checkerboard shadow shuffle together.
            for (uint mask = simd_or(nativeLightMask(in.world.xy, u)); mask != 0u; mask &= mask - 1u) {
                int i = int(ctz(mask));
                float4 p = nativeLightPos(i, u);
                float3 delta = p.xyz - in.world;
                float d = length(delta);
                float reach = saturate(1.0 - d / max(p.w, 0.01));
                if (simd_all(reach == 0.0)) continue;
                float4 c = nativeLightCol(i, u);
                float face = 0.45 + 0.55 * max(0.0, dot(delta / max(d, 0.01), n));
                float pointVisibility = 1.0;
                if (screenRT && reach > 0.0) {
                    if (i == 0) pointVisibility = mix(0.22, 1.0, float(screenVis.g));
                    else if (i == 1 && u[114].w > 1.5) pointVisibility = mix(0.22, 1.0, float(screenVis.b));
                } else if (!tracedShadows && i + 1 == int(u[27].z) && reach > 0.0) {
                    pointVisibility = mix(0.22, 1.0, nativePointVisibility(in.world, n, p, pointMap));
                }
                #if NATIVE_RT
                if (nativeInlineRTShadows) {
                    // Trace shadows for the top 4 lights (sorted by reach/priority); remaining cave lights shade without shadow rays.
                    // Weak light gets no ray, but the shadow fades out over 2-5% of full light instead of
                    // stopping at a hard edge: at dusk, with the sun gone, a hard cutoff showed as a pale,
                    // flickering cut-out where the shadow ended.
                    float hole = (i + 1 == int(u[27].z)) ? max(2.0, u[8].w) : 10.0;
                    float strength = c.w * reach * reach * face;
                    bool wants = tracedShadows && i < int(u[79].w) && d > hole + 2.0 && strength > 0.02;
                    float pointHit = 0.0;
                    if (tracer && wants) {
                        float z = shadowXi.x * 2.0 - 1.0, phi = 6.2831853 * shadowXi.y;
                        // Rays aim at a ball the size of the flame (wider for big fires), so shadows
                        // soften with distance from the light like an area light's.
                        float flame = mix(1.5, RT_FLAME_R, saturate((p.w - 40.0) / 80.0));
                        float3 ball = float3(sqrt(max(0.0, 1.0 - z * z)) * float2(cos(phi), sin(phi)), z) * flame;
                        float3 to = p.xyz + ball - in.world;
                        float len = length(to);
                        if (len > hole && rtOccluded(in.world + n * 0.15, to / len, len - hole, rtScene)) pointHit = 1.0;
                    }
                    if (checker && i < int(u[79].w)) { float other = quad_shuffle_xor(pointHit, 1); if (!tracer) pointHit = other; }
                    if (wants && pointHit > 0.5) pointVisibility = mix(1.0, 0.22, smoothstep(0.02, 0.05, strength));
                }
                #endif
                float3 radiance = c.xyz;
                if (i == 0 && u[6].w > 0.0) {
                    // A small pool of amber light catches the pit stones. Let the
                    // existing fuel, flicker, visibility and daylight control its strength.
                    float nearFire = (1.0 - smoothstep(8.0, 30.0, d)) * mix(0.22, 1.0, u[6].w);
                    radiance += float3(1.5, 0.25, 0.025) * nearFire;
                }
                light += radiance * (c.w * 1.35 * reach * reach * face * pointVisibility);
                if (film > 0.02) {
                    // Firelight and lanterns shine off the water film.
                    float3 toLight = delta / max(d, 0.01);
                    float nh = saturate(dot(n, normalize(toLight + view))) * step(0.0, dot(n, toLight));
                    glint += c.xyz * (c.w * reach * reach * pointVisibility * film * (in.flags.z > 0.5 ? 0.22 : 0.85) * pow(nh, 14.0));
                }
                if (in.finish > 0.5) {
                    float3 toLight = delta / max(d, 0.01);
                    float nh = saturate(dot(n, normalize(toLight + view))) * step(0.0, dot(n, toLight));
                    glint += c.xyz * (c.w * reach * reach * pointVisibility * (metal ? mix(0.65, 0.2, rough) * pow(nh, mix(20.0, 5.0, rough)) : gloss ? mix(0.55, 0.16, rough) * pow(nh, mix(32.0, 7.0, rough)) : dull ? (in.finish < 5.5 ? 0.12 * pow(nh, 10.0) : 0.0) : 0.4 * pow(nh, 48.0)));
                }
                if (clear) {
                    // No shadow term: these faces shade themselves, and that is the light let through.
                    through += c.xyz * (c.w * 1.35 * reach * reach * nativeGlowThrough(n, view, delta / max(d, 0.01), d, in.finish));
                }
                if (reach > 0.05) viewPoint = min(viewPoint, pointVisibility);
            }
        }
        float fog = clamp((in.z - u[9].x) / max(1.0, u[9].y - u[9].x), 0.0, 0.85);
        // It comes out deeper in the material's own colour (ice and crystal filter out most of the light's),
        // and never brighter than a lit face.
        if (clear && in.finish < 4.5) through = mix(through, float3(dot(through, float3(0.299, 0.587, 0.114))), 0.7);
        if (clear) light += min(through, 0.8) * mix(float3(1.0), base / max(max3(base.r, base.g, base.b), 0.001), 0.6);
        float3 lit = base * (light + max(0.0, in.material.w) * 1.85);
        if (in.flags.y < -0.5) {
            // Leave a gold core and orange shoulders as red spills into HDR bloom.
            float heat = in.material.w;
            lit = base * (float3(1.0) + heat * float3(3.4, 0.31, 0.05));
        }
        lit += glint * glintTint;
        float fresnel = 1.0 - saturate(dot(n, view));
        // The film mirrors the sky; standing water below traces what else it sees.
        // The ground's sheen does not depend on the view, or it would slide along with the camera.
        if (film > 0.02) {
            bool ground = in.flags.z > 0.5;
            lit = mix(lit, rtSkySheen(ground ? float3(0.0, 0.0, 1.0) : reflect(-view, n), u),
                      film * (ground ? 0.1 : 0.04 + 0.34 * pow(fresnel, 4.0)) * (1.0 - puddle) * saturate(viewAO * 1.4));
        }
        // Drops landing: bright rings on standing water, fainter on wet earth.
        float3 splash = min(light, 1.2) * (rings.z * (river ? 0.3 : max(0.24 * puddle, 0.035 * film)));
        lit += splash;
        // A ring moves over still ground, which TAA would average away: mark it reactive, as glow sprites are.
        lively = splash.g > 0.012;
        if (surfaceRiver) {
            if (viewSun > 0.0 && u[27].x > 0.5) {
                float3 h = normalize(u[7].xyz + view);
                float glint = pow(saturate(dot(n, h)), 14.0) * 1.15 * viewSun;
                lit += u[8].xyz * glint;
            }
        }
        float3 color;
        // The sun or moon mirrored in water without ray tracing: headroom over white for the bloom, as the sky's own glow.
        float3 reflectGlow = 0.0;
        // Screen-space reflections without ray tracing (u[114].x): last frame's resolved colour.
        float3 ssrColor = 0.0;
        float ssrK = 0.0;
        #if NATIVE_RT
        if (nativeWaterRT && traced && in.finish > 0.5 && !dull && rough < 0.8) {
            // Polished, not a mirror: each frame's ray leans a little differently and TAA blurs them together.
            float3 xi = float3(fract(blueNoise.read(uint2(in.position.xy) & 63u).gr + u[78].w * float2(0.7548777, 0.5698403)), 0.0);
            xi.z = fract(xi.x + xi.y * 1.618034);
            float3 r = normalize(reflect(-view, n) + (xi - 0.5) * ((metal ? 0.07 : gloss ? 0.09 : 0.05) + 0.25 * rough));
            if (dot(r, n) < 0.0) r = reflect(r, n);
            float3 reflection = rtSky(r, u);
            RTHit h = rtCast(in.world + n * 0.15, r, 260.0, rtScene, rtMaterials);
            if (h.hit) reflection = rtShade(h, u);
            float fBase = metal ? 0.34 : gloss ? 0.16 : 0.45;
            float k = (fBase + (1.0 - fBase) * pow(fresnel, 4.0)) * 0.78 * (1.0 - 0.7 * rough) * saturate(viewAO * 1.4);
            // One bright ember in a jittered ray would sparkle for a second.
            reflection = min(reflection, 1.0) * mix(float3(1.0), glintTint, 0.8);
            // Metal keeps more of its own light than it gives up: the dark roof it mirrors would only dull it.
            color = lit * (1.0 - k * (metal ? 0.4 : 1.0)) + reflection * k;
            color = mix(color, u[10].xyz, fog);
            viewReflect = reflection;
            viewReflectK = k;
        } else
        #endif
        if (traced && (river || puddle > 0.02)) {
            // As comp.ts SSR: water mirrors from 0.5 even seen from above, wet ground from 0.28.
            // What it mirrors comes from nativeReflectFragment's pass, with the sun or moon's glow in it.
            constexpr sampler rs(filter::linear, address::clamp_to_edge);
            float4 mirrored = reflectMap.sample(rs, in.position.xy / float2(giDepth.get_width(), giDepth.get_height()));
            // Alpha is how much of the sample is water: dry ground beside it has nothing to mix in.
            float3 reflection = mirrored.a > 0.02 ? mirrored.rgb / mirrored.a : rtSkySheen(reflect(-view, n), u);
            float fBase = river ? 0.5 : 0.3;
            float k = (fBase + (1.0 - fBase) * pow(fresnel, 4.0)) * (river ? 0.78 : 0.62 * saturate(puddle));
            // Specular occlusion: wet ground in a crevice (low GI occlusion) can't see the sky it would mirror.
            if (!river) k *= saturate(viewAO * 1.4);
            viewSpecOcc = river ? 1.0 : saturate(viewAO * 1.4);
            color = mix(mix(lit, u[10].xyz, fog), reflection, k);
            viewReflect = reflection;
            viewReflectK = k;
        } else {
            lit = mix(lit, u[4].xyz, puddle * (0.12 + 0.26 * fresnel * fresnel * fresnel) + propWet * 0.08 * fresnel * fresnel);
            color = mix(lit, u[10].xyz, fog);
            if (screenReflect && (river || puddle > 0.02)) {
                // March the mirrored ray through last frame's depth; a hit reads last frame's colour.
                float3 r = reflect(-view, n);
                float nz = u[70].w, fz = u[71].w;
                float jit = blueNoise.read(uint2(in.position.xy) & uint2(blueNoise.get_width() - 1, blueNoise.get_height() - 1)).r;
                float t = 1.5 + jit * 1.5;
                constexpr sampler ls(filter::linear, address::clamp_to_edge);
                for (int i = 0; i < 16; i++) {
                    float3 p = in.world + n * 0.15 + r * t;
                    float3 d = p - u[68].xyz;
                    float pz = dot(d, u[71].xyz);
                    if (pz <= nz) break;
                    float2 ndc = float2(dot(d, u[69].xyz) * u[68].w, dot(d, u[70].xyz) * u[69].w) / pz;
                    if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0) break;
                    float2 puv = float2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
                    float od = giDepth.sample(ls, puv + float2(u[67].z, -u[67].w) * 0.5);
                    float oldZ = nz * fz / (fz - od * (fz - nz));
                    float behind = pz - oldZ;
                    if (behind > 0.3 && behind < max(4.0, t * 0.35)) {
                        float2 e = saturate((1.0 - abs(ndc)) * 6.0);
                        ssrColor = prevColor.sample(ls, puv).rgb;
                        ssrK = e.x * e.y * saturate(1.0 - float(i) / 16.0 + 0.4);
                        break;
                    }
                    t *= 1.35;
                }
                float fBase = river ? 0.5 : 0.3;
                float k = (fBase + (1.0 - fBase) * pow(fresnel, 4.0)) * (river ? 0.78 : 0.62 * saturate(puddle));
                // A ray that misses (most, from the high camera) sees the sky, as the traced path and comp.ts.
                float3 skyGlow = 0.0;
                float3 sky = rtSky(r, u, skyGlow);
                color = mix(color, sky, k * (1.0 - fog));
                reflectGlow = skyGlow * k * (1.0 - ssrK) * (1.0 - fog);
                viewReflect = mix(sky, ssrColor, ssrK);
                ssrK *= k * (1.0 - fog);
                viewReflectK = k;
            }
        }
        if (river && u[78].y > 0.0 && (traced || screenReflect)) {
            // Foam where water meets anything at its level (comp.ts): eight directions around the
            // point find banks, rocks, posts and legs within 12 units. A bank or a wading hero fills
            // several; a leaf or a bird one at most. Traced: level rays a unit above the surface.
            // Without ray tracing: last frame's depth, a surface standing near the water's height.
            float contact = 0.0, hits = 0.0;
            float spin = fract(blueNoise.read(uint2(in.position.xy) & 63u).r + u[78].w * 0.618034) * 0.785;
            constexpr sampler fs(filter::nearest, address::clamp_to_edge);
            for (int k = 0; k < 8; k++) {
                float a = float(k) * 0.785398 + spin;
                float c = 0.0;
                #if NATIVE_RT
                if (nativeWaterRT && traced) {
                    RTHit h = rtCast(in.world + float3(0.0, 0.0, 1.0), float3(cos(a), sin(a), 0.0), 12.0, rtScene, rtMaterials);
                    if (h.hit) c = 1.0 - smoothstep(0.0, 12.0, h.t);
                } else
                #endif
                {
                    for (int j = 1; j <= 3 && c == 0.0; j++) {
                        float dist = float(j) * 4.0;
                        float3 q = in.world + float3(cos(a), sin(a), 0.0) * dist;
                        float3 d = q - u[68].xyz;
                        float pz = dot(d, u[71].xyz);
                        if (pz <= u[70].w) break;
                        float2 ndc = float2(dot(d, u[69].xyz) * u[68].w, dot(d, u[70].xyz) * u[69].w) / pz;
                        if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0) break;
                        float2 puv = float2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
                        float od = giDepth.sample(fs, puv + float2(u[67].z, -u[67].w) * 0.5);
                        float nz = u[70].w, fz = u[71].w;
                        float oldZ = nz * fz / (fz - od * (fz - nz));
                        // What stood in front of the water there, and how high it is above the water.
                        float above = (u[68].z + d.z * (oldZ / pz)) - in.world.z;
                        if (pz - oldZ > 0.6 && above > 0.3 && above < 12.0) c = 1.0 - smoothstep(0.0, 12.0, dist - 2.0);
                    }
                }
                contact = max(contact, c);
                hits += step(0.15, c);
            }
            contact *= smoothstep(0.5, 2.0, hits);
            float t = u[5].w;
            float2 fp = in.world.xy * 0.16;
            float nz = 0.5 + 0.25 * sin(fp.x * 1.7 + t * 1.3 + sin(fp.y * 1.3 - t * 0.7) * 2.0)
                           + 0.25 * sin(fp.y * 2.3 - t * 1.1 + sin(fp.x * 1.9 + t) * 1.5);
            float lap = 0.5 + 0.5 * sin(contact * 9.0 - t * 2.2);
            float foamK = smoothstep(0.45, 0.85, contact * (0.75 + 0.35 * lap) + (nz - 0.5) * 0.55);
            foamK = max(foamK, smoothstep(0.86, 0.97, nz) * 0.35) * u[78].y;
            foamK = clamp(foamK + wakeFoam * 0.65, 0.0, 0.9);
            float lum = dot(color, float3(0.2126, 0.7152, 0.0722));
            if (surfaceRiver) {
                float3 water = nativeSRGB(mix(lit, u[10].xyz, fog));
                float white = dot(water, float3(0.299, 0.587, 0.114)) * 1.6 + 0.16;
                color = mix(color, nativeLinear(saturate(mix(water, float3(white), 0.85))), foamK);
            } else {
                color = mix(color, min(mix(color, float3(lum * 1.6 + 0.04), 0.85), float3(1.0)), foamK);
            }
            viewFoam = foamK;
        } else if (river && wakeFoam > 0.01) {
            float foamK = clamp(wakeFoam * 0.65, 0.0, 0.75);
            float lum = dot(color, float3(0.2126, 0.7152, 0.0722));
            color = mix(color, min(mix(color, float3(lum * 1.6 + 0.04), 0.85), float3(1.0)), foamK);
            viewFoam = foamK;
        }
        if (passView != 0) {
            float3 v = passView == 1 ? float3(viewAO)
                     : passView == 2 ? viewGI * 2.0
                     : passView == 3 ? giRaw.read(uint2(in.position.xy / float2(giDepth.get_width(), giDepth.get_height())
                                                       * float2(giRaw.get_width(), giRaw.get_height()))).rgb * 2.0
                     : passView == 4 ? viewReflect * viewReflectK
                     : passView == 5 ? float3(viewFoam) + float3(0.0, 0.0, river ? 0.15 : 0.0)
                     : passView == 6 ? base
                     : passView == 7 ? n * 0.5 + 0.5
                     // 10 shadows: sun visibility in red and blue, the worst point-light shadow in green
                     // (white lit by both, magenta in a fire's shadow, green in the sun's).
                     : passView == 10 ? float3(viewSun, viewPoint, viewSun) * (0.35 + 0.65 * saturate(sunFacingView(n, u)))
                     // 12 specular occlusion on wet ground and water (white sees the sky, black can't); dry ground dark blue.
                     : passView == 12 ? (viewSpecOcc < 0.0 ? float3(0.03, 0.04, 0.12) : float3(viewSpecOcc))
                     : light * 0.5;
            bool isLinearView = (passView == 2 || passView == 3 || passView == 4 || passView == 6 || passView == 8);
            return half4(half3(isLinearView ? saturate(v) : nativeLinear(saturate(v))), 1.0);
        }
        // The WebGL composite keeps contact occlusion on direct light too.
        // Convert its 30% perceptual attenuation to a linear-light multiplier.
        if (u[7].w > 0.5 && !river && in.material.w < 0.01) {
            float contact = mix(1.0, saturate(viewAO), 0.3) * (1.0 - 0.45 * contactShadow);
            color *= contact * contact;
        }
        float3 outColor = color;
        if (ssrK > 0.0) outColor = mix(outColor, min(ssrColor, 4.0), ssrK);
        return half4(half3(outColor + reflectGlow), 1.0);
    }

    struct WorldTargets { half4 color [[color(0)]]; half4 motion [[color(1)]]; };
    // Camera cutaway (u[108] = hero chest xyz, amount): when the ray tracer finds something between
    // the camera and the hero, what lies in a tube round that line, nearer than the hero and above
    // their feet, is screen-doored away. Below cave decks, the wider opening has a solid core
    // and a dithered rim, so the player is readable while the rest of the bridge stays visible.
    // 0 outside the tube, rising to 1 at its core.
    float nativeCutEdge(float3 world, constant float4* u) {
        float3 eye = u[0].xyz, chest = u[108].xyz;
        float3 axis = chest - eye;
        float span = length(axis);
        float t = dot(world - eye, axis) / max(span * span, 1e-4);
        float off = distance(world, eye + axis * saturate(t));
        float inner = mix(9.0, 23.0, u[109].w);
        float outer = mix(16.0, 36.0, u[109].w);
        // Stop past chest so overhead bridge decks close via radialFade instead of slicing horizontally;
        // heroFade still protects the hero's head, hat, and held light.
        float tCut = 1.0 + 10.0 / max(span, 18.0);
        float radialFade = 1.0 - smoothstep(inner, outer, off);
        float tFade = 1.0 - smoothstep(tCut - 0.10, tCut, t);
        float zFade = smoothstep(chest.z - 6.0, chest.z - 1.0, world.z);
        float heroFade = smoothstep(12.0, 20.0, distance(world, chest));
        if (t > -0.05 && t < tCut && off < outer && world.z > chest.z - 6.0)
            return radialFade * tFade * zFade * heroFade * mix(0.75, 1.0, u[109].w);
        return 0.0;
    }
    float nativeCutHash(float2 position, texture2d<float> blueNoise) { return blueNoise.read(uint2(position) & 63u).r; }
    // Depth-only prepass while the cutaway is on: the only discarding shader, and a cheap one.
    fragment void nativeCutDepth(WorldOut in [[stage_in]], constant float4* u [[buffer(1)]],
                                 texture2d<float> blueNoise [[texture(7)]]) {
        if (nativeCutHash(in.position.xy, blueNoise) < u[108].w * nativeCutEdge(in.world, u)) discard_fragment();
    }
    #if NATIVE_RT
    // What water and puddles mirror, traced at half the scene's size a side: their own pass costs less than
    // the same rays in the scene shader, which every dry pixel of ground had to carry. rgb with alpha 1 on water.
    // params: scene pixels per pixel here, 1 when this frame's scene depth is there to test against.
    fragment half4 nativeReflectFragment(WorldOut in [[stage_in]], constant float4* u [[buffer(1)]],
                                         constant float2& params [[buffer(4)]],
                                         texture2d<float> puddleMap [[texture(5)]],
                                         depth2d<float> sceneDepth [[texture(9)]] RT_BIND) {
        bool river = in.material.w < 0.0;
        // Past the edge the scene draws a puddle to, so its edge pixels have something to sample.
        float puddle = !river && in.flags.z > 0.5 ? nativePuddleMask(in.world.xy, u[66].xyz, u[109].x, puddleMap) : 0.0;
        if (!river && puddle <= 0.004) { discard_fragment(); return 0.0h; }
        if (params.y > 0.5) {
            // Behind, or cut away in front of, what the scene shows at every corner of this pixel.
            float nearest = 1e9, furthest = 0.0, nz = u[70].w, fz = u[71].w;
            uint2 last = uint2(sceneDepth.get_width(), sceneDepth.get_height()) - 1u;
            for (int i = 0; i < 4; i++) {
                float2 corner = in.position.xy + (float2(i & 1, i >> 1) - 0.5) * 0.98;
                float z = nz * fz / (fz - sceneDepth.read(min(uint2(corner * params.x), last)) * (fz - nz));
                nearest = min(nearest, z);
                furthest = max(furthest, z);
            }
            if (in.cur.z > furthest + 3.0 || in.cur.z < nearest - 3.0) { discard_fragment(); return 0.0h; }
        }
        float foam = 0.0;
        float3 rings, n;
        if (river) n = nativeRiverNormal(in.world.xy, in.material.w < -1.0 && u[7].w > 0.5, u, rings, foam);
        else {
            rings = nativeRainRings(in.world.xy, u[4].w, u[109].y, true);
            n = nativePuddleNormal(in.normal, in.world.xy, puddle, rings, u);
        }
        float3 view = normalize(u[0].xyz - in.world);
        if (dot(n, view) < 0.0) n = -n;
        // A ray never leaves the screen here: what it misses is the sky.
        float3 r = reflect(-view, n), skyGlow = 0.0;
        RTHit h;
        h.hit = false;
        // The faint rim of a puddle takes the sky alone; only its body is worth a ray.
        if (r.z > -0.2 && (river || puddle > 0.12)) h = rtCast(in.world + n * 0.15, r, river ? 420.0 : 160.0, rtScene, rtMaterials);
        float3 reflection = h.hit ? rtShade(h, u) : rtSky(r, u, skyGlow);
        return half4(half3(min(reflection + skyGlow, 60.0)), 1.0);
    }
    #endif
    // Camera cutaway, inline RT shadow, and water RT function constants are declared above nativeWorldShade.
    fragment WorldTargets nativeWorldFragment(WorldOut in [[stage_in]], constant float4* u [[buffer(1)]],
                                              depth2d<float> shadowMap [[texture(3)]],
                                              depth2d<float> pointMap [[texture(4)]],
                                              texture2d<float> puddleMap [[texture(5)]],
                                              texture2d<float> blueNoise [[texture(7)]],
                                              texture2d<float> giMap [[texture(8)]],
                                              depth2d<float> giDepth [[texture(9)]],
                                              texture2d<float> giRaw [[texture(10)]],
                                              texture2d<float> prevColor [[texture(12)]],
                                              texture2d<half> rtShadowMap [[texture(13)]],
                                              texture2d<float> reflectMap [[texture(14)]] RT_BIND) {
        // Camera cutaway: see nativeCutEdge.
        float cutK = 0.0;
        if (nativeCutaway && u[108].w > 0.01) {
            float edge = nativeCutEdge(in.world, u);
            // The shadows view shows the cut in blue instead of removing it.
            if (int(u[79].x) == 10) cutK = u[108].w * edge;
            else if (nativeCutHash(in.position.xy, blueNoise) < u[108].w * edge) discard_fragment();
        }
        WorldTargets out;
        bool lively = false;
        out.color = nativeWorldShade(in, u, shadowMap, pointMap, puddleMap, blueNoise, giMap, giDepth, giRaw, prevColor, rtShadowMap, reflectMap, lively RT_ARGS);
        if (cutK > 0.0) out.color.rgb = mix(out.color.rgb, half3(0.2, 0.45, 1.0), half(0.7 * cutK));
        // A point that was behind last frame's camera has no history.
        if (in.prev.z <= u[70].w || in.cur.z <= 0.0) { out.motion = half4(0.0); return out; }
        float2 offset = (in.prev.xy / in.prev.z - in.cur.xy / in.cur.z) * float2(0.5, -0.5);
        out.motion = half4(half2(offset), half(in.prev.z), lively ? 3.0 : 1.0);
        return out;
    }
    // Overlay alpha encoding:
    //  (0, 1]     solid rectangle
    //  [-1, 0)    soft radial wisp (alpha fades from centre to rim)
    //  [-3, -2)   filled circle (-2 - a), 1 quad instead of scanline strips
    //  [-5, -4]   textured sprite quad (-4 - a = alpha, texture slot 0)
    //  <= -8      slanted streak from rect.xy along rect.zw: -(8 * width in sixteenths of a pixel + alpha)
    //  >= 2.0     packed 3x5 bitmap glyph: ((alphaByte << 15) | mask15), 1 quad per character
    struct HUDOut { float4 position [[position]]; float4 color; float2 uv; uint mode [[flat]]; uint glyphMask [[flat]]; };
    vertex HUDOut nativeHUDVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                  const device float4* rectangles [[buffer(0)]],
                                  constant float2& size [[buffer(1)]]) {
        constexpr float2 corners[6] = {float2(0,0), float2(1,0), float2(0,1),
                                        float2(1,0), float2(1,1), float2(0,1)};
        float4 rect = rectangles[instance * 2];
        float4 color = rectangles[instance * 2 + 1];
        float2 p = (rect.xy + rect.zw * corners[id]) / size;
        float a = color.a;
        uint mode = 0u;
        uint mask = 0u;
        float2 uv = corners[id] * 2.0 - 1.0;
        if (a >= 2.0) {
            uint packed = uint(a + 0.5);
            a = float((packed >> 15) & 0xFFu) / 255.0;
            mask = packed & 0x7FFFu;
            mode = 3u;
            uv = corners[id];
        } else if (a <= -8.0) {
            float sixteenths = floor(-a / 8.0), k = sixteenths / 16.0;
            a = -a - 8.0 * sixteenths;
            // Half a width past both ends along the longer axis, and a width across the other one.
            float2 way = rect.zw;
            bool steep = abs(way.y) >= abs(way.x);
            float2 end = steep ? float2(0.0, way.y > 0.0 ? k : -k) * 0.5 : float2(way.x > 0.0 ? k : -k, 0.0) * 0.5;
            float2 across = steep ? float2(k, 0.0) : float2(0.0, k);
            p = (rect.xy + mix(-end, way + end, corners[id].y) + across * (corners[id].x - 0.5)) / size;
        } else if (a <= -4.0) {
            a = -a - 4.0;
            mode = 4u;
            uv = corners[id];
        } else if (a <= -2.0) {
            a = -a - 2.0;
            mode = 2u;
        } else if (a < 0.0) {
            a = -a;
            mode = 1u;
        }
        return {float4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0), float4(nativeLinear(color.rgb), a), uv, mode, mask};
    }
    fragment half4 nativeHUDFragment(HUDOut in [[stage_in]],
                                     texture2d<float> hudSprite [[texture(0)]]) {
        float a = in.color.a;
        if (in.mode == 4u) {
            constexpr sampler s(filter::linear, mip_filter::linear, address::clamp_to_edge);
            float4 tex = hudSprite.sample(s, in.uv);
            float outA = tex.a * a;
            if (outA <= 0.001) discard_fragment();
            return half4(half3(tex.rgb * in.color.rgb), half(outA));
        } else if (in.mode == 3u) {
            uint col = min(2u, uint(in.uv.x * 3.0));
            uint row = min(4u, uint(in.uv.y * 5.0));
            if (((in.glyphMask >> (row * 3u + col)) & 1u) == 0u) discard_fragment();
        } else if (in.mode == 2u) {
            if (dot(in.uv, in.uv) > 1.0) discard_fragment();
        } else if (in.mode == 1u) {
            a *= max(0.0, 1.0 - length(in.uv));
        }
        return half4(half3(in.color.rgb), half(a));
    }

    struct PresentOut { float4 position [[position]]; float2 uv; };
    vertex PresentOut nativeFullscreenVertex(uint id [[vertex_id]]) {
        float2 p = float2((id << 1) & 2, id & 2);
        return {float4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0), p};
    }
    fragment half4 nativeInset(PresentOut in [[stage_in]], texture2d<float> src [[texture(0)]],
                               constant float& mode [[buffer(0)]]) {
        constexpr sampler s(filter::linear, address::clamp_to_edge);
        float4 c = src.sample(s, in.uv);
        float3 rgb = mode > 1.5 ? float3(c.a) : mode > 0.5 ? c.rgb * 2.0 : c.rgb;
        // A thin frame so it reads as a picture, not part of the scene.
        float2 e = min(in.uv, 1.0 - in.uv) * float2(src.get_width(), src.get_height());
        if (min(e.x, e.y) < 1.5) rgb = float3(1.0, 0.95, 0.6);
        return half4(half3(saturate(rgb)), 1.0);
    }
    constant float skyBayer[16] = {-8, 0, -6, 2, 4, -4, 6, -2, -5, 3, -7, 1, 7, -1, 5, -3};
    struct SceneTargets { half4 color [[color(0)]]; half4 motion [[color(1)]]; };
    // u[75] = top + horizon row fraction, u[76] = horizon + dither, u[77].x = cloud cover, u[77].w = custom backdrop.
    fragment SceneTargets nativeSky(PresentOut in [[stage_in]], constant float4* u [[buffer(1)]],
                                    texture2d<float> backdrop [[texture(11)]]) {
        if (u[77].w > 0.5) {
            constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
            float3 c = backdrop.sample(nearest, in.uv).rgb;
            float3 linear = nativeLinear(c);
            SceneTargets out;
            out.color = half4(half3(linear), 1.0);
            out.motion = half4(0.0);
            return out;
        }
        float2 size = u[9].zw;
        float2 px = in.uv * size;
        float3 top = u[75].xyz, hor = u[76].xyz;
        float horY = max(1.0, round(size.y * u[75].w));
        float yTop = floor(px.y);
        float3 col = mix(top, hor, clamp(yTop / horY, 0.0, 1.0));
        if (u[76].w > 0.0 && yTop < horY) {
            int2 g = int2(floor(px));
            col += skyBayer[(g.y & 3) * 4 + (g.x & 3)] * u[76].w * 0.4;
        }
        float2 ndc = float2(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
        float3 ray = normalize(u[3].xyz + u[1].xyz * (ndc.x / u[0].w) + u[2].xyz * (ndc.y / u[1].w));
        float focal = u[0].w * size.x * 0.5;
        float3 glow = 0.0;
        col = nativeSkyDetail(col, ray, 2.0 / focal, u, glow);
        float3 c = clamp(floor(col + 0.5), 0.0, 255.0) / 255.0;
        // WebGL's glow target feeds its bloom; here it is headroom the native bloom picks up.
        float3 linear = nativeLinear(c) + saturate(glow);
        SceneTargets out;
        out.color = half4(half3(linear), 1.0);
        out.motion = half4(0.0);
        return out;
    }

    // Camera-facing glow sprites as BILLBOARD_VS / BILLBOARD_FS (billboard.ts).
    // Per sprite: (x, y, z, rx), (ry, r, g, b), (a, glow, 0, 0); colour 0..255.
    struct BillboardOut { float4 position [[position]]; float2 uv; float4 color; float glow; };
    vertex BillboardOut nativeBillboardVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                              const device float4* items [[buffer(0)]],
                                              constant float4* u [[buffer(1)]]) {
        constexpr float2 corners[6] = {float2(-1,-1), float2(1,-1), float2(1,1),
                                        float2(-1,-1), float2(1,1), float2(-1,1)};
        float4 a = items[instance * 3], b = items[instance * 3 + 1], c = items[instance * 3 + 2];
        float2 k = corners[id];
        float3 p = a.xyz + u[1].xyz * (a.w * k.x) + u[2].xyz * (b.x * k.y);
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                k, float4(nativeLinear(b.yzw / 255.0), c.x), c.y};
    }
    fragment SceneTargets nativeBillboardFragment(BillboardOut in [[stage_in]]) {
        float d2 = dot(in.uv, in.uv);
        if (d2 >= 1.0) discard_fragment();
        float fall = 1.0 - d2;
        float a = in.color.a * fall * fall;
        if (a < 0.01) discard_fragment();
        // WebGL writes rgb × min(glow × 1.5, 1.5) to its glow target; here it lifts the sprite above white.
        float lift = min(in.glow * 1.5, 1.5) * saturate(in.color.a * fall) / max(a, 0.01);
        SceneTargets out;
        out.color = half4(half3(in.color.rgb * (1.0 + 0.6 * lift)), half(a));
        // Only alpha is written (blend add): +2 marks the pixel reactive for TAA.
        out.motion = half4(0.0, 0.0, 0.0, 2.0);
        return out;
    }
    #if NATIVE_RT
    // "GI probes" debug view: every probe as a small sphere, each point of it lit by the probe's
    // ambient cube in that direction; a probe marked as in rock is dark red. Drawn into the scene.
    struct ProbeDotOut { float4 position [[position]]; float2 uv; uint probe [[flat]]; };
    vertex ProbeDotOut nativeProbeDebugVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                              constant float4* u [[buffer(1)]], constant float4* grid [[buffer(4)]]) {
        constexpr float2 corners[6] = {float2(-1,-1), float2(1,-1), float2(1,1),
                                        float2(-1,-1), float2(1,1), float2(-1,1)};
        int3 local = int3(int(instance) % PROBE_N, (int(instance) / PROBE_N) % PROBE_N, int(instance) / (PROBE_N * PROBE_N));
        float3 c = probeCellPos(int3(grid[0].xyz) + local, grid);
        float2 k = corners[id];
        float r = 1.1;
        float3 p = c + u[1].xyz * (r * k.x) + u[2].xyz * (r * k.y);
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                k, instance};
    }
    fragment SceneTargets nativeProbeDebugFragment(ProbeDotOut in [[stage_in]], constant float4* u [[buffer(1)]],
                                                   constant float4* grid [[buffer(4)]], texture2d<float> probes [[texture(0)]]) {
        float d2 = dot(in.uv, in.uv);
        if (d2 >= 1.0) discard_fragment();
        int3 local = int3(int(in.probe) % PROBE_N, (int(in.probe) / PROBE_N) % PROBE_N, int(in.probe) / (PROBE_N * PROBE_N));
        int3 cell = int3(grid[0].xyz) + local;
        // The sphere's normal, from its facing disc: right, up, and back toward the camera.
        float3 nrm = normalize(u[1].xyz * in.uv.x + u[2].xyz * in.uv.y - u[3].xyz * sqrt(1.0 - d2));
        float3 rgb = probeLive(probes, cell) ? probeEval(probes, cell, nrm) : float3(0.35, 0.02, 0.02);
        SceneTargets out;
        out.color = half4(half3(rgb), 1.0h);
        out.motion = half4(0.0, 0.0, 0.0, 2.0);
        return out;
    }
    #endif
    float nativeViewDepth(float depth, constant float4* u) {
        float n = u[2].w, f = u[3].w;
        return n * f / (f - depth * (f - n));
    }
    float3 nativeViewRay(float2 uv, constant float4* u) {
        return float3((uv.x * 2.0 - 1.0) / u[0].w, (1.0 - uv.y * 2.0) / u[1].w, 1.0);
    }
    float3 nativeViewPosition(float2 uv, float depth, constant float4* u) {
        return nativeViewRay(uv, u) * nativeViewDepth(depth, u);
    }
    float fogSunVisibility(float3 p, constant float4* u, depth2d<float> shadow) {
        if (u[27].x < 0.5) return 1.0;
        float3 clip = nativeShadowPosition(p, u).xyz;
        float2 uv = clip.xy * float2(0.5, -0.5) + 0.5;
        if (any(uv < 0.01) || any(uv > 0.99) || clip.z <= 0.0 || clip.z >= 1.0) return 1.0;
        constexpr sampler compare(filter::nearest, address::clamp_to_edge, compare_func::less_equal);
        return shadow.sample_compare(compare, uv, clip.z - 0.004);
    }
    float fogPointVisibility(float3 delta, float distance, float range, depth2d<float> atlas) {
        if (distance < 14.5) return 1.0;
        uint face = nativePointFaceIndex(delta);
        float3 axis = nativePointFace(delta, face);
        float edge = 0.5 / float(atlas.get_height());
        float2 uv = clamp(axis.xy / axis.z * float2(0.5, -0.5) + 0.5, edge, 1.0 - edge);
        constexpr sampler compare(filter::nearest, address::clamp_to_edge, compare_func::less_equal);
        return atlas.sample_compare(compare, float2((float(face) + uv.x) / 6.0, uv.y), distance / range - 0.016);
    }
    float nativeFogNoise(float3 p, float time) {
        float3 q = p * float3(0.026, 0.026, 0.048) + time * float3(0.22, 0.09, 0.04);
        float n = sin(q.x + cos(q.y * 1.13 + q.z)) * cos(q.y - sin(q.x * 0.87 - q.z * 0.7));
        float3 fine = p * float3(0.062, 0.058, 0.085) - time * float3(0.30, -0.18, 0.06);
        return clamp(0.72 + 0.54 * n + 0.34 * sin(fine.x + fine.y * 0.7) * cos(fine.y - fine.x * 0.6 + fine.z), 0.12, 1.65);
    }
    // Same Henyey-Greenstein phase as the WebGL volume pass (vol.ts).
    float fogPhase(float cosine, float g) {
        float d = max(0.08, 1.0 + g * g - 2.0 * g * cosine);
        return (1.0 - g * g) / (12.5663706 * d * sqrt(d));
    }
    // The usual fog, with what it never needs compiled out: Little Fire's colours, no lighthouse
    // beam, no extra light shafts, and traced visibility whenever the device traces.
    constant bool nativePlainFog [[function_constant(5)]];
    float4 nativeMarchFog(float2 uv, float depthSample, depth2d<float> sun, depth2d<float> point, constant float4* u,
                          float stepJitter, bool fogRT RT_PARAMS) {
        float3 view = nativeViewRay(uv, u);
        float rayScale = length(view);
        float3 ray = (u[1].xyz * view.x + u[2].xyz * view.y + u[3].xyz) / rayScale;
        float3 eye = u[0].xyz;
        float start = max(14.0, u[2].w * rayScale);
        float end = depthSample >= 1.0 ? 420.0 : min(nativeViewDepth(depthSample, u) * rayScale, 460.0);
        float top = u[47].x;
        bool spot = !nativePlainFog && u[88].w > 0.5;
        float ceiling = max(top + 46.0, spot ? u[88].z + 24.0 : -1e9);
        if (ray.z < -0.0001) start = max(start, (ceiling - eye.z) / ray.z);
        else if (ray.z > 0.0001) end = min(end, (ceiling - eye.z) / ray.z);
        else if (eye.z > ceiling) return float4(0.0);
        float span = end - start;
        if (span < 1.5) return float4(0.0);

        // Reject clearings outside this ray before the march (their swirl reaches 1.5 radii).
        float2 first = (eye + ray * start).xy;
        float2 along = ray.xy * span;
        float invLength = 1.0 / max(dot(along, along), 0.0001);
        ushort mask = 0;
        for (uint i = 0; i < uint(u[48].w); i++) {
            float4 wk = u[49 + i];
            float2 d = wk.xy - first;
            float2 gap = d - along * saturate(dot(d, along) * invLength);
            if (dot(gap, gap) < wk.z * wk.z * 2.25) mask |= ushort(1 << i);
        }
        // Likewise the lights: one whose reach misses the whole segment adds nothing at any step
        // (its burn sphere is a quarter of that reach), so the march skips it.
        float3 segA = eye + ray * start;
        uint lightMask = 0, burnMask = 0;
        for (int j = 0; j < min(4, int(u[10].w)); j++) {
            float4 pos = u[11 + j * 2];
            float t = clamp(dot(pos.xyz - segA, ray), 0.0, span);
            float3 gap = segA + ray * t - pos.xyz;
            float gap2 = dot(gap, gap);
            if (gap2 < pos.w * pos.w) {
                lightMask |= 1u << j;
                // Most rays reach the light but miss its much smaller clearing.
                // Pad the segment test for rounding at the smoothstep boundary.
                float clearR = clamp(pos.w * 0.25, 1.0, 50.0) + 0.01;
                if (gap2 < clearR * clearR) burnMask |= 1u << j;
            }
        }

        float thick = smoothstep(0.20, 0.52, u[46].w);
        float sigma = (0.00125 * u[47].w + 0.0092 * thick) * u[47].z;
        float3 ambient = mix(u[46].xyz, u[5].xyz * 0.55 + u[10].xyz * 0.45, 0.38);
        float sunPhase = 0.34 + 0.35 * pow(saturate(dot(ray, u[7].xyz)), 4.0);
        float3 directional = u[8].xyz * (sunPhase * (0.75 + 1.35 * thick) * u[48].x);
        #if NATIVE_FETCH
        if (nativePlainFog || u[7].w > 0.5) {
            // Little Fire's fog coefficients act on display-space light, before grading.
            ambient = u[116].xyz;
            sunPhase = mix(0.34, 1.0, min(1.75, fogPhase(dot(ray, u[7].xyz), 0.56) * 1.55));
            directional = u[115].xyz * (sunPhase * (0.75 + 1.35 * thick) * u[48].x);
        }
        #endif
        float transmittance = 1.0;
        float3 scatter = float3(0);
        int steps = int(u[48].z);
        float dt = span / float(steps);
        // Traced visibility is kept for two steps: a step apart the answer rarely changes, the fog
        // blends most of last frame in anyway, and the rays were half the march's cost.
        float tracedSun = 1.0;
        float tracedPoint[4] = { 1.0, 1.0, 1.0, 1.0 };
        for (int i = 0; i < steps; i++) {
            bool trace = (i & 1) == 0;
            float3 p = eye + ray * (start + (float(i) + stepJitter) * dt);
            // A spot cone (Tideglass's lighthouse) lights the air above the mist layer too.
            if (spot) {
                float3 sv = p - u[88].xyz;
                float sd = length(sv);
                if (sd > 2.0 && sd < u[90].w) {
                    float align = dot(sv / sd, u[89].xyz);
                    if (align > u[89].w) {
                        float fall = 1.0 - sd / u[90].w;
                        float beam = smoothstep(u[89].w, min(0.999, u[89].w + 0.045), align) * fall * fall;
                        scatter += u[90].xyz * (transmittance * beam * 0.0085 * dt);
                    }
                }
            }
            float h = p.z - top;
            float height = exp(-max(0.0, h) / max(15.0, u[47].y * 1.75));
            height *= 0.42 + 1.05 * (1.0 - smoothstep(-3.0, 20.0, h));
            if (height < 0.015) continue;
            // Wakes hollow out the mist, pile it on their rim, and curl the noise around moving ones.
            float parting = 1.0, rim = 0.0;
            float2 swirl = 0.0;
            for (ushort remaining = mask; remaining != 0; remaining &= remaining - 1) {
                uint index = ctz(uint(remaining));
                float4 wk = u[49 + index];
                float2 off = p.xy - wk.xy;
                float dist = length(off);
                if (dist >= wk.z * 1.5) continue;
                float d = min(dist / max(wk.z, 1.0), 1.5);
                parting *= 1.0 - 0.88 * wk.w * (1.0 - smoothstep(0.12, 1.02, d));
                float2 vel = fogWakeVelocity(index, u);
                float speed = length(vel);
                float ring = exp(-(d - 0.94) * (d - 0.94) * 6.5) * wk.w;
                float2 perp = dist > 0.1 ? float2(-off.y, off.x) / dist : float2(0.0);
                if (speed > 0.05) {
                    swirl += (vel * 14.0 + perp * (speed * 12.0)) * ring;
                    rim += ring * min(0.85, speed * 0.5);
                } else {
                    swirl += perp * (ring * 6.5);
                }
            }
            // Flames burn the air around them clear: a sphere around each point light, a quarter of its
            // reach (at most 50 units), so the flame reads crisply and its glow stays a halo further out.
            float burn = 1.0;
            for (uint remaining = burnMask; remaining != 0; remaining &= remaining - 1) {
                uint j = ctz(remaining);
                float4 pos = u[11 + j * 2];
                float clearR = min(pos.w * 0.25, 50.0);
                burn *= smoothstep(0.35, 1.0, distance(p, pos.xyz) / max(clearR, 1.0));
            }
            float extinction = sigma * height * nativeFogNoise(p + float3(swirl, 0.0), u[5].w) * (parting + rim) * burn;
            float weight = min(transmittance - 0.38, transmittance * (1.0 - exp(-extinction * dt)));
            float3 light = ambient * (0.20 + 0.32 * thick);
            float sunVis = 1.0;
            #if NATIVE_RT
            if (nativePlainFog || u[79].w > 0.5 || fogRT) {
                if (trace) tracedSun = (u[27].x > 0.5 && rtOccluded(p, u[7].xyz, 300.0, rtScene)) ? 0.0 : 1.0;
                sunVis = tracedSun;
            } else
            #endif
            {
                sunVis = fogSunVisibility(p, u, sun);
            }
            light += directional * sunVis;
            for (int j = 0; j < min(4, int(u[10].w)); j++) {
                if (!(lightMask & (1u << j))) continue;
                float4 pos = u[11 + j * 2];
                float3 delta = p - pos.xyz;
                float d2 = dot(delta, delta);
                if (d2 >= pos.w * pos.w) continue;
                float d = sqrt(d2);
                float range = 1.0 - d / pos.w;
                float4 rgb = u[12 + j * 2];
                float energy = rgb.w * range * range;
                if (energy < 0.005) continue;
                float visibility = 1.0;
                #if NATIVE_RT
                // Traced shafts from the two brightest lights (the shadow-mapped one included); one
                // where the frame traces fewer than four (caves: u[79].w = 2).
                if (!nativePlainFog && u[79].w > 0.5 && j < (u[79].w > 3.5 ? 2 : 1) && j + 1 != int(u[27].z)) {
                    if (trace) tracedPoint[j] = (d > 10.0 && rtOccluded(p, -delta / d, d - 10.0, rtScene)) ? 0.0 : 1.0;
                    visibility = tracedPoint[j];
                }
                #endif
                if (j + 1 == int(u[27].z)) {
                    #if NATIVE_RT
                    if (nativePlainFog || u[79].w > 0.5 || fogRT) {
                        float hole = max(2.0, u[8].w);
                        if (trace) tracedPoint[j] = (d > hole && rtOccluded(p, -delta / d, d - hole, rtScene)) ? 0.0 : 1.0;
                        visibility = tracedPoint[j];
                    } else
                    #endif
                    {
                        visibility = fogPointVisibility(delta, d, pos.w, point);
                    }
                }
                #if NATIVE_FETCH
                if (nativePlainFog || u[7].w > 0.5) {
                    float phase = 0.45 + 0.55 * min(1.5, fogPhase(-dot(ray, delta) / max(d, 0.1), 0.35) * 2.0);
                    light += u[117 + j].xyz * (energy * visibility * phase * (0.78 + thick * 0.85) * u[48].y);
                    continue;
                }
                #endif
                light += rgb.xyz * (energy * 1.5 * visibility * (0.45 + thick * 0.38) * u[48].y);
            }
            scatter += light * weight;
            transmittance -= weight;
            if (transmittance <= 0.381) break;
        }
        return float4(scatter, 1.0 - transmittance);
    }
    // Fused volumetric fog march + temporal reprojection: eliminates the intermediate fogVolume pass.
    fragment half4 nativeVolume(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                texture2d<half> hist [[texture(2)]], depth2d<float> sun [[texture(3)]],
                                depth2d<float> point [[texture(4)]], texture2d<float> blueNoise [[texture(7)]],
                                constant float4* u [[buffer(1)]], constant float2& params [[buffer(0)]] RT_BIND) {
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        constexpr sampler linear(filter::linear, address::clamp_to_edge);
        float raw = depth.sample(nearest, in.uv);
        float jitter = u[79].z > 0.5
            ? fract(blueNoise.read(uint2(in.position.xy) & 63u).r + u[78].w * 0.6180340) : 0.5;
        float4 cur = nativeMarchFog(in.uv, raw, sun, point, u, jitter, params.y > 0.5 RT_ARGS);
        if (params.x < 0.5) return half4(cur);
        float z = raw >= 1.0 ? 360.0 : min(nativeViewDepth(raw, u), 360.0);
        float3 v = nativeViewRay(in.uv, u) * z;
        float3 d = u[0].xyz + u[1].xyz * v.x + u[2].xyz * v.y + u[3].xyz * v.z - u[68].xyz;
        float pz = dot(d, u[71].xyz);
        if (pz <= u[70].w) return half4(cur);
        float2 ndc = float2(dot(d, u[69].xyz) * u[68].w, dot(d, u[70].xyz) * u[69].w) / pz;
        float2 prev = float2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
        if (any(prev < 0.005) || any(prev > 0.995)) return half4(cur);
        float4 old = float4(hist.sample(linear, prev));
        return half4(mix(cur, old, 0.72));
    }

    half4 nativeFogSample(float2 uv, depth2d<float> depth, texture2d<half> volume, constant float4* u) {
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        float rawDepth = depth.sample(nearest, uv);
        float z = nativeViewDepth(rawDepth, u);
        float2 dims = float2(volume.get_width(), volume.get_height());
        float2 grid = uv * dims - 0.5;
        float2 base = floor(grid), frac = fract(grid);
        float4 sum = float4(0);
        float weights = 0.0, closest = 1e9;
        float4 nearest4 = float4(0);
        for (uint i = 0; i < 4; i++) {
            float2 offset = float2(i & 1, i >> 1);
            float2 p = (clamp(base + offset, float2(0), dims - 1.0) + 0.5) / dims;
            float sampleZ = nativeViewDepth(depth.sample(nearest, p), u);
            float2 bilinear = mix(1.0 - frac, frac, offset);
            float weight = bilinear.x * bilinear.y * exp(-abs(sampleZ - z) / max(2.0, z * 0.022));
            float4 tap = float4(volume.sample(nearest, p));
            float away = abs(sampleZ - z);
            if (away < closest) { closest = away; nearest4 = tap; }
            sum += tap * weight;
            weights += weight;
        }
        // Thin blades and silhouettes can miss all four half-resolution taps.
        // There, take the tap nearest in depth. (Marching the fog again for those pixels looked the
        // same, and carrying a second march made this pass cost as much as the first.)
        if (weights >= 0.12) return half4(sum / weights);
        float confidence = smoothstep(0.015, 0.12, weights);
        return half4(mix(nearest4, sum / max(weights, 0.015), confidence));
    }
    fragment half4 nativeVolumeResolve(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                       #if NATIVE_FETCH
                                       half4 scene [[color(0)]],
                                       #endif
                                       texture2d<half> volume [[texture(1)]], constant float4* u [[buffer(1)]]) {
        half4 fog = nativeFogSample(in.uv, depth, volume, u);
        #if NATIVE_FETCH
        if (u[7].w > 0.5) {
            // Resolve in the same space as the march. Alpha one replaces the destination
            // through the existing premultiplied pipeline. Retain EDR highlights.
            float3 c = nativeSRGB(float3(scene.rgb)) * (1.0 - float(fog.a)) + float3(fog.rgb);
            return half4(half3(nativeLinear(c)), 1.0h);
        }
        #endif
        return fog;
    }
    fragment half4 nativeVolumeDebug(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                     texture2d<half> volume [[texture(1)]], constant float4* u [[buffer(1)]]) {
        half4 fog = nativeFogSample(in.uv, depth, volume, u);
        return half4(half3(fog.a * half(0.65)) + fog.rgb * half(1.7), 1.0);
    }
    fragment half4 nativeAO(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                             constant float4* u [[buffer(1)]]) {
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        float raw = depth.sample(nearest, in.uv);
        float3 center = nativeViewPosition(in.uv, raw, u);
        float3 normal = normalize(cross(dfdx(center), dfdy(center)));
        if (raw >= 1.0) return half4(1.0);
        constexpr float radius = 11.0;
        float2 size = float2(depth.get_width(), depth.get_height());
        float pixels = clamp(radius * 0.5 * u[0].w * size.x / center.z, 1.5, 5.0);
        constexpr float2 taps[6] = {float2(1,0), float2(-1,0), float2(0,1), float2(0,-1),
                                     float2(0.5,0.5), float2(-0.5,-0.5)};
        float occ = 0.0;
        for (uint i = 0; i < 6; i++) {
            float2 uv = in.uv + round(taps[i] * pixels) / size;
            if (any(uv <= 0.0) || any(uv >= 1.0)) continue;
            float3 delta = nativeViewPosition(uv, depth.sample(nearest, uv), u) - center;
            float d = max(length(delta), 0.001);
            occ += max(dot(normal, delta / d) - 0.12, 0.0) * (1.0 - smoothstep(1.5, radius, d));
        }
        return half4(half3(1.0 - occ * 0.08), 1.0);
    }
    fragment half4 nativeBloomExtract(PresentOut in [[stage_in]], texture2d<half> scene [[texture(0)]]) {
        constexpr sampler linearSample(filter::linear, address::clamp_to_edge);
        half3 rgb = scene.sample(linearSample, in.uv).rgb;
        half peak = max(rgb.r, max(rgb.g, rgb.b));
        half shoulder = clamp(peak - half(0.48), half(0), half(0.28));
        half energy = max(peak - half(0.76), half(0)) + shoulder * shoulder / half(0.56);
        return half4(rgb * (energy / max(peak, half(0.001))), 1);
    }
    fragment half4 nativeBloomBlur(PresentOut in [[stage_in]], texture2d<half> source [[texture(0)]],
                                   constant float2& step [[buffer(0)]]) {
        constexpr sampler linearSample(filter::linear, address::clamp_to_edge);
        half3 c = source.sample(linearSample, in.uv).rgb * half(0.227027);
        c += (source.sample(linearSample, in.uv + step * 1.384615).rgb
            + source.sample(linearSample, in.uv - step * 1.384615).rgb) * half(0.316216);
        c += (source.sample(linearSample, in.uv + step * 3.230769).rgb
            + source.sample(linearSample, in.uv - step * 3.230769).rgb) * half(0.070270);
        return half4(c, 1);
    }
    fragment half4 nativeBloomAdd(PresentOut in [[stage_in]], texture2d<half> source [[texture(0)]],
                                  texture2d<half> wide [[texture(1)]], constant float2& gains [[buffer(2)]]) {
        constexpr sampler linearSample(filter::linear, address::clamp_to_edge);
        half3 rgb = source.sample(linearSample, in.uv).rgb * half(gains.x);
        if (gains.y > 0.0) rgb += wide.sample(linearSample, in.uv).rgb * half(gains.y);
        return half4(rgb, 1);
    }
    fragment half4 nativePresentFragment(PresentOut in [[stage_in]], texture2d<half> scene [[texture(0)]],
                                          constant float& limit [[buffer(0)]]) {
        constexpr sampler pixelSampler(filter::nearest, address::clamp_to_edge);
        return half4(min(scene.sample(pixelSampler, in.uv).rgb, half3(limit)), 1.0);
    }

    // Temporal AA, ported from shared/arcade/gpu/shaders/taa.ts. Motion comes from the
    // scene's motion target: last frame's camera (u[68...71]) plus each mover's own
    // motion from the shared framebuffer. The sky, which writes none, is rebuilt
    // from depth and projected with last frame's camera.
    half3 taaYCoCg(half3 c) {
        return half3(dot(c, half3(0.25h, 0.5h, 0.25h)), dot(c, half3(0.5h, 0.0h, -0.5h)), dot(c, half3(-0.25h, 0.5h, -0.25h)));
    }
    half3 taaRGB(half3 c) { return half3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
    // 5-tap Catmull-Rom (the corner taps dropped): a sharp history read.
    half3 taaHistory(texture2d<half> hist, float2 uv) {
        constexpr sampler s(filter::linear, address::clamp_to_edge);
        float2 sz = float2(hist.get_width(), hist.get_height());
        float2 p = uv * sz;
        float2 t1 = floor(p - 0.5) + 0.5;
        float2 f = p - t1;
        float2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
        float2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
        float2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
        float2 w3 = f * f * (-0.5 + 0.5 * f);
        float2 w12 = w1 + w2;
        float2 tc0 = (t1 - 1.0) / sz, tc3 = (t1 + 2.0) / sz, tc12 = (t1 + w2 / w12) / sz;
        half3 r = hist.sample(s, float2(tc12.x, tc0.y)).rgb * half(w12.x * w0.y)
                + hist.sample(s, float2(tc0.x, tc12.y)).rgb * half(w0.x * w12.y)
                + hist.sample(s, tc12).rgb * half(w12.x * w12.y)
                + hist.sample(s, float2(tc3.x, tc12.y)).rgb * half(w3.x * w12.y)
                + hist.sample(s, float2(tc12.x, tc3.y)).rgb * half(w12.x * w3.y);
        half w = half(w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
        return max(r / w, half3(0.0h));
    }
    // Where an unjittered screen position was last frame; z = last frame's view depth.
    float3 taaReproject(float2 uv, float rawDepth, constant float4* u) {
        float3 v = nativeViewPosition(uv, rawDepth, u);
        float3 p = u[0].xyz + u[1].xyz * v.x + u[2].xyz * v.y + u[3].xyz * v.z;
        float3 d = p - u[68].xyz;
        float z = dot(d, u[71].xyz);
        if (z <= u[70].w) return float3(-1.0, -1.0, z);
        float2 ndc = float2(dot(d, u[69].xyz) * u[68].w, dot(d, u[70].xyz) * u[69].w) / z;
        return float3(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5, z);
    }
    // p: x = history valid, y = sample falloff (upscaling), z = output peak, w = upscaling.
    fragment half4 nativeTAA(PresentOut in [[stage_in]], texture2d<half> cur [[texture(0)]],
                             depth2d<float> depth [[texture(1)]], depth2d<float> prevDepth [[texture(2)]],
                             texture2d<half> hist [[texture(3)]], texture2d<float> motion [[texture(4)]],
                             constant float4* u [[buffer(1)]],
                             constant float4& p [[buffer(0)]]) {
        float2 outSz = float2(hist.get_width(), hist.get_height());
        float2 rSz = float2(cur.get_width(), cur.get_height());
        int2 rMax = int2(rSz) - 1;
        float2 uv = in.position.xy / outSz;
        // Jitter in texture space (NDC y points up): this frame's, and last frame's.
        float2 jitUv = float2(u[67].x, -u[67].y) * 0.5;
        float2 prevJitUv = float2(u[67].z, -u[67].w) * 0.5;
        bool upscale = p.w > 0.5;
        float2 pj = uv * rSz + jitUv * rSz;
        int2 c0 = upscale ? int2(floor(pj)) : int2(in.position.xy);
        float2 outPerR = outSz / rSz;

        half3 m1 = half3(0.0h), m2 = half3(0.0h);
        half4 acc = half4(0.0h);
        half wSum = 0.0h, wMax = 0.0h;
        float nearD = 2.0;
        int2 nearPx = clamp(c0, int2(0), rMax);
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                int2 q = clamp(c0 + int2(x, y), int2(0), rMax);
                half4 c = cur.read(uint2(q));
                if (upscale) {
                    // Distance in output pixels: rational approximation of exp(-p.y * d^2).
                    float2 d = (float2(c0 + int2(x, y)) + 0.5 - pj) * outPerR;
                    float t = p.y * dot(d, d);
                    half w = half(1.0 / (1.0 + t + 0.5 * t * t));
                    acc += c * w;
                    wSum += w;
                    wMax = max(wMax, w);
                }
                half3 yc = taaYCoCg(c.rgb);
                m1 += yc;
                m2 += yc * yc;
                float dz = depth.read(uint2(q));
                if (dz < nearD) { nearD = dz; nearPx = q; }
            }
        }
        half4 now = upscale ? acc / max(wSum, 1e-4h) : cur.read(uint2(clamp(c0, int2(0), rMax)));
        if (!upscale) wMax = 1.0h;
        if (p.x < 0.5) return now;
        half3 mean = m1 * (1.0h / 9.0h);
        half3 sigma = sqrt(max(m2 * (1.0h / 9.0h) - mean * mean, half3(0.0h)));

        // The nearest surface's motion, so a moving edge carries its own history.
        // back: xy = uv offset to last frame, z = last frame's view depth.
        // Alpha: 1 = surface motion, 0 = none (sky), plus 2 per glow sprite on top (reactive).
        float4 mv = motion.read(uint2(nearPx));
        bool reactive = motion.read(uint2(clamp(c0, int2(0), rMax))).a > 1.5;
        float3 back;
        if (fmod(mv.a, 2.0) > 0.5) {
            back = mv.xyz;
        } else {
            // Surfaces always write motion; none means it was behind last frame's camera.
            if (nearD < 1.0) return now;
            float2 nearUv = (float2(nearPx) + 0.5) / rSz - jitUv;
            float3 sky = taaReproject(nearUv, nearD, u);
            if (sky.x < 0.0) return now;
            back = float3(sky.xy - nearUv, sky.z);
        }
        float2 prevUv = uv + back.xy;
        if (any(prevUv < 0.0) || any(prevUv > 1.0)) return now;

        // Disocclusion: 5-tap cross around where this was last frame.
        float2 prevDepthUv = prevUv + prevJitUv;
        int2 prevPx = int2(clamp(prevDepthUv, 0.0, 0.9999) * rSz);
        float oldDepth = prevDepth.read(uint2(prevPx));
        oldDepth = min(oldDepth, prevDepth.read(uint2(clamp(prevPx + int2(-1, 0), int2(0), rMax))));
        oldDepth = min(oldDepth, prevDepth.read(uint2(clamp(prevPx + int2( 1, 0), int2(0), rMax))));
        oldDepth = min(oldDepth, prevDepth.read(uint2(clamp(prevPx + int2( 0,-1), int2(0), rMax))));
        oldDepth = min(oldDepth, prevDepth.read(uint2(clamp(prevPx + int2( 0, 1), int2(0), rMax))));
        float n = u[70].w, f = u[71].w;
        float oldZ = n * f / (f - oldDepth * (f - n));
        bool moved = (nearD >= 1.0) != (oldDepth >= 1.0) ||
            (nearD < 1.0 && abs(back.z - oldZ) > max(1.0, back.z * 0.03));

        // Clip the history toward the neighbourhood's colour box.
        half3 h = taaYCoCg(taaHistory(hist, prevUv));
        half boxK = moved ? 0.6h : 1.25h;
        half3 lo = mean - sigma * boxK, hi = mean + sigma * boxK;
        half3 ctr = 0.5h * (lo + hi), ext = max(0.5h * (hi - lo), half3(1e-4h));
        half3 rel = (h - ctr) / ext;
        half m = max(abs(rel.x), max(abs(rel.y), abs(rel.z)));
        if (m > 1.0h) h = ctr + (h - ctr) / m;

        // Faster pixels lean on this frame.
        half speedPx = half(length((prevUv - uv) * rSz));
        half a = upscale ? max(mix(0.12h, 0.4h, saturate(speedPx * 0.125h)), moved ? 0.3h : 0.0h) * wMax
                         : max(mix(0.1h, 0.35h, saturate(speedPx * 0.125h)), moved ? 0.3h : 0.0h);
        // Sprites carry no motion of their own: lean on this frame so they do not smear.
        if (reactive) a = max(a, 0.55h * (upscale ? wMax : 1.0h));
        half3 col = mix(taaRGB(h), now.rgb, a);
        return half4(clamp(col, half3(0.0h), half3(half(p.z))), 1.0h);
    }
    // To the drawable. After temporal upscaling it sharpens (contrast-adaptive, as AMD's CAS).
    float3 nativeEncode(float3 x) {
        x = max(x, 0.0);
        return select(x * 12.92, 1.055 * pow(x, float3(1.0 / 2.4)) - 0.055, x > 0.0031308);
    }
    // Depth of field (dof.ts): blur amount at view depth z for focus f = (distance, amount),
    // tilt-shift shaped: a band round the subject stays sharp, nearer ground and the far world soften.
    float dofNear(float z, float2 f) { return (1.0 - smoothstep(f.x * 0.3, f.x * 0.72, z)) * 0.7 * f.y; }
    float dofCoc(float z, float2 f) { return max(smoothstep(f.x * 1.2, f.x * 2.8, z) * f.y, dofNear(z, f)); }
    // Blur amount at half res, raised by the near-field spill: a blurred object right in front of
    // the camera spreads over what lies behind it, as a lens does (two rings of nearer neighbours).
    fragment half4 nativeDOFCoc(PresentOut in [[stage_in]], depth2d<float> depth [[texture(1)]],
                                constant float4* u [[buffer(1)]], constant float2& f [[buffer(2)]]) {
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        float z = nativeViewDepth(depth.sample(nearest, in.uv), u);
        float2 radius = 5.0 / 320.0 * float2(float(depth.get_height()) / float(depth.get_width()), 1.0);
        float spill = 0.0;
        for (int i = 0; i < 8; i++) {
            float a = float(i) * 0.785398 + 0.39;
            float2 o = float2(cos(a), sin(a)) * radius;
            float z1 = nativeViewDepth(depth.sample(nearest, in.uv + o), u);
            float z2 = nativeViewDepth(depth.sample(nearest, in.uv + o * 2.0), u);
            if (z1 < z) spill = max(spill, dofNear(z1, f));
            if (z2 < z) spill = max(spill, dofNear(z2, f) * 0.5);
        }
        return half4(half(saturate(max(dofCoc(z, f), spill))), 0.0, 0.0, 1.0);
    }
    // p: xy = tap step (uv), z = first pass (blur amount from depth; later, from alpha).
    fragment half4 nativeDOF(PresentOut in [[stage_in]], texture2d<float> src [[texture(0)]],
                             depth2d<float> depth [[texture(1)]], constant float4* u [[buffer(1)]],
                             constant float4& p [[buffer(0)]], constant float2& focus [[buffer(2)]]) {
        constexpr sampler linear(filter::linear, address::clamp_to_edge);
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        constexpr float wts[5] = {0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216};
        float2 d = p.xy;
        float3 acc = 0.0;
        float wAcc = 0.0;
        for (int i = -4; i <= 4; i++) {
            float2 q = saturate(in.uv + d * float(i));
            float4 s = src.sample(linear, q);
            float c = p.z > 0.5 ? dofCoc(nativeViewDepth(depth.sample(nearest, q), u), focus) : s.a;
            float w = wts[abs(i)] * c;
            acc += s.rgb * w;
            wAcc += w;
        }
        float3 rgb = wAcc > 1e-4 ? acc / wAcc : src.sample(linear, in.uv).rgb;
        return half4(half3(rgb), half(saturate(wAcc)));
    }
    // p: x = output peak, y = sharpen (0 = off), z = vignette, w = grain.
    // q: x = grain seed, y = history pixels per game pixel (the grain holds one value per game pixel),
    //    zw = depth-of-field focus (distance, amount; 0 = off).
    fragment half4 nativeFinish(PresentOut in [[stage_in]], texture2d<half> scene [[texture(0)]],
                                texture2d<half> soft [[texture(1)]], texture2d<half> coc [[texture(2)]],
                                texture2d<float> grade [[texture(3)]],
                                constant float4& p [[buffer(0)]], constant float4& q [[buffer(1)]],
                                constant float4* u [[buffer(2)]]) {
        int2 mx = int2(scene.get_width(), scene.get_height()) - 1;
        int2 px = clamp(int2(in.uv * float2(mx + 1)), int2(0), mx);
        // Heat shimmer (u[110...113], as comp.ts): rows above a fire swim sideways a pixel or two.
        if (u[110].w > 0.0 || u[111].w > 0.0 || u[112].w > 0.0 || u[113].w > 0.0) {
            float shimmer = 0.0;
            for (int i = 0; i < 4; i++) {
                float4 h = u[110 + i];
                if (h.w <= 0.0) continue;
                float up = (h.y - in.uv.y) / h.z;
                float side = abs(in.uv.x - h.x) / max(h.z * 0.32 * float(mx.y + 1) / float(mx.x + 1), 1e-4);
                shimmer += h.w * smoothstep(-0.05, 0.2, up) * (1.0 - smoothstep(0.6, 1.25, up)) * (1.0 - smoothstep(0.45, 1.0, side));
            }
            if (shimmer > 0.0) {
                // In game rows (about 320 high), scaled to this target's supersampling.
                float scale = float(mx.y + 1) / 320.0;
                float wave = sin(in.uv.y * 320.0 * 0.55 - u[4].w * 9.0) * 1.6 * min(shimmer, 1.0) * scale;
                px.x = clamp(px.x + int(floor(wave + 0.5)), 0, mx.x);
            }
        }
        half3 rgb = scene.read(uint2(px)).rgb;
        if (p.y > 0.0) {
            half3 nn = scene.read(uint2(clamp(px + int2(0, 1), int2(0), mx))).rgb;
            half3 ss = scene.read(uint2(clamp(px - int2(0, 1), int2(0), mx))).rgb;
            half3 ee = scene.read(uint2(clamp(px + int2(1, 0), int2(0), mx))).rgb;
            half3 ww = scene.read(uint2(clamp(px - int2(1, 0), int2(0), mx))).rgb;
            half3 lo = min(rgb, min(min(nn, ss), min(ee, ww)));
            half3 hi = max(rgb, max(max(nn, ss), max(ee, ww)));
            half3 amp = sqrt(saturate(min(lo, 1.0h - hi) / max(hi, half3(1e-4h))));
            half3 k = amp * half(-1.0 / mix(8.0, 5.0, p.y));
            rgb = (rgb + (nn + ss + ee + ww) * k) / (1.0h + 4.0h * k);
        }
        if (q.w > 0.01) {
            constexpr sampler linear(filter::linear, address::clamp_to_edge);
            half fy = half(q.w);
            half4 blurred = soft.sample(linear, in.uv);
            // Stay sharp where few soft texels were gathered; at most two thirds soft.
            half k = coc.sample(linear, in.uv).r * 0.68h * smoothstep(0.05h, 0.35h, blurred.a);
            half3 e = mix(sqrt(max(rgb, half3(0.0h))), sqrt(max(blurred.rgb, half3(0.0h))), k);
            // A miniature's colour: a touch more saturation and contrast.
            half l = dot(e, half3(0.299h, 0.587h, 0.114h));
            e = mix(half3(l), e, 1.0h + 0.08h * fy);
            half3 dr = saturate(e);
            e += (dr * dr * (3.0h - 2.0h * dr) - dr) * (0.08h * fy);
            e = max(e, half3(0.0h));
            rgb = e * e;
        }
        // Apply 1D LUT + saturation once per output pixel in linear HDR (preserving EDR headroom > 1.0).
        rgb = half3(nativeGradeLinear(float3(rgb), u, grade));
        // Vignette and grain as POST_FINISH_GLSL (comp.ts), in perceptual (gamma-2) space.
        if (p.z > 0.0 || p.w > 0.0) {
            half3 e = sqrt(max(rgb, half3(0.0h)));
            if (p.z > 0.0) {
                float2 v = in.uv * 2.0 - 1.0;
                e *= half(clamp(1.0 - smoothstep(0.32, 1.65, dot(v, v)) * min(0.65, p.z * 0.38), 0.25, 1.0));
            }
            if (p.w > 0.0) {
                float2 cell = q.y < 0.0 ? floor(in.position.xy / -q.y) : floor(float2(px) / max(q.y, 1.0));
                half n = half(nativeHash12(cell + float2(q.x * 17.3, q.x * 31.7)) - 0.5);
                e += n * half(0.045 * clamp(p.w / 180.0, 0.3, 1.0));
            }
            e = max(e, half3(0.0h));
            rgb = e * e;
        }
        return half4(clamp(rgb, half3(0.0h), half3(half(p.x))), 1.0h);
    }

    // Denoised traced GI (WebGL's GI-lit mode, traced): trace from the depth buffer, accumulate
    // over frames along the motion vectors, then an edge-aware à-trous blur. Next frame's world
    // shader reads the result where each surface was. rgb = indirect light to add (bounce and
    // half the sky light), a = ambient visibility.
    // `sz` is the GI grid (half the render size by default); depth is read at the matching texel.
    float giDepthAt(int2 px, float2 sz, depth2d<float> depth) {
        float2 dsz = float2(depth.get_width(), depth.get_height());
        int2 q = clamp(px, int2(0), int2(sz) - 1);
        return depth.read(uint2((float2(q) + 0.5) * dsz / sz));
    }
    float3 giWorld(int2 px, float2 sz, depth2d<float> depth, constant float4* u, thread float& raw) {
        raw = giDepthAt(px, sz, depth);
        float2 uv = (float2(clamp(px, int2(0), int2(sz) - 1)) + 0.5) / sz - float2(u[67].x, -u[67].y) * 0.5;
        float3 v = nativeViewPosition(uv, raw, u);
        return u[0].xyz + u[1].xyz * v.x + u[2].xyz * v.y + u[3].xyz * v.z;
    }
    // Face normal from depth: the flatter of the two neighbours on each axis (no smearing over edges).
    float3 giNormal(int2 px, float2 sz, depth2d<float> depth, constant float4* u, float3 p) {
        float r;
        float3 l = giWorld(px - int2(1, 0), sz, depth, u, r), rt = giWorld(px + int2(1, 0), sz, depth, u, r);
        float3 dn = giWorld(px + int2(0, 1), sz, depth, u, r), up = giWorld(px - int2(0, 1), sz, depth, u, r);
        float3 dx = length(rt - p) < length(p - l) ? rt - p : p - l;
        float3 dy = length(dn - p) < length(p - up) ? dn - p : p - up;
        float3 n = cross(dx, dy);
        n *= rsqrt(max(dot(n, n), 1e-12));
        return dot(n, u[0].xyz - p) < 0.0 ? -n : n;
    }
    struct GIHistory { half4 value [[color(0)]]; half4 count [[color(1)]]; };

    // Screen-space GI for devices without ray tracing (Apple TV A12/A15), after WebGL's AOGI_FS:
    // two slices round the surface normal, and on each side a horizon march over four distance
    // bands. A tap that rises above the horizon so far occludes (AO, near bands) and passes on
    // the light this frame's scene left there (bounce, all bands). Same output as the traced GI,
    // read by next frame's world shader: rgb = indirect light (plus half the sky light when there
    // is a sky, as the traced GI), a = ambient visibility.
    // params: xy = GI grid size, z = bounce gain, w = frame (blue-noise rotation).
    // World-space 3D radiance volume (64×64×24) for the non-RT path: ports WebGL's radiance-vol.ts
    // as a single Metal compute dispatch, giving SSGI true off-screen wrap-around fire/torch bounce.
    constant float3 RAD_VOXEL_STEP = float3(5.0, 5.0, 4.0);
    constant float3 RAD_INV_EXTENT = float3(1.0 / 320.0, 1.0 / 320.0, 1.0 / 96.0);
    kernel void nativeRadVolUpdate(texture3d<half, access::sample> prevVol [[texture(0)]],
                                   texture3d<half, access::write> nextVol [[texture(1)]],
                                   texture2d<float> scene [[texture(2)]],
                                   depth2d<float> depth [[texture(3)]],
                                   depth2d<float> pointDepth [[texture(4)]],
                                   constant float4* radParams [[buffer(0)]],
                                   constant float4* u [[buffer(1)]],
                                   uint3 gid [[thread_position_in_grid]]) {
        if (gid.x >= 64 || gid.y >= 64 || gid.z >= 24) return;
        constexpr sampler linear3d(filter::linear, address::clamp_to_edge);
        constexpr sampler linear2d(filter::linear, mip_filter::linear, address::clamp_to_edge);
        constexpr sampler nearest2d(filter::nearest, address::clamp_to_edge);
        float3 origin = radParams[0].xyz;
        float hasPrev = radParams[0].w;
        float3 prevOrigin = radParams[1].xyz;
        float3 wp = origin + (float3(gid) + 0.5) * RAD_VOXEL_STEP;

        // 1. Reproject previous frame's radiance at this world position (clean decay so moving lights don't streak).
        float4 prev = float4(0.0);
        if (hasPrev > 0.5) {
            float3 pUvw = (wp - prevOrigin) * RAD_INV_EXTENT;
            if (all(pUvw > 0.005) && all(pUvw < 0.995)) {
                prev = float4(prevVol.sample(linear3d, pUvw)) * float4(0.88, 0.88, 0.88, 0.92);
            }
        }

        // 2. Project into current camera: inject visible lit surfaces or carve empty air.
        float3 dCam = wp - u[0].xyz;
        float z = dot(dCam, u[3].xyz);
        float3 injRad = float3(0.0);
        float injOcc = 0.0;
        bool hitSurface = false;
        bool inAir = false;
        if (z > u[2].w && z < u[3].w * 0.95) {
            float2 ndc = float2(dot(dCam, u[1].xyz) * u[0].w, dot(dCam, u[2].xyz) * u[1].w) / z;
            float2 uv = float2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
            if (all(uv > 0.005) && all(uv < 0.995)) {
                float raw = depth.sample(nearest2d, uv);
                if (raw < 1.0) {
                    float surfZ = nativeViewDepth(raw, u);
                    if (surfZ < u[3].w * 0.95) {
                        float dz = z - surfZ;
                        if (abs(dz) < 6.5) {
                            hitSurface = true;
                            float3 sCol = scene.sample(linear2d, uv, level(1.5)).rgb;
                            injRad = all(isfinite(sCol)) ? clamp(sCol, 0.0, 8.0) : float3(0.0);
                            injOcc = 1.0;
                        } else if (dz < -7.5) {
                            inAir = true;
                        }
                    }
                }
            }
        }

        // 3. Inject nearby point lights (campfires, torches, spells) even when off-screen or behind hills.
        float3 lightCore = float3(0.0);
        float lightOcc = 0.0;
        int ptCount = min(8, int(u[10].w));
        for (int i = 0; i < ptCount; i++) {
            float4 pos = u[11 + i * 2];
            float3 dv = wp - pos.xyz;
            float d2 = dot(dv, dv);
            if (d2 >= pos.w * pos.w) continue;
            float d = sqrt(d2);
            float range = 1.0 - d / max(pos.w, 1.0);
            float4 rgb = u[12 + i * 2];
            float atten = rgb.w * range * sqrt(max(range, 0.0));
            if (atten <= 0.01) continue;
            float vis = 1.0;
            if (i + 1 == int(u[27].z)) {
                vis = fogPointVisibility(dv, d, pos.w, pointDepth);
            }
            float core = 1.0 - smoothstep(2.0, 11.0, d);
            float lc = dot(rgb.xyz, float3(0.2126, 0.7152, 0.0722));
            float3 lCol = max(lc + (rgb.xyz - lc) * 1.25, 0.0);
            lightCore += lCol * (atten * vis * (0.14 + 0.85 * core));
            lightOcc = max(lightOcc, core * 0.75);
        }
        lightCore = min(lightCore, float3(8.0));

        float4 outV = prev;
        if (hitSurface) {
            float4 target = float4(min(injRad + lightCore * 0.20, float3(8.0)), max(injOcc, lightOcc));
            outV = mix(prev, target, hasPrev > 0.5 ? 0.35 : 1.0);
        } else if (lightOcc > 0.05) {
            float4 target = float4(lightCore, lightOcc);
            outV = mix(prev, target, hasPrev > 0.5 ? 0.40 : 1.0);
        } else if (inAir) {
            outV = float4(prev.rgb * 0.65, prev.a * 0.65);
        } else if (length(lightCore) > 0.02) {
            outV.rgb = max(outV.rgb, lightCore * 0.25);
            outV.a = max(outV.a, min(0.35, length(lightCore) * 0.20));
        }
        if (!all(isfinite(outV))) outV = float4(0.0);
        nextVol.write(half4(half3(clamp(outV.rgb, 0.0, 8.0)), half(clamp(outV.a, 0.0, 1.0))), gid);
    }

    float4 sampleRadVol(texture3d<half> radVol, float3 wp, float3 origin) {
        constexpr sampler linear3d(filter::linear, address::clamp_to_edge);
        float3 uvw = (wp - origin) * RAD_INV_EXTENT;
        if (any(uvw < 0.01) || any(uvw > 0.99)) return float4(0.0);
        float3 edge = smoothstep(float3(0.01), float3(0.09), uvw) * smoothstep(float3(0.01), float3(0.09), 1.0 - uvw);
        float mask = edge.x * edge.y * edge.z;
        float4 v = float4(radVol.sample(linear3d, uvw));
        return float4(v.rgb * mask, v.a * mask);
    }

    // Emitter glow gain. Bloom feeds GI, GI lights the scene, the scene feeds bloom: the loop has to
    // lose energy, so the glow is clamped and kept weak.
    #define SSGI_GLOW 0.8
    fragment half4 nativeSSGI(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                              texture2d<float> scene [[texture(1)]], texture2d<float> hist [[texture(2)]],
                              depth2d<float> prevDepth [[texture(3)]], texture2d<float> bloom [[texture(4)]],
                              texture2d<float> blueNoise [[texture(7)]],
                              texture3d<half> radVol [[texture(8)]],
                              constant float4* u [[buffer(1)]], constant float4& params [[buffer(0)]],
                              constant float& histValid [[buffer(2)]],
                              constant float4& radOrigin [[buffer(3)]]) {
        // A port of WebGL's AOGI_FS (aogi.ts) in its GI-lit mode: GTAO visibility and bent normal,
        // horizon-visibility bounce over five distance bands per side, three slices a frame.
        // The scene it reads is already lit by last frame's GI, so light keeps bouncing.
        constexpr sampler linear(filter::linear, mip_filter::linear, address::clamp_to_edge);
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        float2 sz = params.xy;
        int2 px = int2(in.position.xy);
        float raw;
        float3 P = giWorld(px, sz, depth, u, raw);
        if (raw >= 1.0) {
            // Sky: the average ambient, so a surface moving into this pixel next frame isn't black.
            float3 avgAmb = u[77].z > 0.5 ? 0.25 * (u[5].xyz + u[6].xyz) : 0.0;
            return half4(half3(avgAmb), 1.0);
        }
        float3 eye = u[0].xyz;
        float3 V = normalize(eye - P);
        float3 N = giNormal(px, sz, depth, u, P);
        if (dot(N, V) < 0.0) N = -N;
        float2 jitter = float2(u[67].x, -u[67].y) * 0.5;
        float2 fullSz = float2(depth.get_width(), depth.get_height());
        // Base-resolution pixels (640 wide) per depth texel, so the bands keep their reach with Crisp.
        float detail = fullSz.x / 640.0;
        float z0 = dot(P - eye, u[3].xyz);
        // Projection to depth texels: uv = (x / z * u[0].w + 1) / 2, so pixels per unit at depth z.
        float focalPx = u[0].w * 0.5 * fullSz.x;
        float2 uv0 = (float2(px) + 0.5) / sz;
        float2 bn = blueNoise.read(uint2(px) & 63u).rg;
        float ang0 = fract(bn.x + params.w * 0.6180340) * M_PI_F;
        float jr = fract(bn.y + params.w * 0.6180340 * 1.6180339);
        constexpr float bands[6] = {0.5, 4.0, 8.0, 14.0, 34.0, 72.0};
        const float R_ao = 16.0, R_gi = 72.0;
        float visSum = 0.0, wSum = 0.0;
        float3 giAcc = 0.0, bentAcc = 0.0, glowAcc = 0.0;
        float glowW = 0.0;
        int slices = clamp(int(u[114].z), 1, 3);
        for (int k = 0; k < slices; k++) {
            float ang = ang0 + float(k) * (M_PI_F / float(slices));
            float2 d2 = float2(cos(ang), sin(ang));
            float3 dirW = u[1].xyz * d2.x + u[2].xyz * d2.y;
            float3 orthoDir = dirW - V * dot(dirW, V);
            float ol = length(orthoDir);
            if (ol < 1e-5) continue;
            orthoDir /= ol;
            float3 sliceN = cross(V, orthoDir);
            float3 projN = N - sliceN * dot(N, sliceN);
            float projNLen = length(projN);
            if (projNLen < 1e-5) continue;
            float3 nSlice = projN / projNLen;
            float cosN = saturate(dot(nSlice, V));
            float sinN = clamp(dot(nSlice, orthoDir), -1.0, 1.0);
            float nAng = atan2(sinN, cosN);
            float cBase[2] = {-sinN, sinN};
            float cMaxAo[2] = {-sinN, sinN};
            float cMaxGi[2] = {-sinN, sinN};
            float3 giSlice = 0.0;
            // Screen step: uv y runs down while the up vector runs up.
            float2 uvDir = float2(d2.x, -d2.y) / fullSz;
            for (int i = 0; i < 5; i++) {
                float ws = mix(bands[i], bands[i + 1], fract(jr + float(i) * 0.61803399));
                float stepPx = clamp(ws * focalPx / max(z0, 1.0), (float(i) + 1.0) * detail, 96.0 * detail);
                float tapLod = clamp(log2(stepPx) - 1.0, 0.75, 5.0);
                for (int side = 0; side < 2; side++) {
                    float2 suv = uv0 + uvDir * (side == 0 ? stepPx : -stepPx);
                    if (any(suv <= 0.0) || any(suv >= 1.0)) continue;
                    // Glow of emitters drawn without depth (flames, glowing pickups are billboards the
                    // horizon march can't see): their bloom around the point spills onto it.
                    float ug0 = ws / R_gi, fall0 = (1.0 - ug0 * ug0) * (1.0 - ug0 * ug0);
                    float3 glow = clamp(bloom.sample(linear, suv).rgb, 0.0, 6.0);
                    if (all(isfinite(glow))) glowAcc += glow * fall0;
                    glowW += 1.0;
                    float sRaw = depth.sample(nearest, suv);
                    if (sRaw >= 1.0) continue;
                    float3 sv = nativeViewPosition(suv - jitter, sRaw, u);
                    float3 W = eye + u[1].xyz * sv.x + u[2].xyz * sv.y + u[3].xyz * sv.z - P;
                    float dist = length(W);
                    if (dist <= 0.25 || dist >= R_gi) continue;
                    float3 L = W / dist;
                    float rawCos = dot(L, V) - 0.035;
                    if (dist < R_ao) {
                        float ua = dist / R_ao;
                        cMaxAo[side] = max(cMaxAo[side], mix(cBase[side], rawCos, saturate(1.0 - ua * ua)));
                    }
                    if (rawCos > cMaxGi[side]) {
                        float nDotL = max(dot(N, L), 0.0);
                        if (nDotL > 0.02) {
                            float ug = dist / R_gi;
                            float fallGi = (1.0 - ug * ug) * (1.0 - ug * ug);
                            float dVis = saturate(rawCos - cMaxGi[side]);
                            float3 rad = clamp(scene.sample(linear, suv, level(tapLod)).rgb, 0.0, 8.0);
                            if (all(isfinite(rad))) giSlice += rad * (nDotL * fallGi * dVis);
                        }
                        cMaxGi[side] = rawCos;
                    }
                }
            }
            float h1 = acos(clamp(cMaxAo[0], -1.0, 1.0));
            float h2 = acos(clamp(cMaxAo[1], -1.0, 1.0));
            float arc1 = 0.25 * (-cos(2.0 * h1 - nAng) + cosN + 2.0 * h1 * sinN);
            float arc2 = 0.25 * (-cos(2.0 * h2 + nAng) + cosN - 2.0 * h2 * sinN);
            float maxArc = max(cosN + nAng * sinN, 1e-4);
            visSum += projNLen * saturate((arc1 + arc2) / maxArc);
            // Bent normal: the cosine-weighted mean open direction of the slice (Jimenez 2016).
            float b0 = -acos(clamp(cMaxGi[1], -1.0, 1.0));
            float b1 = acos(clamp(cMaxGi[0], -1.0, 1.0));
            float t0 = (6.0 * sin(b0 - nAng) - sin(3.0 * b0 - nAng) + 6.0 * sin(b1 - nAng) - sin(3.0 * b1 - nAng)
                + 16.0 * sin(nAng) - 3.0 * (sin(b0 + nAng) + sin(b1 + nAng))) / 12.0;
            float t1 = (-cos(3.0 * b0 - nAng) - cos(3.0 * b1 - nAng) + 8.0 * cos(nAng)
                - 3.0 * (cos(b0 + nAng) + cos(b1 + nAng))) / 12.0;
            bentAcc += (orthoDir * t0 + V * t1) * projNLen;
            wSum += projNLen;
            giAcc += giSlice * projNLen;
        }
        float rawAo = saturate(visSum / max(wSum, 1e-4));
        float aoF = mix(1.0, pow(rawAo, 1.35), 0.78);
        float3 bounce = giAcc * (1.6 / max(wSum, 1e-4)) + glowAcc * (SSGI_GLOW / max(glowW, 1.0));
        if (radOrigin.w > 0.5) {
            // World-space radiance volume bounce: sample 4 rotated hemisphere directions biased
            // slightly above the tangent plane so warm campfire/torch light wraps around trees,
            // rocks and cave walls even when off-screen or occluded.
            float3 tA = normalize(abs(N.z) < 0.9 ? cross(N, float3(0.0, 0.0, 1.0)) : cross(N, float3(1.0, 0.0, 0.0)));
            float3 tB = cross(N, tA);
            float3 worldBounce = float3(0.0);
            for (int j = 0; j < 4; j++) {
                float a = ang0 * 2.0 + float(j) * (M_PI_F * 0.5);
                float3 dir = normalize(tA * cos(a) + tB * sin(a) + N * 0.42);
                float4 s1 = sampleRadVol(radVol, P + N * 3.0 + dir * 16.0, radOrigin.xyz);
                float4 s2 = sampleRadVol(radVol, P + N * 3.0 + dir * 34.0, radOrigin.xyz);
                worldBounce += s1.rgb * (0.35 + 0.65 * s1.a) * 0.65 + s2.rgb * (0.35 + 0.65 * s2.a) * 0.45;
            }
            bounce += min(worldBounce * 0.42, float3(2.8));
        }
        float bl = length(bentAcc);
        float3 bent = bl > 1e-4 ? bentAcc / bl : N;
        if (dot(bent, N) < 0.05) bent = normalize(bent + N * (0.05 - dot(bent, N)));
        // Same output as the traced GI: rgb = bounce plus half the sky light (the world shader
        // keeps the other half of its ambient, times a), a = ambient visibility.
        float3 rgb = bounce * (0.48 * params.z);
        if (u[77].z > 0.5) {
            // Match nativeGITrace's sky light: the sky dome along the bent normal, normalized to
            // the game's ambient luminance at zenith, so non-RT GI has the same cool sky hue as RT GI.
            float3 lumW = float3(0.2126, 0.7152, 0.0722);
            float scale = dot(u[5].xyz, lumW) / max(dot(rtSky(float3(0.0, 0.0, 1.0), u), lumW), 1e-4);
            rgb += 0.5 * rtSky(bent, u) * scale * aoF;
        }
        float4 now = float4(rgb, aoF);
        // One NaN would spread through the filter, the history and the lit scene it reads back.
        if (!all(isfinite(now))) now = float4(0.0, 0.0, 0.0, 1.0);
        now.rgb = min(now.rgb, 8.0);
        // Temporal accumulation, as WebGL's resolve: about 16 frames on a still surface, 4 moving.
        if (histValid > 0.5) {
            float2 uvNow = uv0 - jitter;
            float3 back = taaReproject(uvNow, raw, u);
            if (all(back.xy > 0.0) && all(back.xy < 1.0)) {
                float od = prevDepth.sample(nearest, back.xy + float2(u[67].z, -u[67].w) * 0.5);
                float nz = u[70].w, fz = u[71].w;
                float oldZ = nz * fz / (fz - od * (fz - nz));
                if (od < 1.0 && abs(oldZ - back.z) < max(0.8, back.z * 0.04)) {
                    float movePx = length((back.xy - uvNow) * sz);
                    float4 old = hist.sample(nearest, back.xy);
                    if (all(isfinite(old))) now = mix(now, old, mix(0.94, 0.75, saturate(movePx / 4.0)));
                }
            }
        }
        return half4(now);
    }
    #if NATIVE_RT
    // Fused GI+AO ray trace + temporal accumulation: avoids intermediate giRaw write/read.
    fragment GIHistory nativeGITrace(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                     depth2d<float> prevDepth [[texture(1)]], texture2d<float> hist [[texture(2)]],
                                     texture2d<float> count [[texture(3)]], texture2d<float> motion [[texture(4)]],
                                     texture2d<float> blueNoise [[texture(7)]], constant float4* u [[buffer(1)]],
                                     constant float4& params [[buffer(0)]], texture2d<float> probes [[texture(5)]],
                                     constant float4* grid [[buffer(4)]] RT_BIND) {
        constexpr sampler s(filter::linear, address::clamp_to_edge);
        float2 sz = params.xy;
        float valid = params.z;
        int2 px = int2(in.position.xy);
        float raw;
        float3 p = giWorld(px, sz, depth, u, raw);
        GIHistory out;
        if (raw >= 1.0) {
            out.value = half4(0.0, 0.0, 0.0, 1.0);
            out.count = half4(1.0);
            return out;
        }
        float3 n = giNormal(px, sz, depth, u, p);
        float z = dot(p - u[0].xyz, u[3].xyz);
        float3 t1 = normalize(cross(n, abs(n.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
        float3 t2 = cross(n, t1);
        // Spatiotemporal blue noise: one slice per frame, shifted along R2 each time the slices wrap.
        uint frameN = uint(u[78].w);
        uint slices = max(1u, blueNoise.get_height() / 64u);
        float2 base2 = fract(blueNoise.read((uint2(px) & 63u) + uint2(0u, (frameN % slices) * 64u)).rg
                             + float(frameN / slices) * float2(0.7548777, 0.5698403));
        float open = 0.0;
        float3 bounce = 0.0, sky = 0.0;
        // How dark the scene's ambient is (night, caves): 0 in daylight, 1 in the dark.
        float3 lumW = float3(0.2126, 0.7152, 0.0722);
        float dark = 1.0 - saturate(sqrt(max(dot(u[5].xyz, lumW), 0.0)) * 4.0);
        // Rays per pixel from last frame: 2× base where enclosed (AO < 0.5) or history is new, else base.
        float2 here = (float2(px) + 0.5) / sz;
        int baseRays = max(1, int(params.w + 0.5));
        int rays = (valid > 0.5 && hist.sample(s, here).a >= 0.5 && count.sample(s, here).r >= 4.0) ? baseRays : baseRays * 2;
        for (int k = 0; k < rays; k++) {
            float2 xi = fract(base2 + float(k) * float2(0.7548777, 0.5698403));
            float r = sqrt(xi.x), phi = 6.2831853 * xi.y;
            float3 d = t1 * (r * cos(phi)) + t2 * (r * sin(phi)) + n * sqrt(max(0.0, 1.0 - xi.x));
            // In the dark (night, caves) rays reach further and far walls keep more of their bounce.
            RTHit h = rtCast(p + n * (0.08 + z * 0.002), d, mix(64.0, 96.0, dark), rtScene, rtMaterials);
            if (!h.hit || (h.sway && h.t < 3.0)) { open += 1.0; sky += rtSkySheen(d, u, true); continue; }
            float aoNear = 1.0 - smoothstep(3.0, 14.0, h.t);
            float bounceW = 1.0 - smoothstep(mix(10.0, 24.0, dark), mix(56.0, 90.0, dark), h.t);
            open += 1.0 - aoNear;
            // Glow within a flame's reach of a light is the light-aimed ray's job (below), not this one's.
            float3 hitLight = rtBounce(h, u, 1.0 + 1.5 * dark, rtNearLight(h.p, u));
            // Second bounce, nearly free: last frame's GI where the ray landed, when that spot was on
            // screen and not hidden then. Light builds up over frames and reaches round corners.
            bool onScreen = false;
            float3 hc = nativePrevClip(h.p, u);
            float2 huv = hc.xy / max(hc.z, 1e-4) * float2(0.5, -0.5) + 0.5;
            if (valid > 0.5 && hc.z > u[70].w && all(huv > 0.0) && all(huv < 1.0)) {
                float hd = prevDepth.sample(s, huv);
                float nz = u[70].w, fz = u[71].w;
                float hz = nz * fz / (fz - hd * (fz - nz));
                if (hd < 1.0 && abs(hz - hc.z) < max(0.8, hc.z * 0.04)) {
                    float l = dot(h.color, lumW);
                    hitLight += max(l + (h.color - l) * 1.25, 0.0) * hist.sample(s, huv).rgb;
                    onScreen = true;
                }
            }
            // Off screen (or hidden last frame): the probe grid's light there instead.
            if (!onScreen) {
                float l = dot(h.color, lumW);
                hitLight += max(l + (h.color - l) * 1.25, 0.0) * probeIrradiance(probes, grid, h.p, h.n);
            }
            bounce += hitLight * bounceW;
        }
        // Back to the two-ray scale the gains were tuned on.
        float perRay = 2.0 / float(rays);
        bounce *= perRay; sky *= perRay; open *= perRay;
        // Light-aimed ray (next-event estimation): pick one light by brightness over distance², aim
        // into a cone round its flame, and count the glow it hits, weighted by the cone and the pick.
        // Hemisphere rays rarely find a flame a few units across; this finds it every frame.
        {
            uint near = nativeLightMask(p.xy, u);
            float wsum = 0.0;
            for (uint mask = near; mask != 0u; mask &= mask - 1u) wsum += rtLightWeight(int(ctz(mask)), p, u);
            if (wsum > 0.0) {
                float2 xl = fract(base2 + float2(0.3819660, 0.7548777));
                float pick = xl.x * wsum, pdf = 0.0;
                int li = 0;
                for (uint mask = near; mask != 0u; mask &= mask - 1u) {
                    int i = int(ctz(mask));
                    float w = rtLightWeight(i, p, u);
                    li = i; pdf = w / wsum;
                    if (pick < w) break;
                    pick -= w;
                }
                float3 to = nativeLightPos(li, u).xyz - p;
                float dist = length(to);
                if (dist > RT_FLAME_R + 0.5 && pdf > 0.0) {
                    float3 w0 = to / dist;
                    float cosMax = sqrt(max(0.0, 1.0 - (RT_FLAME_R / dist) * (RT_FLAME_R / dist)));
                    float cosT = mix(1.0, cosMax, xl.y);
                    float sinT = sqrt(max(0.0, 1.0 - cosT * cosT));
                    float ph = 6.2831853 * nativeHash12(float2(px) + float(frameN) * 7.13);
                    float3 a1 = normalize(cross(w0, abs(w0.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
                    float3 a2 = cross(w0, a1);
                    float3 d = a1 * (sinT * cos(ph)) + a2 * (sinT * sin(ph)) + w0 * cosT;
                    float cosN = dot(d, n);
                    if (cosN > 0.0) {
                        RTHit h = rtCast(p + n * (0.08 + z * 0.002), d, dist + RT_FLAME_R, rtScene, rtMaterials);
                        if (h.hit && h.emission > 0.0) {
                            // Two-ray scale: an average of L over cosine-weighted rays is E/π; the cone
                            // estimate of the same is L cosθ / (π pdf) = L cosθ · 2(1 − cosMax).
                            float3 le = rtBounce(h, u, 1.0 + 1.5 * dark, false);
                            bounce += le * (cosN * 2.0 * (1.0 - cosMax) / pdf) * 2.0;
                        }
                    }
                }
            }
        }
        float3 add = bounce * (0.5 * 0.42 * u[78].z);
        if (u[77].z > 0.5) {
            // Sky through the open rays, at the game's ambient level (the zenith matches it): half the ambient.
            float scale = dot(u[5].xyz, lumW) / max(dot(rtSkySheen(float3(0.0, 0.0, 1.0), u, true), lumW), 1e-4);
            add += sky * 0.25 * scale;
        }
        // Occlusion eases off in the dark, where it would take away most of the little ambient left.
        float4 now = float4(add, mix(1.0, open * 0.5, mix(0.85, 0.55, dark)));
        out.value = half4(now);
        out.count = half4(1.0);
        if (valid < 0.5) return out;
        float2 uv = (float2(px) + 0.5) / sz;
        float2 jitUv = float2(u[67].x, -u[67].y) * 0.5, prevJitUv = float2(u[67].z, -u[67].w) * 0.5;
        float2 msz = float2(motion.get_width(), motion.get_height());
        float4 mv = motion.read(uint2(clamp((float2(px) + 0.5) * msz / sz, float2(0.0), msz - 1.0)));
        float3 back;
        if (fmod(mv.a, 2.0) > 0.5) back = mv.xyz;
        else {
            float3 c = taaReproject(uv - jitUv, raw, u);
            if (c.x < 0.0) return out;
            back = float3(c.xy - (uv - jitUv), c.z);
        }
        float2 prevUv = uv + back.xy;
        if (any(prevUv < 0.0) || any(prevUv > 1.0)) return out;
        float od = prevDepth.sample(s, prevUv + prevJitUv);
        float nearZ = u[70].w, farZ = u[71].w;
        float oldZ = nearZ * farZ / (farZ - od * (farZ - nearZ));
        if (od >= 1.0 || abs(oldZ - back.z) > max(0.6, back.z * 0.025)) return out;
        float frames = min(count.sample(s, prevUv).r + 1.0, 32.0);
        out.value = half4(mix(hist.sample(s, prevUv), now, 1.0 / frames));
        out.count = half4(frames);
        return out;
    }
    #endif
    // One à-trous step (3×3 taps `step` apart, 9 taps vs 25 — 64% less ALU & bandwidth).
    fragment half4 nativeGIFilter(PresentOut in [[stage_in]], texture2d<float> src [[texture(0)]],
                                  depth2d<float> depth [[texture(1)]], texture2d<float> count [[texture(2)]],
                                  constant float4* u [[buffer(1)]], constant float& step [[buffer(0)]]) {
        float2 sz = float2(src.get_width(), src.get_height());
        int2 px = int2(in.position.xy);
        float raw;
        float3 p = giWorld(px, sz, depth, u, raw);
        float4 center = src.read(uint2(px));
        if (raw >= 1.0) return half4(center);
        float3 nrm = giNormal(px, sz, depth, u, p);
        float z = dot(p - u[0].xyz, u[3].xyz);
        float frames = count.read(uint2(px)).r;
        float reach = step * (frames < 4.0 ? 2.0 : 1.0);
        constexpr float kw[2] = {0.5, 0.25};
        float4 sum = 0.0;
        float wSum = 0.0;
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                int2 q = clamp(px + int2(x, y) * int(reach), int2(0), int2(sz) - 1);
                float qRaw;
                float3 qp = giWorld(q, sz, depth, u, qRaw);
                if (qRaw >= 1.0) continue;
                float plane = abs(dot(qp - p, nrm)) + 0.25 * max(0.0, length(qp - p) - reach * z * 0.01);
                float w = kw[abs(x)] * kw[abs(y)] * exp(-plane / (0.12 + z * 0.004));
                sum += src.read(uint2(q)) * w;
                wSum += w;
            }
        }
        return half4(wSum > 1e-5 ? sum / wSum : center);
    }
    #if NATIVE_RT
    // Half-res same-frame depth-buffer RT shadow trace: 1 sun ray + 1..2 point-light rays with zero
    // overdraw, temporally accumulated (up to 8 frames) into rgba8Unorm (r=sun, g=light0, b=light1, a=count/8).
    fragment half4 nativeRTShadowTrace(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                       depth2d<float> prevDepth [[texture(1)]], texture2d<half> hist [[texture(2)]],
                                       texture2d<float> blueNoise [[texture(7)]], constant float4* u [[buffer(1)]],
                                       constant float4& params [[buffer(0)]] RT_BIND) {
        constexpr sampler s(filter::linear, address::clamp_to_edge);
        float2 sz = params.xy;
        int2 px = int2(in.position.xy);
        float raw;
        float3 p = giWorld(px, sz, depth, u, raw);
        if (raw >= 1.0) return half4(1.0h, 1.0h, 1.0h, 0.125h);
        float3 n = giNormal(px, sz, depth, u, p);
        float z = dot(p - u[0].xyz, u[3].xyz);
        float3 origin = p + n * (0.12 + z * 0.002);
        uint frameN = uint(u[78].w);
        float2 xi = fract(blueNoise.read(uint2(px) & 63u).gr + float(frameN) * float2(0.7548777, 0.5698403));

        float sunVis = 1.0;
        if (u[27].x > 0.5 && dot(n, u[7].xyz) > 0.0) {
            float3 sd = u[7].xyz;
            float3 t1 = normalize(cross(sd, abs(sd.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
            float3 t2 = cross(sd, t1);
            float r = 0.012 * sqrt(xi.x), phi = 6.2831853 * xi.y;
            float3 dir = normalize(sd + t1 * (r * cos(phi)) + t2 * (r * sin(phi)));
            sunVis = rtOccluded(origin, dir, 400.0, rtScene) ? 0.0 : 1.0;
        }

        int maxLights = min(int(params.w + 0.5), int(u[10].w));
        float pVis0 = 1.0, pVis1 = 1.0;
        for (int i = 0; i < maxLights; i++) {
            float4 lp = nativeLightPos(i, u);
            float3 delta = lp.xyz - p;
            float d = length(delta);
            float reach = saturate(1.0 - d / max(lp.w, 0.01));
            float hole = (i + 1 == int(u[27].z)) ? max(2.0, u[8].w) : 10.0;
            if (reach <= 0.0 || d <= hole + 2.0) continue;
            float2 lxi = fract(xi + float(i + 1) * float2(0.3819660, 0.7548777));
            float jz = lxi.x * 2.0 - 1.0, jphi = 6.2831853 * lxi.y;
            float jr = sqrt(max(0.0, 1.0 - jz * jz));
            float spread = (i + 1 == int(u[27].z)) ? 3.5 : 2.5;
            float3 target = lp.xyz + float3(jr * cos(jphi), jr * sin(jphi), jz) * spread;
            float3 to = target - origin;
            float td = length(to);
            float vis = (td > hole + 1.0 && rtOccluded(origin, to / td, td - hole, rtScene)) ? 0.0 : 1.0;
            if (i == 0) pVis0 = vis;
            else pVis1 = vis;
        }

        half3 now = half3(half(sunVis), half(pVis0), half(pVis1));
        if (params.z < 0.5) return half4(now, 0.125h);
        float2 uv = (float2(px) + 0.5) / sz;
        float2 jitUv = float2(u[67].x, -u[67].y) * 0.5, prevJitUv = float2(u[67].z, -u[67].w) * 0.5;
        float3 back = taaReproject(uv - jitUv, raw, u);
        if (back.x <= 0.0 || back.x >= 1.0 || back.y <= 0.0 || back.y >= 1.0) return half4(now, 0.125h);
        float od = prevDepth.sample(s, back.xy + prevJitUv);
        float nearZ = u[70].w, farZ = u[71].w;
        float oldZ = nearZ * farZ / (farZ - od * (farZ - nearZ));
        if (od >= 1.0 || abs(oldZ - back.z) > max(0.6, back.z * 0.025)) return half4(now, 0.125h);
        half4 prev = hist.sample(s, back.xy);
        float frames = min(float(prev.a) * 8.0 + 1.0, 8.0);
        return half4(mix(prev.rgb, now, half(1.0 / frames)), half(frames * 0.125));
    }
    // Single 3×3 depth+normal edge-aware bilateral pass for half-res RT shadows.
    fragment half4 nativeRTShadowFilter(PresentOut in [[stage_in]], texture2d<half> src [[texture(0)]],
                                        depth2d<float> depth [[texture(1)]], constant float4* u [[buffer(1)]]) {
        float2 sz = float2(src.get_width(), src.get_height());
        int2 px = int2(in.position.xy);
        float raw;
        float3 p = giWorld(px, sz, depth, u, raw);
        half4 center = src.read(uint2(px));
        if (raw >= 1.0) return center;
        float3 nrm = giNormal(px, sz, depth, u, p);
        float z = dot(p - u[0].xyz, u[3].xyz);
        constexpr half kw[2] = {0.5h, 0.25h};
        half3 sum = half3(0.0h);
        half wSum = 0.0h;
        float invDenom = 1.0 / (0.12 + z * 0.004);
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                int2 q = clamp(px + int2(x, y), int2(0), int2(sz) - 1);
                float qRaw;
                float3 qp = giWorld(q, sz, depth, u, qRaw);
                if (qRaw >= 1.0) continue;
                float plane = abs(dot(qp - p, nrm)) + 0.25 * max(0.0, length(qp - p) - z * 0.01);
                half w = kw[abs(x)] * kw[abs(y)] * half(exp(-plane * invDenom));
                sum += src.read(uint2(q)).rgb * w;
                wSum += w;
            }
        }
        return half4(wSum > 1e-4h ? sum / wSum : center.rgb, center.a);
    }
    #endif
    """
}
