// WGSL adaptations of GLSL Studies, © 2026 Gökay Aydoğan (MIT).
// See static/licenses/glsl-studies/NOTICE.md for the sources and changes.
// Inputs are the previous insert's image and the song at the output frame.
// No feedback textures, history buffers or independent animation clocks.
export const STUDY_EFFECTS = `
fn studyAxis(angle:f32)->vec2f {
  return vec2f(cos(angle),sin(angle));
}

fn studyRelief(uv:vec2f,radius:f32)->vec2f {
  let d=vec2f(radius)/vec2f(fx.width,fx.height);
  let x=vec2f(d.x,0.);
  let y=vec2f(0.,d.y);
  return vec2f(lum(readAt(uv+x))-lum(readAt(uv-x)),lum(readAt(uv+y))-lum(readAt(uv-y)));
}

fn flutedGlass(uv:vec2f,pixels:vec2f,size:vec2f,a:f32)->vec3f {
  // Refract a normal ray through cylindrical lenslets, with a clear central aperture.
  let axis=studyAxis(fx.variation*.30);
  let x=dot(pixels,axis);
  let pitch=max(5.,(.014+.094*fx.scale)*size.y);
  let local=x/pitch-round(x/pitch);
  let n=local/.585;
  let normal=vec3f(axis*n,sqrt(1.-n*n));
  let ray=refract(vec3f(0.,0.,-1.),normal,1./1.57);
  let aperture=smoothstep(.115,.50,abs(x)/size.y+abs(pixels.y/size.y)*.22);
  let bend=ray.xy*(-pitch*(2.28+fx.bass*1.52)*aperture*a/ray.z)/size;
  let q=uv+bend;
  let color=vec3f(readAt(q+bend*.15).r,readAt(q).g,readAt(q-bend*.18).b);
  let glint=smoothstep(.5-1.5/pitch,.50,local)+.36*pow(max(0.,n),6.);
  return color*(1.-.4*n*n*aperture*a)+vec3f(.67,.89,1.)*glint*aperture*a*(.26+fx.air*.58);
}

fn orderColor(nm:f32)->vec3f {
  let t=(nm-vec3f(612.,542.,458.))/vec3f(38.,32.,25.);
  let violet=(nm-418.)/20.;
  let sensitivity=exp(-.5*t*t)+vec3f(.14,0.,.34)*exp(-.5*violet*violet);
  let peak=(nm-vec3f(618.,548.,448.))/vec3f(9.,8.,9.);
  return sensitivity*(.44+dot(vec3f(1.35,1.15,1.65),exp(-.5*peak*peak)));
}

fn luminousSource(c:vec3f)->f32 {
  let value=max(max(c.r,c.g),c.b);
  // Preserve saturated practical lights even when the scene is almost monochrome.
  return smoothstep(.42,.93,value)*(.30+.7*lum(c));
}

fn ruledGrating(uv:vec2f,size:vec2f,dry:vec3f,a:f32)->vec3f {
  let axis=studyAxis(fx.variation*.61);
  let period=(.045+.27*fx.scale)*size.y*(.7+.48*fx.air);
  var spectrum=vec3f(0.);
  // Sample the +/- first orders, inverting the grating equation for each wavelength.
  // Eight narrow bands keep the expensive texture fetch count below STARLIGHT.
  for(var i=0;i<8;i++){
    let nm=413.+f32(i)*34.;
    let s=nm/995.;
    let d=axis*period*s*inverseSqrt(1.-s*s)/size;
    let light=luminousSource(readAt(uv+d))+luminousSource(readAt(uv-d));
    spectrum+=orderColor(nm)*light;
  }
  return 1.-(1.-dry)*exp(-spectrum*(.35+.37*fx.air)*a);
}

fn polarGlass(uv:vec2f,p:vec2f,dry:vec3f,a:f32)->vec3f {
  // A crossed analyzer reveals the stress field in the photographed surface.
  let slope=studyRelief(uv,1.5+fx.height*.006*fx.scale);
  let strain=slope+vec2f(.21*p.y,-.32*p.x);
  let axis=dot(strain,vec2f(.953,-.303));
  let transmission=axis*axis/max(.0001,dot(strain,strain));
  let edge=length(slope);
  let order=.41+(.5*lum(dry)+edge*.82+.15*length(p))*(1.2+4.5*fx.scale)+.61*fx.body+.35*fx.phase;
  let phase=6.2831853*order*vec3f(.852,1.,1.178);
  let coherence=exp(-phase*phase*vec3f(.00058,.00084,.00077));
  let fringe=.5-.5*cos(phase)*coherence;
  let intensity=(.23+.77*transmission)*smoothstep(.012,.26,edge+lum(dry)*.17);
  let glass=readAt(uv+slope*.013*a);
  return glass*(1.-intensity*a*.78)+fringe*intensity*a*1.24;
}

fn printPlate(grid:vec2f,angle:f32,tone:f32,aa:f32)->f32 {
  let axis=studyAxis(angle);
  let cell=abs(fract(vec2f(dot(grid,axis),dot(grid,vec2f(-axis.y,axis.x)))+.5)-.5);
  let point=select(.5-cell,cell,tone<.5);
  let fill=min(tone,1.-tone);
  let circle=length(point)-sqrt(fill*.31831);
  let diamond=(point.x+point.y-sqrt(.50*fill))*.707107;
  let distance=mix(circle,diamond,smoothstep(.31,.50,fill));
  let ink=smoothstep(-aa,aa,distance);
  return select(ink,1.-ink,tone<.5);
}

fn separation(color:vec3f)->vec4f {
  let white=max(max(color.r,color.g),color.b);
  return vec4f(1.-color/max(white,.001),1.-white);
}

fn offsetPress(uv:vec2f,pixels:vec2f,size:vec2f,dry:vec3f,a:f32)->vec3f {
  // The key plate holds the image in register. Percussion offsets the three inks.
  let pitch=max(3.,(3.5+11.*fx.scale)*size.y/720.);
  let aa=.65/pitch;
  let grid=pixels/pitch;
  let shift=studyAxis(fx.variation*2.6)*(.22+fx.bass*.86)*a;
  let delta=shift*pitch/size;
  let c=printPlate(grid+shift,.261799,separation(readAt(uv+delta)).r,aa);
  let m=printPlate(grid-shift,1.308997,separation(readAt(uv-delta)).g,aa);
  let y=printPlate(grid+.36*shift,0.,separation(readAt(uv+.36*delta)).b,aa);
  let k=printPlate(grid,.785398,separation(dry).a,aa);
  let density=c*vec3f(2.80,.52,.24)+m*vec3f(.09,2.74,1.22)
             +y*vec3f(.013,.118,3.16)+k*vec3f(2.45,2.42,2.31);
  let paper=vec3f(1.,.954,.852)*exp(-density)+vec3f(.014,.014,.034);
  return mix(dry,paper,a);
}

fn fiberRelay(pixels:vec2f,size:vec2f,dry:vec3f,a:f32)->vec3f {
  // Nearest point on two interleaved grids gives the actual hexagonal fiber center.
  let pitch=max(3.,(3.+12.*fx.scale)*size.y/720.);
  let p=pixels/pitch;
  let span=vec2f(1.,1.7320508);
  let halfSpan=.5*span;
  let u=fract(p/span)*span-halfSpan;
  let v=fract((p-halfSpan)/span)*span-halfSpan;
  let local=select(v,u,dot(u,u)<dot(v,v));
  let center=(p-local)*pitch;
  let radius=length(local);
  let aa=.54/pitch;
  let lens=1.-smoothstep(.425-aa,.425+aa,radius);
  let focus=.5+(center+local*pitch*radius*.66)/size;
  let signal=readAt(focus);
  let streak=dot(center,studyAxis(.84*fx.variation))/size.y-fx.phase*1.3+.29;
  let glow=exp(-32.*streak*streak)*(.3+fx.air);
  let spec=1.-smoothstep(.04,.17+aa,length(local+vec2f(.105,.19)));
  let core=signal*(1.26+glow-.72*radius)+vec3f(.60,.85,1.)*spec*(.07+.61*lum(signal));
  let cladding=vec3f(.009,.012,.034)+signal*(.18+.46*glow);
  return mix(dry,mix(cladding,core,lens),a);
}

// Evaluate the Airy sum on three wavelength channels at once. Complex
// Fresnel r12 at the film-metal boundary is expanded into real/imaginary terms.
fn airyBand(r01:vec3f,film:vec3f,delta:vec3f)->vec3f {
  let n=vec3f(2.72,2.48,2.22);
  let k=vec3f(3.80,3.36,2.94);
  let denom=(film+n)*(film+n)+k*k;
  let re=(film*film-n*n-k*k)/denom;
  let im=-2.*film*k/denom;
  let modulus=re*re+im*im;
  let interference=2.*r01*(re*cos(delta)-im*sin(delta));
  let r2=r01*r01;
  return (r2+modulus+interference)/(1.+r2*modulus+interference);
}

fn oxideFilm(thickness:f32,incidence:f32)->vec3f {
  let n=vec3f(2.34,2.41,2.56);
  let transmitted=sqrt(1.-(1.-incidence*incidence)/(n*n));
  let delta=12.56637*n*thickness*transmitted/vec3f(640.,550.,445.);
  let s=n*transmitted;
  let p=n/transmitted;
  // Reverse both signs for p polarization. The product in the sum is unchanged.
  let rs=airyBand((incidence-s)/(incidence+s),s,delta);
  let rp=airyBand((1.-p*incidence)/(1.+p*incidence),p,delta);
  return .5*(rs+rp);
}

fn titanium(uv:vec2f,p:vec2f,dry:vec3f,a:f32)->vec3f {
  let gradient=studyRelief(uv,1.+fx.height*.004);
  let shade=lum(dry);
  let normal=normalize(vec3f(-gradient*(3.2+fx.bass)+p*.41,1.));
  let reflected=reflect(vec3f(0.,0.,-1.),normal);
  let y=dot(reflected.xy,studyAxis(1.26+fx.variation*.17))+shade*1.32-.22*fx.body;
  // Strip lights reflected in the relief of the source, with a narrow cold rim.
  let light=.15+.52*shade+.56*exp(-45.*(y-.54)*(y-.54))+.43*exp(-94.*(y+.46)*(y+.46));
  let thickness=17.+fx.scale*(69.+88.*shade+31.*fx.body);
  let film=oxideFilm(thickness,max(normal.z,.055));
  let tint=mix(vec3f(.89,.94,1.),.15+film*1.78,smoothstep(0.,.21,fx.scale));
  let metal=tint*light+vec3f(.66,.81,1.)*pow(1.-normal.z,3.)*.66;
  return mix(dry,metal,a);
}
`;
