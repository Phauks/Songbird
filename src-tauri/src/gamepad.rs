//! Game controllers, read natively with gilrs (https://gitlab.com/gilrs-project/gilrs) and passed
//! to the app's windows as `songbird://pad` events. Plan and sources: docs/controllers.md.
//!
//! Why not the webview's own Gamepad API: on Linux, WebKitGTK only has it when it was built with
//! libmanette, which some builds leave out (https://github.com/4o66/sunshine-apps-ui/issues/91).
//! gilrs reads controllers the same way on Windows, macOS and Linux, and takes Steam's controller
//! mappings from `SDL_GAMECONTROLLERCONFIG`, so a Steam Deck under Steam works too.
//!
//! Presses go to the focused Songbird window, or to the host window when none is focused. The
//! controller rules themselves (what each button does) live in `src/lib/core/controller/pad.ts`.

use gilrs::ff::{BaseEffect, BaseEffectType, EffectBuilder, Replay, Ticks};
use gilrs::{Axis, Button, EventType, GamepadId, Gilrs};
use serde::Serialize;
use std::sync::Mutex;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// The event name the pages listen for (src/lib/client/pad-sources.ts).
pub const PAD_EVENT: &str = "songbird://pad";

#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct PadInfo {
    id: String,
    name: String,
    vendor: Option<u16>,
    product: Option<u16>,
}

#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum PadMessage {
    Down {
        button: &'static str,
        pad: PadInfo,
    },
    Up {
        button: &'static str,
        pad: PadInfo,
    },
    /// A stick moved; `value` runs from -1 to 1 with up and left negative, as on the web.
    Axis {
        axis: &'static str,
        value: f32,
        pad: PadInfo,
    },
    Connected {
        pad: PadInfo,
    },
    Disconnected {
        pad: PadInfo,
    },
}

/// What the pages can ask: whether native reading works, and which pads are there now.
#[derive(Clone, Serialize, Default)]
pub struct PadStatus {
    native: bool,
    error: Option<String>,
    pads: Vec<PadInfo>,
}

enum Request {
    Rumble(String),
}

pub struct Pads {
    status: Mutex<PadStatus>,
    requests: Mutex<Option<Sender<Request>>>,
}

impl Pads {
    pub fn new() -> Self {
        Pads {
            status: Mutex::new(PadStatus::default()),
            requests: Mutex::new(None),
        }
    }
}

/// gilrs's button names to Songbird's (src/lib/core/controller/pad.ts `PadButton`). gilrs calls the
/// bumpers `LeftTrigger` and the triggers `LeftTrigger2`.
pub fn button_name(button: Button) -> Option<&'static str> {
    Some(match button {
        Button::South => "south",
        Button::East => "east",
        Button::West => "west",
        Button::North => "north",
        Button::LeftTrigger => "lb",
        Button::RightTrigger => "rb",
        Button::LeftTrigger2 => "lt",
        Button::RightTrigger2 => "rt",
        Button::Select => "select",
        Button::Start => "start",
        Button::Mode => "guide",
        Button::LeftThumb => "lstick",
        Button::RightThumb => "rstick",
        Button::DPadUp => "up",
        Button::DPadDown => "down",
        Button::DPadLeft => "left",
        Button::DPadRight => "right",
        _ => return None,
    })
}

/// Stick axes the pages use, with gilrs's y (up is positive) turned to the web's (up is negative).
pub fn axis_value(axis: Axis, value: f32) -> Option<(&'static str, f32)> {
    match axis {
        Axis::LeftStickX => Some(("lx", value)),
        Axis::LeftStickY => Some(("ly", -value)),
        Axis::RightStickX => Some(("rx", value)),
        Axis::RightStickY => Some(("ry", -value)),
        _ => None,
    }
}

fn info(gilrs: &Gilrs, id: GamepadId) -> PadInfo {
    let pad = gilrs.gamepad(id);
    PadInfo {
        id: usize::from(id).to_string(),
        name: pad.name().to_string(),
        vendor: pad.vendor_id(),
        product: pad.product_id(),
    }
}

fn send(app: &AppHandle, message: &PadMessage) {
    let windows = app.webview_windows();
    let target = windows
        .iter()
        .find(|(_, window)| window.is_focused().unwrap_or(false))
        .map(|(label, _)| label.clone())
        .unwrap_or_else(|| "admin".to_string());
    let _ = app.emit_to(target.as_str(), PAD_EVENT, message);
}

fn rumble(gilrs: &mut Gilrs, pad: &str) -> Option<gilrs::ff::Effect> {
    let id = gilrs
        .gamepads()
        .find(|(id, _)| usize::from(*id).to_string() == pad)
        .map(|(id, _)| id)?;
    if !gilrs.gamepad(id).is_ff_supported() {
        return None;
    }
    let effect = EffectBuilder::new()
        .add_effect(BaseEffect {
            kind: BaseEffectType::Weak { magnitude: 24_000 },
            scheduling: Replay {
                play_for: Ticks::from_ms(60),
                ..Default::default()
            },
            ..Default::default()
        })
        .gamepads(&[id])
        .finish(gilrs)
        .ok()?;
    effect.play().ok()?;
    Some(effect)
}

fn run(app: AppHandle, mut gilrs: Gilrs, requests: Receiver<Request>) {
    // The last buzz is kept so it is not stopped early by being dropped.
    let mut _playing = None;
    loop {
        while let Ok(request) = requests.try_recv() {
            match request {
                Request::Rumble(pad) => _playing = rumble(&mut gilrs, &pad),
            }
        }
        let Some(event) = gilrs.next_event_blocking(Some(Duration::from_millis(50))) else {
            continue;
        };
        let pad = info(&gilrs, event.id);
        let message = match event.event {
            EventType::ButtonPressed(button, _) => {
                button_name(button).map(|button| PadMessage::Down { button, pad })
            }
            EventType::ButtonReleased(button, _) => {
                button_name(button).map(|button| PadMessage::Up { button, pad })
            }
            EventType::AxisChanged(axis, value, _) => {
                axis_value(axis, value).map(|(axis, value)| PadMessage::Axis { axis, value, pad })
            }
            EventType::Connected => {
                update_pads(&app, &gilrs);
                Some(PadMessage::Connected { pad })
            }
            EventType::Disconnected => {
                update_pads(&app, &gilrs);
                Some(PadMessage::Disconnected { pad })
            }
            _ => None,
        };
        if let Some(message) = message {
            send(&app, &message);
        }
    }
}

fn update_pads(app: &AppHandle, gilrs: &Gilrs) {
    let pads = gilrs
        .gamepads()
        .filter(|(_, pad)| pad.is_connected())
        .map(|(id, _)| info(gilrs, id))
        .collect();
    app.state::<Pads>().status.lock().unwrap().pads = pads;
}

/// Starts reading controllers on a thread of its own. If the system will not let gilrs in (for
/// example no access to /dev/input on Linux), the pages fall back to the webview's Gamepad API.
pub fn start(app: &AppHandle) {
    let handle = app.clone();
    let (sender, receiver) = channel();
    *app.state::<Pads>().requests.lock().unwrap() = Some(sender);
    std::thread::Builder::new()
        .name("songbird-pads".into())
        .spawn(move || match Gilrs::new() {
            Ok(gilrs) => {
                {
                    let pads = handle.state::<Pads>();
                    pads.status.lock().unwrap().native = true;
                }
                update_pads(&handle, &gilrs);
                run(handle, gilrs, receiver);
            }
            Err(error) => {
                eprintln!("Songbird could not read game controllers natively: {error}");
                handle.state::<Pads>().status.lock().unwrap().error = Some(error.to_string());
            }
        })
        .expect("the controller thread starts");
}

#[tauri::command]
pub fn pad_status(pads: tauri::State<'_, Pads>) -> PadStatus {
    pads.status.lock().unwrap().clone()
}

#[tauri::command]
pub fn pad_rumble(pads: tauri::State<'_, Pads>, pad: String) {
    if let Some(sender) = pads.requests.lock().unwrap().as_ref() {
        let _ = sender.send(Request::Rumble(pad));
    }
}

/// Opens Steam's on-screen keyboard. Steam does not open it on its own for apps it did not
/// install (https://github.com/ValveSoftware/steam-for-linux/issues/12195); this is the command
/// the steamdeck-keyboard-opener shortcut uses (https://github.com/saidinesh5/steamdeck-keyboard-opener).
#[tauri::command]
pub fn pad_steam_keyboard() -> Result<(), String> {
    if !cfg!(target_os = "linux") {
        return Err("not-available".into());
    }
    std::process::Command::new("steam")
        .args(["-ifrunning", "steam://open/keyboard"])
        .spawn()
        .map(|_| ())
        .map_err(|_| "steam-not-found".into())
}

#[cfg(test)]
mod tests {
    use super::{PadInfo, PadMessage, axis_value, button_name};
    use gilrs::{Axis, Button};

    #[test]
    fn names_buttons_by_position() {
        assert_eq!(button_name(Button::South), Some("south"));
        assert_eq!(button_name(Button::LeftTrigger), Some("lb"));
        assert_eq!(button_name(Button::RightTrigger2), Some("rt"));
        assert_eq!(button_name(Button::Mode), Some("guide"));
        assert_eq!(button_name(Button::C), None);
    }

    #[test]
    fn turns_stick_y_the_web_way_up() {
        assert_eq!(axis_value(Axis::LeftStickY, 1.0), Some(("ly", -1.0)));
        assert_eq!(axis_value(Axis::LeftStickX, 0.5), Some(("lx", 0.5)));
        assert_eq!(axis_value(Axis::LeftZ, 1.0), None);
    }

    #[test]
    fn sends_the_shape_the_pages_read() {
        let pad = PadInfo {
            id: "0".into(),
            name: "Pad".into(),
            vendor: Some(0x054c),
            product: None,
        };
        let json = serde_json::to_value(PadMessage::Down {
            button: "south",
            pad,
        })
        .unwrap();
        assert_eq!(json["kind"], "down");
        assert_eq!(json["button"], "south");
        assert_eq!(json["pad"]["vendor"], 0x054c);
        assert!(json["pad"]["product"].is_null());
    }
}
