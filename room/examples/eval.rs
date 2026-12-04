//! Loads a bundled script into the same QuickJS setup the room uses and reports what fails.
//! `cargo run -p songbird-room --no-default-features --features js --example eval -- file.js`
fn main() {
    let path = std::env::args().nth(1).expect("a script");
    let code = std::fs::read_to_string(path).expect("readable script");
    let runtime = rquickjs::Runtime::new().unwrap();
    let context = rquickjs::Context::full(&runtime).unwrap();
    context.with(|ctx| match ctx.eval::<(), _>(code) {
        Ok(()) => println!("loaded"),
        Err(_) => println!("failed: {:?}", ctx.catch()),
    });
}
