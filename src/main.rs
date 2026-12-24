#![windows_subsystem = "windows"]
use std::{env,fs,io::{BufRead,BufReader},os::windows::process::CommandExt,path::PathBuf,process::{Child,Command,Stdio}};
use tao::{event::{Event,WindowEvent},event_loop::{ControlFlow,EventLoopBuilder},window::WindowBuilder};
use wry::{WebContext,WebViewBuilder};

struct Backend(Child);
impl Drop for Backend {
    fn drop(&mut self) {
        drop(self.0.stdin.take());
        for _ in 0..40 {
            if matches!(self.0.try_wait(),Ok(Some(_))) {return}
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let _=self.0.kill();
        let _=self.0.wait();
    }
}

fn start(root:PathBuf)->Result<(),Box<dyn std::error::Error>>{
    env::set_current_dir(&root)?;
    fs::create_dir_all("temp")?;
    let smoke=env::args().any(|x|x=="--smoke");
    let mut server=Backend(Command::new(root.join("bin/node.exe"))
        .arg("server.js").env("PORT",if smoke{"3851"}else{"3849"}).env("TIKLIVE_DESKTOP","1")
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(fs::File::create("temp/server.log")?)
        .creation_flags(0x08000000).spawn()?);
    let mut ready=String::new();
    BufReader::new(server.0.stdout.take().unwrap()).read_line(&mut ready)?;
    let url=ready.trim();
    if !url.starts_with("http://127.0.0.1:"){return Err("Không mở được máy chủ. Hãy kiểm tra xem ứng dụng đã chạy chưa.".into())}
    let events=EventLoopBuilder::<String>::with_user_event().build();
    let proxy=events.create_proxy();
    let window=WindowBuilder::new().with_title("Edit Video — Tác giả: hlm").with_maximized(!smoke)
        .with_visible(!smoke).with_inner_size(tao::dpi::LogicalSize::new(1280.,800.)).build(&events)?;
    let mut context=WebContext::new(Some(root.join(if smoke{"tools/smoke-profile"}else{"profile"})));
    let origin=url.to_string();
    let web=WebViewBuilder::new_with_web_context(&mut context)
        .with_url(url)
        .with_navigation_handler(move |s|s.starts_with(&origin)||s=="about:blank")
        .with_ipc_handler(move |req|{let _=proxy.send_event(req.body().clone());})
        .with_initialization_script(if smoke{
            "addEventListener('load',()=>{if(document.querySelector('#timelineStudioView:not(.hidden) #engine'))window.ipc.postMessage('ready')})"
        }else{"window.tikliveDesktop=true;"})
        .build(&window)?;
    let mut backend=Some(server);
    events.run(move |event,_,flow|{
        *flow=ControlFlow::Wait;
        match event{
            Event::WindowEvent{event:WindowEvent::CloseRequested,..}=>{
                let _=web.evaluate_script("if (!window.timelineNeedsSave?.() || confirm('Dự án chưa lưu hoặc đang xuất. Vẫn đóng ứng dụng?')) window.ipc.postMessage('close')");
            }
            Event::UserEvent(msg) if msg=="close" || (smoke && msg=="ready")=>{
                if smoke {let _=fs::write("temp/desktop-ok.txt","WebView2 ready");}
                backend.take();
                *flow=ControlFlow::Exit;
            }
            Event::LoopDestroyed=>{backend.take();let _=&window;}
            _=>()
        }
    })
}
fn main(){
    let root=env::current_exe().unwrap().parent().unwrap().to_path_buf();
    if let Err(e)=start(root.clone()){
        let _=fs::write(root.join("startup-error.txt"),e.to_string());
        let _=Command::new("notepad.exe").arg(root.join("startup-error.txt")).spawn();
        std::process::exit(1);
    }
}
