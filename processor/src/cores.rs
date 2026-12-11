//! The processor cores this machine gives the worker, shared out among a song's steps
//! (src/jobs.rs).
//!
//! A rented machine lends the worker a share of its processor time (13.44 cores of a 56-thread
//! machine, 4.32 of an 18-thread one, 9.6 of a 20-thread one), not cores of its own. Threads
//! beyond that share do not add work done: they use the share up sooner, and then every thread
//! of the worker stops until the next slice of time, the separation engine feeding the GPU
//! among them. Measured 2026-12-11 (docs/rented-gpu.md, "The steps after separation"): with the
//! steps of two songs running on more threads than the share, the next song's separation took
//! 54.6 s, not the 30.9 s it takes alone; cutting each stem's resampling into threads made seven
//! encodes at once slower on all three machines; and thread priorities cannot help, since a
//! low-priority thread spends the share like any other.
//!
//! So every step counts the cores it uses and no more run than the share:
//! - the separation engine's are set aside while it runs ([`Cores::for_engine`]), without
//!   waiting, since the GPU is what a line of songs waits for;
//! - the Opus encodes, the loudness and the word timing, which a song needs before it starts,
//!   wait for a free core ahead of the rest ([`Cores::first`]);
//! - beats, melody and the visuals' envelopes take the cores left over ([`Cores::when_free`]).
//!
//! The count and its numbers are our own design.

use std::sync::{Condvar, Mutex};
use std::thread;

/// Cores set aside for one separation: the engine prepares and collects the GPU's work on the
/// processor. With the word timing tool it used 40 to 102 s of processor time for a song on
/// three rented machines, 1.3 to 2 cores while it ran (measured 2026-12-11, docs/rented-gpu.md,
/// "The steps after separation").
const ENGINE_CORES: usize = 2;

pub struct Cores {
    limit: usize,
    state: Mutex<State>,
    freed: Condvar,
}

#[derive(Default)]
struct State {
    busy: usize,
    /// Of `busy`, the cores set aside for separation engines.
    engines: usize,
    /// Work waiting in [`Cores::first`].
    waiting_first: usize,
}

/// Cores in use; they are given back when this is dropped.
pub struct Core<'a> {
    cores: &'a Cores,
    held: usize,
    engine: bool,
}

impl Cores {
    pub fn new(limit: usize) -> Self {
        Self {
            limit: limit.max(1),
            state: Mutex::default(),
            freed: Condvar::new(),
        }
    }

    /// As many cores as this machine gives the program. `available_parallelism` reads a
    /// container's share of processor time, so a rented machine answers its share (13 for 13.44),
    /// not the cores of the whole machine.
    pub fn of_this_machine() -> Self {
        Self::new(thread::available_parallelism().map_or(1, |n| n.get()))
    }

    pub fn limit(&self) -> usize {
        self.limit
    }

    /// For a separation engine while it runs: its cores are counted at once, even when every
    /// core is busy, so the other steps leave it room as they finish. All engines together are
    /// counted for at most half the cores, so the other steps always have some.
    pub fn for_engine(&self) -> Core<'_> {
        let mut state = self.state.lock().unwrap();
        let held = ENGINE_CORES.min((self.limit / 2).saturating_sub(state.engines));
        state.busy += held;
        state.engines += held;
        Core {
            cores: self,
            held,
            engine: true,
        }
    }

    /// For work a song cannot start without: it takes the next core that is free.
    pub fn first(&self) -> Core<'_> {
        let mut state = self.state.lock().unwrap();
        state.waiting_first += 1;
        let mut state = self
            .freed
            .wait_while(state, |state| state.busy >= self.limit)
            .unwrap();
        state.waiting_first -= 1;
        state.busy += 1;
        // Work in `when_free` may go ahead once nothing waits here.
        self.freed.notify_all();
        Core {
            cores: self,
            held: 1,
            engine: false,
        }
    }

    /// For work that can wait: it takes a core once one is free and nothing waits in
    /// [`Cores::first`].
    pub fn when_free(&self) -> Core<'_> {
        let mut state = self
            .freed
            .wait_while(self.state.lock().unwrap(), |state| {
                state.busy >= self.limit || state.waiting_first > 0
            })
            .unwrap();
        state.busy += 1;
        Core {
            cores: self,
            held: 1,
            engine: false,
        }
    }

    /// Cores in use now.
    pub fn busy(&self) -> usize {
        self.state.lock().unwrap().busy
    }
}

impl Drop for Core<'_> {
    fn drop(&mut self) {
        let mut state = self.cores.state.lock().unwrap();
        state.busy -= self.held;
        if self.engine {
            state.engines -= self.held;
        }
        self.cores.freed.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    /// Runs `take` on a thread and says whether it got its core within 50 ms.
    fn soon(
        cores: &Arc<Cores>,
        take: fn(&Cores) -> Core<'_>,
    ) -> (thread::JoinHandle<()>, Arc<AtomicBool>, Arc<AtomicBool>) {
        let (got, release) = (
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
        );
        let handle = {
            let (cores, got, release) = (cores.clone(), got.clone(), release.clone());
            thread::spawn(move || {
                let _core = take(&cores);
                got.store(true, Ordering::SeqCst);
                while !release.load(Ordering::SeqCst) {
                    thread::sleep(Duration::from_millis(1));
                }
            })
        };
        thread::sleep(Duration::from_millis(50));
        (handle, got, release)
    }

    #[test]
    fn no_more_steps_run_than_there_are_cores() {
        let cores = Arc::new(Cores::new(2));
        let a = cores.first();
        let b = cores.when_free();
        assert_eq!(cores.busy(), 2);
        let (first, got_first, release_first) = soon(&cores, Cores::first);
        let (later, got_later, release_later) = soon(&cores, Cores::when_free);
        assert!(!got_first.load(Ordering::SeqCst) && !got_later.load(Ordering::SeqCst));
        // One core comes free: the work a song needs before it starts takes it.
        drop(a);
        thread::sleep(Duration::from_millis(50));
        assert!(got_first.load(Ordering::SeqCst));
        assert!(
            !got_later.load(Ordering::SeqCst),
            "went ahead of work in first()"
        );
        drop(b);
        thread::sleep(Duration::from_millis(50));
        assert!(got_later.load(Ordering::SeqCst));
        release_first.store(true, Ordering::SeqCst);
        release_later.store(true, Ordering::SeqCst);
        first.join().unwrap();
        later.join().unwrap();
        assert_eq!(cores.busy(), 0);
    }

    #[test]
    fn an_engine_is_counted_at_once_and_leaves_half_the_cores() {
        let cores = Arc::new(Cores::new(6));
        let full: Vec<Core> = (0..6).map(|_| cores.when_free()).collect();
        // Counted though every core is busy, so nothing new starts until there is room again.
        let one = cores.for_engine();
        assert_eq!(cores.busy(), 8);
        // Two engines would be four cores; they are counted for three of six.
        let two = cores.for_engine();
        assert_eq!(cores.busy(), 9);
        drop(full);
        assert_eq!(cores.busy(), 3);
        let rest: Vec<Core> = (0..3).map(|_| cores.when_free()).collect();
        let (more, got, release) = soon(&cores, Cores::when_free);
        assert!(
            !got.load(Ordering::SeqCst),
            "took a core set aside for an engine"
        );
        drop(one);
        thread::sleep(Duration::from_millis(50));
        assert!(got.load(Ordering::SeqCst));
        release.store(true, Ordering::SeqCst);
        more.join().unwrap();
        drop((two, rest));
        assert_eq!(cores.busy(), 0);
        // One core: nothing is set aside, or no other step could ever run.
        let one_core = Cores::new(1);
        let engine = one_core.for_engine();
        assert_eq!(one_core.busy(), 0);
        drop(engine);
    }
}
