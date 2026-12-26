const homogeneous=(v,w)=>new V4(v.x,v.y,v.z,w);
const degrees=180/Math.PI;
function diagonal(x,y,z,a,b,c) {
	return new Projection(new V4(x,0,0,0),new V4(0,y,0,0),new V4(0,0,z,0),new V4(a,b,c,1));
}
function eliminate(p,invert) {
	const rows=axes.map((k,i)=>[...axes.map(c=>p[c][k]),...axes.map((_,j)=>Number(i===j))]);
	let det=1;
	for(let i=0;i<4;i++){
		let pivot=i;
		for(let j=i+1;j<4;j++) if(Math.abs(rows[j][i])>Math.abs(rows[pivot][i])) pivot=j;
		if(!rows[pivot][i]) return invert?copy(p):0;
		if(pivot!==i) { [rows[i],rows[pivot]]=[rows[pivot],rows[i]];det=-det; }
		const scale=rows[i][i];
		det*=scale;
		rows[i]=rows[i].map(x=>x/scale);
		for(let j=0;j<4;j++) if(j!==i) {
			const factor=rows[j][i];
			rows[j]=rows[j].map((x,k)=>x-factor*rows[i][k]);
		}
	}
	return invert?new Projection(...axes.map((_,i)=>new V4(...rows.map(r=>r[4+i])))):real(det);
}
function extents(p,index) {
	const v=p.get_projection_plane(index).intersect_3(p.get_projection_plane(4),p.get_projection_plane(3));
	return v?new V2(v.x,v.y):new V2();
}
const Projection=mathType("Projection",{x:"Vector4",y:"Vector4",z:"Vector4",w:"Vector4"},(...a)=>{
	if(!a.length) return axes.map(k=>new V4(...axes.map(j=>Number(j===k))));
	if(a.length===4) return a;
	return [...xyz.map(k=>homogeneous(a[0].basis[k],0)),homogeneous(a[0].origin,1)];
},{
	create_depth_correction(flip){return diagonal(1,flip?-1:1,-0.5,0,0,0.5);},
	create_light_atlas_rect(r){return diagonal(r.size.x,r.size.y,1,r.position.x,r.position.y,0);},
	create_perspective(fov,aspect,n,f,flip=false){
		if(!aspect || n===f || !fov) return new Projection();
		const y=1/Math.tan(fov/(2*degrees))*(flip?aspect:1);
		return new Projection(new V4(y/aspect,0,0,0),new V4(0,y,0,0),new V4(0,0,-(f+n)/(f-n),-1),new V4(0,0,-2*n*f/(f-n),0));
	},
	create_perspective_hmd(fov,aspect,n,f,flip,eye,dist,convergence){
		const y=n*Math.tan(fov/(2*degrees))/(flip?aspect:1),x=y*aspect;
		const offset=eye===1?dist/2:eye===2?-dist/2:0,shift=offset*n/convergence;
		return Projection.create_frustum(-x+shift,x+shift,-y,y,n,f).multiply(diagonal(1,1,1,offset,0,0));
	},
	create_for_hmd(eye,aspect,dist,width,lens,sample,n,f){
		if(eye!==1 && eye!==2) return new Projection();
		const add=width*(sample-1)/(4*lens),a=n*(dist/(2*lens)+add),b=n*((width-dist)/(2*lens)+add),y=n*width*sample/(4*lens*aspect);
		return Projection.create_frustum(eye===1?-b:-a,eye===1?a:b,-y,y,n,f);
	},
	create_orthogonal(l,r,b,t,n,f){return diagonal(2/(r-l),2/(t-b),-2/(f-n),-(r+l)/(r-l),-(t+b)/(t-b),-(f+n)/(f-n));},
	create_orthogonal_aspect(size,aspect,n,f,flip=false){
		const x=size*(flip?1:aspect)/2;
		return Projection.create_orthogonal(-x,x,-x/aspect,x/aspect,n,f);
	},
	create_frustum(l,r,b,t,n,f){
		if(r<=l || t<=b || f<=n) return new Projection();
		return new Projection(new V4(2*n/(r-l),0,0,0),new V4(0,2*n/(t-b),0,0),
			new V4((r+l)/(r-l),(t+b)/(t-b),-(f+n)/(f-n),-1),new V4(0,0,-2*n*f/(f-n),0));
	},
	create_frustum_aspect(size,aspect,offset,n,f,flip=false){
		const x=size*(flip?1:aspect)/2;
		return Projection.create_frustum(offset.x-x,offset.x+x,offset.y-x/aspect,offset.y+x/aspect,n,f);
	},
	create_fit_aabb(b){
		const s=b.size,t=b.position.add(b.end).negate().divide(s);
		return diagonal(2/s.x,2/s.y,2/s.z,t.x,t.y,t.z);
	},
	determinant(){return eliminate(this,false);},
	inverse(){return eliminate(this,true);},
	perspective_znear_adjusted(n){const p=copy(this),f=p.get_z_far();p.z.z=-(f+n)/(f-n);p.w.z=-2*n*f/(f-n);return p;},
	get_projection_plane(i){
		const k=["z","z","x","y","x","y"][i],s=[1,-1,1,-1,-1,1][i];
		if(!k) return new Plane();
		const v=axes.map(c=>this[c].w+s*this[c][k]);
		return new Plane(-v[0],-v[1],-v[2],v[3]).normalized();
	},
	flipped_y(){const p=copy(this);p.y=p.y.negate();return p;},
	jitter_offseted(v){const p=copy(this);p.w.x+=v.x;p.w.y+=v.y;return p;},
	get_fovy(x,aspect){return degrees*2*Math.atan(aspect*Math.tan(x/(2*degrees)));},
	get_z_far(){return this.get_projection_plane(1).d;},
	get_z_near(){return -this.get_projection_plane(0).d;},
	get_aspect(){const v=this.get_viewport_half_extents();return v.x/v.y;},
	get_fov(){return degrees*[2,4].reduce((s,i)=>s+Math.acos(Math.abs(this.get_projection_plane(i).x)),0);},
	is_orthogonal(){return this.w.w===1;},
	get_viewport_half_extents(){return extents(this,0);},
	get_far_plane_half_extents(){return extents(this,1);},
	get_pixels_per_meter(width){const v=this.multiply(new V4(1,0,-1,1));return Math.trunc((v.x/v.w*0.5+0.5)*width);},
	get_lod_multiplier(){return this.get_viewport_half_extents().x*(this.is_orthogonal()?1:2/this.get_z_near());},
	multiply(b){
		if(b instanceof V4) return axes.map(k=>this[k].multiply(b[k])).reduce((a,v)=>a.add(v));
		return new Projection(...axes.map(k=>this.multiply(b[k])));
	}
});
