# Edit Video 0.1.0 – Windows x64

- Node.js 24.14.0 is distributed unmodified. See Node-LICENSE.txt and https://github.com/nodejs/node/tree/v24.14.0.
- FFmpeg 9.0.2, revision 669f5ab083, uses shared libraries under LGPL v3 or later. See the included license texts and https://github.com/FFmpeg/FFmpeg/tree/669f5ab083. Run bin/ffmpeg.exe -version for configure flags. Source and build scripts are also available at https://github.com/BtbN/FFmpeg-Builds. The libraries can be replaced in bin.
- WebView2Loader.dll is from Microsoft WebView2 SDK via webview2-com-sys 0.38.2. See https://www.nuget.org/packages/Microsoft.Web.WebView2/ and https://developer.microsoft.com/microsoft-edge/webview2/.
- The Windows build uses Wry, Tao and the Rust crates listed in Cargo.lock. Microsoft Visual C++ runtime libraries are provided by Microsoft.
- Optional AI packages and model weights are downloaded separately by the user through Cai-AI.cmd. See https://github.com/pnnbao97/VieNeu-TTS and https://github.com/SYSTRAN/faster-whisper.
