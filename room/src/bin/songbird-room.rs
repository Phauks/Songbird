//! Runs the spike room server on its own, like `bun run box`:
//! `cargo run -p songbird-room` (Spike A) or `cargo run -p songbird-room --no-default-features --features js` (Spike B).

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let config = songbird_room::Config {
        port: std::env::var("PORT")
            .ok()
            .and_then(|p| p.parse().ok())
            .unwrap_or(8080),
        web_dir: std::env::var("SONGBIRD_BUILD")
            .unwrap_or_else(|_| "build".into())
            .into(),
        data_dir: std::env::var("SONGBIRD_DATA")
            .unwrap_or_else(|_| ".room-data".into())
            .into(),
        host_key: std::env::var("SONGBIRD_HOST_KEY").unwrap_or_else(|_| "dev-key".into()),
    };
    let ready = songbird_room::start(config).await?;
    println!(
        "SONGBIRD_READY {}",
        serde_json::to_string(&ready).unwrap_or_default()
    );
    tokio::signal::ctrl_c().await
}
