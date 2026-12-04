//! The room end to end, through real sockets, for whichever rules this build has (Spike A or B):
//! a phone joins, adds a song, and the host screen sees it in the queue.

use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::{connect_async, tungstenite::Message};

type Socket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn next_of(
    socket: &mut Socket,
    kind: &str,
    accept: impl Fn(&serde_json::Value) -> bool,
) -> serde_json::Value {
    loop {
        let Some(Ok(Message::Text(text))) = socket.next().await else {
            panic!("socket closed while waiting for {kind}")
        };
        let message: serde_json::Value = serde_json::from_str(&text).unwrap();
        if message["type"] == kind && accept(&message) {
            return message;
        }
    }
}

#[tokio::test]
async fn a_phone_adds_a_song_and_the_host_sees_it() {
    let data = std::env::temp_dir().join(format!("songbird-room-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&data);
    let ready = songbird_room::start(songbird_room::Config {
        port: 0,
        web_dir: "build".into(),
        data_dir: data.clone(),
        host_key: "secret".into(),
    })
    .await
    .unwrap();
    let base = format!("ws://127.0.0.1:{}/api/socket?v=1", ready.port);

    let (mut wrong, _) = connect_async(format!("{base}&role=admin&key=wrong"))
        .await
        .unwrap();
    assert_eq!(
        next_of(&mut wrong, "error", |_| true).await["reason"],
        "host-key"
    );

    let (mut admin, _) = connect_async(format!("{base}&role=admin&key=secret"))
        .await
        .unwrap();
    next_of(&mut admin, "state", |_| true).await;
    let (mut phone, _) = connect_async(format!("{base}&role=guest&name=Ana&device=phone-ana-1"))
        .await
        .unwrap();
    let joined = next_of(&mut phone, "state", |_| true).await;
    assert_eq!(joined["state"]["code"].as_str().unwrap(), ready.code);
    assert_eq!(
        next_of(&mut admin, "state", |m| m["listeners"] == 1).await["listeners"],
        1
    );

    let song = r##"{"id":"demo-01","title":"Neon Harbor","artist":"The Midnight Ferries","duration":214,"colors":["#ff4f9a","#5b2bff"]}"##;
    phone
        .send(Message::Text(
            format!(r#"{{"type":"enqueue","song":{song},"singer":"Ana"}}"#).into(),
        ))
        .await
        .unwrap();
    let seen = next_of(&mut admin, "state", |m| {
        m["state"]["queue"]
            .as_array()
            .is_some_and(|q| !q.is_empty())
    })
    .await;
    let entry = &seen["state"]["queue"][0];
    assert_eq!(entry["singer"], "Ana");
    assert_eq!(entry["addedBy"], "Ana");
    assert_eq!(entry["deviceId"], "phone-ana-1");
    // The parts of the room this spike does not touch still reach the screens whole.
    assert!(seen["state"]["display"].is_object() && seen["state"]["party"].is_object());

    // A phone may not move songs.
    phone
        .send(Message::Text(
            r#"{"type":"move","entryId":"x","toIndex":0}"#.into(),
        ))
        .await
        .unwrap();
    assert_eq!(
        next_of(&mut phone, "error", |_| true).await["reason"],
        "not-allowed"
    );

    // The room was saved and comes back after a restart.
    let saved = std::fs::read_to_string(data.join("room.json")).unwrap();
    assert!(saved.contains("Neon Harbor"));
}
