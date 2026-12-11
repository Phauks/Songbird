//! audio.cpp's C library (`libaudiocpp.so`, `include/audiocpp.h`, ABI 0.6), which keeps the
//! separation models loaded inside the worker between songs (Trevor, 2026-12-11: "it looks like we
//! should keep the models loaded as well"; picked "Keep models loaded, plus overlap test").
//!
//! `audiocpp_cli` loads a model for every run. Measured on a rented RTX 5090 with a Ryzen 9 9950X
//! (2026-12-11, our own test, /mnt/project-files/vast-study/stems6/run7): per 4-minute song the
//! karaoke model took 4.2 to 4.8 s kept loaded against 4.6 to 5.2 s through the program, BS-RoFormer
//! SW 5.5 to 6.4 s against 6.1 to 7.0 s, HT-Demucs 2.0 to 2.4 s against 2.7 to 2.9 s; loading all
//! four models took 0.4 s. audio.cpp's own server keeps models loaded too, but it sends the parts
//! back as base64 JSON, which cost more than loading saved (HT-Demucs 7.4 s against 5.5 to 6.0 s
//! through the program on another machine, run6). The C API is "the only one of the three that
//! keeps a session warm inside your own process" (audio.cpp docs/c_api.md).
//!
//! The library is loaded at run time with `libloading`, so building and testing Songbird needs no
//! copy of it. The worker fetches it after the machine is ready for songs ([`Warm::start`]); until
//! it is loaded and warmed up, and whenever it fails, songs go through `audiocpp_cli` as before.
//!
//! audio.cpp's Linux CUDA 12.8 library carries GPU code up to sm_90 only, so on an RTX 50 card the
//! driver compiles it at first use: the first karaoke run took 14.5 s instead of 4.5 s (run7). The
//! warm-up run on a short clip pays that before any song needs it.
use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char, c_int};
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::{Arc, Condvar, Mutex};

use anyhow::{Context, Result, anyhow, bail};

use crate::audio::{self, Pcm};
use crate::engine::ModelInfo;

/// The major ABI version this code is written against (`AUDIOCPP_ABI_VERSION_MAJOR`).
const ABI_MAJOR: u32 = 0;
/// `audiocpp_session_backend` arrived in ABI 0.6.
const ABI_MINOR_AT_LEAST: u32 = 6;

#[repr(C)]
struct Opaque {
    _p: [u8; 0],
}

#[repr(C)]
struct ModelConfig {
    family_hint: *const c_char,
    config_id: *const c_char,
    weight_id: *const c_char,
    model_spec_override: *const c_char,
}

#[repr(C)]
struct BackendConfig {
    backend: *const c_char,
    device: c_int,
    threads: c_int,
}

type Status = c_int;

/// The entry points used, copied out of the library while it stays loaded.
struct Fns {
    last_error: unsafe extern "C" fn() -> *const c_char,
    registry_create: unsafe extern "C" fn(*const c_char, *mut *mut Opaque) -> Status,
    model_load: unsafe extern "C" fn(
        *mut Opaque,
        *const c_char,
        *const ModelConfig,
        *const Opaque,
        *mut *mut Opaque,
    ) -> Status,
    options_create: unsafe extern "C" fn() -> *mut Opaque,
    options_set: unsafe extern "C" fn(*mut Opaque, *const c_char, *const c_char) -> Status,
    options_free: unsafe extern "C" fn(*mut Opaque),
    session_create: unsafe extern "C" fn(
        *const Opaque,
        *const c_char,
        *const c_char,
        *const BackendConfig,
        *const Opaque,
        *mut *mut Opaque,
    ) -> Status,
    request_create: unsafe extern "C" fn() -> *mut Opaque,
    request_free: unsafe extern "C" fn(*mut Opaque),
    request_set_audio: unsafe extern "C" fn(*mut Opaque, *const f32, usize, c_int, c_int) -> Status,
    session_run: unsafe extern "C" fn(*mut Opaque, *const Opaque, *mut *mut Opaque) -> Status,
    result_free: unsafe extern "C" fn(*mut Opaque),
    result_named_audio_count: unsafe extern "C" fn(*const Opaque) -> usize,
    result_named_audio: unsafe extern "C" fn(
        *const Opaque,
        usize,
        *mut *const c_char,
        *mut *const f32,
        *mut usize,
        *mut c_int,
        *mut c_int,
    ) -> Status,
}

/// The loaded library and its model registry.
pub struct Library {
    f: Fns,
    registry: *mut Opaque,
    /// Kept last, so the library is unloaded after every handle that came from it.
    _lib: libloading::Library,
}

// Handles are freed only with the library, and each one is used by one thread at a time: models
// are only read after loading, and a session is used only while its slot is taken (`Pool`).
unsafe impl Send for Library {}
unsafe impl Sync for Library {}

fn c(text: &str) -> Result<CString> {
    CString::new(text).context("text with a zero byte")
}

impl Library {
    /// Loads `libaudiocpp.so` and checks its ABI version.
    pub fn open(path: &Path) -> Result<Library> {
        // SAFETY: loading a pinned, hash-checked build of audio.cpp's library (engine.toml
        // [tools.audiocpp_lib]); its initialisers only register model families.
        let lib = unsafe { libloading::Library::new(path) }
            .with_context(|| format!("load {}", path.display()))?;
        macro_rules! sym {
            ($name:literal) => {
                // SAFETY: the signatures match include/audiocpp.h at ABI 0.6, checked below.
                *unsafe { lib.get(concat!($name, "\0").as_bytes()) }
                    .with_context(|| format!("{} has no {}", path.display(), $name))?
            };
        }
        let abi: unsafe extern "C" fn() -> u32 = sym!("audiocpp_abi_version");
        // SAFETY: takes nothing, returns a number.
        let version = unsafe { abi() };
        if version >> 16 != ABI_MAJOR || (version >> 8) & 0xff < ABI_MINOR_AT_LEAST {
            bail!(
                "audio.cpp library ABI {}.{} is not 0.{ABI_MINOR_AT_LEAST} or newer",
                version >> 16,
                (version >> 8) & 0xff
            );
        }
        let f = Fns {
            last_error: sym!("audiocpp_last_error"),
            registry_create: sym!("audiocpp_registry_create"),
            model_load: sym!("audiocpp_model_load"),
            options_create: sym!("audiocpp_options_create"),
            options_set: sym!("audiocpp_options_set"),
            options_free: sym!("audiocpp_options_free"),
            session_create: sym!("audiocpp_session_create"),
            request_create: sym!("audiocpp_request_create"),
            request_free: sym!("audiocpp_request_free"),
            request_set_audio: sym!("audiocpp_request_set_audio"),
            session_run: sym!("audiocpp_session_run"),
            result_free: sym!("audiocpp_result_free"),
            result_named_audio_count: sym!("audiocpp_result_named_audio_count"),
            result_named_audio: sym!("audiocpp_result_named_audio"),
        };
        let mut registry = ptr::null_mut();
        let mut this = Library {
            f,
            registry: ptr::null_mut(),
            _lib: lib,
        };
        // SAFETY: a null config path asks for the default loader set.
        this.check(
            unsafe { (this.f.registry_create)(ptr::null(), &mut registry) },
            "create the model registry",
        )?;
        this.registry = registry;
        Ok(this)
    }

    fn check(&self, status: Status, what: &str) -> Result<()> {
        if status == 0 {
            return Ok(());
        }
        // SAFETY: never null; valid until the next failing call on this thread.
        let detail = unsafe { CStr::from_ptr((self.f.last_error)()) }.to_string_lossy();
        bail!("audio.cpp could not {what} (status {status}): {detail}")
    }

    fn load_model(&self, family: &str, path: &Path) -> Result<*mut Opaque> {
        let family = c(family)?;
        let file = c(&path.display().to_string())?;
        let config = ModelConfig {
            family_hint: family.as_ptr(),
            config_id: ptr::null(),
            weight_id: ptr::null(),
            model_spec_override: ptr::null(),
        };
        let mut model = ptr::null_mut();
        // SAFETY: every pointer outlives the call; the registry is ours.
        let status = unsafe {
            (self.f.model_load)(
                self.registry,
                file.as_ptr(),
                &config,
                ptr::null(),
                &mut model,
            )
        };
        self.check(status, &format!("load {}", path.display()))?;
        Ok(model)
    }

    fn new_session(
        &self,
        model: *mut Opaque,
        family: &str,
        overlap: Option<u32>,
        threads: usize,
    ) -> Result<Session> {
        // SAFETY: a fresh options handle, freed below.
        let options = unsafe { (self.f.options_create)() };
        let set = overlap.map(|n| {
            let key = c(&format!("{family}.num_overlap"))?;
            let value = c(&n.to_string())?;
            // SAFETY: valid handle and strings; both are copied.
            self.check(
                unsafe { (self.f.options_set)(options, key.as_ptr(), value.as_ptr()) },
                "set the overlap",
            )
        });
        let cuda = c("cuda")?;
        let (task, mode) = (c("sep")?, c("offline")?);
        let backend = BackendConfig {
            backend: cuda.as_ptr(),
            device: 0,
            threads: threads.clamp(1, 256) as c_int,
        };
        let mut session = ptr::null_mut();
        let made = match set {
            Some(Err(e)) => Err(e),
            _ => {
                // SAFETY: the model stays loaded for the library's life; pointers outlive the call.
                let status = unsafe {
                    (self.f.session_create)(
                        model,
                        task.as_ptr(),
                        mode.as_ptr(),
                        &backend,
                        options,
                        &mut session,
                    )
                };
                self.check(status, "start a separation session")
            }
        };
        // SAFETY: created above; the session copied what it needs.
        unsafe { (self.f.options_free)(options) };
        made.map(|()| Session(session))
    }

    /// Runs one session on interleaved stereo samples and returns each named output.
    fn run(&self, session: &Session, pcm: &Pcm) -> Result<Vec<(String, Pcm)>> {
        let frames = pcm.frames();
        let channels = pcm.channels.len();
        let mut interleaved = Vec::with_capacity(frames * channels);
        for i in 0..frames {
            for ch in &pcm.channels {
                interleaved.push(ch[i]);
            }
        }
        // SAFETY: a fresh request, freed below; the samples are copied into it.
        let request = unsafe { (self.f.request_create)() };
        let mut result = ptr::null_mut();
        let ran = self
            .check(
                unsafe {
                    (self.f.request_set_audio)(
                        request,
                        interleaved.as_ptr(),
                        frames,
                        pcm.rate as c_int,
                        channels as c_int,
                    )
                },
                "take the song's audio",
            )
            .and_then(|()| {
                // SAFETY: the session is held by this thread alone (Pool).
                self.check(
                    unsafe { (self.f.session_run)(session.0, request, &mut result) },
                    "separate the song",
                )
            });
        let outputs = ran.and_then(|()| self.outputs(result));
        // SAFETY: freeing null is a no-op; both handles are ours.
        unsafe {
            (self.f.result_free)(result);
            (self.f.request_free)(request);
        }
        outputs
    }

    fn outputs(&self, result: *mut Opaque) -> Result<Vec<(String, Pcm)>> {
        // SAFETY: a result returned by a successful run.
        let count = unsafe { (self.f.result_named_audio_count)(result) };
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let (mut id, mut samples, mut frames, mut rate, mut ch) =
                (ptr::null(), ptr::null(), 0usize, 0, 0);
            self.check(
                // SAFETY: index below the count; out pointers are ours.
                unsafe {
                    (self.f.result_named_audio)(
                        result,
                        i,
                        &mut id,
                        &mut samples,
                        &mut frames,
                        &mut rate,
                        &mut ch,
                    )
                },
                "read a separated part",
            )?;
            let n_ch = ch.max(0) as usize;
            if samples.is_null() || n_ch == 0 {
                bail!("audio.cpp returned an empty part");
            }
            // SAFETY: borrowed until the result is freed; frames * channels samples.
            let data = unsafe { std::slice::from_raw_parts(samples, frames * n_ch) };
            let mut channels = vec![Vec::with_capacity(frames); n_ch];
            for frame in data.chunks_exact(n_ch) {
                for (c, s) in channels.iter_mut().zip(frame) {
                    c.push(*s);
                }
            }
            // SAFETY: never null.
            let name = unsafe { CStr::from_ptr(id) }.to_string_lossy().into_owned();
            out.push((
                name,
                Pcm {
                    rate: rate.max(0) as u32,
                    channels,
                },
            ));
        }
        Ok(out)
    }
}

/// One session; used by one song at a time.
struct Session(*mut Opaque);

// A session moves between threads but is only used by the song holding it.
unsafe impl Send for Session {}

/// A model's sessions: a song takes a free one, or makes one while fewer than `most` exist.
struct Pool {
    model: *mut Opaque,
    free: Mutex<(Vec<Session>, usize)>,
    returned: Condvar,
}

// See `Library`: the model handle is only read, sessions sit behind the lock.
unsafe impl Send for Pool {}
unsafe impl Sync for Pool {}

/// A pool's key: the model file and the overlap its sessions use.
type PoolKey = (PathBuf, Option<u32>);

/// The library with the models it has loaded, one pool of sessions per model file and overlap.
pub struct Warm {
    lib: Library,
    pools: Mutex<HashMap<PoolKey, Arc<Pool>>>,
    models: Mutex<HashMap<PathBuf, usize>>,
    /// Sessions per model: one per song the worker separates at once.
    most: usize,
    /// Processor threads each session may use.
    threads: usize,
}

/// Processor threads per session: the same as `audiocpp_cli`, which the worker runs without
/// `--threads` and so with its default of 4 (audio.cpp v0.9.8 app/cli/main.cpp,
/// `parse_int_arg(argc, argv, "--threads", 4)`). With every core of a rented machine's share
/// instead, HT-Demucs took 17 to 19 s a song against 12 to 14 s (our measurement, RTX 5090 with
/// 24 cores of an EPYC 9B14, 2026-12-11).
pub const THREADS: usize = 4;

impl Warm {
    pub fn new(lib: Library, most: usize, threads: usize) -> Warm {
        Warm {
            lib,
            pools: Mutex::new(HashMap::new()),
            models: Mutex::new(HashMap::new()),
            most: most.max(1),
            threads,
        }
    }

    fn pool(&self, model: &ModelInfo, path: &Path, overlap: Option<u32>) -> Result<Arc<Pool>> {
        let key = (path.to_path_buf(), overlap);
        let mut pools = self.pools.lock().unwrap();
        if let Some(pool) = pools.get(&key) {
            return Ok(pool.clone());
        }
        // One loaded copy of each file, shared by its sessions at every overlap.
        let mut models = self.models.lock().unwrap();
        let handle = match models.get(path) {
            Some(h) => *h as *mut Opaque,
            None => {
                let h = self.lib.load_model(&model.family, path)?;
                models.insert(path.to_path_buf(), h as usize);
                h
            }
        };
        let pool = Arc::new(Pool {
            model: handle,
            free: Mutex::new((Vec::new(), 0)),
            returned: Condvar::new(),
        });
        pools.insert(key, pool.clone());
        Ok(pool)
    }

    /// Splits `input` with the model at `path` and writes each part as `<name>.wav` (32-bit float)
    /// in `out_dir`, the same files `audiocpp_cli --out-dir` writes, so the rest is unchanged.
    pub fn separate(
        &self,
        model: &ModelInfo,
        path: &Path,
        overlap: Option<u32>,
        input: &Path,
        out_dir: &Path,
    ) -> Result<()> {
        let overlap = overlap
            .or(model.overlap)
            .filter(|_| model.family.ends_with("roformer"));
        let pool = self.pool(model, path, overlap)?;
        let session = {
            let mut free = pool.free.lock().unwrap();
            loop {
                if let Some(s) = free.0.pop() {
                    break s;
                }
                if free.1 < self.most {
                    free.1 += 1;
                    drop(free);
                    match self
                        .lib
                        .new_session(pool.model, &model.family, overlap, self.threads)
                    {
                        Ok(s) => break s,
                        Err(e) => {
                            pool.free.lock().unwrap().1 -= 1;
                            return Err(e);
                        }
                    }
                }
                free = pool.returned.wait(free).unwrap();
            }
        };
        let pcm = audio::read_wav(input);
        let parts = pcm.and_then(|pcm| self.lib.run(&session, &pcm));
        pool.free.lock().unwrap().0.push(session);
        pool.returned.notify_one();
        std::fs::create_dir_all(out_dir)?;
        let parts = parts?;
        if let Some((name, _)) = parts
            .iter()
            .find(|(name, _)| name.is_empty() || name.contains(['/', '\\']))
        {
            bail!("audio.cpp named a part {name:?}");
        }
        // One thread per part: the files are written at once, not one after another.
        std::thread::scope(|scope| {
            let writes: Vec<_> = parts
                .iter()
                .map(|(name, part)| {
                    let path = out_dir.join(format!("{name}.wav"));
                    scope.spawn(move || audio::write_wav(&path, part))
                })
                .collect();
            writes
                .into_iter()
                .try_for_each(|w| w.join().map_err(|_| anyhow!("writing a part failed"))?)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_library_is_an_error_not_a_crash() {
        let err = Library::open(Path::new("/nonexistent/libaudiocpp.so"))
            .err()
            .expect("no library there");
        assert!(format!("{err:#}").contains("load /nonexistent/libaudiocpp.so"));
    }
}
