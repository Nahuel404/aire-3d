// Render: WebGPU directo sobre los mismos buffers del solver (sin copias). Sólo lee los campos; nunca los modifica.
import { spline } from './geometry.js'
import { DECL } from './wgsl.js'
export const GROUPS = [['case', 'Gabinete'], ['glass', 'Vidrio'], ['mesh', 'Perforados'], ['board', 'Placa y RAM'], ['gpu', 'GPU'], ['aio', 'Radiador y bloque'], ['hose', 'Mangueras'], ['psu', 'Fuente'], ['fan', 'Ventiladores'], ['cable', 'Cables'], ['desk', 'Escritorio']]
export const FIELDS = [['T', 'Temperatura', '°C'], ['v', 'Velocidad', 'm/s'], ['p', 'Presión', 'Pa'], ['w', 'Vorticidad', '1/s'], ['s', 'Estancamiento', '%'], ['r', 'Recirculación', '%'], ['o', 'Procedencia', '']]
const NP = 60000, TR = 12, NS = 900, SL = 220

const V = `struct Vw { vp:mat4x4<f32>, eye:vec4<f32>, fg:vec4<f32>, bg:vec4<f32>, res:vec4<f32>, rng:vec4<f32>, sl:vec4<f32>, lo:vec4<f32>, hi:vec4<f32>, dom0:vec4<f32>, dom1:vec4<f32>, al:array<vec4<f32>,3>, mode:vec4<u32>, pt:vec4<f32>, pc:vec4<u32>, vt:vec4<u32>, vx:vec4<f32> };
struct Par { nx:u32, ny:u32, nz:u32, N:u32, nu:f32, alpha:f32, rho:f32, gb:f32, dtmax:f32, cfl:f32, cs:f32, tamb:f32, tauAvg:f32, cp:f32, nFan:u32, nNode:u32, accel:f32, fanK:f32, p2:f32, p3:f32 };
fn ramp(k:u32, t0:f32)->vec3<f32> { let t=clamp(t0,0.0,1.0)*5.0; let i=u32(min(t,4.0)); let f=t-f32(i);
 var a=array<vec3<f32>,18>(vec3(.16,.36,.85),vec3(.12,.68,.86),vec3(.36,.80,.45),vec3(.97,.82,.25),vec3(.96,.45,.16),vec3(.86,.10,.18),
  vec3(.23,.16,.46),vec3(.20,.36,.62),vec3(.13,.56,.60),vec3(.25,.74,.48),vec3(.67,.86,.29),vec3(.99,.93,.35),
  vec3(.13,.35,.88),vec3(.45,.65,.95),vec3(.80,.85,.90),vec3(.90,.84,.80),vec3(.95,.58,.42),vec3(.82,.13,.16));
 return mix(a[k*6u+i],a[k*6u+i+1u],f); }
fn prov(c:u32)->vec3<f32> { var a=array<vec3<f32>,6>(vec3(.55),vec3(.27,.60,1.),vec3(.70,.50,1.),vec3(.16,.80,.52),vec3(1.,.62,.22),vec3(1.,.40,.62)); return a[min(c,5u)]; }
`
export const RAMPS = [['#295cd9', '#1faddb', '#5ccc73', '#f7d140', '#f57329', '#db1a2e'], ['#3b2975', '#335c9e', '#218f99', '#40bd7a', '#abdb4a', '#fced59'], ['#2159e0', '#73a6f2', '#ccd9e6', '#e6d6cc', '#f2946b', '#d12129']]
export const PROV_COLORS = ['#8c8c8c', '#4599ff', '#b380ff', '#29cc85', '#ff9e38', '#ff669e']
const LOOK = `
fn gx(d:u32,i:u32)->vec4<f32> { return geo[select(select(P.nx+P.ny,P.nx,d==1u),0u,d==0u)+i]; }
fn nn(d:u32)->u32 { return select(select(P.nz,P.ny,d==1u),P.nx,d==0u); }
fn find(d:u32,x:f32)->u32 { var a=0u; var b=nn(d)-1u; for (var k=0u;k<13u && a<b;k++) { let m=(a+b+1u)/2u; if (gx(d,m).x<=x) { a=m; } else { b=m-1u; } } return a; }
fn cellOf(p:vec3<f32>)->vec3<u32> { return vec3(find(0u,p.x),find(1u,p.y),find(2u,p.z)); }
fn cid(c:vec3<u32>)->u32 { return c.x+P.nx*(c.y+P.ny*c.z); }
fn blk(i:u32,d:u32)->bool { let m=(mat[i]>>(8u*d))&255u; return m>=1u && m<8u; }
`
const LOOK0 = LOOK.replace(/fn blk.*\n/, '')
// interpolación trilineal de la grilla MAC; no mezcla valores a través de paredes. Integrador RK4.
const vel = F => `fn vel(p:vec3<f32>)->vec3<f32> { let c=clamp(cellOf(p),vec3(1u),vec3(P.nx,P.ny,P.nz)-2u); let i=cid(c); let s=vec3(1u,P.nx,P.nx*P.ny); var f:vec3<f32>; var o:vec3<i32>; var w:vec3<f32>;
 for (var d=0u;d<3u;d++) { let g=gx(d,c[d]); f[d]=clamp((p[d]-g.x)/g.y,0.0,1.0); let up=f[d]>=0.5; let fi=select(i,i+s[d],up); let ds=select(g.z,gx(d,c[d]+1u).z,up); w[d]=select(abs(f[d]-0.5)*g.y/ds,0.0,blk(fi,d)); o[d]=select(-i32(s[d]),i32(s[d]),up); }
 var r:vec3<f32>;
 for (var d=0u;d<3u;d++) { let a=(d+1u)%3u; let b=(d+2u)%3u; var v=0.0;
  for (var q=0u;q<4u;q++) { let wa=select(1.0-w[a],w[a],(q&1u)==1u); let wb=select(1.0-w[b],w[b],(q&2u)==2u); let W=wa*wb; if (W<=0.0) { continue; } let j=u32(i32(i)+select(0,o[a],(q&1u)==1u)+select(0,o[b],(q&2u)==2u)); v+=W*mix(${F}[j][d],${F}[j+s[d]][d],f[d]); }
  r[d]=v; } return r; }
fn advect(p0:vec3<f32>,h:f32)->vec3<f32> { let k1=vel(p0); let k2=vel(p0+0.5*h*k1); let k3=vel(p0+0.5*h*k2); let k4=vel(p0+h*k3); var p=p0+h*(k1+2.0*k2+2.0*k3+k4)/6.0;
 var c=cellOf(p0); let s=vec3(1u,P.nx,P.nx*P.ny);
 for (var d=0u;d<3u;d++) { let g=gx(d,c[d]); let e=g.y*0.002; // choque eje por eje contra caras impermeables
  if (p[d]>=g.x+g.y) { if (blk(cid(c)+s[d],d)) { p[d]=g.x+g.y-e; } else { c[d]=min(c[d]+1u,nn(d)-1u); let n=gx(d,c[d]); p[d]=min(p[d],n.x+n.y-e); } }
  else if (p[d]<g.x) { if (blk(cid(c),d)) { p[d]=g.x+e; } else { c[d]=max(c[d],1u)-1u; p[d]=max(p[d],gx(d,c[d]).x+e); } } }
 return p; }
`
const RND = `fn rnd(s:ptr<function,u32>)->f32 { *s=*s*747796405u+2891336453u; let w=((*s>>((*s>>28u)+4u))^*s)*277803737u; return f32((w>>22u)^w)/4294967296.0; }
`
// siembra proporcional al caudal entrante de cada cara abierta
const SEED = F => `struct Sd { p:vec3<f32>, c:f32 };
fn seedPort(s:ptr<function,u32>)->Sd { var best=-1.0; var o:Sd; for (var k=0u;k<10u;k++) { let q=seeds[u32(rnd(s)*f32(vw.pc.y))%max(vw.pc.y,1u)]; let d=q.y&3u; let sg=select(1.0,-1.0,(q.y&4u)!=0u); let u=${F}[q.x][d]*sg; let w=u*bitcast<f32>(q.z);
  if (w>best) { best=w; let i=q.x; let z=i/(P.nx*P.ny); let r=i-z*P.nx*P.ny; let c=vec3(r%P.nx,r/P.nx,z); for (var a=0u;a<3u;a++) { let g=gx(a,c[a]); o.p[a]=g.x+g.y*(0.05+0.9*rnd(s)); } let g=gx(d,c[d]); o.p[d]=g.x+sg*0.0003; o.c=f32(q.w); }
  if (u>0.0 && rnd(s)<w/vw.vx.x) { break; } } return o; }
fn seedIn(s:ptr<function,u32>)->vec3<f32> { var p=vec3(0.0); for (var k=0u;k<8u;k++) { p=mix(vw.lo.xyz,vw.hi.xyz,vec3(rnd(s),rnd(s),rnd(s))); if (((mat[cid(cellOf(p))]>>24u)&1u)==0u) { break; } } return p; }
`
const LINEV = `struct O { @builtin(position) p:vec4<f32>, @location(0) c:vec4<f32> };
const HIDE=vec4<f32>(0.0,0.0,2.0,1.0);
fn seg(a:vec3<f32>,b:vec3<f32>,v:u32,w:f32)->vec4<f32> { let A=vw.vp*vec4(a,1.0); let B=vw.vp*vec4(b,1.0); if (A.w<=0.01||B.w<=0.01) { return HIDE; } let d=(B.xy/B.w-A.xy/A.w)*vw.res.xy; let l=max(length(d),1e-4); let n=vec2(-d.y,d.x)/l*w/vw.res.xy; var qs=array<vec2<f32>,6>(vec2(0.,-1.),vec2(1.,-1.),vec2(1.,1.),vec2(0.,-1.),vec2(1.,1.),vec2(0.,1.)); let q=qs[v]; var r=mix(A,B,q.x); r.x+=n.x*q.y*r.w; r.y+=n.y*q.y*r.w; return r; }
`
const FS = '@fragment fn fs(i:O)->@location(0) vec4<f32> { return i.c; }'
const TY = { P: 'Par', seeds: 'array<vec4<u32>>', pp: 'array<vec4<f32>>', trail: 'array<vec4<f32>>', lines: 'array<vec4<f32>>', viz: 'array<u32>', fanX: 'array<vec4<f32>>' }
const rdecl = list => list.split(' ').map((t, i) => { const w = t.endsWith('*'), k = w ? t.slice(0, -1) : t; return `@group(0) @binding(${i + 1}) var<${k === 'P' ? 'uniform' : w ? 'storage,read_write' : 'storage,read'}> ${k}:${TY[k] ?? DECL[k][1]};\n` }).join('')
const VB = '@group(0) @binding(0) var<uniform> vw:Vw;\n'
const QUAD = 'var qs=array<vec2<f32>,6>(vec2(0.,0.),vec2(1.,0.),vec2(1.,1.),vec2(0.,0.),vec2(1.,1.),vec2(0.,1.));'

const VIZ = LOOK + `
fn uc(i:u32)->vec3<f32> { return 0.5*(U[i].xyz+vec3(U[i+1u].x,U[i+P.nx].y,U[i+P.nx*P.ny].z)); }
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) w:vec3<u32>, @builtin(local_invocation_index) l:u32) { let i=(w.x+w.y*32768u)*64u+l; if (i>=P.N) { return; }
 let z=i/(P.nx*P.ny); let r=i-z*P.nx*P.ny; let c=vec3(r%P.nx,r/P.nx,z); let f=mat[i]>>24u;
 if ((f&1u)!=0u || any(c==vec3(0u)) || c.x+1u>=P.nx || c.y+1u>=P.ny || c.z+1u>=P.nz) { viz[i]=0u; return; }
 let k=vw.mode.x; let u=uc(i); var col=vec3(0.0); var a=0.0; let R=vw.rng; var v=0.0; let ins=(f&2u)!=0u; let s=vec3(1u,P.nx,P.nx*P.ny);
 if (k==0u) { v=T[i]; } else if (k==1u) { v=length(u); } else if (k==2u) { v=p[i]; }
 else if (k==3u) { var g:array<vec3<f32>,3>; for (var d=0u;d<3u;d++) { var A=uc(i-s[d]); var B=vec3(0.0); if (blk(i,d)) { A=vec3(0.0); } if (!blk(i+s[d],d) && c[d]+2u<nn(d)) { B=uc(i+s[d]); } g[d]=(B-A)/(gx(d,c[d]).z+gx(d,c[d]+1u).z); } v=length(vec3(g[1].z-g[2].y,g[2].x-g[0].z,g[0].y-g[1].x)); }
 else if (k==4u) { v=select(0.0,100.0*(1.0-smoothstep(0.03,0.2,length(u))),ins); } else if (k==5u) { v=100.0*max(S2[i].y,S2[i].z); }
 if (k<6u) { let t=(v-R.x)/max(R.y-R.x,1e-6); col=ramp(select(select(1u,2u,k==2u),0u,k==0u||k==4u||k==5u),t); a=clamp(select(t,abs(t-0.5)*2.0,k==2u),0.0,1.0); a=a*a; }
 else { let q=S1[i]; let o=S2[i].x; let sum=dot(q,vec4(1.0))+o; col=(q.x*prov(1u)+q.y*prov(2u)+q.z*prov(3u)+q.w*prov(4u)+o*prov(5u)+max(1.0-sum,0.0)*prov(0u))/max(sum,1.0); a=select(0.0,0.16,ins); if (!ins) { col=vec3(0.35); } }
 viz[i]=pack4x8unorm(vec4(col,max(a,0.004))); }`
const VOL = LOOK0 + `
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) g:vec3<u32>) { let n=textureDimensions(vt); if (any(g>=n)) { return; } let p=mix(vw.lo.xyz,vw.hi.xyz,(vec3<f32>(g)+0.5)/vec3<f32>(n)); textureStore(vt,g,unpack4x8unorm(viz[cid(cellOf(p))])); }`
const PART = LOOK + vel('U') + RND + SEED('U') + `
fn outside(c:vec3<u32>)->bool { return any(c<=vec3(0u)) || c.x+1u>=P.nx || c.y+1u>=P.ny || c.z+1u>=P.nz; }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g:vec3<u32>) { let i=g.x; if (i>=vw.pc.x) { return; } var s=i*1973u+vw.pc.w*9277u+7u; _=rnd(&s); var a=pp[2u*i]; var b=pp[2u*i+1u]; var born=false;
 if (b.w<=0.0 || a.w>b.w || vw.pc.z==1u || outside(cellOf(a.xyz))) { born=true;
  if (rnd(&s)<vw.pt.y) { let q=seedPort(&s); a=vec4(q.p,0.0); b.x=q.c; }
  else { a=vec4(seedIn(&s),0.0); let j=cid(cellOf(a.xyz)); let z=S1[j]; var r=rnd(&s); b.x=0.0; for (var k=0u;k<5u;k++) { var q=S2[j].x; if (k<4u) { q=z[k]; } if (r<q) { b.x=f32(k+1u); break; } r-=q; } }
  b.w=(0.25+1.2*rnd(&s))*vw.pt.z; if (vw.pc.z==1u) { a.w=rnd(&s)*b.w; } }
 var t=vw.pt.x; for (var k=0u;k<16u && t>0.0;k++) { let sp=length(vel(a.xyz)); let c=cellOf(a.xyz); let h=min(gx(0u,c.x).y,min(gx(1u,c.y).y,gx(2u,c.z).y)); let dt=min(t,0.6*h/max(sp,1e-4)); a=vec4(advect(a.xyz,dt),a.w); t-=dt; }
 a.w+=vw.pt.x; let j=cid(cellOf(a.xyz)); b.y=T[j]; b.z=length(vel(a.xyz)); pp[2u*i]=a; pp[2u*i+1u]=b;
 var col=b.x; if (vw.mode.y==0u) { col=(b.y-vw.vx.y)/max(vw.vx.z-vw.vx.y,1.0); } else if (vw.mode.y==1u) { col=b.z/3.0; }
 if (born) { for (var k=0u;k<${TR}u;k++) { trail[i*${TR}u+k]=vec4(a.xyz,col); } } else { trail[i*${TR}u+vw.pc.w%${TR}u]=vec4(a.xyz,col); } }`
const LINE = LOOK + vel('Ua') + RND + SEED('Ua') + `
@compute @workgroup_size(16) fn main(@builtin(global_invocation_id) g:vec3<u32>) { let i=g.x; if (i>=${NS}u) { return; } var s=i*7919u+13u; _=rnd(&s); var p=vec3(0.0); if (i%3u!=0u) { p=seedPort(&s).p; } else { p=seedIn(&s); }
 var dead=false; for (var k=0u;k<${SL}u;k++) { let v=vel(p); let sp=length(v); let c=cellOf(p); var q=sp/3.0; if (vw.mode.y==0u) { q=(Ua[cid(c)].w-vw.vx.y)/max(vw.vx.z-vw.vx.y,1.0); }
  if (sp<0.01 || any(c<=vec3(0u)) || c.x+1u>=P.nx || c.y+1u>=P.ny || c.z+1u>=P.nz) { dead=true; } lines[i*${SL}u+k]=vec4(p,q);
  if (!dead) { let h=min(gx(0u,c.x).y,min(gx(1u,c.y).y,gx(2u,c.z).y)); p=advect(p,min(0.9*h,0.004)/sp); } } }`
const MESHS = `struct O { @builtin(position) p:vec4<f32>, @location(0) n:vec3<f32>, @location(1) w:vec3<f32>, @location(2) @interpolate(flat) g:vec2<f32> };
@vertex fn vs(@location(0) p0:vec3<f32>, @location(1) n0:vec3<f32>, @location(2) g:vec2<f32>)->O { var p=p0; var n=n0;
 if (g.y>=10.0) { let k=u32(g.y)-10u; let F=fanX[2u*k]; let ax=u32(fanX[2u*k+1u].x); let c=cos(F.w); let s=sin(F.w); let a=(ax+1u)%3u; let b=(ax+2u)%3u; let q=p; let m=n; p[ax]=q.x; p[a]=c*q.y-s*q.z; p[b]=s*q.y+c*q.z; n[ax]=m.x; n[a]=c*m.y-s*m.z; n[b]=s*m.y+c*m.z; p+=F.xyz; }
 var o:O; o.p=vw.vp*vec4(p,1.0); o.n=n; o.w=p; o.g=g; return o; }
@fragment fn fs(i:O)->@location(0) vec4<f32> { let k=u32(i.g.x); var a=vw.al[k/4u][k%4u]; let l=0.45+0.55*abs(dot(normalize(i.n),normalize(vec3(0.45,0.8,0.6))));
 if (i.g.y==1.0) { let m=abs(i.n); var q=i.w.xy; if (m.x>0.5) { q=i.w.yz; } else if (m.y>0.5) { q=i.w.xz; } let r=length(fract(q/0.007+vec2(0.5*(floor(q.y/0.007)%2.0),0.0))-0.5); a*=select(0.3,1.7,r>0.33); }
 if (a<0.003) { discard; } return vec4(mix(vw.bg.rgb,vw.fg.rgb,l*0.85),min(a,1.0)); }`
const EDGE = LINEV + `@vertex fn vs(@builtin(vertex_index) v:u32, @location(0) a:vec3<f32>, @location(1) b:vec3<f32>, @location(2) g:vec2<f32>)->O { var o:O; o.p=seg(a,b,v,g.y*vw.res.z); let k=u32(g.x); let al=vw.al[k/4u][k%4u]; o.c=vec4(vw.fg.rgb,select(0.0,clamp(0.16+al*0.9,0.0,0.85),al>0.002)); return o; }` + FS
const PDRAW = LINEV + `@vertex fn vs(@builtin(vertex_index) v:u32, @builtin(instance_index) n:u32)->O { let i=n/${TR - 1}u; let k=n%${TR - 1}u; let h=vw.pc.w; let a=trail[i*${TR}u+(h+${TR}u-k)%${TR}u]; let b=trail[i*${TR}u+(h+${TR}u-k-1u)%${TR}u]; var o:O; o.p=seg(a.xyz,b.xyz,v,mix(1.35,0.5,f32(k)/${TR - 1}.0)*vw.res.z);
 var c=ramp(select(0u,1u,vw.mode.y==1u),a.w); if (vw.mode.y==2u) { c=prov(u32(a.w+0.5)); } var q=1.0; if (vw.mode.y!=2u) { q=mix(0.45,1.0,clamp(a.w*2.5,0.0,1.0)); } o.c=vec4(c,0.9*q*(1.0-f32(k)/${TR}.0)); if (distance(a.xyz,b.xyz)>0.05) { o.p=HIDE; } return o; }` + FS
const LDRAW = LINEV + `@vertex fn vs(@builtin(vertex_index) v:u32, @builtin(instance_index) n:u32)->O { let i=n/${SL - 1}u; let k=n%${SL - 1}u; let a=lines[i*${SL}u+k]; let b=lines[i*${SL}u+k+1u]; var o:O; o.p=seg(a.xyz,b.xyz,v,1.0*vw.res.z); if (distance(a.xyz,b.xyz)<1e-6) { o.p=HIDE; }
 let ph=fract(f32(k)/36.0-vw.pt.w*1.4+f32(i)*0.37); o.c=vec4(ramp(select(0u,1u,vw.mode.y!=0u),a.w),0.22+0.6*ph*ph); return o; }` + FS
const VDRAW = LOOK0 + LINEV + `@vertex fn vs(@builtin(vertex_index) v:u32, @builtin(instance_index) n:u32)->O { let N=vw.vt.xyz; let q=vec3(n%N.x,(n/N.x)%N.y,(n/N.x/N.y)%N.z); var p=mix(vw.lo.xyz,vw.hi.xyz,(vec3<f32>(q)+0.5)/vec3<f32>(N)); if (vw.vt.w>0u) { p[vw.vt.w-1u]=vw.sl[vw.vt.w-1u]; }
 var o:O; let i=cid(cellOf(p)); let u=0.5*(Ua[i].xyz+vec3(Ua[i+1u].x,Ua[i+P.nx].y,Ua[i+P.nx*P.ny].z)); let s=length(u); let bad=((mat[i]>>24u)&1u)!=0u || s<0.02; let L=u/max(s,1e-5)*min(0.005+0.007*s,0.024); let tip=p+L; let k=n/(N.x*N.y*N.z); var a=p; var b=tip;
 if (k>0u) { var e=normalize(vw.eye.xyz-p); if (vw.eye.w>0.5) { e=vec3(vw.rng.z,vw.rng.w,vw.hi.w); } let sd=normalize(cross(u+vec3(1e-6),e)+vec3(1e-7)); a=tip; b=tip-L*0.35+sd*length(L)*0.2*select(-1.0,1.0,k==1u); }
 o.p=seg(a,b,v,1.0*vw.res.z); if (bad) { o.p=HIDE; } o.c=vec4(ramp(1u,s/3.0),0.95); return o; }` + FS
const SLICE = LOOK0 + `struct O { @builtin(position) p:vec4<f32>, @location(0) w:vec3<f32> };
@vertex fn vs(@builtin(vertex_index) v:u32, @builtin(instance_index) a:u32)->O { ${QUAD} let q=qs[v]; var p:vec3<f32>; let b=(a+1u)%3u; let c=(a+2u)%3u; p[a]=vw.sl[a]; p[b]=mix(vw.dom0[b],vw.dom1[b],q.x); p[c]=mix(vw.dom0[c],vw.dom1[c],q.y); var o:O; o.p=vw.vp*vec4(p,1.0); o.w=p; return o; }
@fragment fn fs(i:O)->@location(0) vec4<f32> { let fw=fwidth(i.w); let c=cellOf(i.w); let v=unpack4x8unorm(viz[cid(c)]); if (v.a==0.0) { return vec4(mix(vw.bg.rgb,vw.fg.rgb,0.28),vw.sl.w); } var k=v.rgb;
 if (vw.mode.z==1u) { for (var d=0u;d<3u;d++) { let g=gx(d,c[d]); if (fw[d]>1e-7 && fw[d]*3.0<g.y && min(i.w[d]-g.x,g.x+g.y-i.w[d])<fw[d]*0.6) { k*=0.6; } } } return vec4(k,vw.sl.w*mix(0.5,1.0,clamp(v.a*4.0,0.0,1.0))); }`
const VOLD = `struct O { @builtin(position) p:vec4<f32>, @location(0) w:vec3<f32> };
@vertex fn vs(@builtin(vertex_index) v:u32)->O { let f=v/6u; ${QUAD} let q=qs[v%6u]; let a=f%3u; var t=vec3(0.0); t[a]=f32(f/3u); let r=select(q,q.yx,f<3u); t[(a+1u)%3u]=r.x; t[(a+2u)%3u]=r.y; let p=mix(vw.lo.xyz,vw.hi.xyz,t); var o:O; o.p=vw.vp*vec4(p,1.0); o.w=p; return o; }
@fragment fn fs(i:O)->@location(0) vec4<f32> { var ro=vw.eye.xyz; var rd=normalize(i.w-ro); if (vw.eye.w>0.5) { rd=-vec3(vw.rng.z,vw.rng.w,vw.hi.w); ro=i.w-rd*3.0; }
 let a=(vw.lo.xyz-ro)/rd; let b=(vw.hi.xyz-ro)/rd; let mn=min(a,b); let mx=max(a,b); let t0=max(max(mn.x,mn.y),max(mn.z,0.0)); let t1=min(mx.x,min(mx.y,mx.z)); if (dot(i.w-ro,rd)<0.5*(t0+t1)) { discard; } let n=110; let dt=(t1-t0)/f32(n); var c=vec3(0.0); var T=1.0; let j=fract(sin(dot(i.p.xy,vec2(12.9898,78.233)))*43758.5);
 for (var k=0;k<n;k++) { let p=ro+rd*(t0+(f32(k)+j)*dt); let s=textureSampleLevel(vt,sm,(p-vw.lo.xyz)/(vw.hi.xyz-vw.lo.xyz),0.0); let al=1.0-exp(-s.a*dt*26.0*vw.lo.w); c+=T*al*s.rgb; T*=1.0-al; if (T<0.02) { break; } } let A=1.0-T; if (A<0.003) { discard; } return vec4(c/A,A); }`

export class Renderer {
  constructor(dev, canvas, solver) {
    Object.assign(this, { dev, canvas, S: solver, buf: {} })
    this.cam = { yaw: 0.55, pitch: 0.32, dist: .86, ortho: false, target: [0.175, 0.15, 0.135] }
    this.view = { particles: true, lines: false, vectors: false, volume: false, sx: false, sy: false, sz: false, field: 0, slice: [175, 150, 185], grid: false, colorBy: 0, slow: 0.12, opacity: 1, density: 1, edges: true, live: true, np: 9000 }
    this.alpha = { case: .05, glass: .04, mesh: .10, board: .3, gpu: .28, aio: .28, hose: .75, psu: .15, fan: .6, cable: .5, desk: .12 }
    this.range = [[25, 60], [0, 3], [-10, 10], [0, 120], [0, 100], [0, 100], [0, 1]]
    this.ctx = canvas.getContext('webgpu'); this.fmt = navigator.gpu.getPreferredCanvasFormat(); this.ctx.configure({ device: dev, format: this.fmt, alphaMode: 'opaque' })
    const U = GPUBufferUsage; this.U = U
    this.vw = dev.createBuffer({ size: 512, usage: U.UNIFORM | U.COPY_DST })
    const sb = (n, s) => this.buf[n] = dev.createBuffer({ size: s, usage: U.STORAGE | U.COPY_DST | U.COPY_SRC })
    sb('pp', NP * 32); sb('trail', NP * TR * 16); sb('lines', NS * SL * 16); sb('fanX', 16 * 32)
    this.frame = 0; this.t = 0; this.fanAng = []; this.bgc = {}
    this.compile()
  }
  compile() {
    const d = this.dev, C = (label, list, code, tex = '') => ({ list: list.split(' ').map(s => s.replace('*', '')), pipe: d.createComputePipeline({ label, layout: 'auto', compute: { module: d.createShaderModule({ label, code: V + VB + rdecl(list) + tex + code }), entryPoint: 'main' } }) })
    this.cp = {
      viz: C('viz', 'P geo mat U T p S1 S2 viz*', VIZ), vol: C('vol', 'P geo viz', VOL, '@group(0) @binding(4) var vt:texture_storage_3d<rgba8unorm,write>;\n'),
      part: C('part', 'P geo mat U S1 S2 T seeds pp* trail*', PART), line: C('line', 'P geo mat Ua seeds lines*', LINE),
    }
    const blend = { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } }
    const R = (label, list, code, { write = false, buffers = [], cull = 'none', tex = '', cmp = 'less-equal' } = {}) => {
      const module = d.createShaderModule({ label, code: V + VB + (list ? rdecl(list) : '') + tex + code })
      return { list: list ? list.split(' ') : [], pipe: d.createRenderPipeline({ label, layout: 'auto', vertex: { module, entryPoint: 'vs', buffers }, fragment: { module, entryPoint: 'fs', targets: [{ format: this.fmt, blend }] }, primitive: { topology: 'triangle-list', cullMode: cull }, depthStencil: { format: 'depth24plus', depthWriteEnabled: write, depthCompare: cmp }, multisample: { count: 4 } }) }
    }
    const lay = m => [{ arrayStride: 32, stepMode: m, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }, { shaderLocation: 2, offset: 24, format: 'float32x2' }] }]
    this.rp = {
      solid: R('solid', 'fanX', MESHS, { write: true, buffers: lay('vertex') }), trans: R('trans', 'fanX', MESHS, { buffers: lay('vertex') }), edge: R('edge', '', EDGE, { buffers: lay('instance') }),
      part: R('pdraw', 'trail', PDRAW), line: R('ldraw', 'lines', LDRAW), vec: R('vdraw', 'P geo mat Ua', VDRAW), slice: R('slice', 'P geo viz', SLICE, { write: true }),
      volume: R('volume', '', VOLD, { cull: 'none', cmp: 'always', tex: '@group(0) @binding(1) var vt:texture_3d<f32>;\n@group(0) @binding(2) var sm:sampler;\n' }),
    }
    this.samp = d.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  }
  // ---- escena a partir del mismo modelo que usa el solver ----
  setModel() {
    const { model: m, G, R } = this.S, c = m.c, K = m.K, gi = Object.fromEntries(GROUPS.map((g, i) => [g[0], i])), tri = {}, edge = [], mm = v => v / 1000
    for (const g of GROUPS) tri[g[0]] = []
    const quad = (g, p, n, k = 0) => { for (const i of [0, 1, 2, 0, 2, 3]) tri[g].push(...p[i].map(mm), ...n, gi[g], k) }
    const E = (g, a, b, w = 0.7) => edge.push(...a.map(mm), ...b.map(mm), gi[g], w)
    const box = (g, a, b, w = 0.7, faces = true) => {
      if (faces) for (let ax = 0; ax < 3; ax++) for (const s of [0, 1]) { const p = (ax + 1) % 3, q = (ax + 2) % 3, v = (u, t) => { const r = [0, 0, 0]; r[ax] = s ? b[ax] : a[ax]; r[p] = u ? b[p] : a[p]; r[q] = t ? b[q] : a[q]; return r }, n = [0, 0, 0]; n[ax] = s ? 1 : -1; quad(g, [v(0, 0), v(1, 0), v(1, 1), v(0, 1)], n) }
      for (let i = 0; i < 8; i++) for (let ax = 0; ax < 3; ax++) if (!(i >> ax & 1)) { const f = j => [0, 1, 2].map(k => j >> k & 1 ? b[k] : a[k]); E(g, f(i), f(i | 1 << ax), w) }
    }
    const rect = (g, ax, v, a, b, k = 0, w = 0.5) => { const [p, q] = [0, 1, 2].filter(x => x !== ax), f = (s, t) => { const r = [0, 0, 0]; r[ax] = v; r[p] = s; r[q] = t; return r }, n = [0, 0, 0]; n[ax] = 1; const P = [f(a[0], a[1]), f(b[0], a[1]), f(b[0], b[1]), f(a[0], b[1])]; quad(g, P, n, k); if (w) P.forEach((x, i) => E(g, x, P[(i + 1) % 4], w)) }
    const g = m.gpu, x = m.hx, p = m.psu
    // rectángulo menos sus aberturas, en piezas
    const cut = (r, holes) => holes.reduce((L, h) => L.flatMap(q => { const a = Math.max(q[0], h[0]), b = Math.max(q[1], h[1]), e = Math.min(q[2], h[2]), f = Math.min(q[3], h[3]); if (a >= e || b >= f) return [q]; return [[q[0], q[1], a, q[3]], [e, q[1], q[2], q[3]], [a, q[1], e, b], [a, f, e, q[3]]].filter(z => z[2] - z[0] > .5 && z[3] - z[1] > .5) }), [r])
    const br = a => a.rect ?? [a.circ[0] - a.circ[2], a.circ[1] - a.circ[2], a.circ[0] + a.circ[2], a.circ[1] + a.circ[2]]
    const disc = (ax, v, [u, w, R]) => { const [a, b] = [0, 1, 2].filter(k => k !== ax), q = t => { const z = [0, 0, 0]; z[ax] = v; z[a] = u + R * Math.cos(t); z[b] = w + R * Math.sin(t); return z }, n = [0, 0, 0], c0 = [0, 0, 0]; n[ax] = 1; c0[ax] = v; c0[a] = u; c0[b] = w; for (let i = 0; i < 32; i++) { const A = q(i / 32 * 6.2832), B = q((i + 1) / 32 * 6.2832); for (const z of [c0, A, B]) tri.mesh.push(...z.map(mm), ...n, gi.mesh, 1); E('mesh', A, B, .5) } }
    const plate = (g0, ax, v, r, ab, w) => { for (const q of cut(r, ab.map(br))) rect(g0, ax, v, q.slice(0, 2), q.slice(2), 0, 0); if (w) rect(g0, ax, v, r.slice(0, 2), r.slice(2), 0, w); for (const a of ab) if (a.perforado) a.circ ? disc(ax, v, a.circ) : rect('mesh', ax, v, a.rect.slice(0, 2), a.rect.slice(2), 1); else rect(g0, ax, v, a.rect.slice(0, 2), a.rect.slice(2), 0, .5) }
    box('case', [0, K.feet, 0], [K.L, K.H, K.W], 1.3, false)
    for (const q of m.panels) if (q.material !== 'abierto') plate(q.material === 'vidrio' ? 'glass' : 'case', q.ax, q.pos, q.rect, q.ab, 0)
    for (const t of m.parts) plate('case', t.ax, t.pos, t.rect, t.ab, 0)
    rect('desk', 1, 0, [-70, -60], [K.L + 70, K.W + 60], 0, .5)
    for (const s of m.solids) box(s.foot ? 'case' : s.cpu ? 'aio' : 'board', s.a, s.b, s.name === 'Placa madre' ? .9 : .7)
    box('gpu', [g.x0, g.yp, g.z0], [g.xt, g.y1, g.z1], .8); box('gpu', [g.x0, g.y0, g.z0], [g.x1, g.y1, g.z1], 1.2)
    for (let x = g.x0 + 8; x < g.x1; x += 7) for (const z of [g.z0, g.z1]) E('gpu', [x, g.yf, z], [x, g.yp, z], .35)
    if (x) { box('aio', x.a, x.b, 1); const L = x.tipo === 'aio' ? x.short : 2, W = x.tipo === 'aio' ? x.long : 1; for (let v = x.a[L] + 6; v < x.b[L] - 3; v += x.tipo === 'aio' ? 9 : 5) { const a = x.a.slice(), b = x.b.slice(); a[L] = b[L] = v; a[x.ax] = b[x.ax] = x.inner; a[W] = x.a[W]; b[W] = x.b[W]; E('aio', a, b, .35) } }
    box('psu', p.a, p.b, 1)
    const tube = (gr, path, rad, n = 10) => {
      const P = spline(path, 40).map(q => q.map(mm)); let pv
      const ring = P.map((q, i) => {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)]; let t = b.map((v, k) => v - a[k]), l = Math.hypot(...t) || 1; t = t.map(v => v / l)
        let u = pv ?? (Math.abs(t[1]) < .9 ? [0, 1, 0] : [1, 0, 0]); const d = u.reduce((s, v, k) => s + v * t[k], 0); u = u.map((v, k) => v - d * t[k]); l = Math.hypot(...u) || 1; u = pv = u.map(v => v / l)
        const w = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]]
        return Array.from({ length: n }, (_, j) => { const A = j / n * 6.2832, N = u.map((v, k) => v * Math.cos(A) + w[k] * Math.sin(A)); return [N.map((v, k) => q[k] + v * rad / 1000), N] })
      })
      for (let i = 0; i + 1 < ring.length; i++) for (let j = 0; j < n; j++) { const A = ring[i][j], B = ring[i][(j + 1) % n], C = ring[i + 1][(j + 1) % n], D = ring[i + 1][j]; for (const v of [A, B, C, A, C, D]) tri[gr].push(...v[0], ...v[1], gi[gr], 0) }
    }
    for (const h of m.hoses) tube('hose', h, 6)
    for (const w of m.wires) tube('cable', w.path, w.r)
    this.fans = m.fans
    m.fans.forEach((f, i) => { // aspas en coordenadas locales (eje, radial, tangencial)
      const R0 = f.f.hub / 2000, R1 = f.f.D / 2000, th = Math.min(f.f.t, 20) / 2000, nb = f.key === 'gpu' ? 11 : 9, k = 10 + i, o = tri.fan, P = (ax, r, a) => [ax, r * Math.cos(a), r * Math.sin(a)]
      for (let b = 0; b < nb; b++) for (let s = 0; s < 4; s++) { const A = b / nb * 6.2832, r0 = R0 + (R1 - R0) * s / 4, r1 = R0 + (R1 - R0) * (s + 1) / 4, sw = q => A + (q - R0) / (R1 - R0) * .45, w = .42, a = P(-th * .8, r0, sw(r0)), e = P(th * .8, r0, sw(r0) + w), g2 = P(th * .8, r1, sw(r1) + w), h = P(-th * .8, r1, sw(r1)); for (const v of [a, e, g2, a, g2, h]) o.push(...v, .8, .4, .4, gi.fan, k) }
      for (let s = 0; s < 20; s++) { const a = s / 20 * 6.2832, b = (s + 1) / 20 * 6.2832; for (const v of [P(th, 0, 0), P(th, R0, a), P(th, R0, b)]) o.push(...v, 1, 0, 0, gi.fan, k) }
      const p1 = (f.axis + 1) % 3, q1 = (f.axis + 2) % 3
      for (const e of f.int ? [0] : [-1, 1]) {
        const C = f.c.slice(); C[f.axis] += e * f.f.t / 2; const v = a => { const z = C.slice(); z[p1] += f.f.D / 2 * Math.cos(a); z[q1] += f.f.D / 2 * Math.sin(a); return z }
        for (let s = 0; s < 40; s++) E('fan', v(s / 40 * 6.2832), v((s + 1) / 40 * 6.2832), .8)
        if (e) { const z = (a, b) => { const y = C.slice(); y[p1] += a * f.size / 2; y[q1] += b * f.size / 2; return y }; for (const [a, b, c2, d2] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) E('fan', z(a, b), z(c2, d2), .6) }
      }
    })
    const vb = (n, a) => { this.buf[n]?.destroy(); const f = Float32Array.from(a); this.buf[n] = this.dev.createBuffer({ size: f.byteLength, usage: this.U.VERTEX | this.U.COPY_DST }); this.dev.queue.writeBuffer(this.buf[n], 0, f) }
    this.ranges = {}; const all = []; for (const [k] of GROUPS) { this.ranges[k] = [all.length / 8, tri[k].length / 8]; for (const v of tri[k]) all.push(v) }
    vb('tri', all); vb('edge', edge); this.nEdge = edge.length / 8
    const sd = []; for (const q of R.groups) if (q.kind === 'port') for (const f of q.faces) sd.push([f, q.port])
    const u = new Uint32Array(Math.max(1, sd.length) * 4), fl = new Float32Array(u.buffer); sd.forEach(([f, port], i) => { u[i * 4] = f[0]; u[i * 4 + 1] = f[1] | (f[2] < 0 ? 4 : 0); fl[i * 4 + 2] = f[3]; u[i * 4 + 3] = port })
    this.nSeed = sd.length; this.buf.seeds?.destroy(); this.buf.seeds = this.dev.createBuffer({ size: u.byteLength, usage: this.U.STORAGE | this.U.COPY_DST }); this.dev.queue.writeBuffer(this.buf.seeds, 0, u)
    this.seedMax = sd.reduce((a, s) => Math.max(a, s[0][3]), 1e-9) * 1.2
    this.buf.viz?.destroy(); this.buf.viz = this.dev.createBuffer({ size: R.N * 4, usage: this.U.STORAGE })
    const mrg = 26; this.lo = [-mrg, 0, -mrg]; this.hi = [K.L + mrg, K.H + mrg + 20, K.W + mrg]
    const vs = Math.max(c.h * .75, 3), dim = this.lo.map((v, i) => Math.ceil((this.hi[i] - v) / vs)); this.tex?.destroy(); this.tex = this.dev.createTexture({ size: dim, dimension: '3d', format: 'rgba8unorm', usage: 8 | 4 }); this.vdim = dim
    this.dom = [G.n.map((n, i) => Math.max(n[1], this.lo[i] - 30)), G.n.map((n, i) => Math.min(n[n.length - 2], this.hi[i] + 30))]
    this.reseed = true; this.lineOk = false; this.bgc = {}
    const dk = [K.L, K.H, K.W].join(); if (this.dimKey !== dk) { this.dimKey = dk; Object.assign(this.cam, { target: [K.L / 2000, K.H / 2000 * .98, K.W / 2000], dist: .86 * Math.hypot(K.L, K.H, K.W) / 538 }); this.view.slice = [K.L / 2, K.H / 2, m.zb + (K.W - m.zb) * .47].map(Math.round) }
  }
  bg(q, key, extra = []) { // los buffers T/S1/S2 alternan con la paridad del solver
    const id = key + this.S.par; if (this.bgc[id]) return this.bgc[id]
    const e = [{ binding: 0, resource: { buffer: this.vw } }]; q.list.forEach((n, i) => e.push({ binding: i + 1, resource: { buffer: this.buf[n] ?? this.S.cur(n) } })); extra.forEach((r, i) => e.push({ binding: q.list.length + 1 + i, resource: r }))
    return this.bgc[id] = this.dev.createBindGroup({ label: key, layout: q.pipe.getBindGroupLayout(0), entries: e })
  }
  matrices() {
    const c = this.cam, w = this.canvas.width, h = this.canvas.height, cp = Math.cos(c.pitch), z = [Math.sin(c.yaw) * cp, Math.sin(c.pitch), Math.cos(c.yaw) * cp], eye = c.target.map((v, i) => v + z[i] * c.dist)
    const up = Math.abs(c.pitch) > 1.55 ? [-Math.sin(c.yaw) * Math.sign(c.pitch), 0, -Math.cos(c.yaw) * Math.sign(c.pitch)] : [0, 1, 0]
    const X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], N = a => { const l = Math.hypot(...a); return a.map(v => v / l) }, D = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], x = N(X(up, z)), y = X(z, x)
    const f = 1 / Math.tan(.36), a = w / h, n = .02, F = 6
    const pr = c.ortho ? [f / a / c.dist, 0, 0, 0, 0, f / c.dist, 0, 0, 0, 0, -1 / (F + 3), 0, 0, 0, 3 / (F + 3), 1] : [f / a, 0, 0, 0, 0, f, 0, 0, 0, 0, F / (n - F), -1, 0, 0, F * n / (n - F), 0]
    const vw = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -D(x, eye), -D(y, eye), -D(z, eye), 1], m = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) m[i * 4 + j] += pr[k * 4 + j] * vw[i * 4 + k]
    this.vp = m; this.eye = eye; this.dir = z; this.axes = [x, y]
  }
  project(p) { const m = this.vp, v = [0, 1, 2, 3].map(j => m[j] * p[0] + m[4 + j] * p[1] + m[8 + j] * p[2] + m[12 + j]); return v[3] <= 0 ? null : [v[0] / v[3] * .5 + .5, .5 - v[1] / v[3] * .5] }
  draw(dtReal, theme) {
    const { dev: d, view: v, S } = this, cv = this.canvas; if (!this.vdim || !cv.width) return
    if (!this.depth || this.depth.width !== cv.width || this.depth.height !== cv.height) { this.depth?.destroy(); this.ms?.destroy(); const s = [cv.width, cv.height]; this.depth = d.createTexture({ size: s, sampleCount: 4, format: 'depth24plus', usage: 16 }); this.ms = d.createTexture({ size: s, sampleCount: 4, format: this.fmt, usage: 16 }) }
    const dt = Math.min(dtReal, .05); if (v.live) { this.frame++; this.t += dt } this.matrices()
    const B = new ArrayBuffer(512), F = new Float32Array(B), U = new Uint32Array(B), dpr = cv.width / (cv.clientWidth || cv.width), mm = a => a.map(x => x / 1000), rg = this.range[v.field]
    F.set(this.vp, 0); F.set([...this.eye, this.cam.ortho ? 1 : 0], 16); F.set([...theme.fg, 1], 20); F.set([...theme.bg, 1], 24); F.set([cv.width, cv.height, dpr, 0], 28); F.set([rg[0], rg[1], this.dir[0], this.dir[1]], 32); F.set([...mm(v.slice), v.opacity], 36)
    F.set([...mm(this.lo), v.density], 40); F.set([...mm(this.hi), this.dir[2]], 44); F.set(mm(this.dom[0]), 48); F.set(mm(this.dom[1]), 52)
    GROUPS.forEach(([k], i) => { F[56 + i] = this.alpha[k] }); U.set([v.field, v.colorBy, v.grid ? 1 : 0, 0], 68)
    F.set([v.live ? dt * v.slow : 0, .6, 1, this.t], 72); U.set([Math.min(v.np, NP), this.nSeed, this.reseed ? 1 : 0, this.frame], 76)
    const ax = v.sx ? 1 : v.sy ? 2 : v.sz ? 3 : 0, st = ax ? 9 : 24, nv = this.lo.map((l, i) => i === ax - 1 ? 1 : Math.round((this.hi[i] - l) / st)); U.set([...nv, ax], 80); F.set([this.seedMax, this.range[0][0], this.range[0][1], 0], 84)
    d.queue.writeBuffer(this.vw, 0, B)
    const fx = new Float32Array(128); this.fans.forEach((f, i) => { if (v.live) this.fanAng[i] = ((this.fanAng[i] ?? 0) + f.f.rpm / 60 * 6.2832 * dt * v.slow * f.s) % 6.2832; fx.set([...f.c.map(x => x / 1000), this.fanAng[i] ?? 0, f.axis, 0, 0, 0], i * 8) }); d.queue.writeBuffer(this.buf.fanX, 0, fx)
    const e = d.createCommandEncoder(), cs = e.beginComputePass(), run = (k, ...n) => { const q = this.cp[k]; cs.setPipeline(q.pipe); cs.setBindGroup(0, this.bg(q, k, k === 'vol' ? [this.tex.createView()] : [])); cs.dispatchWorkgroups(...n) }
    if (v.sx || v.sy || v.sz || v.volume) { const w = Math.ceil(S.N / 64); run('viz', Math.min(w, 32768), Math.ceil(w / 32768)); if (v.volume) run('vol', ...this.vdim.map(x => Math.ceil(x / 4))) }
    if (v.particles && (v.live || this.reseed)) run('part', Math.ceil(NP / 64)); if (v.lines && (!this.lineOk || this.frame % 10 === 0)) { run('line', Math.ceil(NS / 16)); this.lineOk = true }
    cs.end(); this.reseed = false
    const bg = theme.bg, ps = e.beginRenderPass({ colorAttachments: [{ view: this.ms.createView(), resolveTarget: this.ctx.getCurrentTexture().createView(), clearValue: { r: bg[0], g: bg[1], b: bg[2], a: 1 }, loadOp: 'clear', storeOp: 'discard' }], depthStencilAttachment: { view: this.depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' } })
    const use = (q, k, x) => { ps.setPipeline(q.pipe); ps.setBindGroup(0, this.bg(q, k, x)) }, R = this.rp
    ps.setVertexBuffer(0, this.buf.tri); use(R.solid, 'solid'); for (const [k] of GROUPS) if (this.ranges[k][1] && this.alpha[k] >= .97) ps.draw(this.ranges[k][1], 1, this.ranges[k][0])
    if (v.sx || v.sy || v.sz) { use(R.slice, 'slice');[v.sx, v.sy, v.sz].forEach((s, i) => s && ps.draw(6, 1, 0, i)) }
    ps.setVertexBuffer(0, this.buf.edge); if (v.edges) { use(R.edge, 'edge'); ps.draw(6, this.nEdge) }
    ps.setVertexBuffer(0, this.buf.tri); use(R.trans, 'trans'); for (const [k] of GROUPS) if (this.ranges[k][1] && this.alpha[k] < .97 && this.alpha[k] > .002) ps.draw(this.ranges[k][1], 1, this.ranges[k][0])
    if (v.volume) { use(R.volume, 'volume', [this.tex.createView(), this.samp]); ps.draw(36) }
    if (v.lines) { use(R.line, 'ldraw'); ps.draw(6, NS * (SL - 1)) }
    if (v.vectors) { use(R.vec, 'vdraw'); ps.draw(6, nv[0] * nv[1] * nv[2] * 3) }
    if (v.particles) { use(R.part, 'pdraw'); ps.draw(6, Math.min(v.np, NP) * (TR - 1)) }
    ps.end(); d.queue.submit([e.finish()])
  }
}
