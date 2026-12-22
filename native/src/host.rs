use crate::ipc::{self, Profile, platform};
use anyhow::{Result, ensure};
use serde_json::{Value, json};
use std::{collections::HashMap, time::Duration};
use tokio::{
    io::{self, AsyncReadExt},
    sync::{mpsc, oneshot},
    time::timeout,
};

enum Event {
    Start(u64, Value, oneshot::Sender<Value>),
    Cancel(u64),
}

async fn exchange(
    mut socket: platform::Connection,
    profile: Profile,
    id: u64,
    tx: mpsc::Sender<Event>,
) -> Result<()> {
    let request = timeout(Duration::from_secs(3), async {
        profile.authenticate(&mut socket, true).await?;
        ipc::read(&mut socket).await
    })
    .await??;
    ensure!(
        matches!(request["op"].as_str(), Some("call" | "list")),
        "bad operation"
    );
    let (respond, reply) = oneshot::channel();
    tx.send(Event::Start(id, request, respond)).await?;
    tokio::select! {
        Ok(value) = reply => timeout(Duration::from_secs(2), ipc::write(&mut socket, &value)).await??,
        _ = socket.read_u8() => { let _ = tx.send(Event::Cancel(id)).await; }
        _ = tokio::time::sleep(Duration::from_secs(10)) => { let _ = tx.send(Event::Cancel(id)).await; }
    }
    Ok(())
}

pub async fn run() -> Result<()> {
    let mut input = io::stdin();
    let mut output = io::stdout();
    let hello = ipc::read(&mut input).await?;
    ensure!(hello["version"] == 1, "incompatible extension");
    let profile = Profile::from_hex(hello["key"].as_str().unwrap_or_default())?;
    let mut listener = platform::Listener::bind(&profile.endpoint).await?;
    ipc::write(
        &mut output,
        &json!({"ready":true, "version":1,"executable":std::env::current_exe()?}),
    )
    .await?;

    // Read each length-prefixed message to completion, even if a socket arrives mid-frame.
    let (inbound, mut replies) = mpsc::channel(16);
    tokio::spawn(async move {
        while let Ok(reply) = ipc::read(&mut input).await {
            if inbound.send(reply).await.is_err() {
                break;
            }
        }
    });
    let (tx, mut events) = mpsc::channel(32);
    let mut pending = HashMap::<u64, oneshot::Sender<Value>>::new();
    let mut next = 0u64;
    let mut tasks = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            connection = listener.accept(), if tasks.len() < 32 => {
                next += 1;
                tasks.spawn(exchange(connection?, profile.clone(), next, tx.clone()));
            }
            Some(_) = tasks.join_next(), if !tasks.is_empty() => {}
            Some(event) = events.recv() => match event {
                Event::Start(id, message, sender) => {
                    let envelope = json!({"id":id,"request":message});
                    if serde_json::to_vec(&envelope)?.len() <= ipc::LIMIT {
                        ipc::write(&mut output, &envelope).await?;
                        pending.insert(id, sender);
                    } else { let _ = sender.send(json!({"error":true})); }
                },
                Event::Cancel(id) => {
                    if pending.remove(&id).is_some() {
                        ipc::write(&mut output, &json!({"cancel":id})).await?;
                    }
                }
            },
            reply = replies.recv() => {
                let Some(reply) = reply else { return Ok(()); };
                if let Some(id) = reply["id"].as_u64()
                    && let Some(sender) = pending.remove(&id) {
                    let _ = sender.send(reply);
                }
            }
        }
    }
}
