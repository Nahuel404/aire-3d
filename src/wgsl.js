// Núcleo numérico en WGSL. Grilla MAC rectilínea: u,v,w en la cara baja de cada celda; p,T en el centro.
export const NODES0 = 160, FANS0 = 32
const H = /* wgsl */`
struct Par { nx:u32, ny:u32, nz:u32, N:u32, nu:f32, alpha:f32, rho:f32, gb:f32, dtmax:f32, cfl:f32, cs:f32, tamb:f32, tauAvg:f32, cp:f32, nFan:u32, nNode:u32, accel:f32, fanK:f32, p2:f32, p3:f32 };
struct Lev { nx:u32, ny:u32, nz:u32, off:u32, cx:u32, cy:u32, cz:u32, coff:u32, color:u32, N:u32, a:u32, b:u32 };
const WGX:u32 = 32768u;
fn gidx(w:vec3<u32>, l:u32)->u32 { return (w.x + w.y*WGX)*64u + l; }
`
const MESH = /* wgsl */`
fn ijkOf(i:u32)->vec3<u32> { let s=P.nx*P.ny; let k=i/s; let r=i-k*s; let j=r/P.nx; return vec3(r-j*P.nx, j, k); }
fn strd()->vec3<u32> { return vec3(1u, P.nx, P.nx*P.ny); }
fn mof(m:u32, d:u32)->u32 { return (m>>(8u*d))&255u; }
fn blocked(m:u32)->bool { return m>=1u && m<8u; }
fn gx(d:u32, i:u32)->vec4<f32> { return geo[select(select(P.nx+P.ny, P.nx, d==1u), 0u, d==0u)+i]; } // nodo, tamaño, dist. a centro previo, centro
fn M0(m:u32)->vec4<f32> { return mats[2u*m]; }
fn M1(m:u32)->vec4<f32> { return mats[2u*m+1u]; }
fn lim(uu:f32, u:f32, d:f32, c:f32)->f32 { // Lax-Wendroff con limitador MC (TVD): valor en la cara
  let a=d-u; let b=u-uu; if (a*b<=0.0) { return u; }
  let r=b/a; let ph=max(0.0,min(min(2.0*r,0.5*(1.0+r)),2.0)); return u+0.5*ph*(1.0-min(c,1.0))*a; }
`
// tipos de buffers: [declaración]
export const DECL = {
  P: ['uniform', 'Par'], mats: ['uniform', 'array<vec4<f32>,512>'], geo: ['read', 'array<vec4<f32>>'], mat: ['read', 'array<u32>'],
  U: ['read', 'array<vec4<f32>>'], U1: ['read', 'array<vec4<f32>>'], Ua: ['read', 'array<vec4<f32>>'], nut: ['read', 'array<f32>'], T: ['read', 'array<f32>'], T1: ['read', 'array<f32>'],
  S1: ['read', 'array<vec4<f32>>'], S1n: ['read', 'array<vec4<f32>>'], S2: ['read', 'array<vec4<f32>>'], S2n: ['read', 'array<vec4<f32>>'],
  A: ['read', 'array<vec4<f32>>'], H: ['read', 'array<HV>'], p: ['read', 'array<f32>'], e: ['read', 'array<f32>'], r: ['read', 'array<f32>'], d: ['read', 'array<f32>'], q: ['read', 'array<f32>'],
  st: ['read', 'array<f32>'], part: ['read', 'array<vec4<f32>>'], part2: ['read', 'array<vec4<f32>>'], fanT: ['read', 'array<f32>'], fl: ['read', 'array<vec4<u32>>'], fpart: ['read', 'array<vec4<f32>>'],
  nl: ['read', 'array<vec4<u32>>'], npart: ['read', 'array<vec4<f32>>'], nodeP: ['read', 'array<f32>'], pl: ['read', 'array<vec4<u32>>'], fm: ['read', 'array<f32>'],
}
const VREMAN = /* wgsl */`
fn uc(i:u32)->vec3<f32> { let s=strd(); return 0.5*(U[i].xyz+vec3(U[i+s.x].x,U[i+s.y].y,U[i+s.z].z)); }
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) w:vec3<u32>, @builtin(local_invocation_index) l:u32) {
  let i=gidx(w,l); if (i>=P.N) { return; }
  let c=ijkOf(i); let m=mat[i]>>24u;
  if ((m&1u)!=0u || any(c==vec3(0u)) || c.x>=P.nx-1u || c.y>=P.ny-1u || c.z>=P.nz-1u || P.cs<=0.0) { nut[i]=0.0; return; }
  let s=strd(); var g:array<vec3<f32>,3>; var D:vec3<f32>;
  for (var d=0u; d<3u; d++) {
    let G0=gx(d,c[d]); let G1=gx(d,c[d]+1u); D[d]=G0.y;
    var a=uc(i-s[d]); var b=uc(i+s[d]); if (blocked(mof(mat[i],d))) { a=vec3(0.0); } if (blocked(mof(mat[i+s[d]],d))) { b=vec3(0.0); }
    g[d]=(b-a)/(G0.z+G1.z); g[d][d]=(U[i+s[d]][d]-U[i][d])/G0.y;
  }
  // Vreman (2004): se anula en corte laminar puro y junto a paredes
  let aa=dot(g[0],g[0])+dot(g[1],g[1])+dot(g[2],g[2]); if (aa<1e-8) { nut[i]=0.0; return; }
  let D2=D*D; var b:mat3x3<f32>;
  for (var x=0u; x<3u; x++) { for (var y=0u; y<3u; y++) { b[x][y]=D2.x*g[0][x]*g[0][y]+D2.y*g[1][x]*g[1][y]+D2.z*g[2][x]*g[2][y]; } }
  let B=b[0][0]*b[1][1]-b[0][1]*b[0][1]+b[0][0]*b[2][2]-b[0][2]*b[0][2]+b[1][1]*b[2][2]-b[1][2]*b[1][2];
  nut[i]=P.cs*sqrt(max(B,0.0)/aa);
}`
const MOM = /* wgsl */`
fn wall(u:f32, dy:f32)->f32 { // tensión de pared /ρ: Werner-Wengle (1991), ley potencial 1/7
  let a=abs(u); let nd=P.nu/dy; if (a<=0.5*nd*140.0) { return 2.0*P.nu*u/dy; }
  let t=pow(0.5*0.857143*16.7936*pow(nd,1.142857)+1.142857/8.3*pow(nd,0.142857)*a, 1.75); return sign(u)*t; }
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) w:vec3<u32>, @builtin(local_invocation_index) l:u32) {
  let i=gidx(w,l); if (i>=P.N) { return; }
  let c=ijkOf(i); let s=strd(); let n=vec3(P.nx,P.ny,P.nz); let m=mat[i]; let dt=st[0];
  var un=vec3(0.0); var tr=vec3(0.0);
  for (var a=0u; a<3u; a++) {
    let id=mof(m,a); if (blocked(id) || c[a]==0u) { continue; }
    let sa=s[a]; let im=i-sa; let up=U[i][a]; let ga=gx(a,c[a]); let gam=gx(a,c[a]-1u); var rhs=0.0;
    for (var d=0u; d<3u; d++) {
      let sd=s[d];
      if (d==a) {
        let uh=U[i+select(0u,sa,c[a]+1u<n[a])][a]; let ul=U[im][a];
        let Fh=0.5*(up+uh); let Fl=0.5*(ul+up); let cd=dt/ga.z;
        var ph=up; if (Fh>=0.0) { ph=lim(ul,up,uh,Fh*cd); } else { let uu=U[i+select(0u,2u*sa,c[a]+2u<n[a])][a]; ph=lim(uu,uh,up,-Fh*cd); }
        var pl=up; if (Fl>=0.0) { let uu=select(ul,U[im-min(im,sa)][a],c[a]>=2u); pl=lim(uu,ul,up,Fl*cd); } else { pl=lim(uh,up,ul,-Fl*cd); }
        rhs-=(Fh*(ph-up)-Fl*(pl-up))/ga.z;
        rhs+=2.0*((P.nu+nut[i])*(uh-up)/ga.y-(P.nu+nut[im])*(up-ul)/gam.y)/ga.z;
      } else {
        if (c[d]==0u || c[d]+1u>=n[d]) { continue; }
        let g0=gx(d,c[d]); let g1=gx(d,c[d]+1u); let cd=dt/g0.y;
        let uh=U[i+sd][a]; let ul=U[i-sd][a];
        let Fh=0.5*(ga.y*U[i+sd][d]+gam.y*U[im+sd][d])/ga.z; let Fl=0.5*(ga.y*U[i][d]+gam.y*U[im][d])/ga.z;
        var ph=up; if (Fh>=0.0) { ph=lim(ul,up,uh,Fh*cd); } else { let uu=U[i+select(sd,2u*sd,c[d]+2u<n[d])][a]; ph=lim(uu,uh,up,-Fh*cd); }
        var pl=up; if (Fl>=0.0) { let uu=U[i-select(sd,2u*sd,c[d]>=2u)][a]; pl=lim(uu,ul,up,Fl*cd); } else { pl=lim(uh,up,ul,-Fl*cd); }
        let ch=0.5*(M0(mof(mat[i+sd],d)).z+M0(mof(mat[im+sd],d)).z); let cl=0.5*(M0(mof(mat[i],d)).z+M0(mof(mat[im],d)).z);
        let nc=nut[i]+nut[im]; let nh=P.nu+0.25*(nc+nut[i+sd]+nut[im+sd]); let nl=P.nu+0.25*(nc+nut[i-sd]+nut[im-sd]);
        var tw=0.0; if (ch+cl>0.0) { tw=wall(up,g0.y); }
        rhs-=(Fh*(ph-up)-Fl*(pl-up))/g0.y;
        rhs+=((1.0-ch)*nh*(uh-up)/g1.z-(1.0-cl)*nl*(up-ul)/g0.z-(ch+cl)*tw)/g0.y;
      }
    }
    if (a==1u) { rhs+=P.gb*(0.5*(T[i]+T[im])-P.tamb); }          // Boussinesq
    let q0=M0(id); let q1=M1(id);
    if (q1.y>0.5) { rhs+=st[${FANS0}u+4u*(u32(q1.y)-1u)+1u]/(P.rho*ga.z); }  // salto de presión del ventilador
    let R=(q0.x+q0.y*abs(up))*select(1.0,ga.z,q1.x>0.5)/(P.rho*ga.z);        // Darcy-Forchheimer implícito
    let be=1.0/(1.0+dt*R);
    un[a]=be*(up+dt*rhs);
    let o=vec2(gx((a+1u)%3u,c[(a+1u)%3u]).y,gx((a+2u)%3u,c[(a+2u)%3u]).y);
    tr[a]=be*o.x*o.y/ga.z;
  }
  U1[i]=vec4(un,0.0); A[i]=vec4(tr,0.0);
}`
const LV = /* wgsl */`fn lijk(i:u32)->vec3<u32> { let s=L.nx*L.ny; let k=i/s; let r=i-k*s; let j=r/L.nx; return vec3(r-j*L.nx,j,k); }
fn edge(c:vec3<u32>)->bool { return any(c==vec3(0u)) || c.x+1u>=L.nx || c.y+1u>=L.ny || c.z+1u>=L.nz; }
`
const main1 = body => `@compute @workgroup_size(64) fn main(@builtin(workgroup_id) w:vec3<u32>, @builtin(local_invocation_index) l:u32) { let i=gidx(w,l); ${body} }`
const ADD = 's=vec4(s.x+v.x,max(s.y,v.y),max(s.z,v.z),s.w+v.w);'
// reducción sin barreras: cada invocación recorre 64 elementos contiguos
const sumMain = (n, body) => `fn el(i:u32)->vec4<f32> { var v=vec4(0.0); ${body} return v; }
` + main1(`if (i*64u>=${n}) { return; } var s=vec4(0.0); let hi=min(i*64u+64u,${n}); for (var k=i*64u;k<hi;k++) { let v=el(k); ${ADD} } part[i]=s;`)
const faceT = `fn fT(i:u32,s:u32,u:f32)->f32 { return select(T[i],T[i-s],u>=0.0); }`
const CF = globalThis.__CF ?? '0.8'
export const PASSES = {
  nut: { b: 'P mat geo U nut*', code: MESH + VREMAN },
  // Σ u·A en cada ventilador, por bloques de 64 caras
  fanSum: { b: 'P U fl fpart*', code: main1(`if (i>=arrayLength(&fpart)) { return; } var s=vec2(0.0); for (var k=0u;k<64u;k++) { let f=fl[i*64u+k]; let A=bitcast<f32>(f.z); if (A>0.0) { s+=vec2(U[f.x][f.y&3u]*A,A); } } fpart[i]=vec4(s,0.0,0.0);`) },
  fanEnd: { b: 'P fpart fanT st*', code: `@compute @workgroup_size(1) fn main() { for (var f=0u; f<P.nFan; f++) { let o=f*24u;
 var q=0.0; for (var k=u32(fanT[o]); k<u32(fanT[o]+fanT[o+1u]); k++) { q+=fpart[k].x; }
 let dir=fanT[o+2u]; let A=fanT[o+3u]; let n=u32(fanT[o+4u]); let Q=q*dir; let v=Q/A; var dp=0.0;
 if (n<2u) { dp=-fanT[o+5u]*v*abs(v); } else {                       // apagado: rotor frenado como resistencia
  var a=0u; for (var k=1u;k+1u<n;k++) { if (Q>fanT[o+8u+2u*k]) { a=k; } }
  let q0=fanT[o+8u+2u*a]; let p0=fanT[o+9u+2u*a]; let q1=fanT[o+10u+2u*a]; let p1=fanT[o+11u+2u*a];
  dp=p0+(p1-p0)*(Q-q0)/(q1-q0); if (Q>0.0) { dp+=P.fanK*0.5*P.rho*v*v; } }   // la curva es de presión estática: se suma la dinámica
 let s=${FANS0}u+4u*f; st[s]=q; st[s+1u]=mix(st[s+1u],dp*dir,0.25); st[s+2u]=dp; } }` },
  mom: { b: 'P mats mat geo U T nut st U1* A*', code: MESH + MOM },
  // operador de presión: diagonal por nivel y conductancias gruesas por agregación
  diag: { b: 'A*', lev: 1, code: LV + main1(`if (i>=L.N) { return; } let c=lijk(i); var g=0.0; let o=L.off+i; let a=A[o]; if (!edge(c)) { g=a.x+a.y+a.z+A[o+1u].x+A[o+L.nx].y+A[o+L.nx*L.ny].z; } A[o].w=g;`) },
  coarsen: { b: 'A*', lev: 1, code: LV + main1(`let cn=L.cx*L.cy*L.cz; if (i>=cn) { return; } let s=L.cx*L.cy; let k=i/s; let r=i-k*s; let j=r/L.cx; let c=vec3(r-j*L.cx,j,k); let cd=vec3(L.cx,L.cy,L.cz); let fd=vec3(L.nx,L.ny,L.nz);
 var t=vec3(0.0); let str=vec3(1u,L.nx,L.nx*L.ny);
 for (var a=0u;a<3u;a++) { if (c[a]==0u) { continue; } let p=(a+1u)%3u; let q=(a+2u)%3u; if (c[p]==0u||c[q]==0u||c[p]+1u>=cd[p]||c[q]+1u>=cd[q]) { continue; }
  let ia=select(2u*c[a]-1u,fd[a]-1u,c[a]+1u==cd[a]);
  for (var y=0u;y<2u;y++) { for (var z=0u;z<2u;z++) { let jp=2u*c[p]-1u+y; let jq=2u*c[q]-1u+z; if (jp+1u>=fd[p]||jq+1u>=fd[q]) { continue; } t[a]+=A[L.off+ia*str[a]+jp*str[p]+jq*str[q]][a]; } } }
 A[L.coff+i]=vec4(t*${CF},0.0);`) },
  resid0: { b: 'P geo U1 A p st r* d*', lev: 1, code: MESH + LV + `fn ar(d:u32,c:vec3<u32>)->f32 { return gx((d+1u)%3u,c[(d+1u)%3u]).y*gx((d+2u)%3u,c[(d+2u)%3u]).y; }
` + main1(`if (i>=P.N) { return; } let c=lijk(i); d[i]=0.0; if (edge(c)) { r[i]=0.0; return; } let a=A[i]; if (a.w<=0.0) { r[i]=0.0; return; } let s=strd();
 let dv=(U1[i+1u].x-U1[i].x)*ar(0u,c)+(U1[i+s.y].y-U1[i].y)*ar(1u,c)+(U1[i+s.z].z-U1[i].z)*ar(2u,c);
 let ap=a.w*p[i]-a.x*p[i-1u]-a.y*p[i-s.y]-a.z*p[i-s.z]-A[i+1u].x*p[i+1u]-A[i+s.y].y*p[i+s.y]-A[i+s.z].z*p[i+s.z];
 r[i]=-P.rho/st[0]*dv-ap;`) },
  // copia del operador para el precondicionador: escalada, y en FP16 si la placa lo admite
  half: { b: 'A H*', lev: 1, code: main1(`if (i>=L.N) { return; } let a=A[L.off+i]*bitcast<f32>(L.b); H[L.off+i]=HV(vec4(a.xyz,a.w*HD));`) },
  // rojo y negro desde cero en una sola pasada
  smooth0: { b: 'H r e*', lev: 1, code: LV + `fn q(o:u32)->f32 { let g=f32(H[o].w); return select(0.0,r[o]/g,g>0.0); }
` + main1(`if (i>=L.N) { return; } let c=lijk(i); let o=L.off+i; if (edge(c)) { e[o]=0.0; return; } let a=vec4<f32>(H[o]); if (a.w<=0.0) { e[o]=0.0; return; } if (((c.x+c.y+c.z)&1u)==0u) { e[o]=r[o]/a.w; return; }
 let y=L.nx; let z=L.nx*L.ny; e[o]=(r[o]+a.x*q(o-1u)+a.y*q(o-y)+a.z*q(o-z)+f32(H[o+1u].x)*q(o+1u)+f32(H[o+y].y)*q(o+y)+f32(H[o+z].z)*q(o+z))/a.w;`) },
  // sólo se lanzan las celdas del color activo
  smooth: { b: 'H r e*', lev: 1, code: LV + main1(`let hx=(L.nx+1u)/2u; let s=hx*L.ny; let k=i/s; if (k+1u>=L.nz || k==0u) { return; } let t=i-k*s; let j=t/hx; let c=vec3(2u*(t-j*hx)+((j+k+L.color)&1u),j,k); if (edge(c)) { return; } let y=L.nx; let z=L.nx*L.ny; let o=L.off+c.x+y*j+z*k; let a=vec4<f32>(H[o]); if (a.w<=0.0) { return; }
 e[o]=(r[o]+a.x*e[o-1u]+a.y*e[o-y]+a.z*e[o-z]+f32(H[o+1u].x)*e[o+1u]+f32(H[o+y].y)*e[o+y]+f32(H[o+z].z)*e[o+z])/a.w;`) },
  // malla más gruesa: todas las pasadas dentro de un único grupo de 64 hilos
  coarse: { b: 'H r e*', lev: 1, code: LV + `@compute @workgroup_size(64) fn main(@builtin(local_invocation_index) l:u32) { let n=L.N; let y=L.nx; let z=L.nx*L.ny; for (var i=l;i<n;i+=64u) { e[L.off+i]=0.0; } storageBarrier();
 for (var s=0u;s<40u;s++) { let col=(s+s/20u)&1u; for (var i=l;i<n;i+=64u) { let c=lijk(i); if (((c.x+c.y+c.z)&1u)!=col || edge(c)) { continue; } let o=L.off+i; let a=vec4<f32>(H[o]); if (a.w<=0.0) { continue; }
  e[o]=(r[o]+a.x*e[o-1u]+a.y*e[o-y]+a.z*e[o-z]+f32(H[o+1u].x)*e[o+1u]+f32(H[o+y].y)*e[o+y]+f32(H[o+z].z)*e[o+z])/a.w; } storageBarrier(); } }` },
  restrict: { b: 'H e r*', lev: 1, code: LV + main1(`let cn=L.cx*L.cy*L.cz; if (i>=cn) { return; } let s=L.cx*L.cy; let k=i/s; let rr=i-k*s; let j=rr/L.cx; let c=vec3(rr-j*L.cx,j,k); var t=0.0; let y=L.nx; let z=L.nx*L.ny;
 if (all(c>vec3(0u)) && c.x+1u<L.cx && c.y+1u<L.cy && c.z+1u<L.cz) { for (var q=0u;q<8u;q++) { let f=2u*c-1u+vec3(q&1u,(q>>1u)&1u,q>>2u); if (f.x+1u>=L.nx||f.y+1u>=L.ny||f.z+1u>=L.nz || ((f.x+f.y+f.z)&1u)==1u) { continue; } // tras relajar el negro, su residual es cero
  let o=L.off+f.x+y*f.y+z*f.z; let a=vec4<f32>(H[o]); if (a.w<=0.0) { continue; } t+=r[o]-a.w*e[o]+a.x*e[o-1u]+a.y*e[o-y]+a.z*e[o-z]+f32(H[o+1u].x)*e[o+1u]+f32(H[o+y].y)*e[o+y]+f32(H[o+z].z)*e[o+z]; } }
 r[L.coff+i]=t;`) },
  prolong: { b: 'H e*', lev: 1, code: LV + main1(`if (i>=L.N) { return; } let c=lijk(i); let o=L.off+i; if (edge(c) || f32(H[o].w)<=0.0) { return; } let q=(c+1u)/2u; e[o]+=e[L.coff+q.x+L.cx*(q.y+L.cy*q.z)];`) },
  dotRZ: { b: 'P r e part*', code: sumMain('P.N', 'v=vec4(r[i]*e[i],0.0,0.0,r[i]*r[i]);') },
  dirAd: { b: 'P e st d*', code: main1('if (i>=P.N) { return; } d[i]=e[i]+st[5]*d[i];') },
  dotDQ: { b: 'P A d q* part*', code: MESH.split('\n').slice(1, 3).join('\n') + '\n' + sumMain('P.N', `let c=ijkOf(i); let a=A[i]; var t=0.0; if (a.w>0.0) { let y=P.nx; let z=P.nx*P.ny; t=a.w*d[i]-a.x*d[i-1u]-a.y*d[i-y]-a.z*d[i-z]-A[i+1u].x*d[i+1u]-A[i+y].y*d[i+y]-A[i+z].z*d[i+z]; } q[i]=t; v.x=t*d[i];`) },
  axpy: { b: 'P st d q p* r*', code: main1('if (i>=P.N) { return; } p[i]+=st[4]*d[i]; r[i]-=st[4]*q[i];') },
  reduceA: { b: 'P part part2*', code: main1(`let n=(P.N+63u)/64u; if (i*64u>=n) { return; } var s=vec4(0.0); let hi=min(i*64u+64u,n); for (var k=i*64u;k<hi;k++) { let v=part[k]; ${ADD} } part2[i]=s;`) },
  ...Object.fromEntries(Object.entries({
    endBeta: 'let o=st[2]; st[3]=o; st[2]=s.x; st[5]=select(0.0,s.x/o,L.a>0u && o>0.0); if (L.a==0u) { st[12]=s.w; } st[13]=s.w;',
    endAlpha: 'st[4]=select(0.0,st[2]/s.x,s.x>0.0);',
    endCfl: `st[1]+=st[0]; st[10]+=1.0; st[14]=st[0]; let dt=min(P.dtmax,P.cfl/max(s.y,1e-9)); st[0]=min(dt,st[0]*1.15); st[6]=s.y; st[7]=s.z; st[8]=s.x; st[9]=s.w;`,
    endAir: 'st[16]=s.x; st[17]=s.y; st[18]=s.z; st[19]=s.w;',
  }).map(([k, v]) => [k, { b: 'P part2 st*', lev: 1, code: `@compute @workgroup_size(1) fn main() { let n=(P.N+4095u)/4096u; var s=vec4(0.0); for (var i=0u;i<n;i++) { let v=part2[i]; ${ADD} } ${v} }` }])),
  project: { b: 'P geo mat A U1 p st U*', code: MESH + main1(`if (i>=P.N) { return; } let c=ijkOf(i); let s=strd(); var u=U1[i].xyz; let a=A[i]; let k=st[0]/P.rho;
 for (var d=0u;d<3u;d++) { if (c[d]==0u || a[d]<=0.0) { u[d]=0.0; continue; } let ar=gx((d+1u)%3u,c[(d+1u)%3u]).y*gx((d+2u)%3u,c[(d+2u)%3u]).y; u[d]-=k*a[d]/ar*(p[i]-p[i-s[d]]); }
 U[i]=vec4(u,0.0);`) },
  cflMax: { b: 'P geo mat U nut part*', code: MESH + sumMain('P.N', `let c=ijkOf(i); let s=strd(); let fl=mat[i]>>24u;
 if ((fl&5u)==0u && all(c>vec3(0u)) && c.x+1u<P.nx && c.y+1u<P.ny && c.z+1u<P.nz) { let a=U[i].xyz; let b=vec3(U[i+1u].x,U[i+s.y].y,U[i+s.z].z); let h=vec3(gx(0u,c.x).y,gx(1u,c.y).y,gx(2u,c.z).y);
  let q=max(abs(a),abs(b))/h; let dv=dot((b-a)/h,vec3(1.0)); let V=h.x*h.y*h.z; let nn=(P.nu+nut[i])/0.7; v=vec4(abs(dv)*V,q.x+q.y+q.z+2.0*nn*dot(1.0/(h*h),vec3(1.0)),abs(dv),dot(a,a)*V); }`) },
  energy: { b: 'P mats mat geo U T nut st T1*', code: MESH + main1(`if (i>=P.N) { return; } let c=ijkOf(i); let s=strd(); let n=vec3(P.nx,P.ny,P.nz); let m=mat[i]; let t=T[i]; if (((m>>24u)&5u)!=0u) { T1[i]=t; return; }
 var r=0.0; let dt=st[0]; let al=P.alpha; let an=nut[i]/0.85;
 for (var d=0u;d<3u;d++) { let sd=s[d]; let ih=i+sd; let il=i-sd; let g0=gx(d,c[d]); let g1=gx(d,c[d]+1u); let Fl=U[i][d]; let Fh=U[ih][d]; let cd=dt/g0.y;
  let ml=mof(m,d); let mh=mof(mat[ih],d); let th=T[ih]; let tl=T[il];
  var a=t; if (Fh>=0.0) { a=lim(tl,t,th,Fh*cd); } else { a=lim(T[i+select(sd,2u*sd,c[d]+2u<n[d])],th,t,-Fh*cd); }
  var b=t; if (Fl>=0.0) { b=lim(T[i-select(sd,2u*sd,c[d]>=2u)],tl,t,Fl*cd); } else { b=lim(th,t,tl,-Fl*cd); }
  if (M1(mh).z>0.5) { a=select(th,t,Fh>=0.0); } if (M1(ml).z>0.5) { b=select(t,tl,Fl>=0.0); }   // en las aberturas, el mismo valor aguas arriba que usa la medición
  r-=(Fh*(a-t)-Fl*(b-t))/g0.y;
  let rc=1.0/(P.rho*P.cp);
  var kh=(al+0.5*(an+nut[ih]/0.85))/g1.z; if (blocked(mh)) { kh=M0(mh).w*rc; } else if (M1(mh).z>0.5) { kh=0.0; }     // conducción a través de la chapa; sin difusión turbulenta por los agujeros
  var kl=(al+0.5*(an+nut[il]/0.85))/g0.z; if (blocked(ml)) { kl=M0(ml).w*rc; } else if (M1(ml).z>0.5) { kl=0.0; }
  r+=(kh*(th-t)-kl*(t-tl))/g0.y; }
 T1[i]=t+dt*r;`) },
  // intercambio componente ↔ aire: q = G(v)·(Ts − T)
  nodeSum: { b: 'P geo mat U nl nodeP st T1* npart*', code: MESH + main1(`if (i>=arrayLength(&npart)) { return; } var s=vec2(0.0); let st0=strd();
 for (var k=0u;k<64u;k++) { let f=nl[i*64u+k]; let wt=bitcast<f32>(f.z); if (wt<=0.0) { continue; } let j=f.x; let o=f.y*12u; let c=ijkOf(j); let V=gx(0u,c.x).y*gx(1u,c.y).y*gx(2u,c.z).y;
  let u=0.5*(U[j].xyz+vec3(U[j+1u].x,U[j+st0.y].y,U[j+st0.z].z)); let G=wt*nodeP[o+4u]*max(nodeP[o+6u],pow(length(u)/nodeP[o+5u],0.6)); let Ts=st[${NODES0}u+4u*f.y];
  let dT=(Ts-T1[j])*(1.0-exp(-st[0]*G/(P.rho*P.cp*V))); T1[j]+=dT; s+=vec2(dT*P.rho*P.cp*V/st[0],G); } npart[i]=vec4(s,0.0,0.0);`) },
  nodeEnd: { b: 'P npart nodeP st*', code: `@compute @workgroup_size(1) fn main() { var fx:array<f32,12>; let dt=st[0];
 for (var n=0u;n<P.nNode;n++) { let o=n*12u; var q=vec2(0.0); for (var k=u32(nodeP[o+7u]);k<u32(nodeP[o+7u]+nodeP[o+8u]);k++) { q+=npart[k].xy; } st[${NODES0}u+4u*n+1u]=q.x; st[${NODES0}u+4u*n+2u]=q.y; fx[n]+=nodeP[o]-q.x;
  let lk=nodeP[o+2u]; if (lk>=0.0) { let j=u32(lk); let e=(st[${NODES0}u+4u*n]-st[${NODES0}u+4u*j])*nodeP[o+3u]; fx[n]-=e; fx[j]+=e; } }
 for (var n=0u;n<P.nNode;n++) { st[${NODES0}u+4u*n]+=dt*P.accel*fx[n]/nodeP[n*12u+1u]; st[${NODES0}u+4u*n+3u]=fx[n]; } }` },
  // trazadores pasivos: S1 = (frontal, techo, piso, trasera); S2 = (otras, reingreso, pasó por GPU, edad)
  scalar: { b: 'P mats mat geo U S1 S2 st S1n* S2n*', code: MESH.replace(/fn lim[\s\S]*$/, '') + `
fn lv(uu:vec4<f32>,u:vec4<f32>,d:vec4<f32>,c:f32)->vec4<f32> { let a=d-u; let b=u-uu; let s=a*b; let k=min(min(2.0*abs(b),0.5*abs(a+b)),2.0*abs(a))*sign(a); return u+0.5*(1.0-min(c,1.0))*select(vec4(0.0),k,s>vec4(0.0)); }
` + main1(`if (i>=P.N) { return; } let c=ijkOf(i); let s=strd(); let n=vec3(P.nx,P.ny,P.nz); let m=mat[i]; let f=m>>24u; if ((f&5u)!=0u) { S1n[i]=vec4(0.0); S2n[i]=vec4(0.0); return; }
 let a0=S1[i]; let b0=S2[i]; var ra=vec4(0.0); var rb=vec4(0.0); let dt=st[0]; let inside=(f&2u)!=0u;
 for (var d=0u;d<3u;d++) { let g=gx(d,c[d]).y; for (var h=0u;h<2u;h++) { let iF=i+h*s[d]; let F=U[iF][d]*select(1.0,-1.0,h==1u); if (F<=0.0) { continue; } // sólo importan las caras de entrada (forma no conservativa)
   let j=select(i-s[d],i+s[d],h==1u); let pt=M1(mof(mat[iF],d)).z; var a=S1[j]; var b=S2[j];
   if (pt>0.5) { if (inside) { a=vec4(f32(pt==1.0),f32(pt==2.0),f32(pt==3.0),f32(pt==4.0)); b=vec4(f32(pt==5.0),b.y,b.z,0.0); } else { a=vec4(0.0); b=vec4(0.0,1.0,b.z,0.0); } }
   else { let fr=select(c[d]>=2u,c[d]+2u<n[d],h==1u); let jj=select(j,select(i-min(i,2u*s[d]),i+2u*s[d],h==1u),fr); let cc=F*dt/g; a=lv(S1[jj],a,a0,cc); b=lv(S2[jj],b,b0,cc); }
   ra+=F*(a-a0)/g; rb+=F*(b-b0)/g; }
  // corrección de segundo orden en las caras de salida
  for (var h=0u;h<2u;h++) { let iF=i+h*s[d]; let F=U[iF][d]*select(-1.0,1.0,h==1u); if (F<=0.0 || M1(mof(mat[iF],d)).z>0.5) { continue; } let jd=select(i-s[d],i+s[d],h==1u); let ju=select(i+s[d],i-s[d],h==1u); if (blocked(mof(mat[select(i+s[d],i,h==1u)],d))) { continue; } let cc=F*dt/g; ra-=F*(lv(S1[ju],a0,S1[jd],cc)-a0)/g; rb-=F*(lv(S2[ju],b0,S2[jd],cc)-b0)/g; } }
 var a=a0+dt*ra; var b=b0+dt*rb; if (inside) { b.w+=dt; } if ((f&8u)!=0u) { b.z=1.0; } S1n[i]=clamp(a,vec4(0.0),vec4(1.0)); S2n[i]=vec4(clamp(b.xyz,vec3(0.0),vec3(1.0)),max(b.w,0.0));`) },
  average: { b: 'P U T st Ua*', code: main1(`if (i>=P.N) { return; } let k=max(st[0]/P.tauAvg,1.0/(st[11]+1.0)); Ua[i]=mix(Ua[i],vec4(U[i].xyz,T[i]),min(k,1.0));`) },
  avgTick: { b: 'P st*', code: `@compute @workgroup_size(1) fn main() { st[11]+=1.0; let x=P.N; }` },
  airStat: { b: 'P geo mat U T part*', code: MESH + sumMain('P.N', `let f=mat[i]>>24u; if ((f&29u)==0u && (f&2u)!=0u) { let c=ijkOf(i); let V=gx(0u,c.x).y*gx(1u,c.y).y*gx(2u,c.z).y; let s=strd(); let u=length(0.5*(U[i].xyz+vec3(U[i+1u].x,U[i+s.y].y,U[i+s.z].z))); let t=T[i]-P.tamb; v=vec4(t*V,t,u,select(0.0,V,u<0.1)); }`) },
  // medición por caras: 16 valores por bloque
  measure: { b: 'P U T p S1 S2 pl fm*', code: faceT + main1(`if (i*16u>=arrayLength(&fm)) { return; } var o:array<vec4<f32>,4>;
 for (var k=0u;k<64u;k++) { let f=pl[i*64u+k]; let A=bitcast<f32>(f.z); if (A<=0.0) { continue; } let c=f.x; let d=f.y&3u; let s=select(select(P.nx*P.ny,P.nx,d==1u),1u,d==0u); let sg=select(1.0,-1.0,(f.y&4u)!=0u); let u=U[c][d]; let F=u*sg*A; let t=fT(c,s,u); let iu=select(c,c-s,u>=0.0);
  let Qi=max(F,0.0); let Qo=max(-F,0.0); let a=S1[iu]; let b=S2[iu];
  o[0]+=vec4(Qi,Qo,Qi*t,Qo*t); o[1]+=vec4(0.5*(p[c]+p[c-s])*A,A,(T[select(c-s,c,sg>0.0)]-T[select(c,c-s,sg>0.0)])*A,Qi*b.w); o[2]+=Qi*a; o[3]+=vec4(Qi*b.xyz,Qi*(1.0-dot(a,vec4(1.0))-b.x)); }
 for (var q=0u;q<4u;q++) { let z=i*16u+q*4u; fm[z]=o[q].x; fm[z+1u]=o[q].y; fm[z+2u]=o[q].z; fm[z+3u]=o[q].w; }`) },
}
export function shader(pass, f16) {
  let n = 0, s = ''
  if (/\bH\b/.test(pass.b)) s += f16 ? 'enable f16;\nalias HV=vec4<f16>;\nconst HD=1.002;\n' : 'alias HV=vec4<f32>;\nconst HD=1.0;\n'
  s += H
  for (const t of pass.b.split(' ')) {
    const rw = t.endsWith('*'), k = rw ? t.slice(0, -1) : t, [mode, ty] = DECL[k]
    s += `@group(0) @binding(${n++}) var<${mode === 'uniform' ? 'uniform' : rw ? 'storage,read_write' : 'storage,read'}> ${k}:${ty};\n`
  }
  if (pass.lev) s += '@group(1) @binding(0) var<uniform> L:Lev;\n'
  let code = pass.code
  if (!/\bmats\b/.test(pass.b)) code = code.replace(/^fn M[01].*\n/gm, '')
  if (!/\bgeo\b/.test(pass.b)) code = code.replace(/^fn gx.*\n/gm, '')
  return s + code
}
