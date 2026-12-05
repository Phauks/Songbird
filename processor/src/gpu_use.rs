//! How busy the GPU was while a song separated, and the time each part of the separation took,
//! for the host's console and its export (Trevor, 2026-12-05: "can we get more verbose logs to
//! assist in this?"). The GPU is read with `nvidia-smi`, which every NVIDIA machine has; a
//! machine without it just reports nothing.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;

/// Reads the GPU twice a second until dropped or [`GpuSampler::finish`]ed.
pub struct GpuSampler {
    child: Option<Child>,
    lines: Arc<Mutex<Vec<String>>>,
    reader: Option<thread::JoinHandle<()>>,
}

impl GpuSampler {
    pub fn start() -> Self {
        let lines = Arc::new(Mutex::new(Vec::new()));
        let child = Command::new("nvidia-smi")
            .args([
                "--query-gpu=utilization.gpu,memory.used",
                "--format=csv,noheader,nounits",
                "-lms",
                "500",
            ])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok();
        let mut sampler = GpuSampler {
            child,
            lines: lines.clone(),
            reader: None,
        };
        if let Some(out) = sampler.child.as_mut().and_then(|c| c.stdout.take()) {
            sampler.reader = Some(thread::spawn(move || {
                for line in BufReader::new(out).lines().map_while(Result::ok) {
                    lines.lock().unwrap().push(line);
                }
            }));
        }
        sampler
    }

    /// Stops reading; the mean use in percent and the most memory used in MB, when there were readings.
    pub fn finish(mut self) -> Option<GpuUse> {
        self.stop();
        gpu_use(&self.lines.lock().unwrap())
    }

    fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}

impl Drop for GpuSampler {
    fn drop(&mut self) {
        self.stop();
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GpuUse {
    /// Mean of the readings, in percent of the time the GPU was running work.
    pub busy_percent: f64,
    /// Most memory in use on the first GPU, in MB, by every program on it.
    pub peak_mb: f64,
}

/// Reads `nvidia-smi` lines ("87, 1530"; the first GPU's when there are several in a row).
pub fn gpu_use(lines: &[String]) -> Option<GpuUse> {
    let readings: Vec<(f64, f64)> = lines
        .iter()
        .filter_map(|line| {
            let mut parts = line.split(',').map(str::trim);
            let busy = parts.next()?.parse().ok()?;
            let memory = parts.next()?.parse().ok()?;
            Some((busy, memory))
        })
        .collect();
    if readings.is_empty() {
        return None;
    }
    let busy = readings.iter().map(|r| r.0).sum::<f64>() / readings.len() as f64;
    let peak = readings.iter().map(|r| r.1).fold(0.0, f64::max);
    Some(GpuUse {
        busy_percent: busy.round(),
        peak_mb: peak,
    })
}

/// Seconds for each part of one separation, from `package::separate`'s progress events and when
/// each came (seconds from the start), named as the job's timings: `separatePrepare` (hash, decode,
/// the mix written for the engine), `separateLead` (the karaoke model's run), `separateRest` (the
/// parts model's run) and `separateStore` (each stem checked and stored). A part the separation did
/// not have is left out.
pub fn separation_parts(marks: &[(&str, f64)], end: f64) -> BTreeMap<&'static str, f64> {
    let mut parts = BTreeMap::new();
    let mut open: Option<(&'static str, f64)> = Some(("separatePrepare", 0.0));
    let round = |s: f64| (s * 100.0).round() / 100.0;
    for &(event, at) in marks {
        let next = match event {
            "separate-lead" => Some("separateLead"),
            "separate" => Some("separateRest"),
            // `check` follows each engine run: what comes after it is storing, unless another run starts.
            "check" => Some("separateStore"),
            _ => None,
        };
        if let Some(name) = next {
            if let Some((was, since)) = open.take() {
                *parts.entry(was).or_insert(0.0) += round(at - since);
            }
            open = Some((name, at));
        }
    }
    if let Some((was, since)) = open {
        *parts.entry(was).or_insert(0.0) += round(end - since);
    }
    parts.retain(|name, s| *name != "separateStore" || *s > 0.0);
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_nvidia_smi_lines() {
        let lines: Vec<String> = ["80, 1200", "100, 1500", "x", "60, 900"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(
            gpu_use(&lines),
            Some(GpuUse {
                busy_percent: 80.0,
                peak_mb: 1500.0
            })
        );
        assert_eq!(gpu_use(&[]), None);
        assert_eq!(gpu_use(&["[N/A], [N/A]".to_string()]), None);
    }

    #[test]
    fn times_each_part_of_a_separation() {
        // With the lead model: prepare, lead run, check, rest run, check, store.
        let marks = [
            ("hash", 0.1),
            ("decode", 0.2),
            ("separate-lead", 1.5),
            ("check", 20.0),
            ("separate", 20.1),
            ("check", 31.0),
            ("stored", 33.0),
        ];
        let parts = separation_parts(&marks, 33.0);
        assert_eq!(parts["separatePrepare"], 1.5);
        assert_eq!(parts["separateLead"], 18.5);
        assert_eq!(parts["separateRest"], 10.9);
        // The gap between the runs (0.1 s) counts as storing, with the stems' own 2 s.
        assert_eq!(parts["separateStore"], 2.1);
        // One model only.
        let parts = separation_parts(&[("separate", 1.0), ("check", 6.0)], 7.0);
        assert_eq!(parts.get("separateLead"), None);
        assert_eq!(parts["separateRest"], 5.0);
        assert_eq!(parts["separateStore"], 1.0);
        // A song already in the cache does no run at all.
        let parts = separation_parts(&[("hash", 0.1), ("cached", 0.2)], 0.2);
        assert_eq!(parts.len(), 1);
        assert_eq!(parts["separatePrepare"], 0.2);
    }
}
