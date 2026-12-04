//! Spike B: the room rules stay in TypeScript (src/lib/core) and run in QuickJS inside the Rust
//! room server. `room/js/entry.ts` is bundled into `room/js/room-rules.js` with
//! `bun build room/js/entry.ts --target=browser --format=iife --minify --outfile room/js/room-rules.js`,
//! and that one script is compiled into this program.

use rquickjs::{Context, Function, Object, Runtime};
use serde_json::value::RawValue;

use crate::{Admission, Outcome, Peer, Rules};

const BUNDLE: &str = include_str!("../js/room-rules.js");

pub struct JsRules {
    _runtime: Runtime,
    context: Context,
}

impl Default for JsRules {
    fn default() -> Self {
        Self::new()
    }
}

impl JsRules {
    pub fn new() -> Self {
        let runtime = Runtime::new().expect("QuickJS runtime");
        // Room rules are small; a cap keeps a runaway rule from eating the host's memory.
        runtime.set_memory_limit(64 * 1024 * 1024);
        let context = Context::full(&runtime).expect("QuickJS context");
        context.with(|ctx| {
            if let Err(error) = ctx.eval::<(), _>(BUNDLE) {
                panic!("The room rules did not load: {error:?} {:?}", ctx.catch());
            }
        });
        Self {
            _runtime: runtime,
            context,
        }
    }

    /// Calls `room.<name>(...args)` and returns the string it gives back.
    fn call<A: for<'js> rquickjs::function::IntoArgs<'js>>(&self, name: &str, args: A) -> String {
        self.context.with(|ctx| {
            let room: Object = ctx.globals().get("room").expect("room rules");
            let function: Function = room.get(name).expect("room rule");
            match function.call::<A, String>(args) {
                Ok(text) => text,
                Err(error) => panic!("room.{name} failed: {error:?} {:?}", ctx.catch()),
            }
        })
    }
}

/// The room as JSON text: the shell sends it on without looking inside.
pub type JsState = Box<RawValue>;

#[derive(serde::Deserialize)]
struct HubResult {
    state: Option<Box<RawValue>>,
    broadcast: Vec<Box<RawValue>>,
    reply: Option<Box<RawValue>>,
}

impl Rules for JsRules {
    type State = JsState;

    fn new_room(&mut self) -> JsState {
        RawValue::from_string(self.call("newRoom", ())).expect("room JSON")
    }

    fn upgrade(&mut self, saved: &str) -> Option<JsState> {
        let value: serde_json::Value = serde_json::from_str(saved).ok()?;
        value.get("code")?.as_str()?;
        RawValue::from_string(self.call("upgrade", (saved.to_string(),))).ok()
    }

    fn code(&self, state: &JsState) -> String {
        #[derive(serde::Deserialize)]
        struct Code {
            code: String,
        }
        serde_json::from_str::<Code>(state.get())
            .map(|c| c.code)
            .unwrap_or_default()
    }

    fn admit(&mut self, query: &str, host_key: &str) -> Admission {
        let url = format!("/api/socket?{query}");
        serde_json::from_str(&self.call("admit", (url, host_key.to_string()))).unwrap_or(
            Admission::Reject {
                reject: "role".into(),
            },
        )
    }

    fn handle(
        &mut self,
        state: &JsState,
        text: &str,
        peer: &Peer,
        now: u64,
        listeners: u32,
    ) -> Outcome<JsState> {
        let mut seed = [0u8; 8];
        let _ = getrandom::fill(&mut seed);
        let seed: String = seed.iter().map(|b| format!("{b:02x}")).collect();
        let peer = serde_json::to_string(peer).unwrap_or_default();
        let result = self.call(
            "handle",
            (
                state.get().to_string(),
                text.to_string(),
                peer,
                now as f64,
                listeners,
                seed,
            ),
        );
        let Ok(result) = serde_json::from_str::<HubResult>(&result) else {
            return Outcome {
                state: None,
                broadcast: vec![],
                reply: None,
            };
        };
        Outcome {
            state: result.state,
            broadcast: result
                .broadcast
                .into_iter()
                .map(|m| m.get().to_string())
                .collect(),
            reply: result.reply.map(|m| m.get().to_string()),
        }
    }

    fn search(&mut self, query: &str) -> serde_json::Value {
        serde_json::from_str(&self.call("search", (query.to_string(),))).unwrap_or_default()
    }
}
