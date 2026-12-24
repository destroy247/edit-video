//! Build a filter graph from numeric clip settings. The local server resolves all paths.
use serde::Deserialize;
use std::io;
#[derive(Deserialize)]
struct Clip {
    start:f64, length:f64, offset:f64, x:f64, y:f64, size:f64, opacity:f64,
    kind:String, transition:String, fade:f64,
}
#[derive(Deserialize)]
struct Job {width:u32,height:u32,fps:u32,frames:u64,sharp:f64,clips:Vec<Clip>}

fn graph(j:Job)->Result<String,&'static str>{
    let (w,h,f)=(j.width,j.height,j.fps);
    let short=w.min(h);
    if !matches!(short,720|1080|2160)||!(w==h||w.max(h)==short*16/9)||!matches!(f,24|30|60)
        ||j.frames==0||j.clips.is_empty()||j.clips.len()>32||!(0.0..=100.0).contains(&j.sharp){
        return Err("Invalid timeline");
    }
    let duration=j.frames as f64 / f as f64;
    let mut filters=vec![format!("color=c=0x050609:s={w}x{h}:r={f}:d={duration:.8}[base0]")];
    for (i,c) in j.clips.iter().enumerate(){
        if !(1.0..=300.0).contains(&c.size)||!(-100.0..=200.0).contains(&c.x)||!(-100.0..=200.0).contains(&c.y)
            ||!(0.0..=1.0).contains(&c.opacity)||c.start<0.0||c.offset<0.0||c.length<=0.0||c.fade<=0.0
            ||!matches!(c.kind.as_str(),"image"|"video")||!matches!(c.transition.as_str(),"none"|"fade"|"slide"){
            return Err("Invalid clip");
        }
        let width=((w as f64*c.size/200.).round() as u32).max(1)*2;
        let height=((h as f64*c.size/200.).round() as u32).max(1)*2;
        let start=c.start;
        let end=start+c.length;
        let fade=c.fade;
        let mut layer=format!("[{i}:v]setpts=PTS-STARTPTS,fps={f},scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,format=yuva420p");
        if c.opacity<1.0 {layer.push_str(&format!(",colorchannelmixer=aa={:.5},format=yuva420p",c.opacity));}
        if c.transition=="fade"{layer.push_str(&format!(",fade=t=in:st=0:d={fade:.6}:alpha=1"));}
        let frame=(start*f as f64-1e-7).ceil().max(0.) as u64;
        layer.push_str(&format!(",setpts=PTS+{frame}[layer{i}]"));
        filters.push(layer);
        let mut x=format!("{:.5}-overlay_w/2",w as f64*c.x/100.);
        if c.transition=="slide"{x.push_str(&format!("+main_w*1.1*pow(max(0,1-(t-{start:.8})/{fade:.6}),3)"));}
        let y=h as f64*c.y/100.;
        let next=i+1;
        filters.push(format!("[base{i}][layer{i}]overlay=x='{x}':y='{y:.5}-overlay_h/2':enable='gte(t,{start:.8})*lt(t,{end:.8})':eof_action=repeat:repeatlast=1[base{next}]"));
    }
    let sharpen=if j.sharp>0.{format!("unsharp=5:5:{:.4}:5:5:0,",j.sharp/50.)}else{String::new()};
    filters.push(format!("[base{}]{sharpen}format=yuv420p[v]",j.clips.len()));
    Ok(filters.join(";"))
}
fn main(){
    let job=serde_json::from_reader(io::stdin().lock()).expect("timeline JSON");
    println!("{}",graph(job).expect("render graph"));
}
#[test]
fn bounds(){
    assert!(graph(Job{width:777,height:1280,fps:30,frames:60,sharp:0.,clips:vec![]}).is_err());
}
