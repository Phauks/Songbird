//! Times one socket message through the rules, with a busy room (40 songs waiting).
//! `cargo run --release -p songbird-room --example speed` (Spike A) or add
//! `--no-default-features --features js` (Spike B).
use songbird_room::{Peer, Role, Rules};

fn main() {
    let mut rules = songbird_room::rules();
    let mut state = rules.new_room();
    let host = Peer {
        role: Role::Admin,
        name: None,
        device_id: None,
        on_wifi: None,
    };
    let song = r##"{"id":"demo-01","title":"Neon Harbor","artist":"The Midnight Ferries","duration":214,"colors":["#ff4f9a","#5b2bff"]}"##;
    for i in 0..40 {
        let text = format!(
            r#"{{"type":"enqueue","song":{song},"singer":"Singer {}"}}"#,
            i % 12
        );
        state = rules
            .handle(&state, &text, &host, 1, 0)
            .state
            .expect("added");
    }
    let size = serde_json::to_string(&state).unwrap().len();
    for (label, text) in [
        ("ping", r#"{"type":"ping","sent":1}"#.to_string()),
        (
            "enqueue",
            format!(r#"{{"type":"enqueue","song":{song},"singer":"Zed"}}"#),
        ),
    ] {
        let runs = 2000;
        let start = std::time::Instant::now();
        for _ in 0..runs {
            let _ = rules.handle(&state, &text, &host, 1, 0);
        }
        println!(
            "{label}: {:.1} µs per message (room is {size} bytes of JSON)",
            start.elapsed().as_secs_f64() * 1e6 / runs as f64
        );
    }
}
