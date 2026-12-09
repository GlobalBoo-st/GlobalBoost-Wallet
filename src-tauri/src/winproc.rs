//! Child-process hardening.
//!
//! * Windows: no console window, below-normal priority (miner), and a
//!   kill-on-close **job object** so cpuminer dies with the app even if the app
//!   crashes or is killed from Task Manager.
//! * Elsewhere: no-ops (the miner is still killed on exit by `MinerRuntime`).

use std::process::{Child, Command};

#[cfg(windows)]
mod imp {
    use super::*;
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::process::CommandExt;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

    pub struct Job(HANDLE);
    // The handle is only used through Win32 calls that are thread-safe.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn kill_on_close() -> Option<Job> {
            unsafe {
                let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if h.is_null() {
                    return None;
                }
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    h,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const core::ffi::c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 {
                    CloseHandle(h);
                    return None;
                }
                Some(Job(h))
            }
        }
        /// Fails harmlessly if the app itself runs in a job that forbids nesting.
        pub fn assign(&self, child: &Child) -> bool {
            unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle() as HANDLE) != 0 }
        }
    }
    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    /// PIDs of running processes whose image name matches `exe` (case-insensitive).
    pub fn find_processes(exe: &str) -> Vec<u32> {
        use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
        };
        let mut out = Vec::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE || snap.is_null() {
                return out;
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut ok = Process32FirstW(snap, &mut e) != 0;
            while ok {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                let name = String::from_utf16_lossy(&e.szExeFile[..len]);
                // Only processes in this Windows session (not other users' nodes).
                if name.eq_ignore_ascii_case(exe) && same_session(e.th32ProcessID) {
                    out.push(e.th32ProcessID);
                }
                ok = Process32NextW(snap, &mut e) != 0;
            }
            CloseHandle(snap);
        }
        out
    }

    fn same_session(pid: u32) -> bool {
        use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;
        use windows_sys::Win32::System::Threading::GetCurrentProcessId;
        let (mut mine, mut theirs) = (0u32, 0u32);
        unsafe {
            if ProcessIdToSessionId(GetCurrentProcessId(), &mut mine) == 0 {
                return true;
            }
            if ProcessIdToSessionId(pid, &mut theirs) == 0 {
                return false;
            }
        }
        mine == theirs
    }

    /// PID of the process listening on 127.0.0.1/0.0.0.0:`port` (IPv4), if any.
    /// Identifies *this* chain's node exactly, unlike matching by exe name.
    pub fn port_owner(port: u16) -> Option<u32> {
        use windows_sys::Win32::NetworkManagement::IpHelper::{
            GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
        };
        use windows_sys::Win32::Networking::WinSock::AF_INET;
        unsafe {
            let mut size: u32 = 0;
            GetExtendedTcpTable(std::ptr::null_mut(), &mut size, 0, AF_INET as u32, TCP_TABLE_OWNER_PID_LISTENER, 0);
            if size == 0 {
                return None;
            }
            // u32 buffer keeps the table aligned
            let mut buf = vec![0u32; (size as usize).div_ceil(4) + 1];
            if GetExtendedTcpTable(
                buf.as_mut_ptr().cast(),
                &mut size,
                0,
                AF_INET as u32,
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            ) != 0
            {
                return None;
            }
            let n = buf[0] as usize;
            let rows = std::slice::from_raw_parts(buf.as_ptr().add(1).cast::<MIB_TCPROW_OWNER_PID>(), n);
            rows.iter().find(|r| u16::from_be((r.dwLocalPort & 0xffff) as u16) == port).map(|r| r.dwOwningPid)
        }
    }

    /// Hard-stop a process (used only after the user confirms, when a node
    /// can't be asked to stop over RPC).
    pub fn terminate(pid: u32) -> bool {
        use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
        unsafe {
            let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if h.is_null() {
                return false;
            }
            let ok = TerminateProcess(h, 1) != 0;
            CloseHandle(h);
            ok
        }
    }

    pub fn hide_window(cmd: &mut Command, low_priority: bool) {
        let mut flags = CREATE_NO_WINDOW;
        if low_priority {
            flags |= BELOW_NORMAL_PRIORITY_CLASS;
        }
        cmd.creation_flags(flags);
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub struct Job;
    impl Job {
        pub fn kill_on_close() -> Option<Job> {
            Some(Job)
        }
        pub fn assign(&self, _child: &Child) -> bool {
            true
        }
    }
    pub fn hide_window(_cmd: &mut Command, _low_priority: bool) {}
    pub fn find_processes(_exe: &str) -> Vec<u32> {
        Vec::new()
    }
    pub fn port_owner(_port: u16) -> Option<u32> {
        None
    }
    pub fn terminate(_pid: u32) -> bool {
        false
    }
}

pub use imp::{find_processes, hide_window, port_owner, terminate, Job};

#[cfg(windows)]
pub const EXE: &str = ".exe";
#[cfg(not(windows))]
pub const EXE: &str = "";
