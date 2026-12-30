//! Follows one Windows drag and reports the 3D program it ends on.
//!
//! drop_target --running           lists open programs, one per line
//! drop_target --watch unreal,max  waits for the release. Drops on the named programs are caught:
//!                                 the program never sees the files, because Polydon sends the asset itself.
//!
//! A line is: name, exe path, window title, x and y, separated by tabs.
#![cfg_attr(not(windows), allow(unused))]
#[cfg(not(windows))]
fn main() {}
#[cfg(windows)]
fn main() {
    win::main()
}
/// Which supported program an executable belongs to.
fn program(exe: &str) -> Option<&'static str> {
    let exe = exe.to_lowercase();
    let name = exe.rsplit('\\').next().unwrap_or_default();
    match name {
        "blender.exe" => Some("blender"),
        "3dsmax.exe" => Some("max"),
        // UE5 and UE4, including builds such as UnrealEditor-Win64-DebugGame.exe.
        _ if name.starts_with("unrealeditor") && !name.contains("-cmd") => Some("unreal"),
        "ue4editor.exe" => Some("unreal"),
        _ => None,
    }
}
#[test]
fn programs() {
    assert_eq!(program(r"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe"), Some("blender"));
    assert_eq!(program(r"C:\Epic\UE_5.8\Engine\Binaries\Win64\UnrealEditor.exe"), Some("unreal"));
    assert_eq!(program(r"D:\UnrealEditor-Win64-DebugGame.exe"), Some("unreal"));
    assert_eq!(program(r"D:\UnrealEditor-Cmd.exe"), None);
    assert_eq!(program(r"C:\Program Files\Autodesk\3ds Max 2026\3dsmax.exe"), Some("max"));
    assert_eq!(program(r"C:\Windows\explorer.exe"), None);
}
#[cfg(windows)]
mod win {
    use super::program;
    use std::{ffi::c_void, ptr::null_mut, thread::sleep, time::Duration, time::Instant};
    type Handle = *mut c_void;
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Point {
        x: i32,
        y: i32,
    }
    #[repr(C)]
    struct Message {
        window: Handle,
        id: u32,
        w: usize,
        l: isize,
        time: u32,
        point: Point,
        private: u32,
    }
    #[repr(C)]
    struct MouseEvent {
        point: Point,
        data: u32,
        flags: u32,
        time: u32,
        extra: usize,
    }
    #[repr(C)]
    struct Input {
        kind: u32,
        #[cfg(target_pointer_width = "64")]
        pad: u32, // The mouse part starts on an 8 byte boundary.
        dx: i32,
        dy: i32,
        data: u32,
        flags: u32,
        time: u32,
        extra: usize,
    }
    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(f: unsafe extern "system" fn(Handle, isize) -> i32, arg: isize) -> i32;
        fn IsWindowVisible(window: Handle) -> i32;
        fn GetCursorPos(p: *mut Point) -> i32;
        fn WindowFromPoint(p: Point) -> Handle;
        fn GetAncestor(window: Handle, flags: u32) -> Handle;
        fn GetWindowTextW(window: Handle, text: *mut u16, max: i32) -> i32;
        fn GetWindowThreadProcessId(window: Handle, pid: *mut u32) -> u32;
        fn GetAsyncKeyState(key: i32) -> i16;
        fn SetWindowsHookExW(id: i32, f: unsafe extern "system" fn(i32, usize, isize) -> isize, module: Handle, thread: u32) -> Handle;
        fn UnhookWindowsHookEx(hook: Handle) -> i32;
        fn CallNextHookEx(hook: Handle, code: i32, w: usize, l: isize) -> isize;
        fn PeekMessageW(m: *mut Message, window: Handle, min: u32, max: u32, remove: u32) -> i32;
        fn DispatchMessageW(m: *const Message) -> isize;
        fn MsgWaitForMultipleObjects(n: u32, h: *const Handle, all: i32, ms: u32, mask: u32) -> u32;
        fn CreateWindowExW(ex: u32, class: *const u16, name: *const u16, style: u32, x: i32, y: i32, w: i32, h: i32, parent: Handle, menu: Handle, module: Handle, arg: Handle) -> Handle;
        fn SetLayeredWindowAttributes(window: Handle, key: u32, alpha: u8, flags: u32) -> i32;
        fn DestroyWindow(window: Handle) -> i32;
        fn SendInput(n: u32, inputs: *const Input, size: i32) -> u32;
        fn SetProcessDpiAwarenessContext(context: isize) -> i32;
        fn GetSystemMetrics(index: i32) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
        fn QueryFullProcessImageNameW(process: Handle, flags: u32, text: *mut u16, size: *mut u32) -> i32;
        fn CloseHandle(handle: Handle) -> i32;
        fn GetModuleHandleW(name: *const u16) -> Handle;
    }
    struct Found {
        name: &'static str,
        exe: String,
        title: String,
    }
    unsafe fn identify(window: Handle) -> Option<Found> {
        let root = GetAncestor(window, 2);
        let root = if root.is_null() { window } else { root };
        let mut pid = 0;
        GetWindowThreadProcessId(root, &mut pid);
        let process = OpenProcess(0x1000, 0, pid);
        if process.is_null() {
            return None;
        }
        let mut text = vec![0u16; 32768];
        let mut length = text.len() as u32;
        let ok = QueryFullProcessImageNameW(process, 0, text.as_mut_ptr(), &mut length);
        CloseHandle(process);
        if ok == 0 {
            return None;
        }
        let exe = String::from_utf16_lossy(&text[..length as usize]);
        let name = program(&exe)?;
        let n = GetWindowTextW(root, text.as_mut_ptr(), 1024).max(0);
        let title = String::from_utf16_lossy(&text[..n as usize]).replace(['\t', '\r', '\n'], " ");
        Some(Found { name, exe, title })
    }
    unsafe extern "system" fn list(window: Handle, _: isize) -> i32 {
        if IsWindowVisible(window) != 0 {
            if let Some(f) = identify(window) {
                if !f.title.is_empty() {
                    println!("{}\t{}\t{}", f.name, f.exe, f.title)
                }
            }
        }
        1
    }
    // The hook runs on this program's only thread, from inside its message loop.
    static mut CATCH: Vec<String> = Vec::new();
    static mut RELEASE: Option<(Point, bool)> = None;
    unsafe extern "system" fn hook(code: i32, w: usize, l: isize) -> isize {
        const LEFT_UP: usize = 0x0202;
        const INJECTED: u32 = 1;
        if code == 0 && w == LEFT_UP {
            let e = &*(l as *const MouseEvent);
            let own = (e.flags & INJECTED != 0) && e.extra == MARK;
            if !own && (*(&raw const RELEASE)).is_none() {
                let caught = identify(WindowFromPoint(e.point))
                    .is_some_and(|f| (*(&raw const CATCH)).iter().any(|c| c == f.name));
                RELEASE = Some((e.point, caught));
                if caught {
                    return 1; // Hold the release back until the shield is under the pointer.
                }
            }
        }
        CallNextHookEx(null_mut(), code, w, l)
    }
    #[cfg(target_pointer_width = "64")]
    const _: () = assert!(std::mem::size_of::<Input>() == 40);
    const MARK: usize = 0x504F4C59;
    unsafe fn mouse(flags: u32, dx: i32) {
        let input = Input { kind: 0, #[cfg(target_pointer_width = "64")] pad: 0, dx, dy: 0, data: 0, flags, time: 0, extra: MARK };
        if SendInput(1, &input, std::mem::size_of::<Input>() as i32) != 1 {
            eprintln!("Windows refused the mouse input")
        }
    }
    unsafe fn pump(ms: u64) {
        let end = Instant::now() + Duration::from_millis(ms);
        let mut m: Message = std::mem::zeroed();
        loop {
            while PeekMessageW(&mut m, null_mut(), 0, 0, 1) != 0 {
                DispatchMessageW(&m);
            }
            let left = end.saturating_duration_since(Instant::now()).as_millis() as u32;
            if left == 0 {
                return;
            }
            MsgWaitForMultipleObjects(0, null_mut(), 0, left, 0x04FF);
        }
    }
    /// Ends the drag over an invisible window that accepts nothing.
    unsafe fn swallow(p: Point) {
        let class: Vec<u16> = "Static\0".encode_utf16().collect();
        // Topmost, layered, no taskbar button, never takes focus. SS_NOTIFY makes it visible to hit tests.
        let shield = CreateWindowExW(
            0x8 | 0x80000 | 0x80 | 0x08000000,
            class.as_ptr(),
            null_mut(),
            0x80000000 | 0x10000000 | 0x100,
            p.x - 40,
            p.y - 40,
            80,
            80,
            null_mut(),
            null_mut(),
            GetModuleHandleW(null_mut()),
            null_mut(),
        );
        if !shield.is_null() {
            SetLayeredWindowAttributes(shield, 0, 1, 2);
        }
        // A tiny move makes Windows look again at what is under the pointer.
        for step in [2, -2, 2, -2] {
            pump(25);
            mouse(0x1, step);
        }
        pump(40);
        mouse(if GetSystemMetrics(23) != 0 { 0x10 } else { 0x4 }, 0);
        pump(120);
        if !shield.is_null() {
            DestroyWindow(shield);
        }
    }
    fn report(f: Found, p: Point) {
        println!("{}\t{}\t{}\t{}\t{}", f.name, f.exe, f.title, p.x, p.y)
    }
    pub fn main() {
        let mut args = std::env::args().skip(1);
        let mode = args.next();
        unsafe {
            SetProcessDpiAwarenessContext(-4);
            if mode.as_deref() == Some("--running") {
                EnumWindows(list, 0);
                return;
            }
            CATCH = args.next().unwrap_or_default().split(',').map(Into::into).collect();
            let start = Instant::now();
            let button = if GetSystemMetrics(23) != 0 { 2 } else { 1 };
            let handle = SetWindowsHookExW(14, hook, GetModuleHandleW(null_mut()), 0);
            loop {
                pump(12);
                if (*(&raw const RELEASE)).is_some() || start.elapsed() > Duration::from_secs(120) || GetAsyncKeyState(27) < 0 {
                    break;
                }
                // The release came before the hook was ready, or Windows did not allow one.
                if GetAsyncKeyState(button) >= 0 {
                    pump(30);
                    if (*(&raw const RELEASE)).is_none() {
                        let mut p = Point::default();
                        GetCursorPos(&mut p);
                        RELEASE = Some((p, false));
                    }
                    break;
                }
            }
            let Some((point, caught)) = RELEASE else {
                UnhookWindowsHookEx(handle);
                return;
            };
            let found = if caught { identify(WindowFromPoint(point)) } else { None };
            if caught {
                swallow(point)
            }
            UnhookWindowsHookEx(handle);
            if !caught {
                // Let Windows remove the drag image before testing the release point.
                sleep(Duration::from_millis(50));
                // A drop that could not be caught has already reached the program.
                if let Some(mut f) = identify(WindowFromPoint(point)) {
                    if f.name != "blender" {
                        f.name = "missed"
                    }
                    report(f, point)
                }
            } else if let Some(f) = found {
                report(f, point)
            }
        }
    }
}
