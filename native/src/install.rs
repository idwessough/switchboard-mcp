use anyhow::{Context, Result, ensure};
use serde_json::json;
use std::{env, fs, path::PathBuf};
const NAME: &str = "io.switchboard.mcp";
pub fn register(remove: bool) -> Result<()> {
    #[cfg(windows)]
    let dir = PathBuf::from(env::var_os("LOCALAPPDATA").context("Missing LOCALAPPDATA")?)
        .join("Switchboard");
    #[cfg(unix)]
    let dir = PathBuf::from(env::var_os("HOME").context("Missing HOME")?)
        .join("Library/Application Support/Google/Chrome/NativeMessagingHosts");
    let file = dir.join(format!("{NAME}.json"));
    let manifest = json!({
        "name": NAME, "description": "Switchboard local connector host",
        "path":env::current_exe()?, "type":"stdio", "allowed_origins":[crate::ORIGIN]
    });
    if file.exists() {
        let current: serde_json::Value = serde_json::from_slice(&fs::read(&file)?)?;
        ensure!(
            current == manifest,
            "A different host is already registered. Uninstall it first."
        );
    } else if remove {
        anyhow::bail!("Host registration not found");
    } else {
        fs::create_dir_all(&dir)?;
        let mut f = fs::File::create_new(&file)?;
        serde_json::to_writer_pretty(&mut f, &manifest)?;
    }
    #[cfg(windows)]
    {
        use std::process::Command;
        let key = format!(r"HKCU\Software\Google\Chrome\NativeMessagingHosts\{NAME}");
        let reg = PathBuf::from(env::var_os("SystemRoot").context("Missing SystemRoot")?)
            .join("System32/reg.exe");
        let query = Command::new(&reg).args(["query", &key, "/ve"]).output()?;
        if query.status.success() {
            ensure!(
                String::from_utf8_lossy(&query.stdout)
                    .trim_end()
                    .ends_with(&*file.to_string_lossy()),
                "Another host owns this registry entry"
            );
        }
        let status = if remove {
            Command::new(&reg)
                .args(["delete", &key, "/ve", "/f"])
                .status()?
        } else {
            Command::new(&reg)
                .args(["add", &key, "/ve", "/t", "REG_SZ", "/d"])
                .arg(&file)
                .arg("/f")
                .status()?
        };
        ensure!(status.success(), "Registry operation failed");
    }
    if remove {
        fs::remove_file(&file)?;
    }
    println!(
        "{} {}",
        if remove { "Removed" } else { "Registered" },
        file.display()
    );
    Ok(())
}
