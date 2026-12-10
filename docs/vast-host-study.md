# What makes Vast hosts fast: host study results (2026-12-04)

This is the report the code and docs cite as the host study. It records one day's measurements and is kept as written: the engine was audio.cpp's Vulkan build then (the worker now runs the CUDA build, [rented-gpu.md](rented-gpu.md)), and the plans in sections 5 and 6 are proposals from that day, not a description of the app. The scripts and logs it names (`host-study.json`, `round2/`, `round3/`) are kept outside this repository.


Thread "Find what makes Vast hosts fast". 35 rentals of US offers on Vast's cached base image (`vastai/base-image:cuda-12.8.1-auto`): 12 by "Move song prep to rented GPU" (`host-study.json`), 2 pilots and 14 in round 2 (`round2/`), and 7 in round 3 (`round3/`). Every machine was deleted when its run ended; none are left. Cost of this thread's runs: about $0.65 by our estimate (machine time $0.31 plus download traffic about $0.34). Scripts: `round2/probe.sh`, `round2/driver.ts`, `round3/probe3.sh`, `round3/driver3.ts`.

Statements marked *(ours)* are our own analysis of these measurements. Everything else is measured or cited.

## 1. YouTube download: 8-10 s down to about 2 s

Where the 9 s went (build thread's yt-dlp debug log): 1.4 s yt-dlp start, 2.2 s page and player, 2.4 s Deno JS challenge, 3.0 s "Sleeping ... as required by the site", 0.6 s the file.

- **The pause is YouTube's pre-roll ad.** yt-dlp 2026.11.23 reads the ad slots in the player response and sets the formats' `available_at` to the end of the skip time (`_get_available_at_timestamp` in `yt_dlp/extractor/youtube/_video.py`). The downloader then sleeps until that time (`yt_dlp/downloader/common.py`, "as required by the site"). The log showed "Detected a 15s ad skippable after 5s for tv_samsung".
- **The Deno step comes from the default player types** (`tv_samsung`, `visionos`). `visionos` is marked `REQUIRE_JS_PLAYER: False` (`yt_dlp/extractor/youtube/_base.py`).
- **Measured:** `--extractor-args youtube:player_client=visionos` downloads the same itag 140 file (byte for byte the same size) in **1.4 to 3.9 s on fast-CPU hosts and 5 to 6 s on slow-CPU hosts**. The default clients took 7.3 to 10.8 s on the same hosts (n=14). visionos skipped both the JS challenge and the ad wait. In round 3, on two good hosts, visionos fetched 15 of 16 songs. The 16th got "Sign in to confirm you're not a bot", and the default clients then fetched it in 7.95 s.
- **Some hosts are blocked by YouTube outright.** On host 375574, all 8 songs were refused with both visionos and the default clients. Host 87213 refused searched songs. This depends on the IP address, not on the offer fields.
- **Read song details at queue time.** The download itself is then 0.6 to 2.6 s (`--load-info-json`).

Keeping yt-dlp warm only saves its 0.8 to 1.4 s start. The real wins are visionos and reading the details ahead.

## 2. Start-up and race size

- Time to "running" over 35 rentals: 36% within 30 s, 64% within 60 s, 75% within 120 s. The rest took 216 to 477 s or never started.
- **No offer field predicts start-up.** Spearman |rho| was at most 0.27 for inet_down, inet_up, cores, disk_bw, pcie_bw, reliability, price, dlperf and RAM (n=28).
- **Machines repeat their own start-up.** All 7 machines or hosts rented twice started fast again: 4090 Nevada 23 s then 13.6 s; 5090 Florida 25 s then 13.5 s; host 70142 41, 29.5 and 13.6 s; host 610803 51 s then 13.8 s; 3060 Florida 27.7 s then 34.1 s; 4060 Ti Pennsylvania 18.9 s then 37.5 s; 5060 Ti Virginia 40.9 s then 38.8 s. That is why a learned list of good machines works where offer filters don't *(ours)*.
- **Racing.** We resampled the 28 measured "running + model fetch" times from rounds 1 and 2, counting broken hosts as never ready *(ours)*:

| Machines raced | Median time to first ready | 90th percentile | Share over 60 s |
| --- | --- | --- | --- |
| 1 | 110 s | over 600 s | 50% |
| 2 | 44 s | 315 s | 25% |
| 3 | 38 s | 135 s | 12% |
| 4 | 34 s | 56 s | 6% |

  **Recommendation: race 3, and add a 4th if none is ready at 60 s.** Choose the winner on "worker ready" (engine, models, warm-up and a YouTube check done), not on "running": being up first and having models first are often different machines. Loading isn't billed. A loser costs its running seconds plus its download traffic, about $0.01 to $0.05.

## 3. Fetching the engine and models

- **GitHub release downloads are capped per connection.** With 8 byte ranges at once, 87.5 MB took 46 s instead of 125 s, 5.8 s instead of 21.6 s, and 1.0 s instead of 11.2 s. In round 3, ranged fetches took 1.6 to 1.7 s on good hosts. One flaky host got slower (2.6 s became 56 s), so fall back to a single stream.
- **Hugging Face gains nothing from ranges.** The 1.14 GB aligner took 17.2 s in one stream against 17.5 s in 8 ranges, and 11.7 s against 26.9 s. It only helped on a slow host (67.7 s became 41.9 s). Keep a single stream.
- **The 1.14 GB aligner download ranges from 2.9 to 275 s.** inet_down predicts it only loosely (Spearman 0.62). Hosts at 69 to 111 Mbps took 223 to 275 s, while a 193 Mbps 4090 took 14 s. Suggested minDownMbps is 150, not 500, because the best fast-tier machine lists 193 Mbps.
- **Download traffic is billed** at the host's `inet_down_cost`, $0.4 to $39 per TB in these offers. Every racer pays for its 1.2 GB. Suggested filter: `inet_down_cost <= 0.025` ($/GB) for the general search. Preferred machines are exempt.

## 4. GPU and engine notes

- Whole-song separation (213 s song, warm engine, Vulkan HT-Demucs q8): 5090 3.5 to 6.7 s, 4090 4.0 to 4.3 s, 5060 Ti 7.5 s, 4060 Ti 8.4 to 12.8 s, 2080 Ti 8.8 to 11.9 s, 3080 9.5 s, 3060 12.4 to 12.5 s, 5060 14.9 s. The GPU model decides this, not the offer fields.
- The first engine call on a fresh machine takes 4 to 14 s of Vulkan warm-up. A 1 s warm-up at boot takes 7 to 11 s and runs alongside the downloads.
- audiocpp_cli segfaulted (rc 139) after writing correct stems on 3 of 13 machines in round 2.
- Tesla T4 has no Vulkan device for the audio.cpp Vulkan build (rc 1).
- Output is deterministic: two runs on the same input were identical (SNR above 99 dB).

## 5. Streaming in pieces

audio.cpp v0.9.7's HT-Demucs entry is offline only (`model_specs/htdemucs.json`), so pieces have to be our own cuts with overlapping edges.

- **Time per piece (warm engine):** 10 s piece 0.55 to 2.3 s, 15 s piece 0.57 to 2.3 s, 30 s piece 0.83 to 3.0 s. A 10 s piece is no faster than 15 s, because HT-Demucs works in fixed segments of about 7.8 s. Four 64 kbps Opus stems of the 15 s piece encode in 0.3 to 0.8 s and are 534 KB.
- **Overlap cost (8 pieces, kept-loaded engine not yet used):** the 120 s with 10 s pieces took 1.7 to 2.2 times as long as with 30 s pieces. Most of that is the CLI loading the model for each piece, which a kept-loaded engine removes *(ours)*.
- **Join quality.** The stitched result differs from the whole-song result by the same amount at the joins as everywhere else. It also differs by the same amount as the whole song shifted by 2.9 s differs from itself (vocals 20.6 dB, drums 21.4, bass 17.3, other 13.8, against 20.9 to 22.8 dB for pieces). So the difference is HT-Demucs's own sensitivity to where its segments fall, not damage at the joins *(ours)*. Demucs's authors use the same effect on purpose: averaging over random shifts improves quality ([Demucs README](https://github.com/facebookresearch/demucs), "shifts"). There was no listening test.
- **Plan: 15 s, then 30 s, then the rest, each with 2 s of overlap on both sides and a linear crossfade.** That makes only two joins. On a 3060 the pieces took 1.5, 2.4 and 10.3 s; on a 4060 Ti 1.2, 1.8 and 7.3 s.

**Time to first sound for a song picked to sing right now, on a ready machine** *(ours, from the measured parts)*:

| | 1 Mbps | 5 Mbps |
| --- | --- | --- |
| Today (whole song, then all stems; build thread's estimate) | about 100 s | about 55 s |
| visionos + first 15 s piece + encode + send 534 KB (Budget) | about 9 s | about 5.5 s |
| Same on the Fast tier | about 7 s | about 3.5 s |

After the first piece, the 30 s piece (1.1 MB, 8.7 s at 1 Mbps) arrives well before the first 15 s finish playing. The rest streams at about 4 times real time at 1 Mbps.

## 6. More that can run in parallel *(ours)*

1. At boot: the race, the ranged bundle fetch, the model fetch, the engine warm-up and a YouTube check, all at once.
2. When a song is queued: read its YouTube details right away and download its audio. Three downloads at once take about as long as one (build thread: 10.6 s for three).
3. Per song: separate piece 1 while piece 0 encodes and sends, and align words on each piece's vocals as it arrives.
4. Prepare the next queued songs while the current one plays, as the build thread's songs-at-once plan does.

## 7. Preferred hosts (seed list; prices as seen on 2026-12-04)

Machines are often rented by others: 9 of the 16 machines we asked for in round 3 were no longer for rent 15 minutes after we first saw them. So the list is "try first if free". The app should keep learning from its own rentals *(ours)*.

**Budget**, in order of preference:
1. machine 147563, RTX 4060 Ti, Pennsylvania, host 568639, $0.145/h, download $5.2/TB. Started in 18.9 and 37.5 s, aligner 11.5 to 11.7 s, YouTube 8 of 8, whole song 8.4 to 8.7 s.
2. machine 154765, RTX 3060, Florida, host 522460, $0.094/h, download $23.4/TB. Started in 27.7 and 34.1 s, aligner 13.7 to 17.2 s, YouTube 7 of 8 (the fallback got the eighth), whole song 12.4 s.
3. machines 49395 and 43086, RTX 2080 Ti, Maryland, host 70142, $0.137/h, download $32.6/TB. Started in 13.6 to 41 s, fastest aligner (2.9 to 3.7 s), whole song 11.9 s.
4. machine 148558, RTX 3080, Florida, host 522460, $0.194/h. Started in 41.6 s, aligner 13.8 s, whole song 9.5 s.

**Fast**, in order of preference:
1. machine 11892, RTX 4090, Nevada, host 74292, $0.456/h, download $3.9/TB. Started in 23 and 13.6 s, aligner 14 to 15 s, whole song 4.0 s, YouTube 1.35 s.
2. machine 114302, RTX 5090, California, host 366851, $0.646/h. Started in 31 s, aligner 10.9 s, whole song 3.5 s. Host-mate 150695 (RTX 4090, $0.433/h) started in 28 s.
3. machine 56143, RTX 5090, Florida, host 334262, $0.704/h, download $2.9/TB. Started in 25 and 13.5 s, aligner 8.6 s.
4. machine 157927, RTX 5090, Wyoming, host 610803, $0.709/h. Started in 51 s, aligner 5.4 s, whole song 6.7 s. Host-mate 159270 (RTX 4090, $0.458/h) started in 13.8 s.

**Avoid (host_id):** 557452 (no route to Hugging Face or YouTube), 553680 (network down, then never started), 154485 (477 s start, plus one that never started), 683181 (never started), 90577 (426 s), 375574 (YouTube refuses every song), 87213 (YouTube refuses searched songs; 216 s start), 862028 (Tesla T4). Also host 519895, which starts fast but downloads at 69 to 111 Mbps (aligner 275 s).

**Learning in the app** *(ours)*: after each rental, record per machine and host the time to running, time to ready, whether YouTube refused, and any failure. Try preferred machines first (seed list plus learned good ones), then the filtered search. Avoid a host after a failure or a YouTube refusal for 7 days.
