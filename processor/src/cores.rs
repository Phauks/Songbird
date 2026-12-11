//! The processor cores this machine gives the worker, shared out among the steps after
//! separation (src/jobs.rs).
//!
//! A song can play once its stems are encoded and its loudness is measured, and it is not started
//! before its words are timed, so that work starts the moment the stems exist, whatever else is
//! running. Everything else (beats, melody, the visuals' envelopes) takes a core only when one
//! is free. So on a machine with many cores every
//! step runs at once, and on a machine with few the song is still playable as soon as it can be.
//!
//! Why a count and not thread priorities: a rented machine gives the worker a share of its
//! processor time (13.44 cores of a 56-thread machine, 4.32 of an 18-thread one), not cores of
//! its own. Every thread then gets a core at once and the share is used up sooner, so a
//! low-priority thread slows the others as much as any other thread. Measured 2026-12-11 on
//! those two machines with every step started at once: the song was playable 1.2 s later on
//! the first and 9.4 s later on the second (docs/rented-gpu.md, "The steps after separation").
//! The count is our own design.

use std::sync::{Condvar, Mutex};
use std::thread;

pub struct Cores {
    limit: usize,
    busy: Mutex<usize>,
    freed: Condvar,
}

/// One core in use; it is given back when this is dropped.
pub struct Core<'a>(&'a Cores);

impl Cores {
    pub fn new(limit: usize) -> Self {
        Self {
            limit: limit.max(1),
            busy: Mutex::new(0),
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

    /// For work a song cannot start without: it runs now, even when every core is busy.
    pub fn now(&self) -> Core<'_> {
        *self.busy.lock().unwrap() += 1;
        Core(self)
    }

    /// For work that can wait: it starts once a core is free.
    pub fn when_free(&self) -> Core<'_> {
        let mut busy = self
            .freed
            .wait_while(self.busy.lock().unwrap(), |busy| *busy >= self.limit)
            .unwrap();
        *busy += 1;
        Core(self)
    }

    /// Cores in use now.
    pub fn busy(&self) -> usize {
        *self.busy.lock().unwrap()
    }
}

impl Drop for Core<'_> {
    fn drop(&mut self) {
        *self.0.busy.lock().unwrap() -= 1;
        self.0.freed.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    #[test]
    fn work_a_song_needs_to_play_never_waits() {
        let cores = Cores::new(2);
        let held: Vec<Core> = (0..5).map(|_| cores.now()).collect();
        assert_eq!(cores.busy(), 5);
        drop(held);
        assert_eq!(cores.busy(), 0);
    }

    #[test]
    fn other_work_waits_for_a_free_core() {
        let cores = Arc::new(Cores::new(2));
        let first = cores.now();
        let second = cores.now();
        let started = Arc::new(AtomicBool::new(false));
        let waiting = {
            let (cores, started) = (cores.clone(), started.clone());
            thread::spawn(move || {
                let _core = cores.when_free();
                started.store(true, Ordering::SeqCst);
            })
        };
        thread::sleep(Duration::from_millis(50));
        assert!(!started.load(Ordering::SeqCst), "started with no core free");
        drop(first);
        waiting.join().unwrap();
        assert!(started.load(Ordering::SeqCst));
        drop(second);
        assert_eq!(cores.busy(), 0);
    }

    #[test]
    fn other_work_runs_at_once_when_cores_are_free() {
        let cores = Cores::new(3);
        let _playing = cores.now();
        let _a = cores.when_free();
        let _b = cores.when_free();
        assert_eq!(cores.busy(), 3);
        assert_eq!(Cores::new(0).limit(), 1);
        assert!(Cores::of_this_machine().limit() >= 1);
    }
}
