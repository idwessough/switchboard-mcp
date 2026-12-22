// One authenticated exchange per connection. Only the Chrome host listens.
use anyhow::{Result, ensure};
use ring::{
    digest, hmac,
    rand::{SecureRandom, SystemRandom},
};
use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

pub const LIMIT: usize = 512 * 1024;
pub async fn read(input: &mut (impl AsyncRead + Unpin)) -> Result<Value> {
    let len = input.read_u32_le().await? as usize;
    ensure!((1..=LIMIT).contains(&len), "invalid frame size");
    let mut bytes = vec![0; len];
    input.read_exact(&mut bytes).await?;
    Ok(serde_json::from_slice(&bytes)?)
}
pub async fn write(out: &mut (impl AsyncWrite + Unpin), value: &Value) -> Result<()> {
    let bytes = serde_json::to_vec(value)?;
    ensure!(bytes.len() <= LIMIT, "message too large");
    out.write_u32_le(bytes.len() as u32).await?;
    out.write_all(&bytes).await?;
    out.flush().await?;
    Ok(())
}

#[derive(Clone)]
pub struct Profile {
    pub endpoint: String,
    key: hmac::Key,
}
impl Profile {
    pub fn from_hex(text: &str) -> Result<Self> {
        let bytes = hex::decode(text)?;
        ensure!(bytes.len() == 32, "invalid pairing key");
        let id = hex::encode(&digest::digest(&digest::SHA256, &bytes).as_ref()[..16]);
        Ok(Self {
            endpoint: platform::address(&id),
            key: hmac::Key::new(hmac::HMAC_SHA256, &bytes),
        })
    }

    // Bind both proofs to fresh nonces before passing application data over local IPC.
    pub async fn authenticate(
        &self,
        stream: &mut (impl AsyncRead + AsyncWrite + Unpin),
        host: bool,
    ) -> Result<()> {
        let mut local = [0; 32];
        let mut remote = [0; 32];
        SystemRandom::new()
            .fill(&mut local)
            .map_err(|_| anyhow::anyhow!("random source unavailable"))?;
        stream.write_all(&local).await?;
        stream.read_exact(&mut remote).await?;
        let proof = |role: bool| {
            let (server, client) = if host {
                (&local, &remote)
            } else {
                (&remote, &local)
            };
            [&[u8::from(role)][..], server, client].concat()
        };
        stream
            .write_all(hmac::sign(&self.key, &proof(host)).as_ref())
            .await?;
        let mut signature = [0; 32];
        stream.read_exact(&mut signature).await?;
        hmac::verify(&self.key, &proof(!host), &signature)
            .map_err(|_| anyhow::anyhow!("profile mismatch"))
    }
}

#[cfg(unix)]
pub mod platform {
    use std::{
        io,
        os::unix::fs::{FileTypeExt, PermissionsExt},
        path::Path,
    };
    use tokio::net::{UnixListener, UnixStream};
    pub type Connection = UnixStream;
    pub fn address(id: &str) -> String {
        format!("/tmp/switchboard-{id}.sock")
    }

    pub struct Listener(UnixListener, String);
    impl Listener {
        pub async fn bind(addr: &str) -> io::Result<Self> {
            if let Ok(meta) = std::fs::symlink_metadata(addr) {
                if !meta.file_type().is_socket() || UnixStream::connect(addr).await.is_ok() {
                    return Err(io::Error::from(io::ErrorKind::AddrInUse));
                }
                std::fs::remove_file(addr)?;
            }
            let listener = UnixListener::bind(Path::new(addr))?;
            std::fs::set_permissions(addr, std::fs::Permissions::from_mode(0o600))?;
            Ok(Self(listener, addr.into()))
        }
        pub async fn accept(&mut self) -> io::Result<Connection> {
            self.0.accept().await.map(|p| p.0)
        }
    }
    impl Drop for Listener {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.1);
        }
    }
    pub async fn connect(addr: &str) -> io::Result<Connection> {
        UnixStream::connect(addr).await
    }
}

#[cfg(windows)]
pub mod platform {
    use std::{io, ptr, time::Duration};
    use tokio::net::windows::named_pipe::{
        ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
    };
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::{
            Authorization::{
                ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
            },
            SECURITY_ATTRIBUTES,
        },
    };
    pub type Connection = NamedPipeServer;
    pub fn address(id: &str) -> String {
        format!(r"\\.\pipe\switchboard-{id}")
    }

    fn pipe(addr: &str, first: bool) -> io::Result<NamedPipeServer> {
        // Only the object owner may access it. Never inherit handles or accept network clients.
        let sddl: Vec<u16> = "D:P(A;;GA;;;OW)".encode_utf16().chain([0]).collect();
        let mut descriptor = ptr::null_mut();
        // SAFETY: the terminated string and attributes live through creation. Windows
        // copies the security descriptor into the pipe. Release the allocation on either result.
        unsafe {
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                ptr::null_mut(),
            ) == 0
            {
                return Err(io::Error::last_os_error());
            }
            let mut attrs = SECURITY_ATTRIBUTES {
                nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: descriptor,
                bInheritHandle: 0,
            };
            let result = ServerOptions::new()
                .first_pipe_instance(first)
                .reject_remote_clients(true)
                .create_with_security_attributes_raw(addr, ptr::from_mut(&mut attrs).cast());
            LocalFree(descriptor);
            result
        }
    }
    pub struct Listener(NamedPipeServer, String);
    impl Listener {
        pub async fn bind(addr: &str) -> io::Result<Self> {
            Ok(Self(pipe(addr, true)?, addr.into()))
        }
        pub async fn accept(&mut self) -> io::Result<Connection> {
            self.0.connect().await?;
            let next = pipe(&self.1, false)?;
            Ok(std::mem::replace(&mut self.0, next))
        }
    }
    pub async fn connect(addr: &str) -> io::Result<NamedPipeClient> {
        loop {
            match ClientOptions::new().open(addr) {
                Err(e) if e.raw_os_error() == Some(231) => {
                    tokio::time::sleep(Duration::from_millis(15)).await
                }
                result => return result,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn standard_native_message_frame_and_size_limit() {
        let mut bytes = vec![];
        write(&mut bytes, &json!({"id":1})).await.unwrap();
        assert_eq!(&bytes[..4], &8u32.to_le_bytes());
        assert_eq!(read(&mut bytes.as_slice()).await.unwrap(), json!({"id":1}));
        for size in [0, LIMIT as u32 + 1, u32::MAX] {
            assert!(read(&mut size.to_le_bytes().as_slice()).await.is_err());
        }
        assert!(write(&mut vec![], &json!("x".repeat(LIMIT))).await.is_err());
    }

    #[tokio::test]
    async fn peers_need_the_same_pairing_key_and_opposite_roles() {
        let a = Profile::from_hex(&"01".repeat(32)).unwrap();
        let b = Profile::from_hex(&"02".repeat(32)).unwrap();
        assert_ne!(a.endpoint, b.endpoint);
        for (peer, role, valid) in [(&a, false, true), (&b, false, false), (&a, true, false)] {
            let (mut client, mut host) = tokio::io::duplex(128);
            let (left, right) = tokio::join!(
                a.authenticate(&mut host, true),
                peer.authenticate(&mut client, role)
            );
            assert_eq!(left.is_ok(), valid);
            assert_eq!(right.is_ok(), valid);
        }
    }
}
