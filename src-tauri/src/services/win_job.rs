use std::io;
use tokio::process::{Child, Command};

#[cfg(windows)]
mod windows {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

    use once_cell::sync::Lazy;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    use super::*;

    // Keep the non-inheritable handle open for the lifetime of Cadence.
    static JOB: Lazy<Result<OwnedHandle, i32>> =
        Lazy::new(|| create().map_err(|err| err.raw_os_error().unwrap_or(1)));

    pub(super) fn job() -> io::Result<&'static OwnedHandle> {
        JOB.as_ref()
            .map_err(|code| io::Error::from_raw_os_error(*code))
    }

    fn create() -> io::Result<OwnedHandle> {
        // SAFETY: null security attributes create a non-inheritable, unnamed job.
        let raw = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if raw.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: CreateJobObjectW returned a new handle owned by this process.
        let job = unsafe { OwnedHandle::from_raw_handle(raw) };
        // SAFETY: plain C struct; all-zero is a valid "no limits" value.
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: the handle and the initialized input structure remain valid for the call.
        let result = unsafe {
            SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&limits).cast(),
                std::mem::size_of_val(&limits) as u32,
            )
        };
        if result == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }

    pub(super) fn assign(job: &OwnedHandle, child: &Child) -> io::Result<()> {
        let process = child
            .raw_handle()
            .ok_or_else(|| io::Error::other("helper process handle missing"))?;
        // SAFETY: the job and child both still own their handles.
        if unsafe { AssignProcessToJobObject(job.as_raw_handle(), process) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    #[cfg(test)]
    #[allow(clippy::unwrap_used)]
    mod tests {
        use super::*;

        #[tokio::test]
        async fn closing_job_terminates_an_assigned_helper() {
            let job = create().unwrap();
            let mut child = Command::new("cmd.exe")
                .args(["/D", "/C", "set /p line="])
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::null())
                .kill_on_drop(true)
                .spawn()
                .unwrap();
            let stdin = child.stdin.take().unwrap();
            assign(&job, &child).unwrap();
            assert!(child.try_wait().unwrap().is_none());
            drop(job);
            // stdin sigue abierto, así que `set /p` solo puede terminar porque el
            // job lo mató al cerrarse. (El código de salida de un proceso
            // terminado por KILL_ON_JOB_CLOSE es 0, así que no se comprueba.)
            let exited =
                tokio::time::timeout(std::time::Duration::from_secs(3), child.wait()).await;
            assert!(exited.is_ok(), "helper survived closing its job");
            drop(stdin);
        }
    }
}

pub(crate) fn init() {
    #[cfg(windows)]
    if let Err(err) = windows::job() {
        tracing::error!(error = %err, "Failed to create Windows job for helper processes");
    }
}

pub(crate) fn spawn(command: &mut Command) -> io::Result<Child> {
    #[cfg(not(windows))]
    {
        command.spawn()
    }

    // Fail-open: si el Job Object no está disponible o la asignación falla, el
    // helper arranca igual (solo se pierde la limpieza automática si Cadence
    // muere). Fallar aquí dejaría la app sin audio.
    #[cfg(windows)]
    {
        let child = command.spawn()?;
        match windows::job() {
            Ok(job) => {
                if let Err(err) = windows::assign(job, &child) {
                    tracing::warn!(error = %err, "Could not assign helper to Windows job");
                }
            }
            Err(err) => {
                tracing::warn!(error = %err, "Windows job unavailable; helper runs unmanaged");
            }
        }
        Ok(child)
    }
}
