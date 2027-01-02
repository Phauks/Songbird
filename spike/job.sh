#!/bin/bash
# Test only: times words in parentheses on the lead, backing and summed stems, on a rented GPU.
W=/w; cd $W; mkdir -p logs mp3 out pc models
say() { echo "SBTEST $(date +%H:%M:%S) $*" | cut -c1-480; }
B=$W/bundle; M=$W/models; CU=$(find $B -name audiocpp_cli -path '*cuda*' | head -1); P=$(find $B -name songbird-processor -type f | head -1); L=$W/src/target/release/songbird-lyrics
. $HOME/.cargo/env
(cd src && cargo build --release -q -p songbird-lyrics) > logs/build.log 2>&1 || { say FAIL build "$(tail -c 300 logs/build.log | tr '\n' '|')"; exit 1; }
say built $(git -C src log --oneline -1 | cut -c1-50)
if [ ! -e logs/stems.ok ]; then
  curl -fsSL -o jamalt.jsonl https://huggingface.co/datasets/jamendolyrics/jam-alt/resolve/main/metadata.jsonl && python3 src/spike/prep.py || say FAIL prep
  GG=$(find $B -name audiocpp_gguf | head -1); [ -e "$(dirname $CU)/audiocpp_gguf" ] || ln -s $GG $(dirname $CU)/audiocpp_gguf
  $P install --models-dir $M --model htdemucs6 --model karaoke --engine $CU > logs/install.log 2>&1; $L install --models-dir $M >> logs/install.log 2>&1; say models "$(ls $M | tr '\n' ,)" "$(tail -c 200 logs/install.log | tr '\n' '|')"
  i=0; while read -r n; do [ -n "$n" ] || continue; i=$((i+1)); g=$(cat "lrc/$n.lang")
    u=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$n")
    curl -fsSL --retry 4 -o "mp3/$n.mp3" "https://huggingface.co/datasets/jamendolyrics/jam-alt/resolve/main/subsets/$g/audio/$u.mp3" || say FAIL dl "$n"
    s=$(date +%s); $P separate --input "mp3/$n.mp3" --cache "$W/pc/$i" --models-dir $M --model htdemucs6 --lead karaoke --backend cuda --engine $CU > logs/sep.$i.log 2>&1 || say FAIL sep "$n" "$(tail -c 250 logs/sep.$i.log | tr '\n' '|')"
    d=$(dirname "$(find $W/pc/$i -name backing.wav | head -1)"); ln -sfn "$d" "$W/stems-$i"; ln -sfn "$W/stems-$i" "stems-$n"
    say sep $i "$n" $(( $(date +%s)-s ))s $(ls "$d" | tr '\n' ,)
  done < src/spike/songs.txt; touch logs/stems.ok
fi
rm -f out/*; export SONGBIRD_ALIGN_CACHE=$W/cache; i=0
while read -r n; do [ -n "$n" ] || continue; i=$((i+1)); g=$(cat "lrc/$n.lang"); D=$W/stems-$i
  [ -e $D/both.wav ] || ffmpeg -v error -y -i $D/vocals.wav -i $D/backing.wav -filter_complex "amix=inputs=2:normalize=0" -c:a pcm_f32le $D/both.wav || say FAIL mix $i
  while IFS='|' read -r v kind stem flags; do [ -n "$v" ] || continue
    f="lrc/$n.$kind.lrc"; [ $kind = plain ] && f="lrc/$n.plain.txt"
    $L align --vocals $D/$stem.wav --backing $D/backing.wav --lyrics "$f" --models-dir $M --language $g --backend cuda --engine $CU --transcript $W/cache/$i.$stem.transcript.json $flags --out "out/$i.$v.json" > logs/a.$i.$v.log 2>&1 || say FAIL align $i $v "$(tail -c 250 logs/a.$i.$v.log | tr '\n' '|')"
  done < src/spike/variants.txt
  say aligned $i
done < src/spike/songs.txt
python3 src/spike/send.py R$(git -C src rev-parse --short=7 HEAD); say DONE $(git -C src rev-parse --short=7 HEAD) files $(ls out/*.json | wc -l)
