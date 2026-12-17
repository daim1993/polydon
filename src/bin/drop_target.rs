//! Observe a single Windows drag. Report only drops over Blender.
use std::{
    ffi::c_void,
    thread,
    time::{Duration, Instant},
};
type Handle = *mut c_void;
#[repr(C)]
#[derive(Default)]
struct Point {
    x: i32,
    y: i32,
}
#[link(name = "user32")]
extern "system" {
    fn EnumWindows(callback: unsafe extern "system" fn(Handle, isize) -> i32, arg: isize) -> i32;
    fn IsWindowVisible(window: Handle) -> i32;
    fn GetCursorPos(pt: *mut Point) -> i32;
    fn WindowFromPoint(pt: Point) -> Handle;
    fn GetWindowThreadProcessId(window: Handle, pid: *mut u32) -> u32;
    fn GetAsyncKeyState(key: i32) -> i16;
}
#[link(name = "kernel32")]
extern "system" {
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
    fn QueryFullProcessImageNameW(
        process: Handle,
        flags: u32,
        buf: *mut u16,
        size: *mut u32,
    ) -> i32;
    fn CloseHandle(handle: Handle) -> i32;
}
unsafe extern "system" fn check_window(window: Handle, _: isize) -> i32 {
    if IsWindowVisible(window) != 0 && report_blender(window) {
        0
    } else {
        1
    }
}
fn main() {
    let start = Instant::now();
    let mut point = Point::default();
    unsafe {
        if std::env::args().nth(1).as_deref() == Some("--running") {
            EnumWindows(check_window, 0);
            return;
        }
        while GetAsyncKeyState(1) < 0 {
            if GetAsyncKeyState(27) < 0 || start.elapsed() > Duration::from_secs(120) {
                return;
            }
            thread::sleep(Duration::from_millis(12));
        }
        if GetCursorPos(&mut point) == 0 {
            return;
        }
        // Let Windows remove the drag image before testing the release point.
        thread::sleep(Duration::from_millis(50));
        report_blender(WindowFromPoint(point));
    }
}
unsafe fn report_blender(window: Handle) -> bool {
    let mut pid = 0;
    GetWindowThreadProcessId(window, &mut pid);
    let h = OpenProcess(0x1000, 0, pid);
    if h.is_null() {
        return false;
    }
    let mut buffer = [0u16; 32768];
    let mut length = buffer.len() as u32;
    let ok = QueryFullProcessImageNameW(h, 0, buffer.as_mut_ptr(), &mut length);
    CloseHandle(h);
    if ok != 0 {
        let exe = String::from_utf16_lossy(&buffer[..length as usize]);
        if exe.to_lowercase().ends_with("\\blender.exe") {
            println!("{}", exe);
            return true;
        }
    }
    false
}
