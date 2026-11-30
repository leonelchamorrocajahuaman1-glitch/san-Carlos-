// Texture fixes + mesh optimisation for the Tripo tin. Usage: node tools/prepare-glb.mjs raw.glb assets/butterly-tin.glb
// Needs: @gltf-transform/core,extensions,functions@4, meshoptimizer, sharp
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { weld, simplify, textureCompress, meshopt, prune, dedup } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
await MeshoptSimplifier.ready; await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(process.argv[2]);
const mat = doc.getRoot().listMaterials()[0];
const colT = mat.getBaseColorTexture(), ormT = mat.getMetallicRoughnessTexture();
const col = await sharp(Buffer.from(colT.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const orm = await sharp(Buffer.from(ormT.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const c = col.data, o = orm.data, N = col.info.width * col.info.height;
const cl = v => v < 0 ? 0 : v > 255 ? 255 : v;
const st = { cream: 0, gold: 0, cobalt: 0, cookie: 0 };
for (let i = 0; i < N; i++) {
  const p = i * 4, r = c[p], g = c[p + 1], b = c[p + 2];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0, metal = o[p + 2];
  if (mn > 165 && mx - mn < 55) { // cream band
    c[p] = cl(r * 1.0 + 4); c[p + 1] = cl(g * 0.985); c[p + 2] = cl(b * 0.93);
    o[p + 2] = 10; o[p + 1] = 120; st.cream++;
  } else if (b > r + 30 && b > g + 20) { // cobalt paint
    o[p + 2] = Math.min(metal, 140); o[p + 1] = Math.max(60, Math.min(110, o[p + 1])); st.cobalt++;
  } else if (metal >= 128 && r > b + 25 && g > b + 5 && mx > 80) { // gold trim
    c[p] = cl(r * 1.08); c[p + 2] = cl(b * 0.55); o[p + 2] = 250; o[p + 1] = 70; st.gold++;
  } else if (metal < 128 && sat > 0.35 && r > b) { // cookie
    c[p] = cl(r * 1.04); c[p + 1] = cl(g * 0.93); c[p + 2] = cl(b * 0.62); st.cookie++;
  }
}
console.log(st);
const W = col.info.width, H = col.info.height;
colT.setImage(await sharp(c, { raw: { width: W, height: H, channels: 4 } }).removeAlpha().png().toBuffer()).setMimeType('image/png');
ormT.setImage(await sharp(o, { raw: { width: W, height: H, channels: 4 } }).removeAlpha().png().toBuffer()).setMimeType('image/png');
mat.setMetallicFactor(1).setRoughnessFactor(1);

await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.12, error: 0.0004 }));

// area-weighted smooth normals grouped by position; keep original where dot < 0.5
for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
  const pos = prim.getAttribute('POSITION'), nor = prim.getAttribute('NORMAL'), idx = prim.getIndices();
  const P = pos.getArray(), On = nor.getArray(), I = idx.getArray(), V = pos.getCount();
  const key = new Map(), gid = new Int32Array(V);
  for (let v = 0; v < V; v++) { const k = `${P[v*3].toFixed(6)},${P[v*3+1].toFixed(6)},${P[v*3+2].toFixed(6)}`; let g = key.get(k); if (g === undefined) { g = key.size; key.set(k, g); } gid[v] = g; }
  const acc = new Float64Array(key.size * 3);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t]*3, b = I[t+1]*3, d = I[t+2]*3;
    const ux = P[b]-P[a], uy = P[b+1]-P[a+1], uz = P[b+2]-P[a+2], vx = P[d]-P[a], vy = P[d+1]-P[a+1], vz = P[d+2]-P[a+2];
    const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx; // length = 2*area
    for (const v of [I[t], I[t+1], I[t+2]]) { const g = gid[v]*3; acc[g]+=nx; acc[g+1]+=ny; acc[g+2]+=nz; }
  }
  const Nn = new Float32Array(V * 3); let kept = 0;
  for (let v = 0; v < V; v++) {
    const g = gid[v]*3; let x = acc[g], y = acc[g+1], z = acc[g+2]; const l = Math.hypot(x, y, z) || 1; x/=l; y/=l; z/=l;
    const ox = On[v*3], oy = On[v*3+1], oz = On[v*3+2], ol = Math.hypot(ox, oy, oz) || 1;
    if ((x*ox + y*oy + z*oz) / ol < 0.5) { Nn[v*3]=ox/ol; Nn[v*3+1]=oy/ol; Nn[v*3+2]=oz/ol; kept++; } else { Nn[v*3]=x; Nn[v*3+1]=y; Nn[v*3+2]=z; }
  }
  nor.setArray(Nn);
  console.log('verts', V, 'tris', I.length / 3, 'kept original normals', kept);
}
await doc.transform(
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [2048, 2048], quality: 90 }),
  prune(), dedup(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(process.argv[3], doc);
