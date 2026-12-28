// Contact reconstruction for comparison with recorded poses.
const {min,max,abs,sin,cos,sqrt}=Math;
interface Pose {x:number;y:number;a:number;c:number;s:number}
export function contactTest(grid:any) {
  const model=new Contact();
  model.edges=grid.edges;model.post=grid.post;model.w=grid.w;model.link();
  return model;
}
class Contact {
  w=0;
  edges:number[]=[];
  post:number[]=[];

  // Each track, the hull, and the barrel have a rectangular core.
  // Keep the surface fulcrum as well as the overlap, since driving a
  // single track against a wall induces yaw.
  private depth=0;
  private mask=0;
  private px=0;
  private py=0;
  private cx=0;
  private cy=0;

  private sides:number[]=[];
  link() {
    const w=this.w,b=this.edges;
    for(let i=0;i<b.length;i++) {
      const prev=((b[i-w]||0)&10) | (i%w?b[i-1]&5:0);
      const next=((b[i+w]||0)&10) | (i%w<w-1?b[i+1]&5:0);
      this.sides.push(b[i]|(prev<<4)|(next<<8));
    }
  }

  private plane(p:Pose,nx:number,ny:number,h:number,along:number,mask:number) {
    const c=p.c,s=p.s;
    const u=nx*c+ny*s,v=ny*c-nx*s;
    const track=u<0?13:-14;
    for(let k=0;k<4;k++) {
      const a=k<2?track:k===2?(u<0?10:-10):(u<0?23.7:1.3);
      const b=k===0?(v<0?-9:-12):k===1?(v<0?12:9):k===2?(v<0?6:-6):(v<0?1.7:-1.7);
      const r=k<2?5:k===2?6:4.3;
      const pen=r-h-a*u-b*v;
      if(pen<1e-8 || pen>r) continue;
      const tangent=nx!==0 ? a*s+b*c : a*c-b*s;
      if(!(mask & (along+tangent<0?16:along+tangent>64?256:1))) continue;
      this.mask|=1<<k;
      if(pen>this.depth) {
        this.depth=pen;
        this.px=nx; this.py=ny;
        this.cx=p.x+nx*(3-h)+(ny?tangent:0);
        this.cy=p.y+ny*(3-h)+(nx?tangent:0);
      }
    }
  }

  private contact(p:Pose) {
    const ix=p.x>>6,iy=p.y>>6,id=ix+iy*this.w;
    const l=p.x-ix*64,t=p.y-iy*64;
    this.mask=0; this.depth=0;
    const m=this.sides[id];
    if((m&2184) && l<28.1) this.plane(p,1,0,l,t,m>>3);
    if((m&546) && l>35.9) this.plane(p,-1,0,64-l,t,m>>1);
    if((m&273) && t<28.1) this.plane(p,0,1,t,l,m>>0);
    if((m&1092) && t>35.9) this.plane(p,0,-1,64-t,l,m>>2);
    const x=l>32?64-l:-l,y=t>32?64-t:-t;
    const z=x*x+y*y;
    if(z<794 && (this.post[id] & (1<<((l>32?1:0)+(t>32?2:0))))) {
      const a=x*p.c+y*p.s,b=y*p.c-x*p.s;
      for(let k=0;k<4;k++) {
        const da=(k<2?max(-14,min(13,a)):k===2?min(10,max(-10,a)):min(23.7,max(1.3,a)))-a;
        const db=(k===0?min(-9,max(-12,b)):k===1?min(12,max(9,b)):k===2?min(6,max(-6,b)):min(1.7,max(-1.7,b)))-b;
        const r=k<2?5:k===2?6:4.3;
        const d2=da*da+db*db;
        if(d2>=r*r-1e-8 || d2<1e-10) continue;
        this.mask|=1<<k;
        const d=sqrt(d2);
        if(r-d>this.depth) {
          this.depth=r-d;
          this.px=(da*p.c-db*p.s)/d;
          this.py=(da*p.s+db*p.c)/d;
          this.cx=p.x+x+3*this.px;
          this.cy=p.y+y+3*this.py;
        }
      }
    }
    return this.mask;
  }

  private separate(p:Pose,cap:number) {
    const x=p.x,y=p.y;
    for(let k=0;k<5;k++) {
      if(!this.contact(p)) return true;
      p.x+=this.px*(this.depth+.001);p.y+=this.py*(this.depth+.001);
      if((p.x-x)**2+(p.y-y)**2>cap*cap) break;
    }
    return false;
  }

  advance(p:Pose,steer:number,drive:number) {
    const da=steer*.0325;
    if(da) {
      const x=p.x,y=p.y,c=p.c,s=p.s;
      p.a+=da;p.c=cos(p.a);p.s=sin(p.a);
      if(!this.separate(p,52*abs(da)+.01)) {
        p.a-=da;p.c=c;p.s=s;p.x=x;p.y=y;
      }
    }
    if(!drive) return;
    const steps=abs(drive)>.888888889?2:1;
    const f=.9*drive/steps;
    for(let k=0;k<steps;k++) {
      const x=p.x,y=p.y,a=p.a,c=p.c,s=p.s;
      p.x=x+c*f;p.y=y+s*f;
      const m=this.contact(p);
      if(!m) continue;
      if(m===1||m===2) {
        const turn=m===1?-f/21:f/21;
        const co=cos(turn),si=sin(turn),dx=x-this.cx,dy=y-this.cy;
        p.x=this.cx+dx*co-dy*si; p.y=this.cy+dx*si+dy*co;
        p.a=a+turn; p.c=cos(p.a);p.s=sin(p.a);
        if(this.separate(p,abs(f)*.5+.001)) continue;
        p.a=a;p.c=c;p.s=s;
      }
      p.x=x+c*f;p.y=y;
      if(this.contact(p)) p.x=x;
      p.y=y+s*f;
      if(this.contact(p)) p.y=y;
    }
  }
}
